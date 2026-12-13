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
| `CALLMEBOT_PHONE` / `CALLMEBOT_APIKEY` | Optional. Sends every new order and custom design to your WhatsApp (see below) |

Use **one** worker process. The login and order rate limits are kept in memory, and SQLite works best with a single writer.

## WhatsApp alerts for new orders (optional, free)

1. Save the CallMeBot number **+34 621 34 34 03** in your phone contacts. Check https://www.callmebot.com/blog/free-api-whatsapp-messages/ in case the number has changed.
2. Send it this WhatsApp message: `I allow callmebot to send me messages`
3. It replies with your API key. In Render, go to your service's **Environment** page and add:
   - `CALLMEBOT_PHONE` = your number with country code, e.g. `919843765564`
   - `CALLMEBOT_APIKEY` = the key it sent you
4. Save. Each new order and each uploaded custom design now arrives as a WhatsApp message.

CallMeBot is a free service for personal use. If it is ever down, orders still go through normally.

## Permanent storage (Supabase)

On Render's free plan the disk is wiped on every restart. To keep designs, orders and accounts, the app mirrors its databases to Supabase:

- Set `SUPABASE_URL`, `SUPABASE_KEY` (the publishable key) and `FG_SYNC_TOKEN` (a long random secret) on Render.
- Every 20 seconds, and when the server stops, only the changed 512 KB pieces of each database are uploaded.
- On start-up, any database missing on disk is rebuilt from Supabase. If that fails, uploads pause so an empty copy never replaces the saved one.
- The data sits in a private `fg` schema. The four functions that read and write it refuse any caller without `FG_SYNC_TOKEN`, which only the server knows.
- `GET /health` shows the storage status.

## Customer features

- **T-shirt designer** (`design.html`): choose colour, fit, style and size; drag, resize and turn the print on the front or back; tilt and 360° view. The price updates as the print size changes.
- **Upload your own design** (`design.html`): customers upload artwork, place it on the front and/or back, and add it to the cart like any other shirt. The price uses the same formula, so no phone confirmation is needed. Orders with uploaded art appear in **Admin → Custom designs** with **Download** buttons for the full-quality front and back print files.
- **Text on the shirt**: straight, arc up, arc down, circle and badge (circle + middle number), with 8 fonts, any colour, outline, shadow and spacing. A side can hold up to 6 images and texts together; they're combined into one print file.
- **Templates**: Birthday, Team jersey, Couple, Event and Stamp starting points.
- **Share a design**: a link anyone can open to see and edit the design.
- **Size chart** in the designer, and **delivery dates** at checkout and in My Orders.
- **Price per cm²** and delivery days are set in **Admin → Settings** and apply to every T‑shirt, including items already in carts.
- **Cart and checkout**: one checkout page with the delivery address (saved for next time) and cash on delivery.
- **Saved designs**: the heart on any design saves it to the customer's account.
- **Order tracking**: customers see Ordered → Printing → Shipped → Delivered, plus the courier and tracking number you enter in the admin panel.
- **Categories**: give each design a category in the admin panel, and the homepage shows category tabs.
- **Reviews with photos**: once an order is marked **Completed**, the customer can rate it and add a photo. You can remove reviews in **Admin → Reviews**.

## How payment works

Only cash on delivery is offered. The server works out every price (width × height × the rate set in Admin → Settings, ₹10 by default, plus 18% GST), so a customer can't change what they pay. Each order stores the delivery name, phone and address. In the admin panel, move an order through **Ordered → Processing → Shipped → Completed** (cash collected), or mark it **Cancelled**.

## Security summary

- Logins use a signed, HttpOnly, SameSite cookie. Every customer API checks that the data belongs to the logged-in user, and every `/admin` API requires an admin login. Admin sessions expire after 8 hours.
- Passwords are stored as salted hashes, and no API ever returns them.
- Login, registration and ordering are rate limited, and repeated wrong passwords lock the account for 15 minutes.
- Cross-site requests are blocked. The server sends security headers (CSP, frame blocking, nosniff, HSTS in production).
- Text that users type is cleaned before it is stored. Uploaded images must be PNG, JPG, GIF or WEBP (SVG is not allowed).
- Customer pages contain no inline scripts and are served with a strict Content Security Policy (`script-src 'self'`), so injected scripts can't run.
- Uploaded artwork is private: only the customer who uploaded it and the admin can open it.
- Every visitor is limited to 300 requests and 60 changes a minute, on top of the stricter limits for login, sign-up, orders, uploads and reviews.
- APIs accept JSON only and check the Origin, so other websites can't submit forms to the shop. No CORS is opened.
- The live server runs on gunicorn, even when the start command is `python app.py`.
- Only the site's own pages and `/assets` are served. Source code, databases and debug endpoints are not reachable.

## Back up your data

Copy the files in `DATA_DIR` (`users.db`, `orders.db`, `designs.db`, `admin.db`) regularly. On Render, open the service's **Shell** and run `sqlite3 /var/data/orders.db .dump > backup.sql`, or use Render's disk snapshots.
