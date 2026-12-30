// @vitest-environment node
/** Synthetic paired ledgers. No scored accounts or observations are loaded. */
import { expect, it } from 'vitest';
import { feecoverVerdict } from '../../../../scripts/bots/smart-feecover-verdict';

/** Three frozen references share identical synthetic metrics while Fee Cover makes one extra round. */
function study() {
  const rows = ['direct', 'delay', 'delayHalf'].flatMap((scenario) =>
    [false, true].map((daily) => {
      const accepted = daily ? 117 : 10,
        scheduled = daily ? 177 : 14;
      const side = (proposed: boolean) => {
        const n = proposed ? 3 : 2,
          fills = 2 * n,
          idle = accepted - n;
        const failures = Number(!proposed && scenario !== 'direct');
        const attempts = fills + failures,
          worstBps = proposed ? 200 : 300;
        const cash = proposed ? '0.000000000000000001' : '0';
        const common = { idle, fills, filledStarts: n, failures, feeOnly: 0, pending: 0 };
        return {
          opening: {
            idle,
            failedFirst: 0,
            filledFirst: n,
            settledFirst: n,
            failedHours: 0,
            allFills: fills,
            allFailures: failures,
            allSettled: attempts,
            worstBps,
            cashXor: '0',
            markedXor: '0',
          },
          total: {
            ...common,
            attempts,
            worstBps,
            open: 0,
            losingTrips: 0,
            totalFeesXor: '1',
            totalCashXor: cash,
            totalMarkedXor: cash,
            meanCashXor: '0',
            meanMarkedXor: '0',
          },
          summary: {
            ...common,
            failedFirst: 0,
            failedBuys: 0,
            failedSales: failures,
            unsold: 0,
            pendingSales: 0,
            saleSubmissions: n + failures,
            settledSaleAttempts: n + failures,
            completedCycles: n,
            losingCycles: 0,
            partialSales: 0,
            worstDrawdownBps: worstBps,
            cashXor: cash,
            markedXor: cash,
            feesXor: '1',
            networkFeesXor: '0.9',
            poolFeesXor: '0.1',
            holdingHours: 8,
            postFailureHours: failures,
          },
        };
      };
      const b = side(false),
        c = side(true);
      return {
        opening: { scenario, daily, accepted, baseline: b.opening, candidate: c.opening },
        paired: { scenario, daily, accepted, scheduled, baseline: b.total, candidate: c.total },
        audit: {
          scenario,
          daily,
          accepted,
          scheduled,
          summary: {
            next: { ...b.summary },
            lastchance: { ...b.summary },
            screen: b.summary,
            feecoverScreen: { ...b.summary },
            feecoverValue: { ...b.summary },
            feecover: c.summary,
            recheck: { ...b.summary },
          },
        },
      };
    })
  );
  const criteria = {
    directCash: true,
    directFills: true,
    directIdle: true,
    moreFills: true,
    moreCash: true,
    moreMarked: true,
    fewerFailures: true,
    feeOnly: true,
    drawdown: true,
    unsold: true,
  };
  const score = {
    criteria: { ...criteria, fewerIdle: true, fewerFailedFirst: false, lowerDrawdown: true, directFailures: true },
    passed: false,
    rows: rows.map((r) => r.opening),
  };
  const comparison = { criteria, passed: true, rows: rows.map((r) => r.paired) };
  const audit = rows.map((r) => r.audit);
  const files = new Map<string, unknown>([
    ['study/feecover/scorecard.json', { wait: score, screen: score, recheck: score }],
    ['study/feecover/comparison.json', { wait: comparison, screen: comparison, recheck: comparison, v22: {} }],
    ['study/attribution.json', audit],
  ]);
  const run = () =>
    feecoverVerdict('study', (file) => {
      expect(files.has(file)).toBe(true);
      return JSON.stringify(files.get(file));
    });
  return { audit, run, rows };
}

it('passes only Fee Cover into all three unchanged decisions and pairs by calendar', () => {
  const { audit, run } = study();
  audit.reverse();
  const result = run();
  expect(result).toMatchObject({
    candidate: 'feecover',
    passed: true,
    riskOnly: { disjointCashGain: true, disjointSaleFailureReduction: true, passed: true },
    activityOnly: { disjointActivityGain: true, passed: true },
  });
  expect(result.inventory).toHaveLength(12);
  expect(result.benchmarks.map((b) => b.reference)).toEqual(['wait', 'screen', 'recheck']);
  expect(result.benchmarks[0].publishedFailed).toEqual(['fewerFailedFirst']);
});

it('keeps duration and post-failure exposure gates separate from activity', () => {
  const { audit, run } = study();
  audit[2].summary.feecover.holdingHours++;
  expect(run()).toMatchObject({ passed: true, riskOnly: { passed: false }, activityOnly: { passed: true } });
  audit[2].summary.feecover.postFailureHours = 2;
  expect(run().passed).toBe(false);
});

it('rejects stale or missing inputs even when another candidate is available', () => {
  const { audit, run } = study();
  audit[2].summary.recheck.networkFeesXor = '1';
  expect(run).toThrow(/fees/);
  Reflect.deleteProperty(audit[2].summary, 'feecover');
  expect(run).toThrow(/Expected Fee Cover/);
});

it('keeps archived Next, Last Chance and the two isolated treatments out of the promotion decision', () => {
  const { audit, run } = study();
  const before = run();
  for (const { summary } of audit) {
    summary.next.cashXor = '100';
    summary.lastchance.failedSales = 100;
    summary.feecoverValue.holdingHours = 100;
    summary.feecoverScreen.postFailureHours = 100;
  }
  expect(run()).toEqual(before);
});

it('counts a settled partial sale as another fill without crediting an extra completed position', () => {
  const { run, rows } = study();
  const { opening, paired, audit } = rows[2];
  opening.candidate.allFills++;
  opening.candidate.allSettled++;
  paired.candidate.fills++;
  paired.candidate.attempts++;
  const side = audit.summary.feecover;
  side.fills++;
  side.partialSales++;
  side.saleSubmissions++;
  expect(run).toThrow(/Inconsistent settled sales/);
  side.settledSaleAttempts++;
  const row = run().activityOnly.rows.find((r) => r.scenario === 'delay' && !r.daily)!;
  expect(row.candidate.completedCycles).toBe(3);
  expect(row.candidate.settledSaleAttempts).toBe(4);
  side.completedCycles++;
  expect(run).toThrow(/Inconsistent cycle count/);
});

it('detects even one extra fee unit for delayed sale risk after matching the combined account', () => {
  const { run, rows } = study();
  const { paired, audit } = rows[4];
  const side = audit.summary.feecover;
  side.networkFeesXor = '0.900000000000000001';
  expect(run).toThrow(/fees/);
  side.feesXor = '1.000000000000000001';
  paired.candidate.totalFeesXor = side.feesXor;
  const result = run();
  expect(result.riskOnly.passed).toBe(false);
  expect(result.riskOnly.rows.find((r) => r.scenario === 'delayHalf' && !r.daily)?.failed).toEqual(['feesXor']);
  expect(result.activityOnly.passed).toBe(true);
});

it('keeps unsigned waits outside settled sale attempts and rejects counting a wait as a submission', () => {
  const { run, rows } = study();
  const before = run();
  const side = rows[4].audit.summary.feecover;
  Object.assign(side, { saleWaits: 1 });
  expect(run()).toEqual(before);
  side.saleSubmissions++;
  expect(run).toThrow(/Inconsistent sale submissions/);
});

it('rejects exposure beyond expiry and a closing order left pending outside the account counts', () => {
  const { run, rows } = study();
  const row = rows[4].audit;
  const side = row.summary.feecover;
  side.holdingHours = 336 * row.accepted;
  expect(run().riskOnly.passed).toBe(false);
  side.holdingHours++;
  expect(run).toThrow();
  side.holdingHours = 8;
  side.pendingSales = 1;
  side.saleSubmissions++;
  expect(run).toThrow(/pending sales/);
});

it('keeps exact after-fee cash unchanged when fee components shift by one codec unit', () => {
  const { run, rows } = study();
  const before = run();
  const side = rows[4].audit.summary.feecover;
  side.networkFeesXor = '0.900000000000000001';
  side.poolFeesXor = '0.099999999999999999';
  const after = run();
  expect(after.benchmarks).toEqual(before.benchmarks);
  expect(after.riskOnly.passed).toBe(true);
  const delayed = after.riskOnly.rows.find((r) => r.scenario === 'delayHalf' && !r.daily)!;
  expect(delayed.candidate.cashXor).toEqual('0.000000000000000001');
  expect(delayed.cashGain).toBe(true);
  expect(delayed.candidate.feesXor).toBe('1');
});
