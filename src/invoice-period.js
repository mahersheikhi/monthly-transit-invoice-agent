import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const extractor = fileURLToPath(new URL('../scripts/invoice-period.py', import.meta.url));

export async function inspectInvoicePeriod(pdfPath, expectedMonth) {
  const { stdout } = await execute('python', [extractor, pdfPath], { windowsHide: true });
  const periods = JSON.parse(stdout);
  return { periods, matches: periods.length === 1 && periods[0] === expectedMonth };
}
