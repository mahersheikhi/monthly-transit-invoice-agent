import nodemailer from 'nodemailer';
import { createHash } from 'node:crypto';
import { mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { getConfig } from './config.js';

const month = process.argv[2];
if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month ?? '')) throw new Error('Use node src/send-existing.js YYYY-MM');
const config = getConfig();
await mkdir(path.dirname(config.lockFile), { recursive: true });
const lock = await open(config.lockFile, 'wx');
try {
  let sent;
  try { sent = JSON.parse(await readFile(config.stateFile, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; sent = {}; }
  if (sent[month]) {
    console.log(`Invoice ${month} was already sent. Nothing to do.`);
  } else {
    const filename = `MVG-Zahlungsnachweis-${month}.pdf`;
    const pdfPath = path.join(config.invoiceDir, filename);
    const content = await readFile(pdfPath);
    if (content.length < 100 || content.subarray(0, 4).toString() !== '%PDF') throw new Error('Local invoice is not a valid PDF.');
    const transporter = nodemailer.createTransport({
      host: config.mail.host, port: config.mail.port, secure: config.mail.secure,
      auth: { user: config.mail.user, pass: config.mail.pass },
    });
    try {
      const result = await transporter.sendMail({
        from: config.mail.from, to: config.mail.to,
        subject: `MVG Zahlungsnachweis ${month}`,
        text: `Attached is the MVG payment receipt saved for ${month}.`,
        attachments: [{ filename, content, contentType: 'application/pdf' }],
      });
      if (!result.accepted?.length) throw new Error('No recipient accepted.');
    } catch {
      throw new Error('SMTP delivery did not complete successfully. Check the mailbox before retrying.');
    } finally { transporter.close(); }
    sent[month] = { sentAt: new Date().toISOString(), pdfPath, sha256: createHash('sha256').update(content).digest('hex') };
    const temporary = `${config.stateFile}.tmp`;
    await writeFile(temporary, `${JSON.stringify(sent, null, 2)}\n`);
    await rename(temporary, config.stateFile);
    console.log(`Emailed ${filename} to the configured recipient. Delivery recorded.`);
  }
} finally {
  await lock.close();
  await rm(config.lockFile, { force: true });
}
