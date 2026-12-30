// @vitest-environment node
/** Only synthetic post-score summaries are supplied to the verdict. */
import { expect, it } from 'vitest';
import { qualifiedVerdict } from '../../../../scripts/bots/smart-qualified-verdict';

const inherited = [
  'directFills',
  'directCash',
  'directIdle',
  'moreFills',
  'moreCash',
  'moreMarked',
  'fewerFailures',
  'feeOnly',
  'drawdown',
  'unsold',
];
const tempo = [...inherited, 'fewerIdle', 'fewerFailedFirst', 'lowerDrawdown', 'directFailures'];

/** Negative aggregate cash differs by one atom despite matching rounded means. */
function study() {
  return ['direct', 'delay', 'delayHalf'].flatMap((scenario) =>
    [false, true].map((daily) => {
      const accepted = daily ? 117 : 10;
      const delayed = scenario !== 'direct';
      const summary = (candidate: boolean) => {
        const completedCycles = candidate ? 5 : 4;
        const unsold = Number(delayed);
        const cashXor = candidate ? '-0.000000000000000001' : '-0.000000000000000002';
        return {
          idle: accepted - completedCycles,
          filledStarts: completedCycles,
          completedCycles,
          losingCycles: 0,
          feeOnly: 0,
          pending: 0,
          partialSales: 0,
          unsold,
          failures: delayed ? (candidate ? 1 : 2) : 0,
          failedFirst: 0,
          fills: 2 * completedCycles + unsold,
          worstDrawdownBps: candidate ? 300 : 400,
          holdingHours: 40,
          postFailureHours: Number(delayed),
          feesXor: '1',
          cashXor,
          markedXor: delayed ? (candidate ? '0.000000000000000001' : '0') : cashXor,
        };
      };
      return {
        scenario,
        daily,
        scheduled: daily ? 177 : 14,
        accepted,
        summary: { screen: summary(false), recheck: summary(false), qualified: summary(true), sized: summary(false) },
      };
    })
  );
}

/** Derive matching report rows from each synthetic side. No baseline file can supply a missing candidate. */
function run(audit: ReturnType<typeof study>, failed: string[] = []) {
  const flags = (names: string[]) => {
    const criteria = Object.fromEntries(names.map((k) => [k, k !== 'fewerFailedFirst' && !failed.includes(k)]));
    return { criteria, passed: Object.values(criteria).every(Boolean) };
  };
  const rows = audit.map(({ scenario, daily, scheduled, accepted, summary }) => {
    const side = (s: typeof summary.screen) => {
      const { idle, fills, failures, failedFirst, filledStarts, feeOnly, pending, worstDrawdownBps: worstBps } = s;
      const attempts = fills + failures;
      return {
        first: {
          idle,
          failedFirst,
          failedHours: failedFirst,
          filledFirst: filledStarts,
          settledFirst: filledStarts + failedFirst,
          allFills: fills,
          allFailures: failures,
          allSettled: attempts,
          worstBps,
          cashXor: '0',
          markedXor: '0',
        },
        total: {
          idle,
          filledStarts,
          feeOnly,
          pending,
          fills,
          failures,
          attempts,
          worstBps,
          open: s.unsold,
          losingTrips: s.losingCycles,
          totalCashXor: s.cashXor,
          totalMarkedXor: s.markedXor,
          totalFeesXor: s.feesXor,
          meanCashXor: '0',
          meanMarkedXor: '0',
        },
      };
    };
    const b = side(summary.screen),
      c = side(summary.qualified ?? summary.sized);
    return {
      first: { scenario, daily, accepted, baseline: b.first, candidate: c.first },
      total: { scenario, daily, accepted, scheduled, baseline: b.total, candidate: c.total },
    };
  });
  const score = { ...flags(tempo), rows: rows.map((r) => r.first).reverse() };
  const comparison = { ...flags(inherited), rows: rows.map((r) => r.total) };
  const files = new Map<string, unknown>([
    ['study/qualified/scorecard.json', { wait: score, recheck: score, screen: score }],
    ['study/qualified/comparison.json', { wait: comparison, recheck: comparison, screen: comparison, v22: {} }],
    ['study/attribution.json', audit],
  ]);
  return qualifiedVerdict('study', (file) => {
    expect(files.has(file)).toBe(true);
    return JSON.stringify(files.get(file));
  });
}

it('maps only Qualified into the frozen 14-criterion verifier and reconciles Screen and Recheck inventory', () => {
  const result = run(study());
  expect(result).toMatchObject({
    candidate: 'qualified',
    passed: true,
    riskOnly: { reference: 'screen', diagnosticOnly: true, disjointCashGain: true, passed: true },
  });
  expect(result.benchmarks.map((b) => b.reference)).toEqual(['wait', 'screen', 'recheck']);
  for (const b of result.benchmarks) {
    expect(Object.keys(b.criteria)).toEqual(tempo);
    expect(b.publishedFailed).toEqual(['fewerFailedFirst']);
    expect(b.failed).toEqual([]);
  }
  expect(result.inventory).toHaveLength(12);
  expect(result.riskOnly.rows).toHaveLength(6);
});

it('cannot promote on a risk-only gain, and requires a gain on at least one delayed disjoint calendar', () => {
  for (const i of [2, 4]) {
    const audit = study();
    audit[i].summary.qualified.cashXor = audit[i].summary.screen.cashXor;
    const first = run(audit, ['moreCash']);
    expect(first.passed).toBe(false);
    expect(first.riskOnly.passed).toBe(true);
    audit[6 - i].summary.qualified.cashXor = audit[6 - i].summary.screen.cashXor;
    const ties = run(audit, ['moreCash']);
    expect(ties.riskOnly.rows.every((r) => r.passed)).toBe(true);
    expect(ties.riskOnly).toMatchObject({ passed: false, disjointCashGain: false });
  }
});

it('checks each delayed row even if all other depths and calendars improve', () => {
  for (const i of [2, 3, 4, 5]) {
    const audit = study();
    Object.assign(audit[i].summary.qualified, {
      cashXor: '-0.000000000000000004',
      markedXor: '-0.000000000000000001',
      completedCycles: 3,
      unsold: 2,
      fills: 8,
      failures: 3,
      failedFirst: 1,
      feeOnly: 1,
      idle: audit[i].accepted - 3,
      filledStarts: 2,
      losingCycles: 1,
      postFailureHours: 2,
      worstDrawdownBps: 500,
    });
    const result = run(audit, [...inherited.slice(3), 'fewerIdle', 'lowerDrawdown']);
    expect(result.riskOnly.passed).toBe(false);
    expect(result.riskOnly.disjointCashGain).toBe(true);
    expect(result.riskOnly.rows.filter((r) => !r.passed)).toHaveLength(1);
    expect(result.riskOnly.rows[i].failed.sort()).toEqual(
      [
        'cashXor',
        'markedXor',
        'completedCycles',
        'idle',
        'failures',
        'losingCycles',
        'feeOnly',
        'unsold',
        'postFailureHours',
        'worstDrawdownBps',
      ].sort()
    );
  }
});

it('preserves immediate cash, activity, losing rounds and drawdown on both calendars', () => {
  for (const i of [0, 1]) {
    const audit = study();
    Object.assign(audit[i].summary.qualified, {
      cashXor: '-0.000000000000000003',
      markedXor: '-0.000000000000000003',
      losingCycles: 1,
      completedCycles: 3,
      fills: 6,
      filledStarts: 3,
      idle: audit[i].accepted - 3,
      worstDrawdownBps: 500,
    });
    const result = run(audit, ['directFills', 'directCash', 'directIdle']);
    expect(result.riskOnly.passed).toBe(false);
    expect(result.riskOnly.rows[i].failed.sort()).toEqual(
      ['cashXor', 'completedCycles', 'idle', 'losingCycles', 'worstDrawdownBps', 'fills'].sort()
    );
  }
});

it('rejects missing or stale attribution, repeated clocks and invalid signed amounts', () => {
  for (const arm of ['qualified', 'recheck']) {
    const audit = study();
    Reflect.deleteProperty(audit[0].summary, arm);
    expect(() => run(audit)).toThrow(/attribution/);
  }
  const mixed = study();
  mixed[3].summary.recheck.feesXor = '2';
  expect(() => run(mixed)).toThrow(/disagrees/);
  const repeated = study();
  repeated[4] = repeated[2];
  expect(() => run(repeated)).toThrow(/cohort/);
  const invalid = study();
  invalid[0].summary.qualified.cashXor = '0.0000000000000000001';
  expect(() => run(invalid)).toThrow();
});
