# QR Print Station v1.0.0 — Windows preview

The first Windows desktop release runs the shop's print server locally and opens the owner dashboard in a Windows app. Customers continue to use the shop's web upload and order-status pages.

## Included

- First-run shop, password, port, and customer URL setup
- Password and session secret protected by Windows secure storage
- Optional launch at Windows sign-in, tray access, and persisted local database/uploads
- Existing upload, order status, printer selection, queue, retry, and admin tools
- NSIS x64 installer; Node.js does not need to be installed separately

## Install

Download `QR Print Station Setup 1.0.0.exe`, run the installer, then complete the first-run setup. Keep QR Print Station running while customers use the web link. The tray menu can reopen the admin page, open the customer page, edit setup, toggle startup, or quit the local server.

## Before public shop use

- This installer is unsigned. Windows may show a SmartScreen warning until the app is code-signed.
- ngrok is not managed by the app. If the customer URL uses ngrok, its agent must also be running and forwarding to the configured local port.
- Back up the app's user-data folder. The installer preserves it across uninstall/reinstall, but the app does not yet include backup/restore.
- Test the installed app and a real print on the target PC and printer before replacing the current setup.

This is a Windows x64 preview release. Review the production-readiness section in the README before exposing the service to the public internet.
