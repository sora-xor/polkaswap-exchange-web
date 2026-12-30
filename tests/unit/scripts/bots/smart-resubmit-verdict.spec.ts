// @vitest-environment node
/** Synthetic paired ledgers. No scored accounts or observations are loaded. */
import { expect, it } from 'vitest';
import { resubmitVerdict } from '../../../../scripts/bots/smart-resubmit-verdict';

/** Three frozen references share identical synthetic metrics while Resubmit makes one extra round. */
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
            balance: { ...b.summary },
            screen: b.summary,
            resubmitScreen: { ...b.summary },
            resubmitWait: { ...b.summary },
            resubmit: c.summary,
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
    ['study/resubmit/scorecard.json', { wait: score, screen: score, recheck: score }],
    ['study/resubmit/comparison.json', { wait: comparison, screen: comparison, recheck: comparison, v22: {} }],
    ['study/attribution.json', audit],
  ]);
  const run = () =>
    resubmitVerdict('study', (file) => {
      expect(files.has(file)).toBe(true);
      return JSON.stringify(files.get(file));
    });
  return { audit, run, rows };
}

it('passes only Resubmit into all three unchanged decisions and pairs by calendar', () => {
  const { audit, run } = study();
  audit.reverse();
  const result = run();
  expect(result).toMatchObject({
    candidate: 'resubmit',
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
  audit[2].summary.resubmit.holdingHours++;
  expect(run()).toMatchObject({ passed: true, riskOnly: { passed: false }, activityOnly: { passed: true } });
  audit[2].summary.resubmit.postFailureHours = 2;
  expect(run().passed).toBe(false);
});

it('rejects stale or missing inputs even when another candidate is available', () => {
  const { audit, run } = study();
  audit[2].summary.recheck.networkFeesXor = '1';
  expect(run).toThrow(/fees/);
  Reflect.deleteProperty(audit[2].summary, 'resubmit');
  expect(run).toThrow(/Expected Resubmit/);
});

it('keeps archived Next, Balance and the two isolated treatments out of the promotion decision', () => {
  const { audit, run } = study();
  const before = run();
  for (const { summary } of audit) {
    summary.next.cashXor = '100';
    summary.balance.failedSales = 100;
    summary.resubmitWait.holdingHours = 100;
    summary.resubmitScreen.postFailureHours = 100;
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
  const side = audit.summary.resubmit;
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
  const side = audit.summary.resubmit;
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
  const side = rows[4].audit.summary.resubmit;
  Object.assign(side, { saleWaits: 1 });
  expect(run()).toEqual(before);
  side.saleSubmissions++;
  expect(run).toThrow(/Inconsistent sale submissions/);
});
