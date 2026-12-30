// @vitest-environment node
/** Synthetic post-score reports only. No market data or order model is loaded. */
import { expect, it } from 'vitest';
import { sizingVerdict } from '../../../../scripts/bots/smart-sizing-verdict';

const base = {
  directFills: true,
  directCash: true,
  directIdle: true,
  moreFills: true,
  moreCash: true,
  moreMarked: true,
  fewerFailures: true,
  feeOnly: true,
  drawdown: true,
  unsold: true,
};
const cohorts = ['direct', 'delay', 'delayHalf'].flatMap((scenario) =>
  [false, true].map((daily) => ({ scenario, daily, scheduled: daily ? 177 : 14, accepted: daily ? 117 : 10 }))
);
type Options = {
  prior?: number[];
  proposed?: number[];
  tieFailures?: number;
  extraLeg?: number;
};

/** First bid failures receive later successful replacements. A single atom changes cash but not the rounded means. */
function study({ prior = [0, 1, 0, 1], proposed = [0, 0, 0, 0], tieFailures, extraLeg }: Options = {}) {
  const rows = cohorts.map(({ accepted, ...row }, i) => {
    const delayed = row.scenario !== 'direct';
    const side = (candidate: boolean) => {
      const failedFirst = delayed ? (candidate ? proposed : prior)[i - 2] : 0;
      const failures = !delayed ? 0 : candidate && tieFailures !== i ? 1 : 3;
      const partialSales = Number(candidate && extraLeg === i);
      const completedCycles = candidate && delayed && !partialSales ? 5 : 4;
      const fills = 2 * completedCycles + partialSales;
      const filledStarts = candidate ? 4 : 3,
        idle = accepted - filledStarts;
      const worstBps = candidate && delayed ? 300 : 400;
      const cash = candidate ? '0.000000000000000001' : '0';
      const total = {
        filledStarts,
        idle,
        feeOnly: 0,
        pending: 0,
        open: 0,
        losingTrips: 0,
        fills,
        failures,
        attempts: fills + failures,
        worstBps,
        totalCashXor: cash,
        totalMarkedXor: cash,
        totalFeesXor: '1',
        meanCashXor: '0',
        meanMarkedXor: '0',
      };
      const first = {
        idle,
        failedFirst,
        failedHours: Number(failedFirst > 0),
        filledFirst: filledStarts - failedFirst,
        settledFirst: filledStarts,
        allFills: fills,
        allFailures: failures,
        allSettled: fills + failures,
        worstBps,
        cashXor: '0',
        markedXor: '0',
      };
      const summary = {
        idle,
        filledStarts,
        feeOnly: 0,
        pending: 0,
        fills,
        failures,
        failedFirst,
        unsold: 0,
        losingCycles: 0,
        completedCycles,
        partialSales,
        worstDrawdownBps: worstBps,
        cashXor: cash,
        markedXor: cash,
        feesXor: '1',
        holdingHours: 50,
        postFailureHours: delayed ? 1 : 0,
      };
      return { total, first, summary };
    };
    const b = side(false),
      c = side(true);
    return {
      score: { scenario: row.scenario, daily: row.daily, accepted, baseline: b.first, candidate: c.first },
      comparison: { ...row, accepted, baseline: b.total, candidate: c.total },
      audit: { ...row, accepted, summary: { screen: b.summary, recheck: { ...b.summary }, sized: c.summary } },
    };
  });
  const checks = { ...base, fewerFailures: tieFailures === undefined };
  const criteria = {
    ...checks,
    fewerIdle: true,
    fewerFailedFirst: prior.every((v, i) => v > proposed[i]),
    lowerDrawdown: true,
    directFailures: true,
  };
  const score = { criteria, passed: Object.values(criteria).every(Boolean), rows: rows.map((r) => r.score) };
  const comparison = { criteria: checks, passed: checks.fewerFailures, rows: rows.map((r) => r.comparison) };
  return {
    score: { wait: structuredClone(score), screen: structuredClone(score), recheck: structuredClone(score) },
    comparison: {
      wait: structuredClone(comparison),
      screen: structuredClone(comparison),
      recheck: structuredClone(comparison),
      v22: {},
    },
    audit: rows.map((r) => r.audit),
  };
}

/** Deny any reads beyond the paired reports and the reconciled attribution. */
function verdict(input: ReturnType<typeof study>) {
  const files = new Map<string, unknown>([
    ['study/sized/scorecard.json', input.score],
    ['study/sized/comparison.json', input.comparison],
    ['study/attribution.json', input.audit],
  ]);
  return sizingVerdict('study', (file) => {
    expect(files.has(file)).toBe(true);
    return JSON.stringify(files.get(file));
  });
}

it('preserves published flags, handles shuffled rows and accepts zero only against zero on every delayed calendar', () => {
  for (const prior of [
    [0, 1, 0, 1],
    [0, 0, 0, 0],
    [1, 1, 1, 1],
  ]) {
    const input = study({ prior });
    input.score.screen.rows.reverse();
    input.comparison.recheck.rows.reverse();
    input.audit.reverse();
    const result = verdict(input);
    expect(result.passed).toBe(true);
    expect(result.candidate).toBe('sized');
    expect(result.inventory).toHaveLength(12);
    expect(result.benchmarks.map((b) => b.reference)).toEqual(['wait', 'screen', 'recheck']);
    for (const b of result.benchmarks) {
      expect(b.publishedPassed).toBe(!prior.includes(0));
      expect(b.publishedFailed).toEqual(prior.includes(0) ? ['fewerFailedFirst'] : []);
      expect(Object.keys(b.criteria)).toHaveLength(14);
      expect(b.failed).toEqual([]);
      expect(b.rows.slice(2).map((r) => r.failedFirst?.maximum)).toEqual([0, 0, 0, 0]);
    }
  }
});

it('rejects a positive tie, a new first failure against zero, and tied total failures independently', () => {
  for (let i = 0; i < 4; i++) {
    const result = verdict(study({ proposed: [0, 0, 0, 0].with(i, 1) }));
    expect(result.passed).toBe(false);
    expect(result.benchmarks[0].rows[i + 2].failed).toEqual(['fewerFailedFirst']);
    const tied = verdict(study({ tieFailures: i + 2 }));
    expect(tied.passed).toBe(false);
    expect(tied.benchmarks[0].failed).toEqual(['fewerFailures']);
  }
  expect(verdict(study({ prior: [2, 2, 2, 2], proposed: [1, 1, 1, 1] })).passed).toBe(true);
});

it('requires more complete cycles in all eight delayed comparisons even with extra sale fills', () => {
  for (let i = 2; i < 6; i++) {
    const result = verdict(study({ extraLeg: i }));
    expect(result.passed).toBe(false);
    expect(result.benchmarks.every((b) => b.passed)).toBe(true);
    expect(result.inventory.filter((r) => !r.passed).map((r) => [r.reference, r.failed])).toEqual([
      ['screen', ['completedCycles']],
      ['recheck', ['completedCycles']],
    ]);
  }
});

it('keeps both risk constraints separate across immediate and delayed execution', () => {
  for (let i = 0; i < 6; i++) {
    const input = study();
    input.audit[i].summary.sized.losingCycles = 1;
    for (const ref of ['screen', 'wait', 'recheck'] as const) input.comparison[ref].rows[i].candidate.losingTrips = 1;
    input.audit[i].summary.sized.postFailureHours++;
    const result = verdict(input);
    expect(result.passed).toBe(false);
    expect(result.inventory.filter((r) => !r.passed)).toHaveLength(2);
    expect(result.inventory[i].failed).toEqual(['losingCycles', 'postFailureHours']);
  }
});

it('rejects stale criteria, incorrect scorecard names, unpaired rows and corrupted cycle totals', () => {
  const input = study();
  input.score.wait.passed = true;
  expect(() => verdict(input)).toThrow(/published verdict/);
  input.score.wait.passed = false;
  input.score.wait.criteria.directIdle = false;
  expect(() => verdict(input)).toThrow(/criteria/);
  input.score.wait.criteria.directIdle = true;
  Object.assign(input.score.wait.criteria, { optional: true });
  expect(() => verdict(input)).toThrow(/criteria/);
  const missing = study();
  Reflect.deleteProperty(missing.score, 'screen');
  expect(() => verdict(missing)).toThrow(/benchmarks/);
  const repeated = study();
  repeated.audit[0] = repeated.audit[1];
  expect(() => verdict(repeated)).toThrow(/cohort/);
  const inconsistent = study();
  inconsistent.audit[0].summary.sized.completedCycles++;
  expect(() => verdict(inconsistent)).toThrow(/cycle count/);
  const invalid = study();
  invalid.audit[0].summary.screen.postFailureHours = -1;
  expect(() => verdict(invalid)).toThrow(/cycle metric/);
  const mixed = study();
  mixed.score.recheck.rows[0].candidate.allFailures++;
  expect(() => verdict(mixed)).toThrow(/disagrees/);
});
