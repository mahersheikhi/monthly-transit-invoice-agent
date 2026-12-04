import { chromium } from 'playwright';
import nodemailer from 'nodemailer';
import { createHash } from 'node:crypto';
import { mkdir, open, readFile, writeFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { getConfig } from './config.js';
import { inspectInvoicePeriod } from './invoice-period.js';
import { workMonths } from './monthly-policy.js';

const checkOnly = process.argv.includes('--check-only');
const testCurrent = process.argv.includes('--test-current');
const followUpOnly = process.argv.includes('--follow-up-only');
const config = getConfig({ requireMail: !checkOnly });
const recipient = config.mail?.to;
async function load(file) {
  try { return JSON.parse(await readFile(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return {}; throw error; }
}
async function save(file, data) {
  await writeFile(`${file}.tmp`, JSON.stringify(data, null, 2) + '\n');
  await rename(`${file}.tmp`, file);
}
await mkdir(path.dirname(config.lockFile), { recursive: true });
const lock = await open(config.lockFile, 'wx');
let browser;
try {
  const stateFile = path.join(config.root, 'data', testCurrent ? 'monthly-test-workflow.json' : 'monthly-workflow.json');
  const state = await load(stateFile);
  const dateParts = Object.fromEntries(new Intl.DateTimeFormat('en', {
    timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date()).filter(p => p.type !== 'literal').map(p => [p.type, p.value]));
  const months = followUpOnly
    ? Object.keys(state).filter(month => state[month].phase !== 'sent')
    : workMonths(state, dateParts);
  if (months.length) {
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ storageState: config.storageState, acceptDownloads: true });
    for (const month of months) {
      if (state[month]?.phase === 'sending') {
        console.log(`${month}: delivery outcome needs manual review; no duplicate email attempted.`);
        continue;
      }
      const page = await context.newPage();
      try {
        await page.goto(config.contractUrl, { waitUntil: 'networkidle' });
        const manage = page.getByText(/Vertrag verwalten|Manage contract/i, { exact: true });
        if (await manage.isVisible()) await manage.click();
        await page.getByRole('link', { name: /Meine Rechnungen|My invoices/i }).click();
        const app = page.locator('mvgde-wc-invoices');
        const contracts = app.getByRole('button', { name: /Deutschlandticket/i }).filter({ visible: true });
        await contracts.first().waitFor({ timeout: 30000 });
        if (await contracts.count() !== 1) throw new Error('Expected exactly one contract.');
        const rows = app.getByRole('button', { name: /Rechnung erstellt am\s+\d{2}\.\d{2}\.\d{4}/i }).filter({ visible: true });
        if (!(await rows.first().isVisible())) await contracts.click();
        await rows.first().waitFor({ timeout: 15000 }).catch(() => {});
        const candidates = (await rows.allTextContents()).map((text, index) => {
          const m = text.match(/erstellt am\s+(\d{2})\.(\d{2})\.(\d{4})/i);
          return { index, date: m ? `${m[3]}-${m[2]}-${m[1]}` : '' };
        }).filter(row => row.date >= `${month}-01`).sort((a, b) => b.date.localeCompare(a.date));
        let found;
        // This explicit one-time test intentionally requests the month again first.
        for (const candidate of testCurrent && !state[month] ? [] : candidates) {
          const [download] = await Promise.all([page.waitForEvent('download', { timeout: 45000 }), rows.nth(candidate.index).click()]);
          const file = await download.path();
          const content = await readFile(file);
          if (content.length < 100 || content.subarray(0, 4).toString() !== '%PDF') throw new Error('Invalid invoice PDF.');
          const { matches } = await inspectInvoicePeriod(file, month);
          if (matches) { found = content; break; }
        }
        if (found) {
          const digest = createHash('sha256').update(found).digest('hex');
          console.log(`${month}: available PDF billing period verified.`);
          if (checkOnly) continue;
          const previousDeliveriesFile = path.join(config.root, 'data', 'latest-deliveries.json');
          const previousDeliveries = await load(previousDeliveriesFile);
          if (!testCurrent && previousDeliveries[`${recipient}:${digest}`]) {
            state[month] = { phase: 'sent', sha256: digest, sentAt: previousDeliveries[`${recipient}:${digest}`].sentAt };
            await save(stateFile, state);
            console.log(`${month}: already delivered to recipient; skipped.`);
            continue;
          }
          const filename = `MVG-Rechnung-${month}-${digest.slice(0, 12)}.pdf`;
          await mkdir(config.invoiceDir, { recursive: true });
          try { await writeFile(path.join(config.invoiceDir, filename), found, { flag: 'wx' }); }
          catch (error) { if (error.code !== 'EEXIST') throw error; }
          state[month] = { ...state[month], phase: 'sending', sha256: digest };
          await save(stateFile, state);
          const transport = nodemailer.createTransport({ host: config.mail.host, port: config.mail.port, secure: config.mail.secure, auth: { user: config.mail.user, pass: config.mail.pass } });
          try {
            const result = await transport.sendMail({ from: config.mail.from, to: recipient, subject: `MVG Rechnung ${month}`, text: `Attached is your MVG invoice for ${month}.`, attachments: [{ filename, content: found, contentType: 'application/pdf' }] });
            if (!result.accepted?.length) throw new Error('Recipient not accepted.');
          } catch { throw new Error('Email outcome requires manual review before retrying.'); }
          finally { transport.close(); }
          const sentAt = new Date().toISOString();
          previousDeliveries[`${recipient}:${digest}`] = { sentAt, billingMonth: month };
          await save(previousDeliveriesFile, previousDeliveries);
          state[month] = { ...state[month], phase: 'sent', sentAt };
          await save(stateFile, state);
          console.log(`${month}: invoice emailed and recorded.`);
        } else if (state[month]) {
          console.log(`${month}: waiting for the requested invoice; no repeated request.`);
        } else if (checkOnly) {
          console.log(`${month}: no matching invoice; check-only mode made no request.`);
        } else {
          const oldRequests = await load(config.requestStateFile);
          if (!testCurrent && oldRequests[month]) {
            state[month] = { phase: 'requested', requestedAt: oldRequests[month].requestedAt };
            await save(stateFile, state);
            console.log(`${month}: existing request adopted; no duplicate request.`);
            continue;
          }
          await app.getByRole('button', { name: /Neue Rechnung erstellen|^Rechnung anfordern$/i }).click();
          const dialog = page.getByRole('dialog', { name: /Rechnungszeitraum auswählen/i });
          const [year, number] = month.split('-').map(Number);
          const label = new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(year, number - 1, 1)));
          const selectedMonths = dialog.getByRole('checkbox', { checked: true });
          const targetMonth = dialog.getByRole('checkbox', { name: label, exact: true });
          await targetMonth.waitFor();
          while (await selectedMonths.count()) await selectedMonths.first().uncheck();
          await targetMonth.check();
          if (await selectedMonths.count() !== 1 || !(await targetMonth.isChecked())) throw new Error('Expected exactly the requested invoice month to be selected.');
          const submit = dialog.getByRole('button', { name: /^Rechnung anfordern$/i });
          await submit.waitFor();
          await submit.and(page.locator(':enabled')).waitFor({ state: 'visible', timeout: 30000 });
          // Persist intent BEFORE submitting. Uncertain outcomes are polled, never re-requested.
          state[month] = { phase: 'requesting', requestedAt: new Date().toISOString() };
          await save(stateFile, state);
          if (!testCurrent) {
            oldRequests[month] = { requestedAt: state[month].requestedAt };
            await save(config.requestStateFile, oldRequests);
          }
          await submit.click();
          // Allow the asynchronous portal submission to settle before closing the page.
          await page.waitForLoadState('networkidle');
          await page.getByText(/erfolgreich|wurde.*angefordert/i).first().waitFor({ state: 'visible', timeout: 30000 });
          console.log(`${month}: portal confirmed the invoice request.`);
          state[month].phase = 'requested';
          await save(stateFile, state);
          console.log(`${month}: invoice requested; follow-up checks will wait for the matching PDF.`);
        }
      } finally { await page.close(); }
    }
  } else console.log('No monthly request or pending delivery is due.');
} catch (error) {
  console.error('Monthly workflow stopped safely. Check session, portal availability and workflow state locally.');
  console.error(error.name, error.stack?.split('\n').filter(line => line.trim().startsWith('at ') && line.includes('monthly.js')).join('\n'));
  process.exitCode = 1;
} finally {
  await browser?.close();
  await lock.close();
  await rm(config.lockFile, { force: true });
}
