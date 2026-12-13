# Fine Graphics

Online shop for custom printed T-shirts from Fine Graphics, Tirupur. Customers pick a design, then choose colour, size, print side, placement and print size, and **pay cash on delivery**.

## Run it on your computer

```bash
pip install -r requirements.txt
python app.py
```

Then open http://localhost:5000. On the first run the console prints a one-time admin password. You can also set your own:

```bash
ADMIN_PASSWORD="choose-a-long-password" python app.py
```

Data is stored in `./data/` (SQLite). That folder is ignored by git.

## Go live (Render)

1. On Render, choose **New → Blueprint** and pick this repo. `render.yaml` sets everything up, including a 1 GB persistent disk for the database.
   - The disk needs a paid instance (Starter). Without one, all customers and orders are **erased on every deploy or restart**.
2. When Render asks for `ADMIN_PASSWORD`, enter a long password (at least 12 characters). Render creates `SECRET_KEY` for you.
3. Optional: add your domain in Render and set `SITE_URL=https://your-domain` so shared links show the right preview.
4. Log in at `/admin-login.html` with username `admin` and add your designs.

On another host, run `gunicorn app:app --workers 1 --threads 8 --bind 0.0.0.0:$PORT` with these settings:

| Variable | What it does |
|---|---|
| `PRODUCTION=1` | Sends cookies over HTTPS only and turns on HSTS (set automatically on Render) |
| `SECRET_KEY` | Long random string used to sign logins |
| `ADMIN_PASSWORD` | Admin password, at least 12 characters |
| `DATA_DIR` | Folder for the databases. It must survive restarts |
| `SITE_URL` | Your public address, used in link previews |
| `MAX_ORDER_TOTAL` | Largest cash-on-delivery order in ₹ (default 100000) |

Use **one** worker process. The login and order rate limits are kept in memory, and SQLite works best with a single writer.

## How payment works

Only cash on delivery is offered. The server works out every price (width × height × ₹10 per item, plus 18% GST), so a customer can't change what they pay. Each order stores the delivery name, phone and address. In the admin panel, move an order through **Ordered → Processing → Shipped → Completed** (cash collected), or mark it **Cancelled**.

## Security summary

- Logins use a signed, HttpOnly, SameSite cookie. Every customer API checks that the data belongs to the logged-in user, and every `/admin` API requires an admin login. Admin sessions expire after 8 hours.
- Passwords are stored as salted hashes, and no API ever returns them.
- Login, registration and ordering are rate limited, and repeated wrong passwords lock the account for 15 minutes.
- Cross-site requests are blocked. The server sends security headers (CSP, frame blocking, nosniff, HSTS in production).
- Text that users type is cleaned before it is stored. Uploaded images must be PNG, JPG, GIF or WEBP (SVG is not allowed).
- Only the site's own pages and `/assets` are served. Source code, databases and debug endpoints are not reachable.

## Back up your data

Copy the files in `DATA_DIR` (`users.db`, `orders.db`, `designs.db`, `admin.db`) regularly. On Render, open the service's **Shell** and run `sqlite3 /var/data/orders.db .dump > backup.sql`, or use Render's disk snapshots.
