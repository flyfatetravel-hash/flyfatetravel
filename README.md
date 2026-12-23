# Flyfate Travel Agency

**Flyfate Booking 3.0** is a single-server travel storefront and agency dashboard. It runs locally with Node.js 24 or newer, SQLite and Nodemailer. The contact and owner email is **flyfatetravel@gmail.com**.

Double-click **Flyfate-Preview.html** to browse offline and try a sample search. Run the server to use accounts and checkout.

## Handoff guide

Open **START HERE.html** after extracting the ZIP. The **designs** folder contains the standalone country and region directories, photo credits, design studio and concept images. These prototypes are not linked to reservations. The current booking website uses its own artwork. The **brand** and **assets** folders include PNG and SVG logos.

Double-click **Check setup.cmd** or run `npm run check:launch` to review the local configuration. A nonzero exit means settings for paid bookings are missing or inconsistent. The check makes no external requests. Verify the mailbox, inventory, cancellation process and merchant test transactions separately before going live.

Use `npm run preview` after editing the website to regenerate the offline HTML. Keep test and design files off the public server. The archive excludes private data, owner tokens, .env credentials and customer records. Run the included backup procedure before updating an existing installation.

## Try the site on Windows

1. Extract the whole ZIP to a writable folder. If needed, install [Node.js](https://nodejs.org/).
2. Complete email setup below for accounts and checkout. Double-click **Start Flyfate.cmd**. Keep the terminal open. Open [Flyfate on this computer](http://127.0.0.1:3210/) in a browser. If the terminal reports a different address, use that address.
3. Select **Sign in → Create account**. Enter the emailed code. Use your own inbox and fictional traveller details in practice mode. Store the one-time recovery code privately. The account can sign in on other browsers that reach the same server.
4. Search for a bus from New Delhi to Manali, choose seats and enter names and a phone number with country code. Accept the terms and place a 15-minute hold. Select **Practice payment**. Try a decline, then a successful payment.
5. Open **My trips → My bookings & payments** to inspect the receipt, print to PDF, save a calendar event, request cancellation or change dates when eligible. The bell opens the Updates inbox.

macOS and Linux users can run `npm start` from the extracted directory. Use Ctrl+C to stop the server. Opening `index.html` directly is a limited offline preview. The server is required for synced accounts, availability, bookings and checkout.

## Email verification

Use a mailbox that the business controls. This download includes Nodemailer. For a fresh source checkout, run `npm ci --omit=dev --ignore-scripts` first.

1. In the extracted project folder, copy `.env.example` to `.env` if there is no existing file. Keep secrets on the server and never put them in chat, browser code, screenshots or a ZIP.
2. The default sender is flyfatetravel@gmail.com on smtp.gmail.com with TLS on port 465. For an eligible account with two-step verification enabled, use a dedicated [Google app password](https://support.google.com/accounts/answer/185833?hl=en) in `FLYFATE_SMTP_PASSWORD`. Remove the leading # from the setting and enter the app password without display spaces. Never use the regular account password. For another SMTP provider, set `FLYFATE_SMTP_HOST` and `FLYFATE_SMTP_USER` to its TLS host and verified sender address.
3. Run `npm run check:mail` in the project directory. It checks the SMTP connection and credentials without sending mail. Restart the server after configuration changes. Confirm delivery to your own address before taking bookings.
4. Accounts and guest submissions require email delivery. Codes expire after ten minutes, allow five guesses and can be replaced after 45 seconds. A restart discards unused codes. Recovery also requires the private recovery code. Sessions from before this upgrade are revoked. New owner sessions last eight hours and customer sessions last 14 days. Sign out other devices from My account.

When delivery is unavailable, visitors can browse, compare and open an email draft. No code appears in the site or logs. The automated tests inject an isolated mailbox into temporary servers. Do not deploy the test harness.

## Opening animation

The Flyfate sunrise and wing appear on the first home visit in each tab. Tap, click, scroll or press a key to skip it. A reduced-motion preference, data saver where supported, and direct links into the site bypass the animation.

[Replay the opening](http://127.0.0.1:3210/?intro=1) or [show the frame counter](http://127.0.0.1:3210/?intro=1&fps=1) while the local server is running. The counter samples browser animation callbacks. Use the regular address to turn it off. Open [the phone preview](previews/intro-mobile.png) or [the desktop preview](previews/intro-desktop.png) for a still frame.

## Set up the owner

Start Flyfate once. On the machine running it, open the private **.flyfate/owner-setup.html** file. Its link starts email verification for the owner account for **flyfatetravel@gmail.com**. Choose a unique password and store the recovery code in a password manager. The setup link changes on restart and disappears after setup. Keep that file and the entire data directory private.

Sign into a separate browser profile as the owner. Open **My account → Agency dashboard**.

- **Enquiry inbox** holds guest and account messages. Signed-in travellers see your replies in My enquiries. Guest follow-up uses an email draft. Sending email remains a separate action.
- **Create a private offer** on an account enquiry to quote a fixed total for that customer and party. The customer can review it in My bookings or My enquiries. Pause a previous quote before replacing it.
- **Bookings, payments & listings** opens the booking desk. In practice, test or live checkout mode, use **New listing** for an agency-managed service. Enter the dates, time, confirmed capacity, total unit price including mandatory charges, inclusions, cancellation terms and a private supplier reference. Avoid publishing the same capacity twice. A product’s illustration is representative.
- **Listings → Dates** shows daily capacity, holds and sales. Edit rates or capacity for a date range, close new sales or restore defaults. A closure preserves active holds and paid bookings. Existing quotes are checked again before the hold.
- **Dates → View traveller list** shows the private manifest and a form for public service updates. Leave personal details out of announcements. Closing sales, cancelling an external arrangement and refunding a payment are separate operations.
- **To fulfil** lists paid agency reservations awaiting service details. Open each item to add a supplier confirmation or send an update. **Review** shows payment or cancellation exceptions. **Payment report** exports dated entries as CSV. Reconcile fees, corrections and exceptions against the processor.
- **Holidays** edits the itinerary catalogue. Schedule, hotel and cab sample editors are for planning. A live sale needs explicitly published inventory.

## What customers can book

Customers can compare up to three options for the same search. Available samples cover selected flights, return flights, trains, buses, room types, cabs and holiday itineraries. The agency can publish its own inventory or prepare a private quote. Unlisted combinations use an enquiry. Dates and service times use India Standard Time. The system prices bookings in INR using integer paise.

Only paid, live agency reservations count toward real travel. The agency must secure and fulfil the underlying service and provide any required supplier tickets. There is no connection to airline, railway, hotel, bus, cab or third-party travel marketplace inventory. No external reservation or ticket is generated automatically.

One optional date change is available on eligible offers before supplier confirmation, more than 15 minutes before departure, at the same total and terms. New inventory and seats are rechecked before the original allocation is released. A cancellation request requires agency review. The gateway workflow supports full refunds. Partial refunds and mismatches require manual review.

## Payments and public deployment

The included copy is in **practice mode** on loopback by default. It makes no charges. For the two business checkout options and the test checklist see [PAYMENTS.md](PAYMENTS.md). A public installation with no payment mode configured defaults to enquiries.

- Use a single Node process behind an HTTPS reverse proxy. Preserve the original Host header. Set `PUBLIC_URL` to the exact external HTTPS origin, `HOST` to the required bind address and `PORT` to the listening port. Route all paths to the Node server. Never expose the entire project as static files.
- Set `FLYFATE_DIR` to a persistent private directory writable by the server. Keep credentials in the host’s secret manager. [Example configuration](.env.example) contains names only. `npm start` and the Windows launcher support an optional private `.env` file using the [Node CLI](https://nodejs.org/download/release/latest-v24.x/docs/api/cli.html).
- Restrict direct access to the backend. When a trusted proxy replaces X-Real-IP with the actual client address, set `FLYFATE_TRUST_PROXY_IP` to that proxy’s exact socket IP. Without it, rate limits use the connecting IP. Configure host-level abuse protection, monitoring and secure backups. The health endpoint is `GET /healthz`.
- An optional Dockerfile runs as the Node user. Build with `docker build -t flyfate .` and provide an HTTPS public origin, a persistent writable volume at `/data` and your proxy when deploying. Do not use ephemeral storage or run multiple replicas on independent copies of this database.
- Confirm business contact details, supplier arrangements, tax handling, cancellation and privacy wording before launch. Receipts describe agency payments. No tax invoice, supplier voucher or insurance cover is implied. Account access and guest enquiries use email verification. Recovery requires a recovery code and the emailed code. Phone numbers receive format checks only. SMS is not connected. Replies, alerts and receipts are available inside Flyfate.

## Upgrades and backups

Every fresh folder has its own database unless configured otherwise. For an upgrade, back up the old data first. Stop the old server and point the new one at the same private data directory. Existing catalogue changes remain in SQLite. Never copy private data into a handoff ZIP.

- `npm run check:db` verifies database integrity and references.
- `npm run backup` creates a verified SQLite snapshot under the private data directory’s backups folder. Set `FLYFATE_BACKUPS` for an alternative. Active login sessions are removed from the snapshot. Protect backup files as customer data. See the [SQLite backup API](https://nodejs.org/download/release/latest-v24.x/docs/api/sqlite.html).
- `npm run restore -- "path/to/snapshot.sqlite" "path/to/new-folder"` restores into a new folder. It refuses to overwrite an existing folder. Check the copy before switching `FLYFATE_DIR`. Reconcile payment events received after the backup before accepting new reservations.

## Project files and tests

`server.js` serves the site and owns account and catalogue operations. `lib/` contains inventory, booking, agency and payment logic. The browser code lives in `app.js`, `account.js` and `public/`. `data.js` seeds a fresh database. `config.js` holds public settings and optional same-origin planning feeds. Keep secrets out of both. See [IMAGES.md](IMAGES.md) for artwork notes and `assets/` for licences.

Run `npm test` for the server suite. It uses temporary databases and local provider responses. Optional browser QA uses Chrome with `playwright-core` and `axe-core` installed separately as development tools. Run `node tools/verify-screen.js`, `node tools/intro-check.js`, `node tools/browser-check.js 390`, `node tools/customer-journey.js`, `node tools/accessibility.js` and `node tools/browser-sync.js 1`. The optional `node tools/hold-check.js 1` uses a real 15-minute wait. `node tools/endurance.js 2` checks synchronisation and two restarts across two minutes. These tools do not use the client database.
