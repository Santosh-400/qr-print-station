# QR Print Station

<p align="center">
  <img src="docs/print-station-hero.svg" alt="QR Print Station: scan, upload, and print" width="100%">
</p>

<p align="center">
  <strong>A simple print counter, powered by a QR code.</strong><br>
  Customers send documents from their phones. You review the queue and print from your shop computer.
</p>

<p align="center">
  <img alt="Node.js 22+" src="https://img.shields.io/badge/Node.js-22%2B-43853D?logo=node.js&logoColor=white">
  <img alt="Self-hosted" src="https://img.shields.io/badge/hosting-self--hosted-243247">
  <img alt="Accepted files" src="https://img.shields.io/badge/files-PDF%20%7C%20JPG%20%7C%20PNG%20%7C%20WEBP-377A78">
</p>

## From phone to printer

<p align="center">
  <strong>① Scan</strong> &nbsp;→&nbsp; <strong>② Upload</strong> &nbsp;→&nbsp; <strong>③ Track</strong> &nbsp;→&nbsp; <strong>④ Print</strong>
</p>

| 📱 Customer | 🖥️ Shop owner |
|:--|:--|
| Scan the counter QR code and upload a PDF or image | Review incoming jobs in the admin queue |
| Choose copies, color, paper size, and page range | Approve jobs or let the queue print automatically |
| Follow job progress from a private status link | Set prices, select a printer, and reprint when needed |

**Built for a real counter workflow:** clear job status, per-file options, price estimates, printer selection, and temporary file cleanup.

> **Private project:** this repository is not an open-source distribution. See the repository owner for access and usage terms.

## Requirements

- Node.js 22 or newer and npm
- A printer installed with its manufacturer driver and selected as the Windows default printer (or available through CUPS on Linux/macOS)
- Windows 10/11, Linux, or macOS
- Phones and the computer on the same trusted Wi-Fi/LAN, unless you configure a secure tunnel

On Windows, install the printer driver and confirm that a normal document prints before setting this up. `pdf-to-printer` uses SumatraPDF for PDF printing. Linux/macOS require CUPS commands `lp`, `lpstat`, and a configured printer.

## Install and configure

1. Install Node.js LTS from [nodejs.org](https://nodejs.org/) if needed.
2. Open PowerShell/Terminal in this project directory and run `npm install`.
3. Copy `.env.example` to `.env`.
4. Set a unique `ADMIN_PASSWORD` and a random `SESSION_SECRET` of at least 32 characters. For example, generate a session secret with `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`.
5. Set `PUBLIC_URL` to your computer's LAN URL and port, for example `http://192.168.1.10:3000`. Leave it empty to use automatic local IPv4 detection. Restart the server after changing `.env`.
6. Run `npm start`; open the printed URL on the computer. The QR PNG is saved at `data/customer-qr.png`, and the admin page has a download button.
7. Sign in at `http://localhost:3000/admin`. Confirm the printer dropdown, prices and auto-print setting. Use **Print test page** before placing the QR code.

## Run with Docker

Docker Compose is included for development and deployments on a Docker host.

1. Install Docker Desktop (Windows/macOS) or Docker Engine with the Compose plugin (Linux).
2. Copy `.env.example` to `.env` (`Copy-Item .env.example .env` in PowerShell, or `copy .env.example .env` in Command Prompt).
3. Set a unique `ADMIN_PASSWORD` and a random `SESSION_SECRET` of at least 32 characters in `.env`. Set `PUBLIC_URL` to the address customers will use, such as `http://192.168.1.10:3000`.
4. Build and start the app with `docker compose up --build -d`.
5. Open `http://localhost:3000/admin`. View startup output with `docker compose logs -f print-station`; stop the container with `docker compose down`.

SQLite data, uploads, and logs live in named Docker volumes and persist across container rebuilds. The container exposes port `3000`; configure the host firewall and tunnel separately. Do not put `.env` in the image or commit it.

**Printer connection:** this Linux container uses CUPS. It cannot directly use a Windows printer driver installed on the Docker host. Point `CUPS_SERVER` in `.env` to a reachable CUPS server (`host.docker.internal:631` is the Compose default), configure that CUPS server to accept connections from the Docker host, and set `DEFAULT_PRINTER` to a CUPS queue name. On Windows with a local USB/printer driver and no CUPS server, run the app directly with `npm start` to print through the Windows driver.

For HTTPS behind ngrok or another trusted proxy, set `PUBLIC_URL` to the HTTPS URL and set `COOKIE_SECURE=true` and `TRUST_PROXY=true` in `.env`. Keep the admin password strong before exposing the app outside your LAN.

## Windows desktop app (release v1)

The Windows owner app is an Electron desktop shell around the existing local server. Customers still use the web upload and status pages; the desktop window opens the admin dashboard. The first-run setup asks for the shop name, admin password, local port, customer URL, and whether to launch at Windows sign-in. Secrets are encrypted with Windows secure storage, and the database, uploads, QR image, and logs live under the current Windows user's application-data folder.

Developer setup:

1. Run `npm install`.
2. Run `npm run desktop:rebuild` to rebuild native dependencies for Electron.
3. Run `npm run desktop:dev` to open the desktop setup and dashboard.
4. Run `npm run desktop:dist` on Windows to create the NSIS installer in `release/`.

`desktop:dist` rebuilds native modules for Electron. To return to the command-line Node server afterward, run `npm rebuild better-sqlite3` under your installed Node version.

The app stays in the Windows notification area when its window is closed. Use its tray menu to reopen the admin dashboard, open the customer page, change setup settings, toggle launch at sign-in, or quit the local print server. Keep the app running for customers to reach the web service. The public URL must point to this computer and configured port; an ngrok URL also requires the separate ngrok agent to be running.

## Production readiness before a public v1 release

- **Reliable public address:** choose LAN-only access or a stable HTTPS tunnel/domain. Add tunnel start/stop and connection health to the desktop app, or run a managed reverse proxy. Test what happens after sleep, reboot, and internet interruption.
- **Windows installer trust:** sign the installer and executable with a code-signing certificate. Without signing, Windows SmartScreen may show an unrecognized-app warning. Publish checksums and a clear update/rollback process.
- **Data protection:** add a one-click backup/restore flow for the SQLite database and active uploads. Test restore on another PC, document retention, and decide how long completed/cancelled job metadata should be kept.
- **Printer reliability:** test supported printer models, driver capability reporting, paper trays, duplex, color, queue failures, and repeated jobs. Make uncertain capability results visible and require a physical test print before opening the shop.
- **Security and privacy:** use a strong unique admin password, keep dependencies patched, rate-limit and monitor public uploads, define an upload privacy/retention notice, and avoid exposing `/admin` beyond the intended owner. Keep the host OS and firewall updated.
- **Updates and recovery:** implement signed auto-updates or a documented installer upgrade path, preserve user data across upgrades, show server/tunnel/print status, and write actionable diagnostics without recording document contents or credentials.
- **Release validation:** install on a clean Windows 10/11 machine without Node.js, complete first-run setup, upload from a separate phone, print real PDF and image samples, verify startup-after-login, reboot recovery, uninstall/reinstall data retention, and verify the release tag and installer checksum.

The current desktop installer is an unsigned first cut and does not install or manage ngrok automatically. Treat those as release blockers before advertising it as a production service to the public.

## Find your PC's IP

- **Windows:** run `ipconfig` and use the IPv4 address under the active Wi-Fi/Ethernet adapter.
- **Linux:** run `hostname -I` or `ip addr`.
- **macOS:** open System Settings → Network, select the connected network, and read its IP address.

Use that address in `PUBLIC_URL`, keeping the port `3000` unless you changed `PORT`. The address can change when the router reconnects; reserve it in the router for a stable shop QR code.

## Customer and owner flow

- Customers visit `/`, select up to `MAX_FILES_PER_ORDER` files, set options per file, and submit. The server checks actual file signatures and PDF readability before queuing.
- Each file gets its own job and status. Customers are redirected to a hard-to-guess `/status/<order-id>` page that refreshes every three seconds.
- The admin dashboard can download an original, cancel a queued job, reprint a finished/failed/cancelled job, delete it, change prices/printer/auto-print, and send a test page.
- Turn auto-print off to hold orders in the queue; use **Approve & print** for each job.
- Prices are per selected page per copy. Images count as one page. Page ranges are validated against PDF page counts.
- Completed, failed, and cancelled files are removed after `FILE_RETENTION_HOURS` (default 24). The database is stored at `data/station.sqlite`; logs are appended to `logs/app.log`.

## Configuration

See `.env.example`. Main settings include `PORT`, `PUBLIC_URL`, `ADMIN_PASSWORD`, `SESSION_SECRET`, `MAX_FILE_MB`, `MAX_FILES_PER_ORDER`, `FILE_RETENTION_HOURS`, `AUTO_PRINT`, `PRICE_BW`, `PRICE_COLOR`, `CURRENCY`, `SHOP_NAME`, and `DEFAULT_PRINTER`. Pricing, shop name, printer, and auto-print can also be changed in the admin page. `.env` values initialize database settings on first startup; the dashboard is the ongoing source for those settings.

`DEFAULT_PRINTER` can be empty to use the system default. On Windows, choose an installed printer from the admin dropdown. On CUPS, printer names are listed from `lpstat -a`.

## LAN and internet access

Keep the service on a trusted local network whenever possible. Windows Firewall may ask to allow Node.js; allow it on **Private networks** only. If a phone cannot connect, confirm both devices use the same Wi-Fi (not guest Wi-Fi), check `PUBLIC_URL`, and allow inbound TCP port 3000 on the private network.

For access beyond the shop, use a private authenticated tunnel such as Cloudflare Tunnel or ngrok, set `PUBLIC_URL` to its HTTPS address, keep a strong admin password, and do not expose the admin password in the QR code or customer page. Set `COOKIE_SECURE=true` when the public connection uses HTTPS and `TRUST_PROXY=true` only when the server is behind a trusted proxy. Router port forwarding directly to this service is not recommended.

## Put the QR on the counter

Print `data/customer-qr.png` at a readable size or open `/admin` and choose **Download QR PNG**. Scan it with a phone while connected to shop Wi-Fi and complete a test upload before displaying it to customers. The QR contains the `PUBLIC_URL` customer address.

## Troubleshooting

- **Printer not found:** install/repair the OS printer driver. Windows printer enumeration comes from `pdf-to-printer`; CUPS printers must appear in `lpstat -a`. Restart the app and refresh the printer list.
- **Windows Firewall blocks port 3000:** permit Node.js or TCP 3000 for Private networks. Do not open the port on Public networks.
- **Phone cannot connect:** verify same LAN, no guest-network/client isolation, correct PC IP and port, and that the server startup message says it is listening. Test `http://PC-IP:3000/health` from the phone browser.
- **Duplex does not work:** duplex support depends on the printer driver and installed device. Confirm duplex printing in the OS first; select a duplex-capable printer and test with the admin test page. Some drivers ignore duplex options.
- **Print job fails:** inspect `logs/app.log`, confirm the default/selected printer works outside the app, and verify the source PDF opens normally. Failed jobs retry twice before remaining failed.
- **Admin sign-in fails:** confirm `.env` values and restart after edits. Admin password is compared exactly as typed.
- **Images look rotated/cropped:** image orientation is corrected from EXIF and the image is scaled to fit within page margins; print scaling still depends on the printer driver.

## Quick test checklist

1. Start the server and open the QR/customer page on a phone.
2. Upload a small PDF and confirm the customer status page reports queued, printing, then done.
3. Upload a JPG or PNG and check that it prints as a fitted PDF page.
4. Sign in at `/admin`, confirm the job appears, download the original, and reprint a completed job.
5. Turn auto-print off, submit another file, and use **Approve & print**.
6. Cancel a queued job and delete a test job; confirm its original is removed.

## Operational notes

Uploads are accepted only as PDF/JPEG/PNG/WEBP according to detected magic bytes. The service has request throttling, upload limits, Helmet headers, UUID file paths, session cookies, and server-side validation. Run with a unique password and secret. Use a trusted local network, or expose it safely using a tunnel with the admin password set. Only connect to a printer you control; the queue sends submitted content directly to it.
