# Tea Factory Inventory System (v1.1)

Full-stack inventory for a tea processing factory. Node.js + Express backend, SQLite database, browser frontend.

**Features:** stock by category (green leaf, in-process, made tea, packaging, fuel and spares, chemicals), receive/issue/stock-count movements, batch and lot numbers, withering-to-made-tea yield, supplier tracking, a separate sale number for every ISO week, printable weekly sale reports, CSV export, reorder list, expiry alerts, user logins with Manager and Clerk roles, user disable/delete, and optional HTTPS.

## Requirements
- Node.js 22.13 or newer. Check with `node --version`.
  Install on Windows: `winget install OpenJS.NodeJS.LTS`, then reopen PowerShell.

## Run it (Windows)
Double-click `start.bat`, or in PowerShell:

    cd path\to\tea-factory-system
    npm install
    npm start

Open http://localhost:3000

## First sign-in
Username `admin`, password `admin1234`. You are asked to change the password immediately.
Then open **Users** to add colleagues. New users must change their temporary password at first sign-in.
On an empty system, click **Load sample data** to try it with example items.

## Roles
- **Manager:** everything, plus add/edit items, manage users, export CSV, load sample data.
- **Clerk:** record movements, batches, sales and suppliers; print weekly reports.

## Managing users (Users tab, managers)
- **Disable** blocks sign-in immediately and ends their sessions. Their past entries stay in the history. **Enable** restores access.
- **Delete** removes an account permanently, but only if that person has recorded no activity (so the history keeps its names). Otherwise disable them.
- **Reset password** sets a temporary password; the person must change it at next sign-in.
- You cannot disable, delete or change the role of your own account, so the system always keeps a working manager.

## Weekly sales, printing and CSV
- **Sales tab:** every ISO week has its own sale number (for example Sale 49/2026). Pick the week from the list.
- **Print report:** builds a one-page weekly sale report (lines, totals, summary by tea and by buyer, signature lines). In the print window choose a printer, or "Save as PDF".
- **Download CSV (Sales tab)** exports the selected week. The links at the bottom of every page export Items, Movements, Batches, All sales and Suppliers. CSV files open in Excel. Only managers can export.

## HTTPS
Without a certificate the server uses plain HTTP, which is fine on a closed factory network but sends passwords unencrypted. To turn on HTTPS:

1. Create a certificate for this PC (it includes the PC name and its network addresses):

       npm run make-cert

   To add a fixed name or IP that other devices use: `npm run make-cert -- tea.local 192.168.1.20`
   Give the server PC a fixed IP address first, because the certificate is tied to its address. Re-run the command if the address changes.
2. Restart the server. It finds `certs\server.key` and `certs\server.crt` and serves HTTPS on port 3443. The old HTTP port (3000) now redirects to HTTPS.
3. Open https://localhost:3443 (or `https://<server-ip>:3443` from other devices).

A self-signed certificate makes the browser show a warning until the certificate is trusted. To trust it, copy `certs\server.crt` to each computer and, in an administrator PowerShell on that computer, run:

    Import-Certificate -FilePath .\server.crt -CertStoreLocation Cert:\LocalMachine\Root

On phones, install `server.crt` as a trusted certificate in the device security settings. Never share `server.key`.

Options (set before `npm start`, for example `$env:HTTPS_PORT=443`):
- `HTTPS_PORT` HTTPS port (default 3443; use 443 to remove the port from the address).
- `PORT` the HTTP port that redirects to HTTPS (default 3000).
- `HTTPS_KEY` and `HTTPS_CERT` paths to a key and certificate from a real authority (company CA or Let's Encrypt) instead of `certs\`.
- `TRUST_PROXY=1` when the app sits behind a reverse proxy that handles HTTPS. Example Caddyfile (Caddy gets and renews a certificate automatically if the name is public):

      tea.example.com {
          reverse_proxy localhost:3000
      }

Sign-in cookies are marked Secure automatically when served over HTTPS.

## Use it across the factory network
The server listens on all network addresses. Find the server PC's IP with `ipconfig` (IPv4 Address). If other devices cannot connect, allow the port through Windows Firewall, run once in an administrator PowerShell:

    New-NetFirewallRule -DisplayName "Tea Inventory" -Direction Inbound -Protocol TCP -LocalPort 3000,3443 -Action Allow

## Your data
Everything is in one file: `data\tea.db`. Back it up regularly:

    npm run backup

This saves a copy in `backups\` and is safe while the server is running. To restore, stop the server and copy a backup over `data\tea.db`.

## Notes
- Sessions last 12 hours. Eight failed sign-ins from one address lock that address out for 10 minutes.
- Passwords are stored as salted scrypt hashes.
- The movements list in the app shows the latest 5,000 entries; CSV export has all of them.

## Project layout
    server.js          API, database, logins, CSV export, HTTPS
    public/index.html  the app (served by the server)
    make-cert.js       creates a self-signed HTTPS certificate
    backup.js          database backup
    start.bat          Windows launcher
    data/              created on first run (tea.db)
    certs/             created by make-cert

## API (all under /api, sign-in required except login)
POST /login, /logout, /password | GET /state | POST /items, /movements, /suppliers, /batches, /sales, /users, /sample
PUT /items/:id, /users/:id | DELETE /users/:id | GET /export/{items,movements,batches,sales,suppliers}.csv (managers)
