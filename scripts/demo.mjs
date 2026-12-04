import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, rmdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectInvoicePeriod } from '../src/invoice-period.js';
import { workMonths } from '../src/monthly-policy.js';

const month = '2026-04';
const scenarios = [
  { day: '02', state: {}, label: 'Before the start day' },
  { day: '03', state: {}, label: 'New monthly invoice' },
  { day: '04', state: { [month]: { phase: 'requested' } }, label: 'Request pending' },
  { day: '05', state: { [month]: { phase: 'sent' } }, label: 'Delivery recorded' },
];

console.log('Scheduling demo (sample workflow states)');
for (const { day, state, label } of scenarios) {
  const date = { year: '2026', month: '04', day };
  const queue = workMonths(state, date);
  const action = queue.length === 0
    ? 'nothing due'
    : state[month]
      ? 'check for the PDF'
      : 'look for the PDF or start a request';
  console.log(`${month}-${day} | ${label} | ${action}`);
}

const fixtureGenerator = fileURLToPath(new URL('./demo-fixtures.py', import.meta.url));
const directory = await mkdtemp(path.join(os.tmpdir(), 'transit-invoice-demo-'));
const fixtures = [
  { name: 'march.pdf', period: '2026-03', matches: false },
  { name: 'april.pdf', period: '2026-04', matches: true },
];

try {
  execFileSync('python', [fixtureGenerator, directory], { stdio: 'inherit', windowsHide: true });
  console.log(`\nPDF verification (target month ${month})`);
  for (const fixture of fixtures) {
    const result = await inspectInvoicePeriod(path.join(directory, fixture.name), month);
    assert.deepEqual(result, { periods: [fixture.period], matches: fixture.matches });
    const outcome = result.matches ? 'accepted' : 'rejected';
    console.log(`${fixture.name} | billing period ${result.periods[0]} | ${outcome}`);
  }
} finally {
  for (const { name } of fixtures) await rm(path.join(directory, name), { force: true });
  await rmdir(directory);
}
