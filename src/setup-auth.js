import { chromium } from 'playwright';
import { createInterface } from 'node:readline/promises';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { getConfig } from './config.js';

const config = getConfig({ requireMail: false });
await mkdir(path.dirname(config.storageState), { recursive: true });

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

const browser = await chromium.launch({ headless: false });
const context = await browser.newContext();
const page = await context.newPage();
await page.goto(config.contractUrl);

console.log('Sign in manually, then make sure the MVG contract page is visible.');
const prompt = createInterface({ input: process.stdin, output: process.stdout });
await prompt.question('Press Enter only after you are signed in and on the contract page: ');
prompt.close();

const portalPages = context.pages().filter((openPage) => isMvgPortal(openPage.url()));
const portalPage = portalPages.at(-1);
if (!portalPage) {
  await browser.close();
  throw new Error('MVG customer portal was not found in an open tab.');
}

await context.storageState({ path: config.storageState });
await browser.close();
console.log(`Saved session to ${existsSync(config.storageState) ? config.storageState : 'unknown location'}`);
