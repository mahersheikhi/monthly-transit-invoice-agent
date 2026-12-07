# Monthly Transit Invoice Agent

A local automation that requests monthly transit invoices through the [MVG customer portal](https://www.mvg.de/kundenportal/vertragsverwaltung.html), verifies the billing period inside each PDF, and emails the verified invoice. MVG stands for Münchner Verkehrsgesellschaft, Munich’s public transport operator for the U-Bahn, buses, and trams. The project includes Windows scheduling and a Linux deployment example.

## Demo

With Node.js and Python installed, run:

```sh
python -m pip install -r requirements-demo.txt
npm run demo
```

The demo generates two synthetic PDFs with the same creation date and checks them using the production billing-period verifier. For an April request, the March PDF is rejected and the April PDF is accepted.

```text
PDF verification (target month 2026-04)
march.pdf | billing period 2026-03 | rejected
april.pdf | billing period 2026-04 | accepted
```

The same command also shows what the scheduler does before the start day, after a request, and after delivery. Once dependencies are installed, it runs offline without credentials. GitHub Actions runs the demo and the scheduling tests on Windows and Ubuntu.

## Linux deployment demo

The Ubuntu job also validates the [sample systemd service and timer](deployment/systemd/README.md) and prints the next three daily checks at 09:15 Berlin time. The hosted runner uses synthetic files and needs no server rental, portal login, or email credentials. The systemd units are a starting point for a future Linux VM.

Open the repository’s **Actions** tab and select **Offline verification** to see the test results, PDF verification output, and timer checks. The [workflow definition](.github/workflows/verify.yml) shows how the checks run on Windows and Ubuntu.

## Why I built it

Getting a monthly receipt requires signing in, finding the subscription, requesting the invoice, returning later to download it, and forwarding the file. The portal lists invoices by creation date, and two invoices created on the same day can cover different billing periods. I automated the routine and made the PDF itself the source of truth for delivery.

## Case study: Recovering from a portal change

The scheduled run timed out while looking for **Rechnung anfordern** (Request invoice) on the MVG website. Using Codex and Playwright's accessibility snapshots, I traced the failure to a portal change. MVG had moved the request button into the Deutschlandticket section and renamed it **Neue Rechnung erstellen** (Create new invoice).

I updated the browser flow to open the subscription, use the new button, and verify that exactly the requested month was selected in the dialog before submitting. When the click returned without a success message, I ran the follow-up check. It looked for the PDF and skipped a repeat request because the first attempt was already recorded.

Codex helped investigate the failure and iterate on the fix. The scheduled job runs deterministic code without a model or AI API key.

## How it works

![Animated example of the five-step workflow: sign in, check or request the invoice, follow up, verify the PDF billing period, and deliver it by email.](docs/media/invoice-workflow.gif)

1. **Authenticate locally.** Playwright opens a browser for manual sign-in and saves the session on the workstation.
2. **Check the current month.** The daily timer runs at 09:15 by default. From the third day of each month, the job first looks for a matching invoice, then requests it if needed.
3. **Follow up on pending requests.** Later runs check for the PDF. The workflow records intent before submission so an uncertain response doesn't trigger a second request.
4. **Verify the document.** The job downloads candidate PDFs and uses Python and pypdf to confirm the document covers exactly the requested calendar month.
5. **Deliver and record.** Nodemailer sends the verified PDF through configured SMTP. A local delivery record tracks the PDF hash for the recipient. An uncertain email outcome requires manual review.

The workflow keeps state locally, serializes runs with a lock, and updates state via temporary files. It depends on a valid portal session and on MVG's current interface. If the interface changes or a PDF uses an unfamiliar layout, check the portal and inspect the local logs before retrying.

## Windows setup

Requires Windows and PowerShell for scheduling, plus Node.js 22+, Python 3, and an MVG account.

```powershell
npm ci
npx playwright install chromium
python -m pip install pypdf
Copy-Item .env.example .env
npm run setup-auth
npm test
npm run monthly:check
```

In the browser opened by the setup command, sign in and open your contract. Press Enter in PowerShell once the contract is visible. The check command can inspect available invoices during the eligible scheduling window without requesting an invoice or sending email. Tests cover start-day eligibility, missed runs, pending requests across months, and avoiding repeat work on completed months.

Set the SMTP variables and recipient in the local `.env`. For Gmail, the optional `scripts/configure-gmail.ps1` helper prompts locally for an app password and keeps email disabled. Set `EMAIL_ENABLED=true` when you are ready for delivery. Then register the task while signed in to the Windows account that will run it:

```powershell
.\scripts\harden-private-files.ps1
.\scripts\security-audit.ps1
.\scripts\register-schedule.ps1
```

For an on-demand follow-up on an existing request, run `npm run monthly -- --follow-up-only`. It may email a verified pending invoice. Review `logs/scheduled.log` locally if a run fails.

## Privacy

Keep the environment file, browser session, invoice PDFs, workflow state, and logs on the machine that runs the job. The repository excludes those files and contains a blank configuration template. The sample uses the public MVG portal entry point and has no real addresses or customer identifiers.

## Résumé summary

Built an AI-assisted Node.js and Playwright workflow that automates monthly MVG invoice retrieval and delivery, with PDF billing-period verification, persistent duplicate prevention, and Windows scheduling.
