// @vitest-environment node
/** Check independent inclusion prices and reconcile common depths to the main ledgers. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import {
  depthAttempts,
  depthFailures,
  depthReceipt,
  type relapseDepth,
} from '../../../../scripts/bots/smart-relapse-depth';
import { relapseSale } from '../../../../scripts/bots/smart-relapse-rule';
import { retryScores } from '../../../../scripts/bots/smart-relapse-exits';
import { executionMetrics } from '../../../../scripts/bots/smart-execution-metrics';
import { HOUR, units } from '../../../../scripts/bots/smart-validation-replay';

it('reprices an unsigned retry on the same depth, including the one-unit failure boundary', () => {
  const at = 1000 * HOUR;
  const q = {
    x: 100000n,
    t: 100000n,
    held: 1000n,
    sellRate: 0n,
    minimum: 985n,
    fee: 10n,
    available: 20n,
    basis: 974n,
    target: 985n,
    lagMs: HOUR,
  };
  const ts = Array<bigint>(503).fill(q.t),
    xs = ts.slice();
  xs[51] = 90000n;
  xs.fill(90000n, 53, 80);
  const calibration = relapseSale(
    'relapse',
    q,
    xs,
    ts,
    false,
    [{ at: at - HOUR, quotedAt: at - 2 * HOUR, minimum: 985n }],
    at
  );
  const e = {
    calibration,
    at,
    lagMs: HOUR,
    side: 'sell' as const,
    action: 'wait' as const,
    input: '1000',
    minimum: '985',
    fee: '10',
  };
  const reserves = [200000n, 200000n];
  expect(depthReceipt(e, 50, 0n, reserves, reserves)).toMatchObject({
    wait: true,
    survived: true,
    misses: 1,
    impactBps: 99,
    paths: 1,
  });
  expect(depthReceipt(e, 50, 0n, [200000n, 199978n], reserves).survived).toBe(false);
  expect(() => depthReceipt(e, 100, 0n, reserves, reserves)).toThrow();
  expect(() => depthReceipt(e, 0, 0n, reserves, reserves)).toThrow();
  expect(() => depthReceipt({ ...e, action: 'submit' }, 50, 0n, reserves, reserves)).toThrow();
});
it('reproduces the delayed grants for both policies and reconciles all five paired depth diagnostics', () => {
  const root = 'docs/reports/smart-relapse';
  const data: ReturnType<typeof relapseDepth> = JSON.parse(readFileSync(root + '/depth.json', 'utf8'));
  expect(data.map((r) => r.depth)).toEqual([25, 33, 50, 75, 100]);
  const load = (arm: string, scenario: string) => {
    const dir = arm === 'next' ? 'docs/reports/smart-next' : root;
    return readFileSync(dir + '/' + arm + '/grants.csv', 'utf8')
      .trimEnd()
      .split('\n')
      .map((l) => l.split(','))
      .filter((r) => r[3] === scenario && r[4] === arm)
      .map((r) => ({
        panel: r[1],
        startMs: Date.parse(r[0]),
        phase: Number(r[2]),
        review: r[5],
        result: {
          cash: units(r[6]),
          marked: units(r[7]),
          fees: units(r[8]),
          drawdown: BigInt(r[9]),
          fills: Number(r[10]),
          losses: Number(r[11]),
          unsold: r[12] === 'true',
          failures: Number(r[13]),
          pending: r[14] === 'true',
        },
      }));
  };
  for (const item of data) {
    const scenario = item.depth === 50 ? 'delayHalf' : item.depth === 100 ? 'delay' : null;
    const a = scenario ? load('next', scenario) : [],
      b = scenario ? load('relapse', scenario) : [];
    for (const key of ['daily', 'primary'] as const) {
      const { retries, later, ...paired } = item[key];
      const details = item.detail.filter((r) => key === 'daily' || !r.phase);
      const quotes = details.flatMap((r) => r.quotes);
      expect(retryScores(quotes)).toEqual(retries);
      expect(retryScores(quotes.filter((q) => q.misses > 1))).toEqual(later);
      const n = key === 'daily' ? 177 : 14;
      const failures = item.failures[key];
      expect(failures.failed).toBe(paired.candidate.failed);
      expect(failures.failed).toBe(failures.buys + failures.firstSales + failures.repeated);
      expect(failures.repeated).toBe(
        failures.eligible.failed + failures.expiry.failed + failures.partial.failed + failures.other.failed
      );
      expect(failures.eligible.quotes).toBe(retries.quotes);
      expect(failures.eligible.failed).toBe(retries.submittedStale);
      expect(paired.candidate.grants).toBe(n);
      expect(paired.baseline.accepted).toBe(key === 'daily' ? 117 : 10);
      expect(details.reduce((v, r) => v + units(r.cashDeltaXor), 0n) / BigInt(n)).toBe(units(paired.delta.meanCashXor));
      expect(details.reduce((v, r) => v + r.failureDelta, 0)).toBe(paired.candidate.failed - paired.baseline.failed);
      if (scenario) {
        const pairedRows = a.map(({ result, ...meta }, i) => {
          const { result: candidate, ...other } = b[i];
          expect(other).toEqual(meta);
          return { ...meta, baseline: result, candidate };
        });
        expect(executionMetrics(pairedRows.filter((r) => key === 'daily' || !r.phase))).toEqual(paired);
      }
    }
  }
});

it('counts protected retries through expiry and resets the failure sequence on a settled partial fill', () => {
  const orders = [1, 5, 9, 15, 20, 25, 332].map((h, i) => ({
    at: h * HOUR,
    lagMs: HOUR,
    side: i < 2 ? ('buy' as const) : ('sell' as const),
    action: 'submit' as const,
    input: '5',
    minimum: '4',
    fee: '1',
  }));
  const receipts = orders.map(({ at, side }, i) => ({
    timestamp: at + HOUR,
    quotedAt: at,
    side,
    ...(i === 1 ? {} : i === 4 ? { partial: true } : { reason: 'slippage' }),
  }));
  const attempts = depthAttempts(orders, receipts, 0, 1);
  expect(attempts.map((a) => a.gate)).toEqual(['buy', 'buy', 'initial', 'other', 'partial', 'initial', 'expiry']);
  expect(depthFailures(attempts)).toEqual({
    failed: 5,
    buys: 1,
    firstSales: 2,
    repeated: 2,
    repeatHours: 2,
    eligible: { quotes: 0, failed: 0 },
    expiry: { quotes: 1, failed: 1 },
    partial: { quotes: 1, failed: 0 },
    other: { quotes: 1, failed: 1 },
  });
  expect(() => depthAttempts(orders, [...receipts, receipts[0]], 0, 1)).toThrow();
  expect(() => depthAttempts(orders, [{ ...receipts[0], timestamp: orders[0].at }], 0, 1)).toThrow();
});
