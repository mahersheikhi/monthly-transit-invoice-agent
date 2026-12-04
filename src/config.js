import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing ${name} in .env`);
  return value;
}

export function getConfig({ requireMail = true } = {}) {
  const config = {
    root,
    contractUrl: required('PORTAL_CONTRACT_URL'),
    headless: process.env.HEADLESS !== 'false',
    timezone: process.env.TIMEZONE || 'Europe/Berlin',
    storageState: path.join(root, 'auth', 'mvg-storage-state.json'),
    invoiceDir: path.join(root, 'invoices'),
    stateFile: path.join(root, 'data', 'sent.json'),
    requestStateFile: path.join(root, 'data', 'requested.json'),
    logDir: path.join(root, 'logs'),
    lockFile: path.join(root, 'data', 'run.lock'),
    targetMonthMode: process.env.TARGET_MONTH_MODE || 'previous_completed',
  };

  if (!requireMail) return config;
  if (process.env.EMAIL_ENABLED !== 'true') {
    throw new Error('Email delivery is disabled. Set EMAIL_ENABLED=true in .env only after a successful manual PDF review.');
  }
  return {
    ...config,
    mail: {
      host: required('SMTP_HOST'),
      port: Number(required('SMTP_PORT')),
      secure: process.env.SMTP_SECURE !== 'false',
      user: required('SMTP_USER'),
      pass: required('SMTP_PASS'),
      from: required('SMTP_FROM'),
      to: required('RECIPIENT_EMAIL'),
    },
  };
}
