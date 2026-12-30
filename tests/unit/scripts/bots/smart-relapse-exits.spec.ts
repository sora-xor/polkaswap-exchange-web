// @vitest-environment node
/** Synthetic retry evidence plus reconciliation to the completed development study. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { missedSales, relapseExits, retryScores } from '../../../../scripts/bots/smart-relapse-exits';
import { HOUR, units } from '../../../../scripts/bots/smart-validation-replay';

const order = { side: 'sell', at: 4 * HOUR, action: 'submit', minimum: '125' } as const;
const failure = { side: 'sell', quotedAt: order.at, timestamp: 5 * HOUR } as const;

it('recovers each paid miss on this lot before the decision with only timestamps and signed minimum', () => {
  const events = [
    order,
    { ...order, at: 6 * HOUR, action: 'wait' as const },
    { ...order, at: 7 * HOUR, minimum: '135' },
  ];
  const failed = [
    { ...failure, quotedAt: 7 * HOUR, timestamp: 8 * HOUR },
    { ...failure, quotedAt: 0, timestamp: HOUR },
    { ...failure, side: 'buy' as const, quotedAt: 2 * HOUR, timestamp: 3 * HOUR },
    failure,
    { ...failure, quotedAt: 9 * HOUR, timestamp: 10 * HOUR },
  ];
  expect(missedSales({ events, failed }, 3 * HOUR, 10 * HOUR)).toEqual([
    { at: 5 * HOUR, quotedAt: 4 * HOUR, minimum: 125n },
    { at: 8 * HOUR, quotedAt: 7 * HOUR, minimum: 135n },
  ]);
  expect(missedSales({ events, failed }, 3 * HOUR, 5 * HOUR)).toEqual([]);
});

it('requires a unique signed sale and one-hour receipt for each prior failure', () => {
  for (const events of [[], [order, order], [{ ...order, action: 'wait' as const }], [{ ...order, minimum: '0' }]]) {
    expect(() => missedSales({ events, failed: [failure] }, 3 * HOUR, 6 * HOUR)).toThrow();
  }
  const bad = { ...failure, timestamp: failure.timestamp - 1 };
  expect(() => missedSales({ events: [order], failed: [bad] }, 3 * HOUR, 6 * HOUR)).toThrow();
  expect(() => missedSales({ events: [order], failed: [failure] }, order.at, 6 * HOUR)).toThrow();
});

const miss = { at: HOUR, priorBps: 7500, fillBps: 2500, survived: false, feeXor: '0.100020612589707326', wait: false };

it('scores repeated failures by order and quote hour and removes a whole hour from the comparison', () => {
  const s = retryScores([miss, { ...miss, wait: true }, { ...miss, at: 2 * HOUR, survived: true }]);
  expect(s).toMatchObject({
    quotes: 3,
    quoteHours: 2,
    submittedStale: 1,
    submittedFill: 1,
    skippedStale: 1,
    avoidedMissFeesXor: miss.feeXor,
    perHour: { observedRepeat: 0.5, priorRepeat: 0.25, calibratedRepeat: 0.75, brierImprovement: 0 },
    stability: {
      improvedHours: 1,
      worseHours: 1,
      tiedHours: 0,
      bestHour: HOUR,
      worstHour: 2 * HOUR,
      withoutBest: -0.5,
      withoutWorst: 0.5,
    },
  });
  expect(s.perQuote?.observedRepeat).toBeCloseTo(2 / 3);
  expect(s.perQuote?.brierImprovement).toBeCloseTo(1 / 6);
  expect(retryScores([{ ...miss, fillBps: 7500 }]).stability).toMatchObject({
    tiedHours: 1,
    withoutBest: null,
    withoutWorst: null,
  });
  expect(retryScores([])).toMatchObject({
    perQuote: null,
    perHour: null,
    stability: { bestHour: null, worstHour: null },
  });
});

it('reconstructs all eligible retries at both depths and matches every published forecast and receipt', () => {
  const dir = 'docs/reports/smart-relapse';
  const scores = relapseExits(dir);
  expect(scores).toHaveLength(6);
  for (const { disjoint, daily, rows } of scores) {
    expect(daily.all.quotes).toBe(rows.length);
    expect(disjoint.all.quotes).toBe(rows.filter((r) => !r.phase).length);
    for (const r of rows) {
      expect(r.priorMisses).toBeGreaterThan(0);
      expect(r.lastMissAt).toBeGreaterThan(r.buyAt);
      expect(r.lastMissAt).toBeLessThan(r.at);
      expect(r.wait && r.previousWait).toBe(false);
      expect(!!r.recovery).toBe(r.wait);
    }
    for (const s of [disjoint, daily]) {
      const { saleEvents, initial, protectedRetries, all, firstRetry, subsequent, submitted, waits, recovery, bands } =
        s;
      expect(initial + protectedRetries + all.quotes).toBe(saleEvents);
      expect(firstRetry.quotes + subsequent.quotes).toBe(all.quotes);
      expect(s.supported.quotes + s.unsupported.quotes).toBe(all.quotes);
      expect(s.unsupported.skippedStale + s.unsupported.skippedFill).toBe(0);
      expect(submitted.quotes + waits.quotes).toBe(all.quotes);
      expect(submitted.submittedStale + submitted.submittedFill).toBe(submitted.quotes);
      expect(waits.skippedFill + waits.skippedStale).toBe(waits.quotes);
      expect(recovery.all.sold + recovery.all.open).toBe(waits.quotes);
      expect(recovery.skippedStale.lots).toBe(waits.skippedStale);
      expect(recovery.skippedFill.lots).toBe(waits.skippedFill);
      expect(units(recovery.skippedFill.waitMinusSaleXor)).toBe(
        units(recovery.skippedFill.cashXor) - units(recovery.skippedFill.foregoneNetXor)
      );
      for (const group of [bands.prior, bands.calibrated])
        expect(group.reduce((n, b) => n + b.quotes, 0)).toBe(all.quotes);
    }
  }
  expect(JSON.stringify(scores, null, 2) + '\n').toBe(readFileSync(dir + '/exits.json', 'utf8'));
}, 120000);
it('scores unchanged Screen and Next signatures without backdating any hypothetical waits', () => {
  const dir = 'docs/reports/smart-relapse';
  const reference = relapseExits(dir, true);
  expect(reference).toHaveLength(4);
  expect(new Set(reference.map((r) => r.arm))).toEqual(new Set(['screen', 'next']));
  for (const { rows, daily } of reference) {
    expect(daily.waits.quotes).toBe(0);
    expect(daily.submitted.quotes).toBe(rows.length);
    for (const r of rows) {
      expect(r.repeats).toBeLessThanOrEqual(r.pairs);
      expect(r.signal).toBe(r.value);
      expect(r.wait || r.previousWait).toBe(false);
      expect(r.recovery).toBeNull();
    }
  }
  expect(JSON.stringify(reference, null, 2) + '\n').toBe(readFileSync(dir + '/reference.json', 'utf8'));
}, 120000);
