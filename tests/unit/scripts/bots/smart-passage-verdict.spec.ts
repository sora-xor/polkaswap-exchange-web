// @vitest-environment node
/** Synthetic paired accounts. The published first-bid gate is false because all first bids succeed. */
import { expect, it } from 'vitest';
import { passageVerdict } from '../../../../scripts/bots/smart-passage-verdict';

/** Candidate and Screen pay the same total fees with different network and pool components. */
function study(cashTie = false) {
  const rows = ['direct', 'delay', 'delayHalf'].flatMap((scenario) =>
    [false, true].map((daily) => {
      const scheduled = daily ? 177 : 14,
        accepted = daily ? 117 : 10;
      const side = (candidate: boolean) => {
        const completedCycles = candidate ? 5 : 4,
          filledStarts = completedCycles - 1;
        const fills = 2 * completedCycles,
          idle = accepted - filledStarts;
        const failures = scenario === 'direct' ? 0 : candidate ? 1 : 2;
        const attempts = fills + failures,
          worstBps = candidate ? 300 : 400;
        const saleSubmissions = completedCycles + failures;
        const gain = candidate && !(cashTie && !daily && scenario === 'delay');
        const cashXor = gain ? '0.000000000000000001' : '0';
        const summary = {
          idle,
          filledStarts,
          fills,
          failures,
          feeOnly: 0,
          pending: 0,
          unsold: 0,
          failedFirst: 0,
          settledSaleAttempts: saleSubmissions,
          saleSubmissions,
          pendingSales: 0,
          failedBuys: 0,
          failedSales: failures,
          completedCycles,
          losingCycles: 0,
          partialSales: 0,
          holdingHours: 30,
          postFailureHours: failures,
          worstDrawdownBps: worstBps,
          cashXor,
          markedXor: cashXor,
          feesXor: '1',
          networkFeesXor: candidate ? '0.9' : '0.8',
          poolFeesXor: candidate ? '0.1' : '0.2',
        };
        const total = {
          idle,
          filledStarts,
          fills,
          failures,
          feeOnly: 0,
          pending: 0,
          open: 0,
          attempts,
          worstBps,
          losingTrips: 0,
          totalCashXor: cashXor,
          totalMarkedXor: cashXor,
          meanCashXor: '0',
          meanMarkedXor: '0',
          get totalFeesXor() {
            return summary.feesXor;
          },
        };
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
        return { summary, total, first };
      };
      const b = side(false),
        c = side(true);
      return {
        opening: { scenario, daily, accepted, baseline: b.first, candidate: c.first },
        paired: { scenario, daily, accepted, scheduled, baseline: b.total, candidate: c.total },
        audit: {
          scenario,
          daily,
          accepted,
          scheduled,
          summary: {
            screen: b.summary,
            recheck: { ...b.summary },
            survivalCost: { ...b.summary },
            passageTime: { ...b.summary },
            passageCost: { ...b.summary },
            passage: c.summary,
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
    moreCash: !cashTie,
    moreMarked: !cashTie,
    fewerFailures: true,
    feeOnly: true,
    drawdown: true,
    unsold: true,
  };
  const score = {
    criteria: { ...criteria, fewerIdle: true, fewerFailedFirst: false, lowerDrawdown: true, directFailures: true },
    passed: false,
    rows: rows.map((r) => r.opening).reverse(),
  };
  const comparison = { criteria, passed: !cashTie, rows: rows.map((r) => r.paired) };
  const audit = rows.map((r) => r.audit);
  const files = new Map<string, unknown>([
    ['study/passage/scorecard.json', { wait: score, screen: score, recheck: score }],
    ['study/passage/comparison.json', { wait: comparison, screen: comparison, recheck: comparison, v22: {} }],
    ['study/attribution.json', audit],
  ]);
  const run = () =>
    passageVerdict('study', (file) => {
      expect(files.has(file)).toBe(true);
      return JSON.stringify(files.get(file));
    });
  return { audit, run };
}

it('maps only Passage, accepts equal totals, and leaves both immediate calendars on their inherited checks', () => {
  const { audit, run } = study();
  for (const r of audit.filter((r) => r.scenario === 'direct'))
    Object.assign(r.summary.passage, { holdingHours: 31, feesXor: '1.2', poolFeesXor: '0.3' });
  audit.reverse();
  const result = run();
  expect(result.candidate).toBe('passage');
  expect(result.passed).toBe(true);
  expect(result.benchmarks.map((b) => b.reference)).toEqual(['wait', 'screen', 'recheck']);
  expect(result.inventory).toHaveLength(12);
  expect(result.riskOnly).toMatchObject({
    reference: 'screen',
    diagnosticOnly: true,
    passed: true,
    disjointCashGain: true,
    disjointSaleFailureReduction: true,
  });
  expect(result.riskOnly.rows[0]).toMatchObject({
    scenario: 'delayHalf',
    daily: true,
    baseline: { feesXor: '1', networkFeesXor: '0.8', poolFeesXor: '0.2', holdingHours: 30 },
    candidate: { feesXor: '1', networkFeesXor: '0.9', poolFeesXor: '0.1', holdingHours: 30 },
  });
});

it('fails the diagnostic independently for one additional holding hour or one XOR atom on any delayed row', () => {
  for (const index of [2, 3, 4, 5]) {
    const { audit, run } = study();
    const candidate = audit[index].summary.passage;
    candidate.holdingHours++;
    const longer = run();
    expect(longer.passed).toBe(true);
    expect(longer.riskOnly.passed).toBe(false);
    expect(longer.riskOnly.rows[index].failed).toEqual(['holdingHours']);
    candidate.holdingHours--;
    candidate.feesXor = '1.000000000000000001';
    candidate.poolFeesXor = '0.100000000000000001';
    const costlier = run();
    expect(costlier.passed).toBe(true);
    expect(costlier.riskOnly.passed).toBe(false);
    expect(costlier.riskOnly.rows.filter((r) => !r.passed)).toHaveLength(1);
    expect(costlier.riskOnly.rows[index].failed).toEqual(['feesXor']);
  }
});

it('retains the strict full gate and both disjoint diagnostic requirements', () => {
  const { audit, run } = study(true);
  expect(run()).toMatchObject({ passed: false, riskOnly: { passed: true } });
  for (const r of audit.filter((r) => !r.daily && r.scenario !== 'direct')) {
    const s = r.summary.screen;
    s.failedSales--;
    s.failedBuys++;
    s.settledSaleAttempts--;
    s.saleSubmissions--;
  }
  expect(run().riskOnly).toMatchObject({ disjointCashGain: true, disjointSaleFailureReduction: false, passed: false });
});

it('reports combined failures without dropping the inherited exposure diagnostic', () => {
  const { audit, run } = study();
  Object.assign(audit[2].summary.passage, {
    postFailureHours: 3,
    holdingHours: 31,
    feesXor: '1.1',
    networkFeesXor: '1',
  });
  const result = run();
  expect(result.passed).toBe(false);
  expect(result.riskOnly.rows[2].failed).toEqual(['postFailureHours', 'holdingHours', 'feesXor']);
});

it('rejects stale, negative, overprecise or missing components, and never substitutes a component arm', () => {
  for (const name of ['screen', 'passage', 'recheck'] as const) {
    const { audit, run } = study();
    const side = audit[3].summary[name];
    side.poolFeesXor = '0.000000000000000001';
    expect(run).toThrow(/Inconsistent network and pool fees/);
    for (const invalid of ['-1', '1e-9', '0.1000000000000000001']) {
      side.poolFeesXor = invalid;
      expect(run).toThrow(/Invalid XOR fee/);
    }
    Reflect.deleteProperty(side, 'poolFeesXor');
    expect(run).toThrow();
    Reflect.deleteProperty(audit[3].summary, name);
    expect(run).toThrow(/Expected Passage/);
  }
});
