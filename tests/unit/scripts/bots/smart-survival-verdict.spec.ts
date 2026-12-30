// @vitest-environment node
/** Synthetic verdict inputs. No market observations or production orders. */
import { expect, it } from 'vitest';
import { survivalVerdict } from '../../../../scripts/bots/smart-survival-verdict';

/** The candidate saves one paid failure per delayed cohort and gains one XOR base unit.
 * Daily rows include a pending sale that must not count as a paid failure.
 */
function study(cashTies: string[] = []) {
  const rows = ['direct', 'delay', 'delayHalf'].flatMap((scenario) =>
    [false, true].map((daily) => {
      const accepted = daily ? 117 : 10,
        scheduled = daily ? 177 : 14;
      const delayed = scenario !== 'direct';
      const side = (candidate: boolean) => {
        const failures = delayed ? (candidate ? 2 : 3) : 0;
        const failedSales = delayed ? (candidate ? 1 : 2) : 0;
        const completedCycles = candidate ? 5 : 4,
          filledStarts = completedCycles - 1;
        const idle = accepted - filledStarts,
          worstBps = candidate ? 300 : 400;
        const pending = Number(delayed && daily),
          fills = 2 * completedCycles + pending;
        const attempts = fills + failures,
          settledSaleAttempts = completedCycles + failedSales;
        const cashXor = candidate && (daily || !cashTies.includes(scenario)) ? '0.000000000000000001' : '0';
        const first = {
          idle,
          failedFirst: 0,
          failedHours: 0,
          filledFirst: filledStarts,
          settledFirst: filledStarts,
          allFills: fills,
          allFailures: failures,
          allSettled: attempts,
          worstBps,
          cashXor: '0',
          markedXor: '0',
        };
        const total = {
          idle,
          filledStarts,
          feeOnly: 0,
          pending,
          fills,
          failures,
          attempts,
          worstBps,
          open: pending,
          losingTrips: 0,
          totalCashXor: cashXor,
          totalMarkedXor: cashXor,
          totalFeesXor: '1',
          meanCashXor: '0',
          meanMarkedXor: '0',
        };
        const summary = {
          idle,
          filledStarts,
          feeOnly: 0,
          pending,
          fills,
          failures,
          failedFirst: 0,
          unsold: pending,
          losingCycles: 0,
          completedCycles,
          partialSales: 0,
          worstDrawdownBps: worstBps,
          cashXor,
          markedXor: cashXor,
          feesXor: '1',
          holdingHours: 20,
          postFailureHours: Number(delayed),
          failedSales,
          failedBuys: failures - failedSales,
          settledSaleAttempts,
          pendingSales: pending,
          saleSubmissions: settledSaleAttempts + pending,
        };
        return { first, total, summary };
      };
      const b = side(false),
        c = side(true);
      return {
        first: { scenario, daily, accepted, baseline: b.first, candidate: c.first },
        total: { scenario, daily, scheduled, accepted, baseline: b.total, candidate: c.total },
        audit: {
          scenario,
          daily,
          scheduled,
          accepted,
          summary: {
            screen: b.summary,
            recheck: { ...b.summary },
            qualified: { ...b.summary },
            survival: c.summary,
          },
        },
      };
    })
  );
  const criteria = {
    directFills: true,
    directCash: true,
    directIdle: true,
    moreFills: true,
    moreCash: !cashTies.length,
    moreMarked: !cashTies.length,
    fewerFailures: true,
    feeOnly: true,
    drawdown: true,
    unsold: true,
  };
  const score = {
    criteria: { ...criteria, fewerIdle: true, fewerFailedFirst: false, lowerDrawdown: true, directFailures: true },
    passed: false,
    rows: rows.map((r) => r.first).reverse(),
  };
  const comparison = { criteria, passed: !cashTies.length, rows: rows.map((r) => r.total) };
  const audit = rows.map((r) => r.audit);
  const files = new Map<string, unknown>([
    ['study/survival/scorecard.json', { wait: score, screen: score, recheck: score }],
    ['study/survival/comparison.json', { wait: comparison, screen: comparison, recheck: comparison, v22: {} }],
    ['study/attribution.json', audit],
  ]);
  const run = () =>
    survivalVerdict('study', (file) => {
      expect(files.has(file)).toBe(true);
      return JSON.stringify(files.get(file));
    });
  return { audit, run };
}

/** Reassign one cohort's failures across sides, leaving total paid failures unchanged. */
function countSales(side: ReturnType<typeof study>['audit'][number]['summary']['screen'], failures: number) {
  side.failedSales = failures;
  side.failedBuys = side.failures - failures;
  side.settledSaleAttempts = side.completedCycles + side.partialSales + failures;
  side.saleSubmissions = side.settledSaleAttempts + side.pendingSales;
}

it('uses only Survival, preserves the full verdict, and excludes pending sales from the paid failure count', () => {
  const { audit, run } = study();
  audit.reverse();
  const result = run();
  expect(result.candidate).toBe('survival');
  expect(result.passed).toBe(true);
  expect(result.inventory).toHaveLength(12);
  expect(result.benchmarks.map((b) => b.reference)).toEqual(['wait', 'screen', 'recheck']);
  expect(result.riskOnly).toMatchObject({
    reference: 'screen',
    diagnosticOnly: true,
    disjointCashGain: true,
    disjointSaleFailureReduction: true,
    passed: true,
  });
  expect(result.riskOnly.rows[0]).toMatchObject({
    scenario: 'delayHalf',
    daily: true,
    fewerFailedSales: true,
    baseline: { failedSales: 2 },
    candidate: { failedSales: 1, settledSaleAttempts: 6, pendingSales: 1, saleSubmissions: 7 },
  });
});

it('requires a disjoint reduction even when purchases improve and both overlapping calendars have fewer sale failures', () => {
  const { audit, run } = study();
  for (const row of audit.filter((r) => !r.daily && r.scenario !== 'direct')) countSales(row.summary.survival, 2);
  const result = run();
  expect(result.passed).toBe(true);
  expect(result.riskOnly.rows.every((r) => r.passed)).toBe(true);
  expect(result.riskOnly).toMatchObject({ disjointSaleFailureReduction: false, passed: false });
});

it('rejects even one delayed sale failure increase hidden by fewer purchase failures', () => {
  for (const i of [2, 3, 4, 5]) {
    const { audit, run } = study();
    countSales(audit[i].summary.screen, 1);
    countSales(audit[i].summary.survival, 2);
    const result = run();
    expect(result.riskOnly.disjointSaleFailureReduction).toBe(true);
    expect(result.riskOnly.passed).toBe(false);
    expect(result.riskOnly.rows.filter((r) => !r.passed)).toHaveLength(1);
    expect(result.riskOnly.rows[i].failed).toEqual(['failedSales']);
  }
});

it('accepts strict gains at different disjoint depths only for the diagnostic and requires both gains', () => {
  const { audit, run } = study(['delay']);
  countSales(audit[4].summary.survival, 2);
  const result = run();
  expect(result.passed).toBe(false);
  expect(result.riskOnly.passed).toBe(true);
  expect(study(['delay', 'delayHalf']).run().riskOnly).toMatchObject({
    disjointCashGain: false,
    disjointSaleFailureReduction: true,
    passed: false,
  });
});

it('retains inherited risk failures and rejects mismatches in either source', () => {
  const { audit, run } = study();
  audit[3].summary.survival.postFailureHours++;
  const result = run();
  expect(result.passed).toBe(false);
  expect(result.riskOnly.passed).toBe(false);
  expect(result.riskOnly.rows[3].failed).toEqual(['postFailureHours']);
  for (const key of ['failedSales', 'settledSaleAttempts', 'saleSubmissions', 'pendingSales'] as const) {
    const broken = study();
    broken.audit[2].summary.screen[key]++;
    expect(broken.run).toThrow();
  }
  audit[1].summary.recheck.feesXor = '2';
  expect(run).toThrow(/disagrees/);
  Reflect.deleteProperty(audit[0].summary, 'survival');
  expect(run).toThrow(/Expected Survival/);
});
