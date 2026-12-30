// @vitest-environment node
/** Independent checks for the retrospective timing report, including rejected orders. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import {
  accessSummary,
  assessAccess,
  firstCash,
  observedAccess,
  openingCap,
  missedAccess,
} from '../../../../scripts/bots/smart-bid-access';
import { bidPlan } from '../../../../scripts/bots/smart-bid-model';
import { units, HOUR } from '../../../../scripts/bots/smart-validation-replay';

const pool = { x: 100000n, t: 100000n };
const prices = { at: HOUR, input: '1000', minimum: '985', fee: '100' };
const review = { buyRate: 0n, lotCap: 2000n, impact: 4n, hoursLeft: 168 };
const settled = observedAccess(prices, [pool, pool, pool], review);

it('scales the reviewed XOR balance into codec DAI and rounds up by at most one base unit', () => {
  expect(openingCap(10n ** 36n)).toBe(units('10'));
  expect(openingCap(25n * 10n ** 34n)).toBe(units('40'));
  expect(openingCap(3n * 10n ** 36n)).toBe(units('3.333333333333333334'));
  expect(() => openingCap(0n)).toThrow();
  expect(() => observedAccess(prices, [pool, pool, pool], { ...review, lotCap: 984n })).toThrow();
});
it('separates a worse available lot from a new signature that would itself miss inclusion', () => {
  expect(settled).toEqual({ now: true, later: true, stale: false, lostToStaleness: false });
  expect(observedAccess(prices, [pool, { ...pool, t: 95000n }, pool], review)).toMatchObject({
    stale: true,
    now: false,
    later: false,
  });
  expect(observedAccess(prices, [pool, { ...pool, t: 105000n }, pool], review)).toMatchObject({
    now: true,
    later: false,
    lostToStaleness: true,
  });
  expect(observedAccess(prices, [pool, pool, pool], { ...review, hoursLeft: 25 })).toMatchObject({
    now: true,
    later: false,
    lostToStaleness: false,
  });
  expect(() => observedAccess({ ...prices, minimum: '984' }, [pool, pool, pool], review)).toThrow('Wrong signed price');
});
const order = { at: HOUR, input: String(units('1')), minimum: String(units('10')), fee: String(units('0.1')) };
const buy = {
  side: 'buy' as const,
  input: '1',
  output: '10',
  price: '0.1',
  fee: '0.1',
  pnlPercent: '0',
  impactPercent: '1',
  quotedAt: HOUR,
  timestamp: 2 * HOUR,
};
const paid = {
  side: 'sell' as const,
  decisionAt: 3 * HOUR,
  quotedAt: 3 * HOUR,
  timestamp: 4 * HOUR,
  fee: '0.1',
  reason: 'slippage' as const,
};
it('closes the first lot only, deducting stale fees and excluding later profits', () => {
  const sale = { ...buy, side: 'sell' as const, input: '10', output: '1.4', timestamp: 6 * HOUR, quotedAt: 5 * HOUR };
  const later = { ...buy, quotedAt: 7 * HOUR, timestamp: 8 * HOUR };
  expect(firstCash(order, { fills: [sale, buy, later], failed: [paid] })).toEqual({
    cash: units('0.1'),
    stale: false,
    profit: true,
    open: false,
  });
  expect(firstCash(order, { fills: [buy], failed: [paid] })).toEqual({
    cash: units('-1.2'),
    stale: false,
    profit: false,
    open: true,
  });
  const missed = { ...paid, decisionAt: HOUR, quotedAt: HOUR, timestamp: 2 * HOUR, side: 'buy' as const };
  expect(firstCash(order, { fills: [later], failed: [missed] })).toEqual({
    cash: units('-0.1'),
    stale: true,
    profit: false,
    open: false,
  });
  expect(() => firstCash(order, { fills: [later], failed: [] })).toThrow('Wrong first receipt');
  expect(() => firstCash(order, { fills: [], failed: [{ ...missed, reason: 'failed' }] })).toThrow('Unexpected forced');
});
it('leaves unsigned and unknown bids out of the score and exposes repeated quote hours', () => {
  const series = Array<bigint>(503).fill(pool.x);
  const terms = {
    ...pool,
    opening: true,
    maximum: 3000n,
    ceiling: 1200n,
    lotCap: 2000n,
    available: 2000n,
    limitBps: 400n,
    gain: 0n,
    remainingMs: 169 * HOUR,
    costs: { buyFee: 100n, sellFee: 100n, buyRate: 0n, sellRate: 0n, slip: 5n * 10n ** 17n },
  };
  const plan = bidPlan(1000n, 985n, series, series, terms, HOUR, HOUR);
  const gate = { ...prices, action: 'opening', admitted: true, decision: 'keep' as const, incumbent: true, plan };
  const unsigned = { ...settled, gate: { ...gate, admitted: false } };
  expect(accessSummary([unsigned], true)).toMatchObject({ quotes: 1, submitted: 0, stale: null, profit: null });
  const winner = { ...settled, gate, receipt: { stale: false, profit: true, open: false, cash: units('0.5') } };
  const failed = {
    ...winner,
    gate: { ...gate, at: 3 * HOUR },
    receipt: { stale: true, profit: false, open: false, cash: units('-0.1') },
  };
  const unknown = {
    ...winner,
    gate: { ...gate, plan: { signal: plan.signal, status: 'unknown' as const, pairs: [] } },
  };
  expect(accessSummary([winner, winner, failed, unknown, unsigned], false)).toMatchObject({
    quotes: 5,
    submitted: 4,
    unknown: 1,
    hours: 2,
    firstCashXor: '1.4',
    profit: { n: 3, hours: 2, forecast: 0, observed: 2 / 3, brier: 2 / 3, hourWeightedBrier: 0.5 },
    stale: { n: 3, hours: 2, forecast: 0, observed: 1 / 3, brier: 1 / 3, hourWeightedBrier: 0.5 },
  });
});
it('counts opportunity at the account level and only counts shared sale hours once', () => {
  const opportunity = { at: 10 * HOUR, now: true, later: false, exit: 20 * HOUR };
  const second = { ...opportunity, at: 11 * HOUR, later: true, nextExit: 21 * HOUR };
  expect(
    missedAccess([
      [],
      [{ at: HOUR, now: false, later: false }],
      [{ at: 2 * HOUR, now: true, later: true }],
      [opportunity],
      [opportunity, second],
    ])
  ).toEqual({
    sessions: 5,
    noQuote: 1,
    noFill: 1,
    noExit: 1,
    possible: 2,
    possibleAfterRecheck: 1,
    onlyNow: 1,
    uniqueQuotes: 2,
    uniqueFirstSales: 1,
  });
});
it('reproduces both delayed access summaries directly from matched development receipts', () => {
  const dir = 'docs/reports/smart-bid/';
  expect(assessAccess(dir + 'fills.json')).toEqual(JSON.parse(readFileSync(dir + 'access.json', 'utf8')));
}, 60000);
