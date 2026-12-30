// @vitest-environment node
/** Independent reconstruction of the first delayed bid and unsubmitted quotes. */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { auditQuote } from '../../../../scripts/bots/smart-arrival-audit';

const costs = { buyRate: 0n, saleRate: 0n, buyFee: 1n, saleFee: 1n };
const buy = { x: 9900n, t: 10000n },
  sale = { x: 20000n, t: 10000n };

it('requires a signed receipt, a distinct sale decision and one more hour to settle', () => {
  expect(auditQuote([buy, buy, sale, sale], 100n, 99n, costs)).toEqual({
    fills: true,
    received: '99',
    full: true,
    half: true,
  });
  expect(auditQuote([buy, buy, sale], 100n, 99n, costs)).toMatchObject({ fills: true, full: false, half: false });
  expect(auditQuote([buy, buy, sale, buy], 100n, 99n, costs)).toMatchObject({ fills: true, full: false, half: false });
  expect(auditQuote([buy, sale, sale, sale], 100n, 99n, costs)).toEqual({
    fills: false,
    received: null,
    full: false,
    half: false,
  });
  expect(() => auditQuote([buy, buy], 100n, 98n, costs)).toThrow(/minimum/);
});
it('enforces the whole-sale impact ceiling under a reserve contraction', () => {
  const thin = { x: 6000n, t: 3000n };
  expect(auditQuote([buy, buy, thin, thin], 100n, 99n, costs)).toMatchObject({ fills: true, full: true, half: false });
});
it('matches all approved hourly opening traces and the committed hindsight diagnostic', () => {
  const result = execFileSync(process.execPath, ['--import', 'tsx', 'scripts/bots/smart-arrival-audit.ts'], {
    encoding: 'utf8',
  });
  expect(result).toBe(readFileSync('docs/reports/smart-arrival/audit.json', 'utf8'));
}, 30000);
