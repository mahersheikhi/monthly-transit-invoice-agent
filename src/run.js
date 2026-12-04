import { chromium } from 'playwright';
import nodemailer from 'nodemailer';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { getConfig } from './config.js';

const dryRun = process.argv.includes('--dry-run');
const noEmail = process.argv.includes('--no-email');
function argument(name) {
  const inline = process.argv.find(arg => arg.startsWith(`${name}=`));
  if (inline != null) return inline.slice(name.length + 1);
  const index = process.argv.indexOf(name);
  if (index < 0) return undefined;
  const value = process.argv[index + 1];
  if (!value || value.startsWith('--')) throw new Error(`Missing value for ${name}.`);
  return value;
}
const invoiceIndexArgument = argument('--invoice-index');
const monthArgument = argument('--month');

const invoiceIndex = invoiceIndexArgument == null ? null : Number(invoiceIndexArgument);
if (invoiceIndex != null && (!Number.isInteger(invoiceIndex) || invoiceIndex < 1)) {
  throw new Error('Use --invoice-index with a positive number, for example --invoice-index 1.');
}

function requestedMonth(value, timezone, targetMonthMode) {
  const match = value?.match(/^(\d{4})-(\d{2})$/);
  if (value && !match) throw new Error('Use --month YYYY-MM, for example --month 2026-11');
  const now = new Date();
  const formatted = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit' }).format(now);
  let [year, month] = (match ? value : formatted).split('-').map(Number);
  if (!match && targetMonthMode === 'previous_completed') {
    month -= 1;
    if (month === 0) {
      month = 12;
      year -= 1;
    }
  }
  if (month < 1 || month > 12) throw new Error('Month must be between 01 and 12');
  return { year, month, key: `${year}-${String(month).padStart(2, '0')}` };
}

function rangeFor({ year, month }) {
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const de = (day) => `${String(day).padStart(2, '0')}.${String(month).padStart(2, '0')}.${year}`;
  return { start: de(1), end: de(lastDay), lastDay };
}

function isMvgPortal(url) {
  try {
    const parsed = new URL(url);
    return (
      (parsed.hostname === 'kundenportal.mvg.de' || parsed.hostname === 'www.mvg.de')
      && parsed.pathname.includes('/kundenportal')
    );
  } catch {
    return false;
  }
}

async function readSent(file) {
  if (!existsSync(file)) return {};
  return JSON.parse(await readFile(file, 'utf8'));
}

async function writeSent(file, value) {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`);
  await rename(temporary, file);
}

async function chooseDate(page, inputId, { year, month, day }) {
  const input = page.locator(`input[id="${inputId}"]`);
  await input.locator('..').locator('span.lh-input__calender').click();

  const header = page.getByRole('button', { name: /Choose month and year|Monat und Jahr auswählen/i });
  const expected = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(Date.UTC(year, month - 1, 1))).toUpperCase();

  let selectedMonth = false;
  for (let attempts = 0; attempts < 24; attempts += 1) {
    const visibleHeader = (await header.last().innerText()).trim().toUpperCase();
    if (visibleHeader === expected) {
      selectedMonth = true;
      break;
    }
    const [visibleMonth, visibleYear] = visibleHeader.split(/\s+/);
    const visibleDate = Date.parse(`1 ${visibleMonth} ${visibleYear}`);
    const targetDate = Date.UTC(year, month - 1, 1);
    const previous = targetDate < visibleDate;
    await page.getByRole('button', {
      name: previous ? /Previous month|Vorheriger Monat/i : /Next month|Nächster Monat/i,
    }).last().click();
  }
  if (!selectedMonth) throw new Error(`Could not select ${expected} in the date picker.`);

  const calendar = page.locator('mat-calendar').last();
  await calendar.locator('button.mat-calendar-body-cell').filter({ hasText: new RegExp(`^${day}$`) }).click();
}

async function openInvoicePage(page) {
  const invoiceHeading = page.getByRole('heading', { name: /Meine Rechnungen|My invoices/i });
  if (!(await invoiceHeading.isVisible().catch(() => false))) {
    const manageContract = page.getByText(/Vertrag verwalten|Manage contract/i, { exact: true });
    if (await manageContract.isVisible().catch(() => false)) {
      await manageContract.click();
    }

    const myInvoices = page.getByRole('link', { name: /Meine Rechnungen|My invoices/i });
    if (!(await myInvoices.isVisible().catch(() => false))) {
      await myInvoices.waitFor({ state: 'visible', timeout: 30_000 });
    }
    await myInvoices.click();
    await invoiceHeading.waitFor({
      state: 'visible',
      timeout: 30_000,
    });
  }
}

async function tryDownloadReadyReceipt(page, destination, selectedInvoiceIndex) {
  await openInvoicePage(page);
  const app = page.locator('mvgde-wc-invoices');
  const contractRows = app.getByRole('button', { name: /Deutschlandticket.*Gültig/i });
  await contractRows.first().waitFor({ state: 'visible', timeout: 30_000 });
  if (await contractRows.count() !== 1) {
    throw new Error('Multiple Deutschlandticket contracts found. Select the contract in the portal; no request was made.');
  }
  const invoiceRows = app.getByRole('button', { name: /Rechnung erstellt am\s+\d{2}\.\d{2}\.\d{4}/i }).filter({ visible: true });
  if (!(await invoiceRows.first().isVisible())) await contractRows.click();
  await invoiceRows.first().waitFor({ state: 'visible', timeout: 30_000 }).catch(() => {});
  const count = await invoiceRows.count();
  if (count === 0) return false;
  if (count > 1 && selectedInvoiceIndex == null) {
    throw new Error(`MVG shows ${count} downloadable invoices without a billing-period label. Review the portal and rerun with --invoice-index N to choose a row; no file was downloaded.`);
  }
  const row = invoiceRows.nth((selectedInvoiceIndex ?? 1) - 1);
  if (!(await row.isVisible().catch(() => false))) {
    throw new Error(`Invoice row ${selectedInvoiceIndex} is not available. No file was downloaded.`);
  }
  // The whole receipt row is the download button, including its decorative icon.
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 45_000 }),
    row.click(),
  ]);
  await download.saveAs(destination);
  return true;
}

async function downloadReceipt(page, period, destination) {
  await openInvoicePage(page);
  const invoiceButton = page.getByRole('button', { name: /Rechnung anfordern|Request invoice/i });

  const monthLabel = new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(Date.UTC(period.year, period.month - 1, 1)));
  const monthButton = page.getByText(monthLabel, { exact: true }).first();
  await monthButton.waitFor({ state: 'visible', timeout: 10_000 }).catch(() => {});
  if (await monthButton.isVisible().catch(() => false)) {
    await monthButton.click();
    await invoiceButton.waitFor({ state: 'visible', timeout: 30_000 });
    await invoiceButton.click();
    return { pending: true };
  }

  await invoiceButton.waitFor({ state: 'visible', timeout: 30_000 });
  await invoiceButton.click();
  await chooseDate(page, 'abo-vertrag.proof-payments-modal.gueltig-ab--input', { ...period, day: 1 });
  await chooseDate(page, 'abo-vertrag.proof-payments-modal.gueltig-bis--input', { ...period, day: period.lastDay });

  const apply = page.getByRole('button', { name: /Übernehmen|Apply/i });
  await apply.first().click();
  const confirmation = page.getByRole('button', { name: /Übernehmen|Apply|Retrieve/i }).last();
  await confirmation.waitFor();
  const downloadPromise = page.waitForEvent('download', { timeout: 45_000 });
  await confirmation.click();
  const download = await downloadPromise;
  await download.saveAs(destination);
  return { pending: false };
}

const sendEmail = !dryRun && !noEmail;
const config = getConfig({ requireMail: sendEmail });
const month = requestedMonth(monthArgument, config.timezone, config.targetMonthMode);
const range = rangeFor(month);
const sent = await readSent(config.stateFile);
const requested = await readSent(config.requestStateFile);

if (sent[month.key] && !dryRun) {
  console.log(`Invoice ${month.key} was already sent on ${sent[month.key].sentAt}. Nothing to do.`);
  process.exit(0);
}
if (!existsSync(config.storageState)) {
  throw new Error('No saved portal session. Run npm run setup-auth first.');
}

await mkdir(path.dirname(config.lockFile), { recursive: true });
let lock;
try {
  lock = await open(config.lockFile, 'wx');
  await lock.writeFile(`${JSON.stringify({ startedAt: new Date().toISOString(), month: month.key })}\n`);
} catch (error) {
  if (error.code === 'EEXIST') throw new Error('Another invoice run is already active. Stop it or remove data/run.lock after confirming it is stale.');
  throw error;
}

let browser;
let page;

try {
  browser = await chromium.launch({ headless: config.headless });
  const context = await browser.newContext({ storageState: config.storageState, acceptDownloads: true });
  page = await context.newPage();
  await page.goto(config.contractUrl, { waitUntil: 'networkidle' });
  if (!isMvgPortal(page.url())) {
    throw new Error('Saved session has expired. Run npm run setup-auth again.');
  }
  if (dryRun) {
    console.log(`Dry run passed: signed-in MVG contract page reached for ${month.key}. No request or email was sent.`);
    process.exitCode = 0;
  } else {
    await mkdir(config.invoiceDir, { recursive: true });
    const pdfPath = path.join(config.invoiceDir, `MVG-Zahlungsnachweis-${month.key}.pdf`);
    const outcome = (requested[month.key] || invoiceIndex != null || process.argv.includes('--download-only'))
      ? { pending: !(await tryDownloadReadyReceipt(page, pdfPath, invoiceIndex)) }
      : await downloadReceipt(page, { ...month, ...range }, pdfPath);
    if (outcome.pending) {
      if (!requested[month.key]) {
        requested[month.key] = { requestedAt: new Date().toISOString() };
        await writeSent(config.requestStateFile, requested);
        console.log(`Requested the MVG receipt for ${month.key}. MVG may take up to 24 hours to provide it; no email was sent.`);
      } else {
        console.log(`MVG has not yet made the ${month.key} receipt available for download. No duplicate request or email was created.`);
      }
      process.exitCode = 0;
    } else {
      const pdfStats = await stat(pdfPath);
      const firstBytes = await readFile(pdfPath, { encoding: null });
      if (pdfStats.size < 100 || !firstBytes.subarray(0, 4).equals(Buffer.from('%PDF'))) {
        throw new Error('Downloaded file is not a valid PDF. No email was sent.');
      }
      const digest = createHash('sha256').update(await readFile(pdfPath)).digest('hex');
      if (!sendEmail) {
        console.log(`Downloaded ${path.basename(pdfPath)}. No email was sent because --no-email was selected.`);
      } else {
        const transporter = nodemailer.createTransport({
          host: config.mail.host,
          port: config.mail.port,
          secure: config.mail.secure,
          auth: { user: config.mail.user, pass: config.mail.pass },
        });
        await transporter.sendMail({
          from: config.mail.from,
          to: config.mail.to,
          subject: `MVG Zahlungsnachweis ${month.key}`,
          text: `Attached is the MVG payment receipt for ${range.start}–${range.end}.`,
          attachments: [{ filename: path.basename(pdfPath), path: pdfPath, contentType: 'application/pdf' }],
        });
        sent[month.key] = { sentAt: new Date().toISOString(), pdfPath, sha256: digest };
        await writeSent(config.stateFile, sent);
        delete requested[month.key];
        await writeSent(config.requestStateFile, requested);
        console.log(`Downloaded and emailed ${path.basename(pdfPath)}.`);
      }
    }
  }
} catch (error) {
  await mkdir(config.logDir, { recursive: true });
  const stamp = new Date().toISOString().replaceAll(':', '-');
  await page?.screenshot({ path: path.join(config.logDir, `failure-${stamp}.png`), fullPage: true }).catch(() => {});
  throw error;
} finally {
  await browser?.close();
  await lock?.close();
  await rm(config.lockFile, { force: true });
}
