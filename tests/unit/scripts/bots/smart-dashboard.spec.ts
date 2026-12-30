// @vitest-environment node
/** Keep the client payload synchronized with the signed cash and session metrics in the report. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { displayRatio, smartDashboard } from '../../../../scripts/bots/smart-dashboard';

it('reproduces the static report for the two rotating primary books with the scheduled denominator', () => {
  const dashboard = smartDashboard();
  expect(readFileSync('src/features/bot-trading/smart-simulation.json', 'utf8')).toBe(
    JSON.stringify(dashboard, null, 2) + '\n'
  );
  expect(dashboard).toMatchObject({
    strategy: 'Smart Requote',
    pair: 'XOR/DAI',
    through: '2026-12-16T06:00:00.000Z',
    capitalXor: '10',
    networkBudgetXor: '2',
    sessionHours: 336,
    minDelaySeconds: 12,
    maxDelayMinutes: 60,
    scenarios: 24,
    starts: 14,
    qualified: false,
    ordinary: {
      returnPercent: '+0.2054',
      meanCashXor: '0.020538',
      meanFeesXor: '0.043735',
      fills: 1011,
      cycles: 492,
      failures: 9,
      idle: 1436,
      open: 27,
    },
    carry: {
      returnPercent: '+0.2175',
      meanCashXor: '0.021754',
      meanFeesXor: '0.037999',
      fills: 881,
      cycles: 431,
      failures: 5,
      idle: 1506,
      open: 19,
    },
  });
  for (const book of [dashboard.ordinary, dashboard.carry]) {
    expect(book).toMatchObject({ paths: 2520, accepted: 1800, worstDrawdownBps: 791, drawdownPercent: '7.91' });
    expect(book.failedBuys + book.failedSales).toBe(book.failures);
  }
});

it('refuses report changes even when the JSON still parses', () => {
  const source = readFileSync('docs/reports/smart-requote/summary.json');
  expect(() => smartDashboard(Buffer.concat([source, Buffer.from(' ')]))).toThrow('Unverified Smart results');
});

it('rounds negative, positive and sub-unit amounts from exact integer ratios', () => {
  expect(displayRatio(49999999999999n, 10n ** 18n, 4, true)).toBe('0.0000');
  expect(displayRatio(-49999999999999n, 10n ** 18n, 4, true)).toBe('0.0000');
  expect(displayRatio(50000000000000n, 10n ** 18n, 4, true)).toBe('+0.0001');
  expect(displayRatio(-50000000000000n, 10n ** 18n, 4, true)).toBe('-0.0001');
  expect(displayRatio(999999999999999999n, 10n ** 18n, 6)).toBe('1.000000');
  expect(() => displayRatio(0n, 0n, 2)).toThrow();
});
