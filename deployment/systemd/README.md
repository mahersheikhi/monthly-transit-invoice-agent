# Linux deployment example

The Ubuntu CI job runs the scheduling tests, verifies two generated PDF fixtures with the production verifier, and checks these units with `systemd-analyze verify`. It also prints the next three occurrences of the calendar expression. CI uses sample data. It installs no timer and starts no invoice job.

## What the timer does

`transit-invoice.timer` activates `transit-invoice.service` daily at 09:15 in Europe/Berlin. With `Persistent=true`, systemd can catch a missed activation after downtime. The application determines when a new month is eligible and whether an existing request needs a follow-up.

## Before deploying to a VM

1. On a systemd-based Linux host, install Node.js 22+ on the service's PATH and create a Python virtual environment at `/opt/transit-invoice/.venv` with `pypdf` installed. Install the project in `/opt/transit-invoice` with `npm ci`.
2. Create a dedicated system user and group named `transit-invoice`. Keep the code owned by the administrator. Give the service user write access to `/opt/transit-invoice/data`, `/opt/transit-invoice/invoices`, and `/var/lib/transit-invoice`. Use mode `0700` for these directories. Install Chromium's OS dependencies with `npx playwright install-deps chromium` as an administrator. As the service user, install the browser with `PLAYWRIGHT_BROWSERS_PATH=/var/lib/transit-invoice/playwright npx playwright install chromium`.
3. Configure the local `.env` and provide a valid saved MVG session at `auth/mvg-storage-state.json`. The service user needs read access. Keep both files private, for example mode `0600` with ownership assigned to the service user. Create or refresh the session through manual sign-in in a trusted environment. If migrating an existing workflow, carry over its pending and delivery state securely and disable the old scheduler before starting the new one.
4. Run `node src/monthly.js --check-only` as the service user from the project directory with the same PATH and browser-cache settings as the unit. This checks eligible work without requesting an invoice or emailing. Enable email locally only when ready.

Install the timer only after the account, dependencies, and local configuration are ready:

```sh
sudo install -m 0644 deployment/systemd/transit-invoice.service /etc/systemd/system/
sudo install -m 0644 deployment/systemd/transit-invoice.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now transit-invoice.timer
systemctl list-timers transit-invoice.timer
```

Inspect service logs locally with `journalctl -u transit-invoice.service`. A successful Ubuntu CI run demonstrates offline compatibility and unit validation. A live VM deployment also needs a valid MVG session, reachable SMTP, and a working Chromium install.
