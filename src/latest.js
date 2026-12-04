import { chromium } from 'playwright';
import nodemailer from 'nodemailer';
import { createHash } from 'node:crypto';
import { mkdir, open, readFile, writeFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { getConfig } from './config.js';

const noEmail = process.argv.includes('--no-email');
const config = getConfig({ requireMail: !noEmail });
const recipient = config.mail?.to;
await mkdir(path.dirname(config.lockFile), { recursive: true });
const lock = await open(config.lockFile, 'wx');
let browser;
try {
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ storageState: config.storageState, acceptDownloads: true });
  await page.goto(config.contractUrl, { waitUntil: 'networkidle' });
  const manage = page.getByText(/Vertrag verwalten|Manage contract/i, { exact: true });
  if (await manage.isVisible()) await manage.click();
  await page.getByRole('link', { name: /Meine Rechnungen|My invoices/i }).click();
  const app = page.locator('mvgde-wc-invoices');
  const contracts = app.getByRole('button', { name: /Deutschlandticket.*Gültig/i });
  await contracts.first().waitFor({ timeout: 30000 });
  if (await contracts.count() !== 1) throw new Error('Expected exactly one Deutschlandticket contract.');
  const rows = app.getByRole('button', { name: /Rechnung erstellt am\s+\d{2}\.\d{2}\.\d{4}/i }).filter({ visible: true });
  if (!(await rows.first().isVisible())) await contracts.click();
  await rows.first().waitFor({ timeout: 30000 });
  const dates = (await rows.allTextContents()).map((text, index) => {
    const match = text.match(/Rechnung erstellt am\s+(\d{2})\.(\d{2})\.(\d{4})/i);
    if (!match) throw new Error('Invoice creation date could not be parsed.');
    return { index, date: `${match[3]}-${match[2]}-${match[1]}` };
  }).sort((a, b) => b.date.localeCompare(a.date));
  const latest = dates[0];
  // Preserve portal order when multiple receipts share the newest creation date.
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 45000 }), rows.nth(latest.index).click()]);
  const temporaryPath = await download.path();
  const content = await readFile(temporaryPath);
  if (content.length < 100 || content.subarray(0, 4).toString() !== '%PDF') throw new Error('Download is not a PDF.');
  const digest = createHash('sha256').update(content).digest('hex');
  await mkdir(config.invoiceDir, { recursive: true });
  const filename = `MVG-Rechnung-erstellt-${latest.date}-${digest.slice(0, 12)}.pdf`;
  const pdfPath = path.join(config.invoiceDir, filename);
  // Existing PDFs may be open in a reader; never overwrite them.
  try { await writeFile(pdfPath, content, { flag: 'wx' }); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  console.log(`Latest available invoice created ${latest.date}; PDF validated and saved.`);
  if (!noEmail) {
    const stateFile = path.join(config.root, 'data', 'latest-deliveries.json');
    let state;
    try { state = JSON.parse(await readFile(stateFile, 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; state = {}; }
    const key = `${recipient}:${digest}`;
    if (state[key]) {
      console.log('This invoice was already emailed to the requested recipient; skipped.');
    } else {
      const transport = nodemailer.createTransport({
        host: config.mail.host, port: config.mail.port, secure: config.mail.secure,
        auth: { user: config.mail.user, pass: config.mail.pass },
      });
      try {
        const result = await transport.sendMail({
          from: config.mail.from, to: recipient,
          subject: `MVG Rechnung – erstellt am ${latest.date}`,
          text: 'Attached is your latest available MVG invoice.',
          attachments: [{ filename, content, contentType: 'application/pdf' }],
        });
        if (!result.accepted?.length) throw new Error('Recipient was not accepted.');
      } catch { throw new Error('SMTP delivery failed or is uncertain; check the mailbox before retrying.'); }
      finally { transport.close(); }
      state[key] = { sentAt: new Date().toISOString(), createdDate: latest.date, pdfPath };
      await writeFile(`${stateFile}.tmp`, `${JSON.stringify(state, null, 2)}\n`);
      await rename(`${stateFile}.tmp`, stateFile);
      console.log('Emailed latest invoice to the configured recipient; delivery recorded.');
    }
  } else console.log('No email sent. No invoice requested.');
} finally {
  await browser?.close();
  await lock.close();
  await rm(config.lockFile, { force: true });
}
