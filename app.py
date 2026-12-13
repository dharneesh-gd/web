"""
Fine Graphics - web server.

Security model
--------------
* Logins create a signed, HttpOnly session cookie. Every customer API checks
  that the cookie belongs to the user whose data is being read or changed;
  every /admin API requires an admin session.
* Passwords are stored as salted hashes (scrypt / pbkdf2 via Werkzeug).
* Prices, tax and totals are worked out on the server. The browser's numbers
  are never trusted.
* Payment is Cash on Delivery only.
* Text the user types is cleaned before it is stored, so it can't inject
  HTML/JS into the admin panel or other pages.
* Only the site's own pages and /assets are served; source code, databases
  and dot-files are never exposed.

Configuration (environment variables)
-------------------------------------
SECRET_KEY        Long random string for signing sessions (required in production).
ADMIN_PASSWORD    Password for the admin account (min 12 chars). Required the
                  first time you start in production.
ADMIN_USERNAME    Admin username (default "admin").
DATA_DIR          Folder for the SQLite databases (default ./data). On Render,
                  attach a persistent disk and point this at it, e.g. /var/data.
PRODUCTION        Set to 1 when serving over HTTPS (auto-detected on Render).
MAX_ORDER_TOTAL   Largest Cash-on-Delivery order allowed, in rupees (default 100000).
CALLMEBOT_PHONE   Your WhatsApp number with country code, e.g. 919843765564 (optional:
CALLMEBOT_APIKEY  the key CallMeBot sends you). When both are set, every new order and
                  custom request is sent to your WhatsApp.
SITE_URL          Public address, e.g. https://finegraphics.in (used in link previews;
                  defaults to the address the request came in on).
"""

import base64
import gzip
import hashlib
import json
import logging
import os
import re
import secrets
import sys
import sqlite3
import threading
import time
import urllib.parse
import urllib.request
from collections import defaultdict, deque
from contextlib import closing
from datetime import datetime, timedelta
from functools import wraps
from urllib.parse import urlparse

from flask import Flask, Response, abort, jsonify, request, send_from_directory, session
from werkzeug.middleware.proxy_fix import ProxyFix
from werkzeug.security import check_password_hash, generate_password_hash

# ==================== CONFIGURATION ====================

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
ASSETS_DIR = os.path.join(BASE_DIR, "assets")

IS_PRODUCTION = os.environ.get("PRODUCTION") == "1" or bool(os.environ.get("RENDER"))
DATA_DIR = os.environ.get("DATA_DIR") or os.path.join(BASE_DIR, "data")
os.makedirs(DATA_DIR, exist_ok=True)
try:
    os.chmod(DATA_DIR, 0o700)   # databases readable only by the app's own user
except OSError:
    pass

USERS_DB = os.path.join(DATA_DIR, "users.db")
ORDERS_DB = os.path.join(DATA_DIR, "orders.db")
ADMIN_DB = os.path.join(DATA_DIR, "admin.db")
DESIGNS_DB = os.path.join(DATA_DIR, "designs.db")

# Permanent storage: mirror the databases to Supabase (see cloudsync.py). Off unless configured.
import cloudsync  # noqa: E402
CLOUD = cloudsync.from_env({"users": USERS_DB, "orders": ORDERS_DB, "admin": ADMIN_DB, "designs": DESIGNS_DB})
_PAUSE_FILE = os.path.join(DATA_DIR, ".cloud-paused")
if CLOUD:
    if os.path.exists(_PAUSE_FILE):
        # An earlier start in this same container couldn't restore: keep uploads off so the
        # empty local files never replace the saved copy.
        log_restore = "PAUSED (restore failed earlier); uploads stay off until the next restart"
    else:
        try:
            _restored = CLOUD.restore()
            log_restore = ", ".join(_restored) or "nothing new"
        except Exception as _exc:   # keep serving, but don't upload over the saved copy
            open(_PAUSE_FILE, "w").close()
            log_restore = f"FAILED ({_exc}); uploads paused until the next restart"

GST_RATE = 0.18
PRICE_PER_SQ_CM = 10
MAX_ORDER_TOTAL = float(os.environ.get("MAX_ORDER_TOTAL", "100000"))
PAYMENT_METHOD = "Cash on Delivery"
ORDER_STATUSES = ["Ordered", "Pending", "Processing", "Shipped", "Completed", "Cancelled"]

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("finegraphics")


def _load_secret_key():
    key = os.environ.get("SECRET_KEY")
    if key:
        return key
    if IS_PRODUCTION:
        log.warning("SECRET_KEY is not set. Using a key stored in DATA_DIR; set SECRET_KEY "
                    "in your host's environment settings for best security.")
    key_file = os.path.join(DATA_DIR, ".secret_key")
    if os.path.exists(key_file):
        with open(key_file) as f:
            return f.read().strip()
    key = secrets.token_hex(32)
    fd = os.open(key_file, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write(key)
    return key


app = Flask(__name__, static_folder=None)
app.config.update(
    SECRET_KEY=_load_secret_key(),
    SESSION_COOKIE_NAME="fg_session",
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax",
    SESSION_COOKIE_SECURE=IS_PRODUCTION,
    PERMANENT_SESSION_LIFETIME=timedelta(days=7),
    SESSION_REFRESH_EACH_REQUEST=False,
    MAX_CONTENT_LENGTH=12 * 1024 * 1024,  # design images are uploaded as base64
    JSON_SORT_KEYS=False,
)
if IS_PRODUCTION or os.environ.get("TRUST_PROXY") == "1":
    # Render / Heroku style proxies set X-Forwarded-* headers.
    app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)

ADMIN_SESSION_HOURS = 8


# ==================== DATABASE HELPERS ====================

def connect(path):
    conn = sqlite3.connect(path, timeout=15)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


def ensure_columns(conn, table, columns):
    existing = {row[1] for row in conn.execute(f"PRAGMA table_info({table})")}
    for name, decl in columns:
        if name not in existing:
            conn.execute(f"ALTER TABLE {table} ADD COLUMN {name} {decl}")


CUSTOMIZATION_COLUMNS = [
    ("placement_position", "TEXT DEFAULT ''"),
    ("design_side", "TEXT DEFAULT 'front'"),
    ("design_width", "INTEGER DEFAULT 0"),
    ("design_height", "INTEGER DEFAULT 0"),
    ("custom_requirements", "TEXT DEFAULT ''"),
    ("gender", "TEXT DEFAULT ''"),
    ("tshirt_color", "TEXT DEFAULT ''"),
    ("tshirt_size", "TEXT DEFAULT ''"),
    ("tshirt_type", "TEXT DEFAULT ''"),
    ("front_width", "INTEGER DEFAULT 0"),
    ("front_height", "INTEGER DEFAULT 0"),
    ("front_position_x", "INTEGER DEFAULT 50"),
    ("front_position_y", "INTEGER DEFAULT 50"),
    ("front_rotation", "INTEGER DEFAULT 0"),
    ("back_width", "INTEGER DEFAULT 0"),
    ("back_height", "INTEGER DEFAULT 0"),
    ("back_position_x", "INTEGER DEFAULT 50"),
    ("back_position_y", "INTEGER DEFAULT 50"),
    ("back_rotation", "INTEGER DEFAULT 0"),
    # A different design on the other side of the same T-shirt
    ("second_design_name", "TEXT DEFAULT ''"),
    ("second_design_width", "INTEGER DEFAULT 0"),
    ("second_design_height", "INTEGER DEFAULT 0"),
]


def init_databases():
    with closing(connect(USERS_DB)) as conn:
        conn.execute("""CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            fname TEXT, lname TEXT, email TEXT,
            username TEXT UNIQUE,
            password TEXT,
            address TEXT DEFAULT '', mobile TEXT DEFAULT '', district TEXT DEFAULT '',
            profile_pic TEXT DEFAULT '',
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)""")
        conn.execute("""CREATE TABLE IF NOT EXISTS user_cart (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT, design_name TEXT, price REAL, quantity INTEGER, image_url TEXT,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)""")
        ensure_columns(conn, "user_cart", CUSTOMIZATION_COLUMNS + [("second_image", "TEXT DEFAULT ''")])
        conn.execute("""CREATE TABLE IF NOT EXISTS user_wishlist (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT, design_name TEXT, price REAL, image_url TEXT,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)""")
        # Server-side record of active logins, so logging out really ends a session
        conn.execute("""CREATE TABLE IF NOT EXISTS login_sessions (
            sid TEXT PRIMARY KEY, username TEXT, kind TEXT,
            created_at REAL, ip TEXT)""")
        conn.execute("DELETE FROM login_sessions WHERE created_at < ?", (time.time() - 8 * 86400,))
        conn.execute("CREATE INDEX IF NOT EXISTS idx_cart_user ON user_cart(username)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_wish_user ON user_wishlist(username)")
        conn.commit()

    with closing(connect(ORDERS_DB)) as conn:
        conn.execute("""CREATE TABLE IF NOT EXISTS orders (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            order_id TEXT, username TEXT, design_name TEXT,
            price REAL, quantity INTEGER, image_url TEXT,
            order_date TEXT, status TEXT DEFAULT 'Ordered',
            subtotal REAL DEFAULT 0, tax REAL DEFAULT 0, total REAL DEFAULT 0,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)""")
        ensure_columns(conn, "orders", CUSTOMIZATION_COLUMNS + [
            ("payment_method", f"TEXT DEFAULT '{PAYMENT_METHOD}'"),
            ("payment_status", "TEXT DEFAULT 'To be collected on delivery'"),
            ("shipping_name", "TEXT DEFAULT ''"),
            ("shipping_email", "TEXT DEFAULT ''"),
            ("shipping_phone", "TEXT DEFAULT ''"),
            ("shipping_address", "TEXT DEFAULT ''"),
            ("shipping_district", "TEXT DEFAULT ''"),
            ("shipping_country", "TEXT DEFAULT 'India'"),
            ("courier", "TEXT DEFAULT ''"),
            ("tracking_number", "TEXT DEFAULT ''"),
            ("status_updated_at", "TEXT DEFAULT ''"),
            ("second_image_url", "TEXT DEFAULT ''"),
            ("is_custom", "INTEGER DEFAULT 0"),
        ])
        # Customer uploads waiting in a cart. Orders keep their own copy, so old ones can go.
        conn.execute("""CREATE TABLE IF NOT EXISTS artworks (
            token TEXT PRIMARY KEY, username TEXT, image_type TEXT, image_data TEXT,
            name TEXT DEFAULT '', created_at REAL)""")
        conn.execute("DELETE FROM artworks WHERE created_at < ?", (time.time() - 30 * 86400,))
        # Designs customers share with a link
        conn.execute("""CREATE TABLE IF NOT EXISTS shares (
            token TEXT PRIMARY KEY, username TEXT, state_json TEXT, created_at REAL)""")
        conn.execute("""CREATE TABLE IF NOT EXISTS share_images (
            token TEXT, idx INTEGER, image_type TEXT, image_data TEXT, PRIMARY KEY (token, idx))""")
        old = [r[0] for r in conn.execute("SELECT token FROM shares WHERE created_at < ?", (time.time() - 180 * 86400,))]
        for t in old:
            conn.execute("DELETE FROM share_images WHERE token=?", (t,))
            conn.execute("DELETE FROM shares WHERE token=?", (t,))
        conn.execute("""CREATE TABLE IF NOT EXISTS custom_requests (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            request_id TEXT, username TEXT, image_data TEXT, image_name TEXT DEFAULT '',
            quantity INTEGER DEFAULT 1, notes TEXT DEFAULT '',
            estimated_price REAL DEFAULT 0, quoted_price REAL, admin_note TEXT DEFAULT '',
            status TEXT DEFAULT 'Received', created_at TEXT, updated_at TEXT,
            shipping_name TEXT DEFAULT '', shipping_phone TEXT DEFAULT '',
            shipping_address TEXT DEFAULT '', shipping_district TEXT DEFAULT '')""")
        ensure_columns(conn, "custom_requests", CUSTOMIZATION_COLUMNS + [("second_image_data", "TEXT DEFAULT ''")])
        conn.execute("""CREATE TABLE IF NOT EXISTS reviews (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT, design_name TEXT, rating INTEGER, comment TEXT DEFAULT '',
            photo TEXT DEFAULT '', created_at TEXT,
            UNIQUE(username, design_name))""")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(username)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_orders_oid ON orders(order_id)")
        conn.commit()

    with closing(connect(ADMIN_DB)) as conn:
        conn.execute("""CREATE TABLE IF NOT EXISTS admin_users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT UNIQUE, password TEXT, full_name TEXT, email TEXT,
            role TEXT DEFAULT 'admin',
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)""")
        conn.execute("""CREATE TABLE IF NOT EXISTS site_settings (
            setting_key TEXT PRIMARY KEY, setting_value TEXT)""")
        conn.commit()

    with closing(connect(DESIGNS_DB)) as conn:
        # The catalog is never wiped on start-up any more.
        conn.execute("""CREATE TABLE IF NOT EXISTS designs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL, price REAL NOT NULL DEFAULT 0,
            width INTEGER DEFAULT 0, height INTEGER DEFAULT 0,
            tags TEXT, description TEXT, image_data TEXT, image_type TEXT,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)""")
        conn.execute("""CREATE TABLE IF NOT EXISTS design_previews (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            design_id INTEGER, preview_data TEXT, preview_type TEXT,
            sort_order INTEGER DEFAULT 0,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (design_id) REFERENCES designs (id) ON DELETE CASCADE)""")
        ensure_columns(conn, "designs", [("category", "TEXT DEFAULT ''")])
        conn.commit()

    ensure_admin_account()


def is_password_hash(value):
    return isinstance(value, str) and (value.startswith("scrypt:") or value.startswith("pbkdf2:"))


def ensure_admin_account():
    username = os.environ.get("ADMIN_USERNAME", "admin").strip() or "admin"
    password = os.environ.get("ADMIN_PASSWORD")
    with closing(connect(ADMIN_DB)) as conn:
        row = conn.execute("SELECT id, password FROM admin_users WHERE username=?", (username,)).fetchone()
        if password:
            if len(password) < 12:
                log.error("ADMIN_PASSWORD must be at least 12 characters. Admin login is disabled.")
                return
            hashed = generate_password_hash(password)
            if row:
                if not (is_password_hash(row["password"]) and check_password_hash(row["password"], password)):
                    conn.execute("UPDATE admin_users SET password=? WHERE id=?", (hashed, row["id"]))
            else:
                conn.execute("INSERT INTO admin_users (username, password, full_name, email, role) VALUES (?,?,?,?,?)",
                             (username, hashed, "Super Admin", "", "super_admin"))
            conn.commit()
            log.info("Admin account '%s' is ready.", username)
        elif row and is_password_hash(row["password"]):
            log.info("Admin account '%s' exists.", username)
        elif IS_PRODUCTION:
            log.error("No admin password configured. Set ADMIN_PASSWORD to enable the admin panel.")
        else:
            generated = secrets.token_urlsafe(12)
            hashed = generate_password_hash(generated)
            if row:
                conn.execute("UPDATE admin_users SET password=? WHERE id=?", (hashed, row["id"]))
            else:
                conn.execute("INSERT INTO admin_users (username, password, full_name, email, role) VALUES (?,?,?,?,?)",
                             (username, hashed, "Super Admin", "", "super_admin"))
            conn.commit()
            log.warning("DEV MODE admin login -> username: %s  password: %s  "
                        "(set ADMIN_PASSWORD to choose your own)", username, generated)


# ==================== VALIDATION ====================

USERNAME_RE = re.compile(r"^[A-Za-z0-9_.-]{3,30}$")
EMAIL_RE = re.compile(r"^[^@\s<>\"'`]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}$")
PHONE_RE = re.compile(r"^\+?[0-9][0-9 -]{8,16}[0-9]$")
B64_RE = re.compile(r"^[A-Za-z0-9+/=\r\n]+$")
DATA_IMAGE_RE = re.compile(r"^data:image/(png|jpeg|jpg|gif|webp);base64,([A-Za-z0-9+/=\r\n]+)$")
LOCAL_IMAGE_RE = re.compile(r"^/designImage/\d+(\?v=[0-9a-f]{1,16})?$")
ARTWORK_RE = re.compile(r"^/artwork/([A-Za-z0-9_-]{20,64})$")
HTTPS_URL_RE = re.compile(r"^https://[A-Za-z0-9.-]+(/[^\s\"'<>`\\]*)?$")
CONTROL_CHARS_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
UNSAFE_CHARS_RE = re.compile(r"[<>\"`\\]")
ALLOWED_IMAGE_TYPES = {"image/png", "image/jpeg", "image/jpg", "image/gif", "image/webp"}

GENDERS = {"male", "female"}
COLORS = {"black", "white", "blue", "red", "green", "yellow", "maroon", "navy"}
SIZES = {"S", "M", "L", "XL", "2XL", "3XL"}
TSHIRT_TYPES = {"round-neck", "collar", "v-neck", "polo"}
SIDES = {"front", "back"}
POSITIONS = {"LEFT TOP", "LEFT CENTER", "LEFT BOTTOM", "CENTER TOP", "CENTER",
             "CENTER BOTTOM", "RIGHT TOP", "RIGHT CENTER", "RIGHT BOTTOM", "MIDDLE"}
MAX_DESIGN_CM = 100
MAX_QTY = 50
MAX_CART_ITEMS = 50


class BadInput(Exception):
    pass


def clean_text(value, max_len=200, allow_newlines=False):
    """Make free text safe to store and show: no HTML/JS-breaking characters."""
    if value is None:
        return ""
    value = str(value)
    if not allow_newlines:
        value = value.replace("\r", " ").replace("\n", " ").replace("\t", " ")
    value = CONTROL_CHARS_RE.sub("", value)
    value = UNSAFE_CHARS_RE.sub("", value)
    return value.strip()[:max_len]


def clean_label(value, max_len=120):
    """Names that end up inside onclick='...' attributes: also drop quotes."""
    return clean_text(value, max_len).replace("'", "")


def to_int(value, default=0, lo=None, hi=None):
    try:
        number = int(float(value))
    except (TypeError, ValueError):
        number = default
    if lo is not None and number < lo:
        number = lo
    if hi is not None and number > hi:
        number = hi
    return number


def clean_image_ref(value, max_len=4_000_000):
    """Allow only base64 raster data URLs or plain https URLs (no SVG, no javascript:)."""
    if not value or not isinstance(value, str):
        return ""
    value = value.strip()
    if len(value) > max_len:
        return ""
    if (DATA_IMAGE_RE.match(value) or HTTPS_URL_RE.match(value) or LOCAL_IMAGE_RE.match(value)
            or ARTWORK_RE.match(value)):
        return value
    return ""


def clean_base64_image(data, image_type, max_len=8_000_000):
    if not data:
        return None, None
    if not isinstance(data, str) or len(data) > max_len:
        raise BadInput("Image is too large (max about 6 MB).")
    match = DATA_IMAGE_RE.match(data.strip())
    if match:  # accept a full data URL too
        image_type = "image/" + match.group(1)
        data = match.group(2)
    image_type = (image_type or "").lower()
    if image_type not in ALLOWED_IMAGE_TYPES:
        raise BadInput("Only PNG, JPG, GIF or WEBP images are allowed.")
    if not B64_RE.match(data):
        raise BadInput("Image data is not valid.")
    try:
        base64.b64decode(data, validate=False)
    except Exception:
        raise BadInput("Image data is not valid.")
    return data, image_type


def norm_choice(value, allowed, upper=False, lower=False):
    value = clean_text(value, 40)
    if upper:
        value = value.upper()
    if lower:
        value = value.lower()
    if value and value not in allowed:
        raise BadInput("Invalid option selected. Please customize the item again.")
    return value


def clean_customization(item):
    side = norm_choice(item.get("design_side", "front") or "front", SIDES, lower=True)
    width = to_int(item.get("design_width"), 0, 0, MAX_DESIGN_CM)
    height = to_int(item.get("design_height"), 0, 0, MAX_DESIGN_CM)
    return {
        "placement_position": norm_choice(item.get("placement_position", ""), POSITIONS, upper=True),
        "design_side": side,
        "design_width": width,
        "design_height": height,
        "custom_requirements": clean_text(item.get("custom_requirements", ""), 500),
        "gender": norm_choice(item.get("gender", ""), GENDERS, lower=True),
        "tshirt_color": norm_choice(item.get("tshirt_color", ""), COLORS, lower=True),
        "tshirt_size": norm_choice(item.get("tshirt_size", ""), SIZES, upper=True),
        "tshirt_type": norm_choice(item.get("tshirt_type", ""), TSHIRT_TYPES, lower=True),
        "front_width": to_int(item.get("front_width"), 0, 0, 1000),
        "front_height": to_int(item.get("front_height"), 0, 0, 1000),
        "front_position_x": to_int(item.get("front_position_x"), 50, 0, 100),
        "front_position_y": to_int(item.get("front_position_y"), 50, 0, 100),
        "front_rotation": to_int(item.get("front_rotation"), 0, -360, 360),
        "back_width": to_int(item.get("back_width"), 0, 0, 1000),
        "back_height": to_int(item.get("back_height"), 0, 0, 1000),
        "back_position_x": to_int(item.get("back_position_x"), 50, 0, 100),
        "back_position_y": to_int(item.get("back_position_y"), 50, 0, 100),
        "back_rotation": to_int(item.get("back_rotation"), 0, -360, 360),
        "second_design_name": clean_label(item.get("second_design_name", ""), 120),
        "second_design_width": to_int(item.get("second_design_width"), 0, 0, MAX_DESIGN_CM),
        "second_design_height": to_int(item.get("second_design_height"), 0, 0, MAX_DESIGN_CM),
    }


_rate_cache = {"at": 0, "rate": float(PRICE_PER_SQ_CM)}


def price_rate():
    """Rupees per square cm of print, set by the admin (re-read every few seconds)."""
    if time.time() - _rate_cache["at"] > 5:
        try:
            _rate_cache["rate"] = float(read_site_settings()["price_per_sq_cm"])
        except (sqlite3.Error, ValueError, KeyError):
            pass
        _rate_cache["at"] = time.time()
    return _rate_cache["rate"]


def item_price(width, height):
    return round(float(width * height * price_rate()), 2)


def both_sides_price(custom):
    """Front and back are each priced by their own print size."""
    price = item_price(custom["design_width"], custom["design_height"])
    if custom.get("second_design_name") and custom["second_design_width"] and custom["second_design_height"]:
        price += item_price(custom["second_design_width"], custom["second_design_height"])
    return price


# ==================== RATE LIMITING ====================

class RateLimiter:
    """Small in-memory sliding-window limiter (run the app with one worker process)."""

    def __init__(self):
        self.hits = defaultdict(deque)
        self.lock = threading.Lock()

    def hit(self, key, limit, window_seconds):
        now = time.time()
        with self.lock:
            q = self.hits[key]
            while q and q[0] <= now - window_seconds:
                q.popleft()
            if len(q) >= limit:
                return False
            q.append(now)
            if len(self.hits) > 50_000:  # keep memory bounded: drop keys idle for an hour, then the oldest
                stale = [k for k, v in self.hits.items() if not v or v[-1] < now - 3600]
                for k in stale:
                    del self.hits[k]
                if len(self.hits) > 50_000:
                    for k in sorted(self.hits, key=lambda k: self.hits[k][-1])[:10_000]:
                        del self.hits[k]
            return True

    def count(self, key, window_seconds):
        now = time.time()
        with self.lock:
            q = self.hits.get(key)
            if not q:
                return 0
            while q and q[0] <= now - window_seconds:
                q.popleft()
            return len(q)

    def reset(self, key):
        with self.lock:
            self.hits.pop(key, None)


limiter = RateLimiter()


def client_ip():
    return request.remote_addr or "unknown"


def too_many(message="Too many attempts. Please wait a few minutes and try again."):
    return jsonify({"success": False, "message": message, "error": message}), 429


# ==================== AUTH HELPERS ====================

def fail(message, status=400):
    return jsonify({"success": False, "message": message, "error": message}), status


def start_login(kind, username):
    sid = secrets.token_urlsafe(32)
    with closing(connect(USERS_DB)) as conn:
        conn.execute("INSERT INTO login_sessions (sid, username, kind, created_at, ip) VALUES (?,?,?,?,?)",
                     (sid, username, kind, time.time(), client_ip()))
        conn.commit()
    return sid


def end_login(sid):
    if sid:
        with closing(connect(USERS_DB)) as conn:
            conn.execute("DELETE FROM login_sessions WHERE sid=?", (sid,))
            conn.commit()


def login_is_active(sid, kind, username, max_age):
    if not sid:
        return False
    cache = getattr(request, "_login_checks", None)
    if cache is None:
        cache = request._login_checks = {}
    if sid not in cache:
        with closing(connect(USERS_DB)) as conn:
            row = conn.execute("SELECT username, kind, created_at FROM login_sessions WHERE sid=?", (sid,)).fetchone()
        cache[sid] = bool(row and row["kind"] == kind and row["username"] == username
                          and time.time() - row["created_at"] < max_age)
    return cache[sid]


def current_username():
    username = session.get("username")
    if username and login_is_active(session.get("sid"), "user", username, 7 * 86400):
        return username
    return None


def is_admin_session():
    if not session.get("admin"):
        return False
    return login_is_active(session.get("admin_sid"), "admin", session.get("admin_username"),
                           ADMIN_SESSION_HOURS * 3600)


def login_required(view):
    @wraps(view)
    def wrapper(*args, **kwargs):
        if not current_username():
            return jsonify({"success": False, "auth": "required",
                            "message": "Please log in again.", "error": "Please log in again."}), 401
        return view(*args, **kwargs)
    return wrapper


def admin_required(view):
    @wraps(view)
    def wrapper(*args, **kwargs):
        if not is_admin_session():
            return jsonify({"success": False, "auth": "admin",
                            "message": "Admin login required.", "error": "Admin login required."}), 401
        return view(*args, **kwargs)
    return wrapper


def check_owner(username):
    """The username in a URL/body must be the logged-in user (admins may read anyone)."""
    me = current_username()
    if username and me and username == me:
        return None
    if username and is_admin_session() and request.method == "GET":
        return None
    return fail("You can only access your own account.", 403)


def json_body():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        raise BadInput("Invalid request.")
    return data


def public_user(row):
    return {
        "id": row["id"],
        "fname": row["fname"] or "",
        "lname": row["lname"] or "",
        "email": row["email"] or "",
        "username": row["username"],
        "address": row["address"] or "",
        "mobile": row["mobile"] or "",
        "district": row["district"] or "",
        "profile_pic": row["profile_pic"] or "",
        "is_admin": False,
    }


# ==================== REQUEST HOOKS ====================

GLOBAL_LIMIT_SKIP = ("/assets/", "/designImage/", "/artwork/", "/shareImage/", "/favicon.ico", "/health")


@app.before_request
def start_cloud_sync():
    # Started by the process that actually serves requests (not by a parent that hands over to gunicorn).
    if CLOUD and not CLOUD.started:
        CLOUD.start()


@app.before_request
def global_rate_limit():
    """A ceiling for every visitor: 300 requests a minute, 60 of them changes."""
    if request.path.startswith(GLOBAL_LIMIT_SKIP):
        return None
    ip = client_ip()
    if not limiter.hit(f"all:{ip}", 300, 60):
        return too_many("Too many requests. Please slow down and try again in a minute.")
    if request.method in ("POST", "PUT", "PATCH", "DELETE") and not limiter.hit(f"write:{ip}", 60, 60):
        return too_many("Too many changes in a short time. Please wait a minute.")
    return None


@app.before_request
def security_checks():
    # Block cross-site form/JS submissions (CSRF) on anything that changes data.
    if request.method in ("POST", "PUT", "PATCH", "DELETE"):
        source = request.headers.get("Origin") or request.headers.get("Referer")
        if source and source != "null":
            parsed = urlparse(source)
            if parsed.netloc and parsed.netloc != request.host:
                return fail("Request blocked.", 403)
        elif source == "null":
            return fail("Request blocked.", 403)


CSP = "; ".join([
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' https://unpkg.com",
    "style-src 'self' 'unsafe-inline' https://unpkg.com https://fonts.googleapis.com",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data: https://fonts.gstatic.com",
    "connect-src 'self'",
    "frame-src https://www.google.com https://maps.google.com https://www.openstreetmap.org",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
])

# Customer pages have no inline scripts, so they get a stricter policy: only our own script files can run.
STRICT_CSP = "; ".join([
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self'",
    "connect-src 'self'",
    "frame-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    "manifest-src 'self'",
])
LEGACY_CSP_PAGES = {"admin.html"}


@app.after_request
def security_headers(response):
    h = response.headers
    h["X-Content-Type-Options"] = "nosniff"
    h["X-Frame-Options"] = "DENY"
    h["Referrer-Policy"] = "strict-origin-when-cross-origin"
    h["Permissions-Policy"] = "camera=(), microphone=(), geolocation=(), payment=()"
    if "Content-Security-Policy" not in h:
        h["Content-Security-Policy"] = CSP
    h["Cross-Origin-Opener-Policy"] = "same-origin"
    h["Cross-Origin-Resource-Policy"] = "same-origin"
    h["X-Permitted-Cross-Domain-Policies"] = "none"
    if request.path.startswith(("/admin", "/me", "/get", "/artwork")) and response.mimetype != "text/html":
        h.setdefault("Cache-Control", "private, no-store")
    if IS_PRODUCTION:
        h["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    if response.mimetype == "application/json":
        h["Cache-Control"] = "no-store"
    elif response.mimetype == "text/html":
        h["Cache-Control"] = "no-cache"
    h.pop("Server", None)
    return compress(response)


COMPRESSIBLE = {"text/html", "text/css", "text/plain", "application/json", "application/javascript",
                "text/javascript", "image/svg+xml", "application/xml"}


def compress(response):
    """Gzip text responses: pages, scripts and data load several times faster on mobile data."""
    if (response.status_code != 200 or response.mimetype not in COMPRESSIBLE
            or "gzip" not in request.headers.get("Accept-Encoding", "").lower()
            or "Content-Encoding" in response.headers):
        return response
    response.direct_passthrough = False
    data = response.get_data()
    if len(data) < 1024:
        return response
    response.set_data(gzip.compress(data, compresslevel=6))
    response.headers["Content-Encoding"] = "gzip"
    response.headers["Content-Length"] = str(len(response.get_data()))
    response.vary.add("Accept-Encoding")
    return response


def wants_json():
    return not (request.path.endswith(".html") or request.path == "/" or
                request.accept_mimetypes.accept_html and not request.accept_mimetypes.accept_json)


@app.errorhandler(BadInput)
def handle_bad_input(err):
    return fail(str(err), 400)


@app.errorhandler(404)
def handle_404(_err):
    if wants_json():
        return fail("Not found.", 404)
    return render_page("404.html", 404)


@app.errorhandler(405)
def handle_405(_err):
    return fail("Method not allowed.", 405)


@app.errorhandler(413)
def handle_413(_err):
    return fail("Upload is too large.", 413)


@app.errorhandler(Exception)
def handle_error(err):
    code = getattr(err, "code", None)
    if isinstance(code, int) and 400 <= code < 500:
        return fail(getattr(err, "description", "Bad request."), code)
    log.exception("Unhandled error on %s %s", request.method, request.path)
    return fail("Something went wrong on our side. Please try again.", 500)


# ==================== STATIC PAGES ====================

PUBLIC_PAGES = {
    "index.html", "about.html", "contact.html", "login.html", "register.html",
    "cart.html", "checkout.html", "pay.html", "orders.html", "profile.html",
    "wishlist.html", "admin-login.html", "admin.html", "404.html", "design.html",
}
INDEXABLE_PAGES = ["", "design.html", "about.html", "contact.html"]
_page_cache = {}


def site_url():
    configured = os.environ.get("SITE_URL")
    if configured:
        return configured.rstrip("/") + "/"
    return request.url_root


_asset_versions = {}
ASSET_REF_RE = re.compile(r'((?:src|href)=")/assets/([A-Za-z0-9_./-]+\.(?:css|js|png|svg|woff))"')


def asset_version(rel):
    """Short content hash, so browsers fetch a file again as soon as it changes."""
    path = os.path.join(ASSETS_DIR, rel)
    try:
        mtime = os.path.getmtime(path)
    except OSError:
        return ""
    cached = _asset_versions.get(rel)
    if not cached or cached[0] != mtime:
        with open(path, "rb") as f:
            cached = (mtime, hashlib.md5(f.read()).hexdigest()[:10])
        _asset_versions[rel] = cached
    return cached[1]


def version_assets(html):
    def add(m):
        v = asset_version(m.group(2))
        return f'{m.group(1)}/assets/{m.group(2)}' + (f'?v={v}"' if v else '"')
    return ASSET_REF_RE.sub(add, html)


def render_page(name, status=200):
    """Serve one of the site's HTML pages, filling in the absolute site address
    used by link-preview tags (og:image etc.)."""
    path = os.path.join(BASE_DIR, name)
    mtime = os.path.getmtime(path)
    cached = _page_cache.get(name)
    if not cached or cached[0] != mtime:
        with open(path, encoding="utf-8") as f:
            cached = (mtime, f.read())
        _page_cache[name] = cached
    html = version_assets(cached[1]).replace("%SITE_URL%", site_url())
    resp = Response(html, status=status, mimetype="text/html")
    resp.headers["Cache-Control"] = "no-cache"   # always check for a newer page
    if name not in LEGACY_CSP_PAGES:
        resp.headers["Content-Security-Policy"] = STRICT_CSP
    return resp


@app.route("/")
def serve_index():
    return render_page("index.html")


@app.route("/assets/<path:filename>")
def serve_asset(filename):
    # Versioned links (?v=hash) and fonts never change, so they can be kept for a year.
    long_lived = filename.startswith("fonts/") or bool(request.args.get("v"))
    resp = send_from_directory(ASSETS_DIR, filename, max_age=31536000 if long_lived else 300)
    if long_lived:
        resp.headers["Cache-Control"] = "public, max-age=31536000, immutable"
    return resp


@app.route("/robots.txt")
def robots_txt():
    body = ("User-agent: *\n"
            "Disallow: /admin\nDisallow: /admin.html\nDisallow: /admin-login.html\n"
            "Disallow: /cart.html\nDisallow: /checkout.html\nDisallow: /pay.html\n"
            "Disallow: /orders.html\nDisallow: /profile.html\nDisallow: /wishlist.html\n"
            f"Sitemap: {site_url()}sitemap.xml\n")
    return Response(body, mimetype="text/plain")


@app.route("/sitemap.xml")
def sitemap_xml():
    urls = "".join(f"<url><loc>{site_url()}{p}</loc></url>" for p in INDEXABLE_PAGES)
    body = ('<?xml version="1.0" encoding="UTF-8"?>'
            f'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">{urls}</urlset>')
    return Response(body, mimetype="application/xml")


@app.route("/favicon.ico")
def favicon():
    return send_from_directory(ASSETS_DIR, "favicon.png", max_age=86400)


@app.route("/<path:filename>")
def serve_static(filename):
    if filename in PUBLIC_PAGES:
        return render_page(filename)
    if filename + ".html" in PUBLIC_PAGES:
        return render_page(filename + ".html")
    abort(404)


@app.route("/health")
def health():
    storage = "local only" if not CLOUD else ("saved to Supabase" if CLOUD.ready else "Supabase paused")
    return jsonify({"status": "OK", "storage": storage})


# ==================== ACCOUNT ROUTES ====================

@app.route("/register", methods=["GET", "POST"])
def register():
    if request.method == "GET":
        return render_page("register.html")
    if not limiter.hit(f"register:{client_ip()}", 10, 3600):
        return too_many()
    data = json_body()
    fname = clean_label(data.get("fname"), 50)
    lname = clean_label(data.get("lname"), 50)
    email = clean_text(data.get("email"), 254).lower()
    username = str(data.get("username") or "").strip()
    password = data.get("password") or ""
    if not isinstance(password, str) or len(password) > 128:
        return fail("Password must be at most 128 characters.")

    if not all([fname, lname, email, username, password]):
        return fail("All fields are required.")
    if not USERNAME_RE.match(username):
        return fail("Username must be 3-30 characters: letters, numbers, dot, dash or underscore.")
    if not EMAIL_RE.match(email):
        return fail("Please enter a valid email address.")
    if not isinstance(password, str) or len(password) < 8 or len(password) > 128:
        return fail("Password must be at least 8 characters.")
    if password.lower() in {"password", "12345678", "123456789", "qwerty123", username.lower()}:
        return fail("That password is too easy to guess. Please choose another.")

    with closing(connect(USERS_DB)) as conn:
        clash = conn.execute("SELECT username, email FROM users WHERE lower(username)=lower(?) OR lower(email)=?",
                             (username, email)).fetchone()
        if clash:
            if clash["username"].lower() == username.lower():
                return fail("Username already exists.")
            return fail("An account with this email already exists.")
        conn.execute("INSERT INTO users (fname, lname, email, username, password) VALUES (?,?,?,?,?)",
                     (fname, lname, email, username, generate_password_hash(password)))
        conn.commit()
    log.info("New user registered: %s", username)
    return jsonify({"success": True, "message": "Registration successful"})


@app.route("/login", methods=["GET", "POST"])
def login():
    if request.method == "GET":
        return render_page("login.html")
    data = json_body()
    username = str(data.get("username") or "").strip()[:60]
    password = data.get("password") or ""
    if not isinstance(password, str) or len(password) > 128:
        return fail("Password must be at most 128 characters.")
    if not username or not password or not isinstance(password, str):
        return fail("Please enter both username and password.")

    ip_key, user_key = f"login-ip:{client_ip()}", f"login-fail:{username.lower()}"
    if not limiter.hit(ip_key, 30, 900) or limiter.count(user_key, 900) >= 8:
        return too_many()

    with closing(connect(USERS_DB)) as conn:
        row = conn.execute("SELECT * FROM users WHERE username=? COLLATE NOCASE OR lower(email)=lower(?) "
                           "ORDER BY username=? DESC LIMIT 1", (username, username, username)).fetchone()
        ok = False
        if row and row["password"]:
            stored = row["password"]
            if is_password_hash(stored):
                ok = check_password_hash(stored, password)
            elif secrets.compare_digest(str(stored), password):
                # Old account saved before hashing: upgrade it now.
                ok = True
                conn.execute("UPDATE users SET password=? WHERE id=?", (generate_password_hash(password), row["id"]))
                conn.commit()
        else:
            generate_password_hash(password)  # similar timing whether or not the user exists

    if not ok:
        limiter.hit(user_key, 1000, 900)
        return fail("Invalid username or password.", 401)

    limiter.reset(user_key)
    end_login(session.get("sid"))
    was_admin = {k: session.get(k) for k in ("admin", "admin_at", "admin_username", "admin_sid")}
    session.clear()
    session.update({k: v for k, v in was_admin.items() if v})
    session.permanent = True
    session["username"] = row["username"]
    session["uid"] = row["id"]
    session["sid"] = start_login("user", row["username"])
    log.info("User login: %s", row["username"])
    return jsonify({"success": True, "user": public_user(row)})


@app.route("/logout", methods=["POST"])
def logout():
    scope = request.args.get("scope", "all")
    if scope in ("user", "all"):
        end_login(session.get("sid"))
        for key in ("username", "uid", "sid"):
            session.pop(key, None)
    if scope in ("admin", "all"):
        end_login(session.get("admin_sid"))
        for key in ("admin", "admin_at", "admin_username", "admin_sid"):
            session.pop(key, None)
    return jsonify({"success": True})


@app.route("/me")
@login_required
def me():
    with closing(connect(USERS_DB)) as conn:
        row = conn.execute("SELECT * FROM users WHERE username=?", (current_username(),)).fetchone()
    if not row:
        session.clear()
        return fail("Please log in again.", 401)
    return jsonify({"success": True, "user": public_user(row)})


@app.route("/updateProfile", methods=["POST"])
@login_required
def update_profile():
    data = json_body()
    denied = check_owner(data.get("username") or current_username())
    if denied:
        return denied
    address = clean_text(data.get("address", ""), 500, allow_newlines=True)
    mobile = clean_text(data.get("mobile", ""), 20)
    district = clean_text(data.get("district", ""), 100)
    pic_in = data.get("profilePic", "") or ""
    profile_pic = clean_image_ref(pic_in, max_len=3_000_000)
    if pic_in and not profile_pic:
        return fail("Profile picture must be a PNG, JPG, GIF or WEBP image under 2 MB.")
    if mobile and not PHONE_RE.match(mobile):
        return fail("Please enter a valid mobile number.")

    with closing(connect(USERS_DB)) as conn:
        if "profilePic" not in data:   # keep the current picture when it isn't being changed
            profile_pic = (conn.execute("SELECT profile_pic FROM users WHERE username=?",
                                        (current_username(),)).fetchone() or {"profile_pic": ""})["profile_pic"] or ""
        conn.execute("UPDATE users SET address=?, mobile=?, district=?, profile_pic=? WHERE username=?",
                     (address, mobile, district, profile_pic, current_username()))
        conn.commit()
        row = conn.execute("SELECT * FROM users WHERE username=?", (current_username(),)).fetchone()
    if not row:
        return fail("User not found.", 404)
    return jsonify(public_user(row))


# ==================== CART & WISHLIST ====================

def clean_cart_item(item):
    if not isinstance(item, dict):
        raise BadInput("Invalid cart item.")
    custom = clean_customization(item)
    price = both_sides_price(custom) if custom["design_width"] and custom["design_height"] else 0.0
    return {
        "name": clean_label(item.get("name"), 120),
        "price": price,
        "quantity": to_int(item.get("quantity"), 1, 1, MAX_QTY),
        "image": clean_image_ref(item.get("image")),
        "second_image": clean_image_ref(item.get("second_image")) if custom["second_design_name"] else "",
        **custom,
    }


def clean_wish_item(item):
    if not isinstance(item, dict):
        raise BadInput("Invalid wishlist item.")
    try:
        price = max(0.0, min(float(item.get("price") or 0), 1_000_000))
    except (TypeError, ValueError):
        price = 0.0
    return {"name": clean_label(item.get("name"), 120), "price": price, "image": clean_image_ref(item.get("image"))}


CART_FIELDS = ["placement_position", "design_side", "design_width", "design_height", "custom_requirements",
               "gender", "tshirt_color", "tshirt_size", "tshirt_type",
               "front_width", "front_height", "front_position_x", "front_position_y", "front_rotation",
               "back_width", "back_height", "back_position_x", "back_position_y", "back_rotation",
               "second_design_name", "second_design_width", "second_design_height"]


def write_cart(conn, username, items):
    if not isinstance(items, list) or len(items) > MAX_CART_ITEMS:
        raise BadInput(f"Cart can hold at most {MAX_CART_ITEMS} items.")
    cleaned = [clean_cart_item(i) for i in items]
    conn.execute("DELETE FROM user_cart WHERE username=?", (username,))
    cols = ["username", "design_name", "price", "quantity", "image_url", "second_image"] + CART_FIELDS
    sql = f"INSERT INTO user_cart ({', '.join(cols)}) VALUES ({', '.join('?' * len(cols))})"
    for c in cleaned:
        if not c["name"]:
            continue
        conn.execute(sql, [username, c["name"], c["price"], c["quantity"], c["image"], c["second_image"]] +
                     [c[f] for f in CART_FIELDS])
    return len(cleaned)


def write_wishlist(conn, username, items):
    if not isinstance(items, list) or len(items) > MAX_CART_ITEMS:
        raise BadInput(f"Wishlist can hold at most {MAX_CART_ITEMS} items.")
    cleaned = [clean_wish_item(i) for i in items]
    conn.execute("DELETE FROM user_wishlist WHERE username=?", (username,))
    for c in cleaned:
        if c["name"]:
            conn.execute("INSERT INTO user_wishlist (username, design_name, price, image_url) VALUES (?,?,?,?)",
                         (username, c["name"], c["price"], c["image"]))
    return len(cleaned)


def read_cart(conn, username):
    rows = conn.execute("SELECT * FROM user_cart WHERE username=? ORDER BY id", (username,)).fetchall()
    out = []
    for r in rows:
        item = {"name": r["design_name"], "price": float(r["price"] or 0),
                "quantity": r["quantity"] or 1, "image": r["image_url"] or "", "second_image": r["second_image"] or ""}
        for f in CART_FIELDS:
            item[f] = r[f]
        if item["design_width"] and item["design_height"]:
            item["price"] = both_sides_price(item)   # today's rate, even if it changed since adding
        out.append(item)
    return out


def read_wishlist(conn, username):
    rows = conn.execute("SELECT * FROM user_wishlist WHERE username=? ORDER BY id", (username,)).fetchall()
    return [{"name": r["design_name"], "price": float(r["price"] or 0), "image": r["image_url"] or ""} for r in rows]


@app.route("/syncUserData", methods=["POST"])
@login_required
def sync_user_data():
    data = json_body()
    denied = check_owner(data.get("username") or current_username())
    if denied:
        return denied
    user = current_username()
    result = {"success": True, "message": "User data synced successfully",
              "cart_synced": "skipped", "wishlist_synced": "skipped"}
    with closing(connect(USERS_DB)) as conn:
        if data.get("cart") is not None:
            result["cart_synced"] = write_cart(conn, user, data.get("cart"))
        if data.get("wishlist") is not None:
            result["wishlist_synced"] = write_wishlist(conn, user, data.get("wishlist"))
        conn.commit()
    return jsonify(result)


@app.route("/getUserData/<username>")
@login_required
def get_user_data(username):
    denied = check_owner(username)
    if denied:
        return denied
    with closing(connect(USERS_DB)) as conn:
        return jsonify({"success": True, "cart": read_cart(conn, username),
                        "wishlist": read_wishlist(conn, username)})


@app.route("/saveCart", methods=["POST"])
@login_required
def save_cart():
    data = json_body()
    denied = check_owner(data.get("username") or current_username())
    if denied:
        return denied
    with closing(connect(USERS_DB)) as conn:
        count = write_cart(conn, current_username(), data.get("cart", []))
        conn.commit()
    return jsonify({"success": True, "message": f"Cart saved with {count} items"})


@app.route("/getCart/<username>")
@login_required
def get_cart(username):
    denied = check_owner(username)
    if denied:
        return denied
    with closing(connect(USERS_DB)) as conn:
        return jsonify({"success": True, "cart": read_cart(conn, username)})


@app.route("/clearCart/<username>", methods=["POST"])
@login_required
def clear_cart(username):
    denied = check_owner(username)
    if denied:
        return denied
    with closing(connect(USERS_DB)) as conn:
        conn.execute("DELETE FROM user_cart WHERE username=?", (username,))
        conn.commit()
    return jsonify({"success": True, "message": "Cart cleared"})


@app.route("/removeFromCart", methods=["POST"])
@login_required
def remove_from_cart():
    data = json_body()
    denied = check_owner(data.get("username") or current_username())
    if denied:
        return denied
    items = data.get("items", [])
    if not isinstance(items, list) or len(items) > MAX_CART_ITEMS:
        return fail("Invalid items.")
    user = current_username()
    removed = 0
    with closing(connect(USERS_DB)) as conn:
        for raw in items:
            if not isinstance(raw, dict):
                continue
            name = clean_label(raw.get("name"), 120)
            width = to_int(raw.get("design_width"), 0, 0, MAX_DESIGN_CM)
            height = to_int(raw.get("design_height"), 0, 0, MAX_DESIGN_CM)
            row = conn.execute(
                "SELECT id FROM user_cart WHERE username=? AND design_name=? AND design_width=? AND design_height=? "
                "ORDER BY id LIMIT 1", (user, name, width, height)).fetchone()
            if not row:
                row = conn.execute("SELECT id FROM user_cart WHERE username=? AND design_name=? ORDER BY id LIMIT 1",
                                   (user, name)).fetchone()
            if row:
                conn.execute("DELETE FROM user_cart WHERE id=?", (row["id"],))
                removed += 1
        conn.commit()
    return jsonify({"success": True, "message": f"Removed {removed} items from cart", "removed_count": removed})


@app.route("/saveWishlist", methods=["POST"])
@login_required
def save_wishlist():
    data = json_body()
    denied = check_owner(data.get("username") or current_username())
    if denied:
        return denied
    with closing(connect(USERS_DB)) as conn:
        count = write_wishlist(conn, current_username(), data.get("wishlist", []))
        conn.commit()
    return jsonify({"success": True, "message": f"Wishlist saved with {count} items"})


@app.route("/getWishlist/<username>")
@login_required
def get_wishlist(username):
    denied = check_owner(username)
    if denied:
        return denied
    with closing(connect(USERS_DB)) as conn:
        return jsonify({"success": True, "wishlist": read_wishlist(conn, username)})


# ==================== ORDERS (CASH ON DELIVERY) ====================

ORDER_ITEM_COLUMNS = ["order_id", "username", "design_name", "price", "quantity", "image_url",
                      "order_date", "status", "subtotal", "tax", "total", "payment_method", "payment_status",
                      "shipping_name", "shipping_email", "shipping_phone", "shipping_address",
                      "shipping_district", "shipping_country", "second_image_url", "is_custom"] + CART_FIELDS


def design_data_url(design):
    if design["image_data"] and design["image_type"] in ALLOWED_IMAGE_TYPES:
        return f"data:{design['image_type']};base64,{design['image_data']}"
    return ""


def find_design(conn, name):
    return conn.execute("SELECT id, name, image_data, image_type FROM designs WHERE name=? ORDER BY id LIMIT 1",
                        (name,)).fetchone()


@app.route("/saveOrder", methods=["POST"])
@login_required
def save_order():
    data = json_body()
    denied = check_owner(data.get("username") or current_username())
    if denied:
        return denied
    user = current_username()

    if (limiter.count(f"order:{user}", 600) >= 5 or limiter.count(f"order-day:{user}", 86400) >= 30
            or not limiter.hit(f"order-try:{user}", 40, 600)):
        return too_many("You've placed several orders in a short time. Please wait a little before ordering again.")

    items = data.get("items")
    if not isinstance(items, list) or not items:
        return fail("Your order has no items.")
    if len(items) > 20:
        return fail("Please order at most 20 different items at a time.")

    with closing(connect(USERS_DB)) as conn:
        profile = conn.execute("SELECT * FROM users WHERE username=?", (user,)).fetchone()
    if not profile:
        session.clear()
        return fail("Please log in again.", 401)

    # Delivery details: from the checkout form, falling back to the saved profile.
    ship = data.get("shipping") if isinstance(data.get("shipping"), dict) else {}
    shipping = {
        "shipping_name": clean_label(ship.get("fullName") or f"{profile['fname']} {profile['lname']}", 100),
        "shipping_email": clean_text(ship.get("email") or profile["email"], 254),
        "shipping_phone": clean_text(ship.get("phone") or profile["mobile"], 20),
        "shipping_address": clean_text(ship.get("address") or profile["address"], 500, allow_newlines=True),
        "shipping_district": clean_text(ship.get("district") or profile["district"], 100),
        "shipping_country": clean_text(ship.get("country") or "India", 60),
    }
    if len(shipping["shipping_name"]) < 2:
        return fail("Please enter the name of the person receiving the order.")
    if not PHONE_RE.match(shipping["shipping_phone"]):
        return fail("Please enter a valid phone number for delivery.")
    if len(shipping["shipping_address"]) < 8:
        return fail("Please enter your full delivery address.")
    if len(shipping["shipping_district"]) < 2:
        return fail("Please enter your district.")

    lines = []
    with closing(connect(DESIGNS_DB)) as dconn, closing(connect(ORDERS_DB)) as aconn:
        def print_for(name, image_ref, label):
            """A side's print: the customer's own upload, or a design from the shop."""
            art = ARTWORK_RE.match(str(image_ref or "").strip())
            if art:
                row = aconn.execute("SELECT * FROM artworks WHERE token=? AND username=?",
                                    (art.group(1), user)).fetchone()
                if not row:
                    raise BadInput(f"Your uploaded {label} design has expired. Please upload it again.")
                return (clean_label(name, 120) or "Your design"), f"data:{row['image_type']};base64,{row['image_data']}", True
            design = find_design(dconn, name)
            if not design:
                raise BadInput(f"'{name or 'An item'}' is no longer available. Please remove it from your cart.")
            return design["name"], design_data_url(design), False

        for raw in items:
            if not isinstance(raw, dict):
                return fail("Invalid order item.")
            name = clean_label(raw.get("name"), 120)
            custom = clean_customization(raw)
            if custom["design_width"] < 1 or custom["design_height"] < 1:
                return fail(f"Please choose a design size for '{name}' before ordering.")
            name, image, is_custom = print_for(name, raw.get("image"), "front")
            second_image = ""
            if custom["second_design_name"]:
                if custom["second_design_width"] < 1 or custom["second_design_height"] < 1:
                    return fail("Please choose a size for the second design.")
                custom["second_design_name"], second_image, second_custom = print_for(
                    custom["second_design_name"], raw.get("second_image"), "back")
                is_custom = is_custom or second_custom
            price = both_sides_price(custom)
            lines.append({"design_name": name, "price": price,
                          "quantity": to_int(raw.get("quantity"), 1, 1, MAX_QTY), "image_url": image,
                          "second_image_url": second_image, "is_custom": 1 if is_custom else 0, **custom})

    subtotal = round(sum(l["price"] * l["quantity"] for l in lines), 2)
    tax = round(subtotal * GST_RATE, 2)
    total = round(subtotal + tax, 2)
    if total > MAX_ORDER_TOTAL:
        return fail(f"Cash on Delivery orders are limited to ₹{MAX_ORDER_TOTAL:,.0f}. "
                    "Please split your order or contact us.")

    order_id = "FG" + datetime.now().strftime("%y%m%d") + secrets.token_hex(3).upper()
    order_date = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    sql = (f"INSERT INTO orders ({', '.join(ORDER_ITEM_COLUMNS)}) "
           f"VALUES ({', '.join('?' * len(ORDER_ITEM_COLUMNS))})")
    with closing(connect(ORDERS_DB)) as conn:
        for l in lines:
            row = {**l, **shipping, "order_id": order_id, "username": user, "order_date": order_date,
                   "status": "Ordered", "subtotal": subtotal, "tax": tax, "total": total,
                   "payment_method": PAYMENT_METHOD, "payment_status": "To be collected on delivery"}
            conn.execute(sql, [row[c] for c in ORDER_ITEM_COLUMNS])
        conn.commit()
    limiter.hit(f"order:{user}", 1000, 600)
    limiter.hit(f"order-day:{user}", 1000, 86400)

    log.info("COD order %s placed by %s: %d items, total %.2f", order_id, user, len(lines), total)
    notify_owner(f"New COD order {order_id}\n{shipping['shipping_name']} ({shipping['shipping_phone']})\n"
                 + "\n".join(f"{l['quantity']} x {l['design_name']}" + (f" + {l['second_design_name']} on back"
                              if l['second_design_name'] else "") + f" ({l['tshirt_color']} {l['tshirt_size']})" for l in lines)
                 + f"\n{shipping['shipping_district']}. Collect Rs {total:.0f}")
    return jsonify({"success": True, "message": f"Order saved with {len(lines)} items",
                    "order_id": order_id, "orderId": order_id, "saved_count": len(lines),
                    "subtotal": subtotal, "tax": tax, "total": total, "payment_method": PAYMENT_METHOD})


def order_row_to_item(r):
    item = {"name": r["design_name"], "price": float(r["price"] or 0),
            "quantity": int(r["quantity"] or 1), "image": r["image_url"] or "",
            "second_image": r["second_image_url"] or "", "is_custom": bool(r["is_custom"])}
    for f in CART_FIELDS:
        item[f] = r[f]
    return item


@app.route("/getOrders/<username>")
def get_orders(username):
    if not current_username() and not is_admin_session():
        return fail("Please log in again.", 401)
    denied = check_owner(username)
    if denied:
        return denied
    with closing(connect(ORDERS_DB)) as conn:
        rows = conn.execute("SELECT * FROM orders WHERE username=? ORDER BY order_date DESC, id DESC",
                            (username,)).fetchall()
    grouped = {}
    for r in rows:
        oid = r["order_id"] or f"ORD_ROW_{r['id']}"
        g = grouped.setdefault(oid, {
            "order_id": oid, "date": r["order_date"] or r["created_at"] or "",
            "status": r["status"] or "Ordered", "items": [], "subtotal": 0.0,
            "tax": r["tax"], "total": r["total"],
            "payment_method": r["payment_method"] or PAYMENT_METHOD,
            "payment_status": r["payment_status"] or "",
            "shipping": {"name": r["shipping_name"], "phone": r["shipping_phone"],
                         "address": r["shipping_address"], "district": r["shipping_district"]},
            "courier": r["courier"] or "", "tracking_number": r["tracking_number"] or "",
            "status_updated_at": r["status_updated_at"] or "",
        })
        item = order_row_to_item(r)
        g["items"].append(item)
        g["subtotal"] += item["price"] * item["quantity"]
    out = []
    for g in grouped.values():
        g["subtotal"] = round(g["subtotal"], 2)
        if g["tax"] is None:
            g["tax"] = round(g["subtotal"] * GST_RATE, 2)
        if g["total"] is None:
            g["total"] = round(g["subtotal"] + g["tax"], 2)
        out.append(g)
    out.sort(key=lambda o: o.get("date") or "", reverse=True)
    return jsonify({"success": True, "orders": out})


# ==================== DESIGNS (PUBLIC) ====================

@app.route("/getDesigns")
def get_designs():
    with closing(connect(DESIGNS_DB)) as conn:
        rows = conn.execute("SELECT id, name, tags, description, image_data, image_type, category "
                            "FROM designs ORDER BY created_at DESC, id DESC").fetchall()
    summary = review_summary()
    return jsonify({"success": True, "designs": [{
        "id": r["id"], "name": r["name"], "tags": r["tags"] or "", "description": r["description"] or "",
        "category": r["category"] or "", "image_url": design_image_url(r) if r["image_data"] else "",
        "rating": summary.get(r["name"], {}).get("avg", 0), "review_count": summary.get(r["name"], {}).get("count", 0),
    } for r in rows]})


def design_image_url(row):
    digest = hashlib.md5((row["image_data"] or "").encode()).hexdigest()[:10]
    return f"/designImage/{row['id']}?v={digest}"


@app.route("/designImage/<int:design_id>")
def design_image(design_id):
    """Each design image as a real, cacheable picture (much lighter than text-encoded images)."""
    with closing(connect(DESIGNS_DB)) as conn:
        r = conn.execute("SELECT image_data, image_type FROM designs WHERE id=?", (design_id,)).fetchone()
    if not r or not r["image_data"] or r["image_type"] not in ALLOWED_IMAGE_TYPES:
        abort(404)
    try:
        raw = base64.b64decode(r["image_data"])
    except Exception:
        abort(404)
    resp = Response(raw, mimetype=r["image_type"].replace("image/jpg", "image/jpeg"))
    resp.set_etag(hashlib.md5(raw).hexdigest())
    resp.headers["Cache-Control"] = "public, max-age=604800" if request.args.get("v") else "public, max-age=300"
    return resp.make_conditional(request)


@app.route("/getBestSellers")
def get_best_sellers():
    """Designs ordered by how many have been ordered (not cancelled), then rating, then newest."""
    with closing(connect(ORDERS_DB)) as conn:
        sold = {r["design_name"]: r["qty"] for r in conn.execute(
            "SELECT design_name, SUM(quantity) AS qty FROM orders WHERE status!='Cancelled' GROUP BY design_name")}
    summary = review_summary()
    with closing(connect(DESIGNS_DB)) as conn:
        rows = conn.execute("SELECT id, name, category, image_data, image_type FROM designs "
                            "WHERE image_data IS NOT NULL ORDER BY created_at DESC, id DESC").fetchall()
    ranked = sorted(rows, key=lambda r: (-(sold.get(r["name"]) or 0),
                                         -summary.get(r["name"], {}).get("avg", 0)))
    return jsonify({"success": True, "designs": [{
        "id": r["id"], "name": r["name"], "category": r["category"] or "",
        "image_url": design_image_url(r), "sold": sold.get(r["name"]) or 0,
        "rating": summary.get(r["name"], {}).get("avg", 0)} for r in ranked[:12]]})


@app.route("/getDesign/<int:design_id>")
def get_design(design_id):
    with closing(connect(DESIGNS_DB)) as conn:
        r = conn.execute("SELECT id, name, description, image_data, image_type, category FROM designs WHERE id=?",
                         (design_id,)).fetchone()
    if not r:
        return fail("Design not found.", 404)
    return jsonify({"success": True, "design": {
        "id": r["id"], "name": r["name"], "description": r["description"] or "", "category": r["category"] or "",
        "image_url": design_image_url(r) if r["image_data"] else ""}})


@app.route("/admin/designs/<int:design_id>/previews", methods=["GET"])
@admin_required
def get_design_previews(design_id):
    with closing(connect(DESIGNS_DB)) as conn:
        rows = conn.execute("SELECT id, preview_data, preview_type, sort_order FROM design_previews "
                            "WHERE design_id=? ORDER BY sort_order", (design_id,)).fetchall()
    return jsonify({"success": True, "previews": [dict(r) for r in rows]})


# ==================== WHATSAPP ALERTS (CallMeBot) ====================

def notify_owner(text):
    """Send a WhatsApp message to the shop owner in the background. Never blocks or breaks an order."""
    phone, apikey = os.environ.get("CALLMEBOT_PHONE"), os.environ.get("CALLMEBOT_APIKEY")
    if not phone or not apikey:
        return

    def send():
        url = "https://api.callmebot.com/whatsapp.php?" + urllib.parse.urlencode(
            {"phone": phone, "text": text[:900], "apikey": apikey})
        try:
            with urllib.request.urlopen(url, timeout=15) as resp:
                resp.read(200)
        except Exception as exc:  # network trouble must not affect the customer
            log.warning("WhatsApp alert failed: %s", exc)

    threading.Thread(target=send, daemon=True).start()


# ==================== CUSTOM DESIGN REQUESTS ====================

CUSTOM_STATUSES = ["Received", "Approved", "Printing", "Shipped", "Delivered", "Rejected"]


@app.route("/uploadArtwork", methods=["POST"])
@login_required
def upload_artwork():
    """Keep a customer's own design so it can go in the cart like any other T-shirt."""
    user = current_username()
    if not limiter.hit(f"artwork:{user}", 40, 3600):
        return too_many("You've uploaded a lot of designs in the last hour. Please wait a little.")
    data = json_body()
    image, image_type = clean_base64_image(data.get("image"), None, max_len=8_000_000)
    if not image:
        return fail("Please choose a PNG, JPG or WEBP image.")
    token = secrets.token_urlsafe(24)
    with closing(connect(ORDERS_DB)) as conn:
        conn.execute("INSERT INTO artworks (token, username, image_type, image_data, name, created_at) "
                     "VALUES (?,?,?,?,?,?)", (token, user, image_type, image, clean_label(data.get("name"), 80), time.time()))
        conn.commit()
    return jsonify({"success": True, "url": f"/artwork/{token}"})


def send_image_bytes(data_url_or_b64, image_type=None, filename=None, cache="private, max-age=86400"):
    match = DATA_IMAGE_RE.match(data_url_or_b64 or "")
    if match:
        image_type, data_url_or_b64 = "image/" + match.group(1), match.group(2)
    if not data_url_or_b64 or image_type not in ALLOWED_IMAGE_TYPES:
        abort(404)
    try:
        raw = base64.b64decode(data_url_or_b64)
    except Exception:
        abort(404)
    resp = Response(raw, mimetype=image_type.replace("image/jpg", "image/jpeg"))
    resp.headers["Cache-Control"] = cache
    resp.headers["X-Content-Type-Options"] = "nosniff"
    if filename:
        ext = {"image/jpeg": "jpg", "image/jpg": "jpg"}.get(image_type, image_type.split("/")[1])
        resp.headers["Content-Disposition"] = f'attachment; filename="{filename}.{ext}"'
    return resp


@app.route("/artwork/<token>")
def artwork(token):
    user, admin = current_username(), is_admin_session()
    if not user and not admin:
        abort(404)
    with closing(connect(ORDERS_DB)) as conn:
        row = conn.execute("SELECT * FROM artworks WHERE token=?", (token,)).fetchone()
    if not row or (row["username"] != user and not admin):
        abort(404)
    return send_image_bytes(row["image_data"], row["image_type"])


@app.route("/admin/print-file/<int:row_id>/<side>")
@admin_required
def admin_print_file(row_id, side):
    """Download an order's print file at full quality, ready for printing."""
    if side not in ("front", "back"):
        abort(404)
    with closing(connect(ORDERS_DB)) as conn:
        r = conn.execute("SELECT order_id, design_side, image_url, second_image_url FROM orders WHERE id=?",
                         (row_id,)).fetchone()
    if not r:
        abort(404)
    main_side = (r["design_side"] or "front").lower()
    data = r["image_url"] if side == main_side else r["second_image_url"]
    if data and LOCAL_IMAGE_RE.match(data):
        with closing(connect(DESIGNS_DB)) as dconn:
            d = dconn.execute("SELECT image_data, image_type FROM designs WHERE id=?",
                              (int(data.split("/")[2].split("?")[0]),)).fetchone()
        data = design_data_url(d) if d else ""
    return send_image_bytes(data, filename=f"{r['order_id']}-{side}", cache="private, no-store")


@app.route("/admin/custom-orders")
@admin_required
def admin_custom_orders():
    """Orders where the customer printed their own upload (newest first)."""
    with closing(connect(ORDERS_DB)) as conn:
        rows = conn.execute("SELECT * FROM orders WHERE is_custom=1 ORDER BY id DESC LIMIT 300").fetchall()
    out = []
    for r in rows:
        item = {k: r[k] for k in r.keys() if k not in ("image_url", "second_image_url")}
        item["has_second"] = bool(r["second_image_url"])
        item["image_url"] = f"/admin/print-file/{r['id']}/{(r['design_side'] or 'front').lower()}"
        other = "back" if (r["design_side"] or "front").lower() == "front" else "front"
        item["second_image_url"] = f"/admin/print-file/{r['id']}/{other}" if r["second_image_url"] else ""
        out.append(item)
    return jsonify({"success": True, "orders": out, "statuses": ORDER_STATUSES})


SHARE_TOKEN_RE = re.compile(r"^[A-Za-z0-9_-]{16,40}$")
HEX_COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")
TEXT_STYLES = {"straight", "arcUp", "arcDown", "circle", "badge"}
TEXT_FONTS = {"inter", "anton", "archivo", "montserrat", "bitter", "crimson", "lora", "comic"}


def _num(value, lo, hi, default):
    try:
        v = float(value)
    except (TypeError, ValueError):
        return default
    return max(lo, min(hi, v)) if v == v else default


def clean_shared_layer(raw, image_count):
    """Keep only known fields with safe values from a shared design layer."""
    if not isinstance(raw, dict):
        return None
    kind = raw.get("kind")
    layer = {"kind": kind, "cx": _num(raw.get("cx"), 0, 100, 50), "cy": _num(raw.get("cy"), 0, 100, 40),
             "wcm": _num(raw.get("wcm"), 1, MAX_DESIGN_CM, 10), "rot": int(_num(raw.get("rot"), -180, 180, 0))}
    if kind == "text":
        t = raw.get("text") if isinstance(raw.get("text"), dict) else {}
        color = str(t.get("color") or "")
        outline_color = str(t.get("outlineColor") or "")
        layer["text"] = {
            "text": clean_text(t.get("text"), 40) or "TEXT", "center": clean_text(t.get("center"), 8),
            "style": t.get("style") if t.get("style") in TEXT_STYLES else "straight",
            "font": t.get("font") if t.get("font") in TEXT_FONTS else "inter",
            "color": color if HEX_COLOR_RE.match(color) else "#ffffff",
            "outlineColor": outline_color if HEX_COLOR_RE.match(outline_color) else "#1c1730",
            "outline": int(_num(t.get("outline"), 0, 2, 0)), "shadow": bool(t.get("shadow")), "ring": bool(t.get("ring")),
            "spacing": _num(t.get("spacing"), -5, 40, 4), "bend": _num(t.get("bend"), 10, 100, 50)}
    elif kind == "catalog":
        src = str(raw.get("src") or "")
        if not LOCAL_IMAGE_RE.match(src):
            return None
        layer.update({"id": to_int(raw.get("id"), 0, 0), "name": clean_label(raw.get("name"), 120), "src": src})
    elif kind == "upload":
        idx = to_int(raw.get("img"), -1)
        if not (0 <= idx < image_count):
            return None
        layer.update({"name": clean_label(raw.get("name"), 60) or "Image", "img": idx})
    else:
        return None
    return layer


@app.route("/shareDesign", methods=["POST"])
@login_required
def share_design():
    user = current_username()
    if not limiter.hit(f"share:{user}", 20, 3600):
        return too_many("You've shared a lot of designs in the last hour. Please wait a little.")
    data = json_body()
    raw_state = data.get("state") if isinstance(data.get("state"), dict) else {}
    images = data.get("images") if isinstance(data.get("images"), list) else []
    if len(images) > 6:
        return fail("A shared design can include at most 6 uploaded images.")
    cleaned_images = [clean_base64_image(img, None, max_len=5_000_000) for img in images]
    if any(not img for img, _ in cleaned_images):
        return fail("One of the images could not be read.")
    state = {"color": raw_state.get("color") if raw_state.get("color") in COLORS else "black",
             "type": raw_state.get("type") if raw_state.get("type") in TSHIRT_TYPES else "round-neck"}
    for side in ("front", "back"):
        layers = raw_state.get(side) if isinstance(raw_state.get(side), list) else []
        state[side] = [x for x in (clean_shared_layer(r, len(images)) for r in layers[:6]) if x]
    if not state["front"] and not state["back"]:
        return fail("Add a design or text before sharing.")
    token = secrets.token_urlsafe(18)
    with closing(connect(ORDERS_DB)) as conn:
        conn.execute("INSERT INTO shares (token, username, state_json, created_at) VALUES (?,?,?,?)",
                     (token, user, json.dumps(state), time.time()))
        for i, (img, img_type) in enumerate(cleaned_images):
            conn.execute("INSERT INTO share_images (token, idx, image_type, image_data) VALUES (?,?,?,?)", (token, i, img_type, img))
        conn.commit()
    return jsonify({"success": True, "token": token})


@app.route("/getShare/<token>")
def get_share(token):
    if not SHARE_TOKEN_RE.match(token):
        return fail("Design not found.", 404)
    with closing(connect(ORDERS_DB)) as conn:
        row = conn.execute("SELECT state_json FROM shares WHERE token=?", (token,)).fetchone()
    if not row:
        return fail("Design not found.", 404)
    state = json.loads(row["state_json"])
    for side in ("front", "back"):
        for layer in state.get(side, []):
            if layer.get("kind") == "upload":
                layer["src"] = f"/shareImage/{token}/{int(layer.pop('img'))}"
    return jsonify({"success": True, "state": state})


@app.route("/shareImage/<token>/<int:idx>")
def share_image(token, idx):
    if not SHARE_TOKEN_RE.match(token):
        abort(404)
    with closing(connect(ORDERS_DB)) as conn:
        row = conn.execute("SELECT image_type, image_data FROM share_images WHERE token=? AND idx=?", (token, idx)).fetchone()
    if not row:
        abort(404)
    return send_image_bytes(row["image_data"], row["image_type"], cache="public, max-age=86400")


@app.route("/customRequest", methods=["POST"])
@login_required
def create_custom_request():
    data = json_body()
    user = current_username()
    if not limiter.hit(f"custom:{user}", 5, 3600):
        return too_many("You've sent several custom designs in the last hour. Please wait a little.")
    image = clean_image_ref(data.get("image"), max_len=8_000_000)
    if not image.startswith("data:image/"):
        return fail("Please upload your design as a PNG, JPG or WEBP image (max about 5 MB).")
    custom = clean_customization(data)
    if custom["design_width"] < 1 or custom["design_height"] < 1:
        return fail("Please place your design on the T-shirt first.")
    qty = to_int(data.get("quantity"), 1, 1, MAX_QTY)
    with closing(connect(USERS_DB)) as conn:
        profile = conn.execute("SELECT * FROM users WHERE username=?", (user,)).fetchone()
    phone = clean_text(data.get("phone") or profile["mobile"], 20)
    address = clean_text(data.get("address") or profile["address"], 500, allow_newlines=True)
    district = clean_text(data.get("district") or profile["district"], 100)
    if not PHONE_RE.match(phone or ""):
        return fail("Please add a valid mobile number in your profile so we can call you about this design.")
    if len(address) < 8:
        return fail("Please add your delivery address in your profile first.")
    second_image = ""
    if custom["second_design_name"]:
        second_image = clean_image_ref(data.get("second_image"), max_len=8_000_000)
        if not second_image.startswith("data:image/") or custom["second_design_width"] < 1 or custom["second_design_height"] < 1:
            return fail("The design for the other side could not be read. Please add it again.")
    estimate = both_sides_price(custom) * qty
    request_id = "FGC" + datetime.now().strftime("%y%m%d") + secrets.token_hex(2).upper()
    now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    row = {"request_id": request_id, "username": user, "image_data": image,
           "image_name": clean_text(data.get("image_name"), 120), "quantity": qty,
           "notes": clean_text(data.get("notes"), 800, allow_newlines=True),
           "estimated_price": round(estimate * (1 + GST_RATE), 2), "status": "Received",
           "created_at": now, "updated_at": now,
           "shipping_name": clean_label(f"{profile['fname']} {profile['lname']}", 100), "shipping_phone": phone,
           "shipping_address": address, "shipping_district": district, "second_image_data": second_image, **custom}
    cols = list(row.keys())
    with closing(connect(ORDERS_DB)) as conn:
        conn.execute(f"INSERT INTO custom_requests ({', '.join(cols)}) VALUES ({', '.join('?' * len(cols))})",
                     [row[c] for c in cols])
        conn.commit()
    notify_owner(f"New CUSTOM design request {request_id}\n{row['shipping_name']} ({phone})\n"
                 f"{qty} x {custom['tshirt_color']} {custom['tshirt_size']} {custom['tshirt_type']}, "
                 f"{custom['design_width']}x{custom['design_height']} cm on {custom['design_side']}"
                 + (f" + {custom['second_design_width']}x{custom['second_design_height']} cm on the other side"
                    if custom['second_design_name'] else "") + "\n"
                 f"{district}. Estimate Rs {row['estimated_price']:.0f}")
    log.info("Custom request %s from %s", request_id, user)
    return jsonify({"success": True, "request_id": request_id, "estimated_price": row["estimated_price"]})


def custom_row(r, with_image=True):
    out = {k: r[k] for k in r.keys() if k not in ("image_data", "second_image_data")}
    if with_image:
        out["image"] = r["image_data"]
        out["second_image"] = r["second_image_data"] or ""
    return out


@app.route("/getCustomRequests/<username>")
@login_required
def get_custom_requests(username):
    denied = check_owner(username)
    if denied:
        return denied
    with closing(connect(ORDERS_DB)) as conn:
        rows = conn.execute("SELECT * FROM custom_requests WHERE username=? ORDER BY id DESC", (username,)).fetchall()
    return jsonify({"success": True, "requests": [custom_row(r) for r in rows]})


@app.route("/admin/custom-requests")
@admin_required
def admin_custom_requests():
    with closing(connect(ORDERS_DB)) as conn:
        rows = conn.execute("SELECT * FROM custom_requests ORDER BY id DESC").fetchall()
    return jsonify({"success": True, "requests": [custom_row(r) for r in rows], "statuses": CUSTOM_STATUSES})


@app.route("/admin/custom-requests/<int:req_id>", methods=["PUT"])
@admin_required
def update_custom_request(req_id):
    data = json_body()
    sets, values = ["updated_at=?"], [datetime.now().strftime("%Y-%m-%d %H:%M:%S")]
    if "status" in data:
        if data["status"] not in CUSTOM_STATUSES:
            return fail("Invalid status.")
        sets.append("status=?")
        values.append(data["status"])
    if "quoted_price" in data:
        try:
            price = round(float(data["quoted_price"]), 2) if str(data["quoted_price"]).strip() != "" else None
        except (TypeError, ValueError):
            return fail("Price must be a number.")
        if price is not None and not (0 <= price <= MAX_ORDER_TOTAL):
            return fail("Price is out of range.")
        sets.append("quoted_price=?")
        values.append(price)
    if "admin_note" in data:
        sets.append("admin_note=?")
        values.append(clean_text(data["admin_note"], 500, allow_newlines=True))
    with closing(connect(ORDERS_DB)) as conn:
        cur = conn.execute(f"UPDATE custom_requests SET {', '.join(sets)} WHERE id=?", values + [req_id])
        conn.commit()
    if cur.rowcount == 0:
        return fail("Request not found.", 404)
    return jsonify({"success": True})


@app.route("/admin/custom-requests/<int:req_id>", methods=["DELETE"])
@admin_required
def delete_custom_request(req_id):
    with closing(connect(ORDERS_DB)) as conn:
        cur = conn.execute("DELETE FROM custom_requests WHERE id=?", (req_id,))
        conn.commit()
    if cur.rowcount == 0:
        return fail("Request not found.", 404)
    return jsonify({"success": True})


# ==================== REVIEWS ====================

def review_summary():
    with closing(connect(ORDERS_DB)) as conn:
        rows = conn.execute("SELECT design_name, AVG(rating) AS a, COUNT(*) AS c FROM reviews GROUP BY design_name").fetchall()
    return {r["design_name"]: {"avg": round(r["a"], 1), "count": r["c"]} for r in rows}


@app.route("/getReviews")
def get_reviews():
    design = clean_label(request.args.get("design", ""), 120)
    with closing(connect(ORDERS_DB)) as conn:
        rows = conn.execute("SELECT id, username, rating, comment, photo, created_at FROM reviews "
                            "WHERE design_name=? ORDER BY id DESC LIMIT 50", (design,)).fetchall()
    reviews = [{"id": r["id"], "name": r["username"][:1].upper() + r["username"][1:3] + "***",
                "rating": r["rating"], "comment": r["comment"], "photo": r["photo"], "date": (r["created_at"] or "")[:10]}
               for r in rows]
    avg = round(sum(r["rating"] for r in reviews) / len(reviews), 1) if reviews else 0
    return jsonify({"success": True, "reviews": reviews, "average": avg, "count": len(reviews)})


@app.route("/addReview", methods=["POST"])
@login_required
def add_review():
    data = json_body()
    user = current_username()
    if not limiter.hit(f"review:{user}", 10, 3600):
        return too_many()
    design = clean_label(data.get("design_name"), 120)
    rating = to_int(data.get("rating"), 0)
    if rating < 1 or rating > 5:
        return fail("Please choose 1 to 5 stars.")
    photo_in = data.get("photo") or ""
    photo = clean_image_ref(photo_in, max_len=3_000_000)
    if photo_in and not photo.startswith("data:image/"):
        return fail("Photo must be a PNG, JPG or WEBP image under 2 MB.")
    with closing(connect(ORDERS_DB)) as conn:
        bought = conn.execute("SELECT 1 FROM orders WHERE username=? AND design_name=? AND status='Completed' LIMIT 1",
                              (user, design)).fetchone()
        if not bought:
            return fail("You can review a design after your order of it has been delivered.", 403)
        conn.execute("INSERT INTO reviews (username, design_name, rating, comment, photo, created_at) VALUES (?,?,?,?,?,?) "
                     "ON CONFLICT(username, design_name) DO UPDATE SET rating=excluded.rating, comment=excluded.comment, "
                     "photo=excluded.photo, created_at=excluded.created_at",
                     (user, design, rating, clean_text(data.get("comment"), 600, allow_newlines=True), photo,
                      datetime.now().strftime("%Y-%m-%d %H:%M:%S")))
        conn.commit()
    return jsonify({"success": True, "message": "Thanks for your review!"})


@app.route("/myReviews")
@login_required
def my_reviews():
    with closing(connect(ORDERS_DB)) as conn:
        rows = conn.execute("SELECT design_name, rating FROM reviews WHERE username=?", (current_username(),)).fetchall()
    return jsonify({"success": True, "reviews": {r["design_name"]: r["rating"] for r in rows}})


@app.route("/admin/reviews")
@admin_required
def admin_reviews():
    with closing(connect(ORDERS_DB)) as conn:
        rows = conn.execute("SELECT * FROM reviews ORDER BY id DESC").fetchall()
    return jsonify({"success": True, "reviews": [dict(r) for r in rows]})


@app.route("/admin/reviews/<int:review_id>", methods=["DELETE"])
@admin_required
def delete_review(review_id):
    with closing(connect(ORDERS_DB)) as conn:
        cur = conn.execute("DELETE FROM reviews WHERE id=?", (review_id,))
        conn.commit()
    if cur.rowcount == 0:
        return fail("Review not found.", 404)
    return jsonify({"success": True})


# ==================== HOMEPAGE SETTINGS ====================

SITE_SETTING_DEFAULTS = {
    "hero_badge": "Printed in Tirupur",
    "hero_title": "Wear your own design",
    "hero_subtitle": "Front and back prints. Pay cash on delivery.",
    "price_per_sq_cm": "10",
    "delivery_min_days": "4",
    "delivery_max_days": "7",
}
SITE_SETTING_LIMITS = {"hero_badge": 60, "hero_title": 70, "hero_subtitle": 220}
# Number settings: (lowest, highest, decimals allowed)
SITE_NUMBER_SETTINGS = {"price_per_sq_cm": (0.5, 1000, True), "delivery_min_days": (1, 60, False), "delivery_max_days": (1, 90, False)}


def read_site_settings():
    with closing(connect(ADMIN_DB)) as conn:
        rows = conn.execute("SELECT setting_key, setting_value FROM site_settings").fetchall()
    settings = dict(SITE_SETTING_DEFAULTS)
    settings.update({r["setting_key"]: r["setting_value"] for r in rows if r["setting_key"] in SITE_SETTING_DEFAULTS})
    return settings


@app.route("/getSiteSettings")
def get_site_settings():
    return jsonify({"success": True, "settings": read_site_settings()})


@app.route("/admin/settings", methods=["POST"])
@admin_required
def update_site_settings():
    data = json_body()
    numbers = {}
    for key, (lo, hi, decimals) in SITE_NUMBER_SETTINGS.items():
        if key in data and str(data.get(key)).strip() != "":
            try:
                value = float(data.get(key))
            except (TypeError, ValueError):
                return fail("Please enter a number.")
            if not (lo <= value <= hi) or (not decimals and value != int(value)):
                return fail(f"{key.replace('_', ' ').capitalize()} must be between {lo:g} and {hi:g}.")
            numbers[key] = f"{value:g}"
    lo_days = float(numbers.get("delivery_min_days", read_site_settings()["delivery_min_days"]))
    hi_days = float(numbers.get("delivery_max_days", read_site_settings()["delivery_max_days"]))
    if lo_days > hi_days:
        return fail("Fastest delivery can't be more days than slowest delivery.")
    with closing(connect(ADMIN_DB)) as conn:
        for key, value in numbers.items():
            conn.execute("INSERT INTO site_settings (setting_key, setting_value) VALUES (?, ?) "
                         "ON CONFLICT(setting_key) DO UPDATE SET setting_value=excluded.setting_value", (key, value))
            if key == "price_per_sq_cm":
                log.info("Print rate changed to Rs %s per sq cm", value)
        for key, limit in SITE_SETTING_LIMITS.items():
            if key in data:
                value = clean_text(data.get(key), limit)
                if not value:
                    conn.execute("DELETE FROM site_settings WHERE setting_key=?", (key,))  # back to default
                else:
                    conn.execute("INSERT INTO site_settings (setting_key, setting_value) VALUES (?, ?) "
                                 "ON CONFLICT(setting_key) DO UPDATE SET setting_value=excluded.setting_value",
                                 (key, value))
        conn.commit()
    _rate_cache["at"] = 0
    return jsonify({"success": True, "settings": read_site_settings()})


# ==================== ADMIN ====================

@app.route("/admin/login", methods=["POST"])
def admin_login():
    data = json_body()
    username = str(data.get("username") or "").strip()[:60]
    password = data.get("password") or ""
    if not isinstance(password, str) or len(password) > 128:
        return fail("Password must be at most 128 characters.")
    if not username or not password or not isinstance(password, str):
        return fail("Username and password are required.")
    if not limiter.hit(f"admin-ip:{client_ip()}", 10, 900) or limiter.count("admin-fail", 900) >= 20:
        return too_many()

    with closing(connect(ADMIN_DB)) as conn:
        row = conn.execute("SELECT * FROM admin_users WHERE username=?", (username,)).fetchone()
    ok = bool(row and is_password_hash(row["password"]) and check_password_hash(row["password"], password))
    if not row:
        generate_password_hash(password)
    if not ok:
        limiter.hit("admin-fail", 10_000, 900)
        log.warning("Failed admin login for '%s' from %s", username, client_ip())
        return fail("Invalid admin credentials.", 401)

    end_login(session.get("sid"))
    end_login(session.get("admin_sid"))
    session.clear()  # admin and customer sessions are kept apart
    session.permanent = True
    session["admin"] = True
    session["admin_at"] = time.time()
    session["admin_username"] = row["username"]
    session["admin_sid"] = start_login("admin", row["username"])
    log.info("Admin login: %s from %s", row["username"], client_ip())
    return jsonify({"success": True, "user": {
        "id": row["id"], "username": row["username"], "full_name": row["full_name"] or "Admin",
        "email": row["email"] or "", "role": row["role"] or "admin", "is_admin": True}})


@app.route("/admin/save-design", methods=["POST"])
@admin_required
def save_design():
    data = json_body()
    design_id = data.get("id")
    name = clean_label(data.get("name"), 120)
    description = clean_text(data.get("description"), 1000, allow_newlines=True)
    tags = clean_text(data.get("tags", ""), 300)
    category = clean_label(data.get("category", ""), 40)
    if not name or not description:
        return fail("Name and description are required.")
    images = data.get("images") or []
    image_data = image_type = None
    if isinstance(images, list) and images and isinstance(images[0], dict):
        image_data, image_type = clean_base64_image(images[0].get("image_data"), images[0].get("image_type"))

    with closing(connect(DESIGNS_DB)) as conn:
        if design_id:
            design_id = to_int(design_id, 0)
            if not conn.execute("SELECT 1 FROM designs WHERE id=?", (design_id,)).fetchone():
                return fail("Design not found.", 404)
            if image_data:
                conn.execute("UPDATE designs SET name=?, tags=?, description=?, category=?, image_data=?, image_type=? "
                             "WHERE id=?", (name, tags, description, category, image_data, image_type, design_id))
            else:
                conn.execute("UPDATE designs SET name=?, tags=?, description=?, category=? WHERE id=?",
                             (name, tags, description, category, design_id))
            if data.get("delete_all_previews"):
                conn.execute("DELETE FROM design_previews WHERE design_id=?", (design_id,))
            message = "Design updated successfully"
        else:
            cur = conn.execute("INSERT INTO designs (name, price, width, height, tags, description, category, image_data, "
                               "image_type) VALUES (?,?,?,?,?,?,?,?,?)",
                               (name, 0, 0, 0, tags, description, category, image_data, image_type))
            design_id = cur.lastrowid
            message = "Design saved successfully"
        conn.commit()
    return jsonify({"success": True, "message": message, "design_id": design_id})


@app.route("/admin/designs", methods=["GET"])
@admin_required
def admin_designs():
    with closing(connect(DESIGNS_DB)) as conn:
        rows = conn.execute("""SELECT d.id, d.name, d.tags, d.description, d.image_data, d.image_type, d.category,
                                      COUNT(dp.id) AS preview_count
                               FROM designs d LEFT JOIN design_previews dp ON d.id = dp.design_id
                               GROUP BY d.id ORDER BY d.created_at DESC, d.id DESC""").fetchall()
    return jsonify({"success": True, "designs": [{
        "id": r["id"], "name": r["name"], "tags": r["tags"] or "", "description": r["description"] or "",
        "category": r["category"] or "",
        "images": [{"data": r["image_data"], "type": r["image_type"] or "image/jpeg", "is_primary": True}]
        if r["image_data"] else [],
        "preview_count": r["preview_count"]} for r in rows]})


@app.route("/admin/designs/<int:design_id>", methods=["DELETE"])
@admin_required
def delete_design(design_id):
    with closing(connect(DESIGNS_DB)) as conn:
        cur = conn.execute("DELETE FROM designs WHERE id=?", (design_id,))
        conn.execute("DELETE FROM design_previews WHERE design_id=?", (design_id,))
        conn.commit()
    if cur.rowcount == 0:
        return fail("Design not found.", 404)
    return jsonify({"success": True, "message": "Design deleted successfully"})


@app.route("/admin/designs/<int:design_id>/previews", methods=["POST"])
@admin_required
def add_design_preview(design_id):
    data = json_body()
    preview_data, preview_type = clean_base64_image(data.get("preview_data"), data.get("preview_type", "image/jpeg"))
    if not preview_data:
        return fail("Preview image data is required.")
    with closing(connect(DESIGNS_DB)) as conn:
        if not conn.execute("SELECT 1 FROM designs WHERE id=?", (design_id,)).fetchone():
            return fail("Design not found.", 404)
        count = conn.execute("SELECT COUNT(*) FROM design_previews WHERE design_id=?", (design_id,)).fetchone()[0]
        if count >= 20:
            return fail("A design can have at most 20 preview images.")
        max_order = conn.execute("SELECT MAX(sort_order) FROM design_previews WHERE design_id=?",
                                 (design_id,)).fetchone()[0]
        cur = conn.execute("INSERT INTO design_previews (design_id, preview_data, preview_type, sort_order) "
                           "VALUES (?,?,?,?)", (design_id, preview_data, preview_type,
                                                (max_order if max_order is not None else -1) + 1))
        conn.commit()
    return jsonify({"success": True, "preview_id": cur.lastrowid, "message": "Preview image added successfully"})


@app.route("/admin/designs/<int:design_id>/previews/<int:preview_id>", methods=["DELETE"])
@admin_required
def delete_design_preview(design_id, preview_id):
    with closing(connect(DESIGNS_DB)) as conn:
        cur = conn.execute("DELETE FROM design_previews WHERE id=? AND design_id=?", (preview_id, design_id))
        conn.commit()
    if cur.rowcount == 0:
        return fail("Preview image not found.", 404)
    return jsonify({"success": True, "message": "Preview image deleted successfully"})


@app.route("/admin/users")
@admin_required
def admin_users():
    with closing(connect(USERS_DB)) as conn:
        rows = conn.execute("SELECT * FROM users ORDER BY created_at DESC").fetchall()
    users = []
    for r in rows:
        u = public_user(r)
        u["created_at"] = r["created_at"] or ""
        users.append(u)  # passwords are never sent anywhere
    return jsonify({"success": True, "users": users})


@app.route("/admin/orders")
@admin_required
def admin_orders():
    with closing(connect(ORDERS_DB)) as conn:
        rows = conn.execute("SELECT * FROM orders ORDER BY order_date DESC, id DESC").fetchall()
    orders = []
    for r in rows:
        o = {k: r[k] for k in r.keys()}
        o["price"] = float(r["price"] or 0)
        o["quantity"] = r["quantity"] or 1
        o["image_url"] = r["image_url"] or ""
        o["status"] = r["status"] or "Ordered"
        o["payment_method"] = r["payment_method"] or PAYMENT_METHOD
        orders.append(o)
    return jsonify({"success": True, "orders": orders})


@app.route("/admin/orders/<int:row_id>", methods=["PUT"])
@admin_required
def update_order_status(row_id):
    """Update status and/or courier tracking. Applies to every item of the same order."""
    data = json_body()
    with closing(connect(ORDERS_DB)) as conn:
        row = conn.execute("SELECT id, order_id, status FROM orders WHERE id=?", (row_id,)).fetchone()
        if not row:
            return fail("Order not found.", 404)
        where, key = ("order_id=?", row["order_id"]) if row["order_id"] else ("id=?", row_id)
        sets, values = [], []
        if "status" in data:
            status = str(data.get("status") or "")
            if status not in ORDER_STATUSES:
                return fail("Invalid status.")
            sets += ["status=?", "status_updated_at=?"]
            values += [status, datetime.now().strftime("%Y-%m-%d %H:%M:%S")]
            payment_status = {"Completed": "Collected", "Cancelled": "Not collected"}.get(status)
            if payment_status:
                sets.append("payment_status=?")
                values.append(payment_status)
        if "courier" in data:
            sets.append("courier=?")
            values.append(clean_text(data.get("courier"), 60))
        if "tracking_number" in data:
            sets.append("tracking_number=?")
            values.append(clean_text(data.get("tracking_number"), 60))
        if not sets:
            return fail("Nothing to update.")
        conn.execute(f"UPDATE orders SET {', '.join(sets)} WHERE {where}", values + [key])
        conn.commit()
    log.info("Admin %s updated order %s: %s", session.get("admin_username"), row["order_id"] or row_id,
             {k: data.get(k) for k in ("status", "courier", "tracking_number") if k in data})
    return jsonify({"success": True, "message": "Order updated"})


@app.route("/admin/orders/<int:row_id>", methods=["DELETE"])
@admin_required
def delete_order(row_id):
    with closing(connect(ORDERS_DB)) as conn:
        cur = conn.execute("DELETE FROM orders WHERE id=?", (row_id,))
        conn.commit()
    if cur.rowcount == 0:
        return fail("Order not found.", 404)
    log.info("Admin %s deleted order row %s", session.get("admin_username"), row_id)
    return jsonify({"success": True, "message": "Order deleted"})


@app.route("/admin/stats")
@admin_required
def admin_stats():
    with closing(connect(USERS_DB)) as uconn:
        total_users = uconn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
    with closing(connect(ORDERS_DB)) as conn:
        total_orders = conn.execute("SELECT COUNT(*) FROM orders").fetchone()[0]
        pending = conn.execute("SELECT COUNT(*) FROM orders WHERE status IN ('Pending','Ordered')").fetchone()[0]
        revenue = conn.execute("SELECT SUM(price*quantity) FROM orders WHERE status='Completed'").fetchone()[0] or 0
    return jsonify({"success": True, "stats": {"total_users": total_users, "total_orders": total_orders,
                                                "pending_orders": pending, "total_revenue": float(revenue)}})


ANALYTICS_PERIODS = {"7d": 7, "30d": 30, "90d": 90, "1y": 365}


def _pct_change(current, previous):
    if not previous:
        return 100.0 if current else 0.0
    return round((current - previous) / previous * 100, 1)


def _period_window(period):
    days = ANALYTICS_PERIODS.get(period, 30)
    end = datetime.now()
    start = (end - timedelta(days=days - 1)).replace(hour=0, minute=0, second=0, microsecond=0)
    prev_start = start - timedelta(days=days)
    return days, start, end, prev_start


@app.route("/admin/analytics")
@admin_required
def admin_analytics():
    period = request.args.get("period", "30d")
    if period not in ANALYTICS_PERIODS:
        period = "30d"
    days, start, end, prev_start = _period_window(period)
    fmt = "%Y-%m-%d %H:%M:%S"
    s, e, ps = start.strftime(fmt), end.strftime(fmt), prev_start.strftime(fmt)

    with closing(connect(ORDERS_DB)) as conn, closing(connect(USERS_DB)) as uconn:
        def revenue(a, b):
            return conn.execute("SELECT COALESCE(SUM(price*quantity),0) FROM orders "
                                "WHERE status='Completed' AND order_date>=? AND order_date<?", (a, b)).fetchone()[0]

        def order_count(a, b):
            return conn.execute("SELECT COUNT(DISTINCT COALESCE(order_id, id)) FROM orders "
                                "WHERE status!='Cancelled' AND order_date>=? AND order_date<?", (a, b)).fetchone()[0]

        def completed_count(a, b):
            return conn.execute("SELECT COUNT(DISTINCT COALESCE(order_id, id)) FROM orders "
                                "WHERE status='Completed' AND order_date>=? AND order_date<?", (a, b)).fetchone()[0]

        def new_customers(a, b):
            return uconn.execute("SELECT COUNT(*) FROM users WHERE created_at>=? AND created_at<?",
                                 (a, b)).fetchone()[0]

        rev, prev_rev = revenue(s, e), revenue(ps, s)
        orders, prev_orders = order_count(s, e), order_count(ps, s)
        completed = completed_count(s, e)
        # users.created_at is stored by SQLite in UTC; close enough for a daily dashboard
        cust, prev_cust = new_customers(s, e), new_customers(ps, s)

        # Trend: daily for up to 30 days, weekly for 90 days, monthly for a year
        trend = []
        if days <= 30:
            for i in range(days):
                d0 = start + timedelta(days=i)
                d1 = d0 + timedelta(days=1)
                trend.append({"date": d0.strftime("%Y-%m-%d"), "label": d0.strftime("%d %b"),
                              "revenue": float(revenue(d0.strftime(fmt), d1.strftime(fmt)))})
        elif days <= 90:
            d0 = start
            while d0 < end:
                d1 = min(d0 + timedelta(days=7), end + timedelta(seconds=1))
                trend.append({"date": d0.strftime("%Y-%m-%d"), "label": "Week of " + d0.strftime("%d %b"),
                              "revenue": float(revenue(d0.strftime(fmt), d1.strftime(fmt)))})
                d0 = d1
        else:
            d0 = start.replace(day=1)
            while d0 <= end:
                d1 = (d0 + timedelta(days=32)).replace(day=1)
                trend.append({"date": d0.strftime("%Y-%m"), "label": d0.strftime("%b %Y"),
                              "revenue": float(revenue(max(d0, start).strftime(fmt), d1.strftime(fmt)))})
                d0 = d1

        breakdown = []
        for status in ORDER_STATUSES:
            count, srev = conn.execute(
                "SELECT COUNT(DISTINCT COALESCE(order_id, id)), COALESCE(SUM(price*quantity),0) FROM orders "
                "WHERE status=? AND order_date>=? AND order_date<?", (status, s, e)).fetchone()
            breakdown.append({"status": status, "order_count": count or 0, "revenue": float(srev or 0)})

        top = conn.execute("""SELECT design_name, SUM(quantity) AS qty, SUM(price*quantity) AS rev FROM orders
                              WHERE status='Completed' AND order_date>=? AND order_date<?
                              GROUP BY design_name ORDER BY rev DESC LIMIT 5""", (s, e)).fetchall()

    return jsonify({"success": True, "analytics": {
        "period": period, "period_days": days,
        "start_date": start.strftime("%Y-%m-%d"), "end_date": end.strftime("%Y-%m-%d"),
        "revenue": {"total": float(rev), "current_month": float(rev), "change_percentage": _pct_change(rev, prev_rev)},
        "orders": {"total": orders, "change_percentage": _pct_change(orders, prev_orders)},
        "customers": {"new_customers": cust, "change_percentage": _pct_change(cust, prev_cust)},
        "daily_revenue": trend,
        "status_breakdown": breakdown,
        "top_designs": [{"name": t["design_name"], "order_count": t["qty"], "revenue": float(t["rev"] or 0)}
                        for t in top],
        "metrics": {
            "average_order_value": round(rev / completed, 2) if completed else 0,
            "conversion_rate": round(orders / cust * 100, 1) if cust else 0,
            "completed_orders": completed,
        },
    }})


@app.route("/admin/analytics/export")
@admin_required
def admin_analytics_export():
    """Download the period's orders as a CSV file (opens in Excel / Google Sheets)."""
    import csv
    import io
    period = request.args.get("period", "30d")
    days, start, end, _ = _period_window(period)
    fmt = "%Y-%m-%d %H:%M:%S"
    with closing(connect(ORDERS_DB)) as conn:
        rows = conn.execute("SELECT * FROM orders WHERE order_date>=? AND order_date<? ORDER BY order_date DESC",
                            (start.strftime(fmt), end.strftime(fmt))).fetchall()
    cols = ["order_id", "order_date", "status", "payment_status", "username", "design_name", "quantity", "price",
            "tshirt_color", "tshirt_size", "tshirt_type", "gender", "design_side", "placement_position",
            "design_width", "design_height", "custom_requirements", "total",
            "shipping_name", "shipping_phone", "shipping_address", "shipping_district"]
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(cols)
    for r in rows:
        # A leading = + - @ would be run as a formula by spreadsheet apps; neutralise it.
        writer.writerow([("'" + str(v)) if isinstance(v, str) and v[:1] in "=+-@" else v
                         for v in (r[c] for c in cols)])
    filename = f"fine-graphics-orders-{period}-{end.strftime('%Y-%m-%d')}.csv"
    return Response("\ufeff" + out.getvalue(), mimetype="text/csv",
                    headers={"Content-Disposition": f'attachment; filename="{filename}"'})


# ==================== STARTUP ====================

init_databases()
if CLOUD:
    log.info("Permanent storage on Supabase: restored %s", log_restore)
    import atexit
    atexit.register(CLOUD.shutdown)

if __name__ == "__main__":
    port = int(os.environ.get("PORT", "5000"))
    import importlib.util
    if IS_PRODUCTION and os.environ.get("USE_DEV_SERVER") != "1" and importlib.util.find_spec("gunicorn"):
        # Never serve the live shop with the development server: hand over to gunicorn.
        os.chdir(BASE_DIR)
        args = [sys.executable, "-m", "gunicorn", "app:app", "-c", "gunicorn_conf.py", "--workers", "1", "--threads", "8",
                "--timeout", "60", "--graceful-timeout", "25", "--bind", f"0.0.0.0:{port}", "--access-logfile", "-"]
        try:
            os.execv(sys.executable, args)
        except OSError as exc:
            log.error("Could not start gunicorn (%s); falling back to the built-in server.", exc)
    import signal
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))   # run the final save on "stop"
    log.info("Fine Graphics server on http://localhost:%d (data folder: %s)", port, DATA_DIR)
    app.run(host="0.0.0.0", port=port, debug=False)
