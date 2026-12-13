"""
Keeps the shop's SQLite databases safe in Supabase, so nothing is lost when the
free server restarts.

How it works:
  * Each database is copied with SQLite's backup API (a consistent snapshot),
    cut into 512 KB pieces, and only the pieces that changed are uploaded.
  * On start-up, if a database file is missing locally, it is rebuilt from the
    pieces stored in Supabase.
  * Uploads run every 20 seconds in the background and once more on shutdown.

Access goes through four database functions that refuse any caller without the
secret FG_SYNC_TOKEN, so the publishable Supabase key alone can't read anything.

Environment: SUPABASE_URL, SUPABASE_KEY (publishable/anon key), FG_SYNC_TOKEN.
"""
import base64
import hashlib
import json
import logging
import os
import sqlite3
import tempfile
import threading
import time
import urllib.error
import urllib.request

log = logging.getLogger("fine-graphics.cloudsync")
CHUNK = 512 * 1024


class CloudSync:
    def __init__(self, url, key, token, files, interval=20):
        self.url = url.rstrip("/")
        self.key = key
        self.token = token
        self.files = files                  # {"users": "/data/users.db", ...}
        self.interval = interval
        self.remote = {}                    # name -> list of chunk hashes in Supabase
        self.seen = {}                      # name -> (db mtime, wal mtime) at last upload
        self.lock = threading.Lock()
        self.started = False
        self.ready = False                  # only upload after a successful restore check
        self.stop = threading.Event()

    # ---------- talking to Supabase ----------
    def _rpc(self, fn, payload, timeout=40):
        body = json.dumps(payload).encode()
        headers = {"Content-Type": "application/json", "apikey": self.key, "Accept": "application/json"}
        if self.key.startswith("eyJ"):      # legacy anon keys are JWTs and also go in Authorization
            headers["Authorization"] = "Bearer " + self.key
        last = None
        for attempt in range(4):
            req = urllib.request.Request(f"{self.url}/rest/v1/rpc/{fn}", data=body, headers=headers, method="POST")
            try:
                with urllib.request.urlopen(req, timeout=timeout) as resp:
                    raw = resp.read()
                    return json.loads(raw) if raw else None
            except urllib.error.HTTPError as exc:
                last = exc
                if exc.code < 500 and exc.code != 429:
                    detail = exc.read()[:300].decode("utf-8", "replace")
                    raise RuntimeError(f"Supabase {fn} failed ({exc.code}): {detail}") from None
            except (urllib.error.URLError, TimeoutError, OSError) as exc:
                last = exc
            time.sleep(1.5 * (attempt + 1))
        raise RuntimeError(f"Supabase {fn} unreachable: {last}")

    def _manifest(self, name):
        m = self._rpc("fg_get_manifest", {"p_token": self.token, "p_db": name})
        return m if isinstance(m, dict) else None

    # ---------- restore ----------
    def restore(self):
        """Download any database that is missing locally. Returns the names restored."""
        restored = []
        for name, path in self.files.items():
            if os.path.exists(path) and os.path.getsize(path) > 0:
                continue
            m = self._manifest(name)
            if not m or not m.get("hashes"):
                self.remote[name] = []
                continue
            tmp = path + ".restore"
            with open(tmp, "wb") as out:
                for idx, expected in enumerate(m["hashes"]):
                    data = base64.b64decode(self._rpc("fg_get_chunk", {"p_token": self.token, "p_db": name, "p_idx": idx}) or "")
                    if hashlib.sha256(data).hexdigest() != expected:
                        raise RuntimeError(f"Piece {idx} of {name} is damaged")
                    out.write(data)
            if os.path.getsize(tmp) != int(m["size"]):
                raise RuntimeError(f"{name} came back the wrong size")
            for extra in ("-wal", "-shm"):
                if os.path.exists(path + extra):
                    os.remove(path + extra)
            os.replace(tmp, path)
            self.remote[name] = list(m["hashes"])
            restored.append(name)
            log.info("Restored %s from Supabase (%d KB)", name, int(m["size"]) // 1024)
        self.ready = True
        return restored

    # ---------- upload ----------
    def _stamp(self, path):
        def mt(p):
            try:
                return os.path.getmtime(p), os.path.getsize(p)
            except OSError:
                return None
        return mt(path), mt(path + "-wal")

    def push(self, name, force=False):
        path = self.files[name]
        if not os.path.exists(path):
            return False
        stamp = self._stamp(path)
        if not force and self.seen.get(name) == stamp:
            return False
        if name not in self.remote:
            m = self._manifest(name)
            self.remote[name] = list(m["hashes"]) if m else []
        fd, snap = tempfile.mkstemp(prefix=f"fg-{name}-", suffix=".db", dir=os.path.dirname(path))
        os.close(fd)
        try:
            src = sqlite3.connect(path, timeout=15)
            dst = sqlite3.connect(snap)
            with dst:
                src.backup(dst)
            src.close()
            dst.close()
            size = os.path.getsize(snap)
            hashes, sent = [], 0
            old = self.remote.get(name, [])
            with open(snap, "rb") as fh:
                idx = 0
                while True:
                    data = fh.read(CHUNK)
                    if not data:
                        break
                    h = hashlib.sha256(data).hexdigest()
                    hashes.append(h)
                    if idx >= len(old) or old[idx] != h:
                        self._rpc("fg_put_chunk", {"p_token": self.token, "p_db": name, "p_idx": idx, "p_hash": h,
                                                   "p_data": base64.b64encode(data).decode()})
                        sent += len(data)
                    idx += 1
            if hashes != old:
                self._rpc("fg_set_manifest", {"p_token": self.token, "p_db": name, "p_size": size, "p_hashes": hashes})
                self.remote[name] = hashes
                log.info("Saved %s to Supabase (%d KB changed of %d KB)", name, sent // 1024, size // 1024)
            self.seen[name] = stamp
            return True
        finally:
            try:
                os.remove(snap)
            except OSError:
                pass

    def push_all(self, force=False):
        if not self.ready:      # never overwrite the saved copy with an empty database
            return
        with self.lock:
            for name in self.files:
                try:
                    self.push(name, force)
                except Exception as exc:     # keep going; try again next round
                    log.warning("Could not save %s to Supabase: %s", name, exc)

    # ---------- background loop ----------
    def start(self):
        if self.started:
            return
        self.started = True
        threading.Thread(target=self._loop, name="cloudsync", daemon=True).start()

    def _loop(self):
        while not self.stop.wait(self.interval):
            self.push_all()

    def shutdown(self):
        self.stop.set()
        self.push_all()


def from_env(files):
    url, key, token = (os.environ.get(k, "").strip() for k in ("SUPABASE_URL", "SUPABASE_KEY", "FG_SYNC_TOKEN"))
    if not (url and key and token):
        return None
    if not (url.startswith("https://") or url.startswith("http://127.0.0.1")) or len(token) < 32:
        log.error("Supabase settings look wrong; permanent storage is off.")
        return None
    return CloudSync(url, key, token, files)

