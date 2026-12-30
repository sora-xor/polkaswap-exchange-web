// @vitest-environment node
/** Synthetic reports only. No market history or prior score is read. */
import { expect, it } from 'vitest';
import { windowVerdict } from '../../../../scripts/bots/smart-window-verdict';

const atom = '0.000000000000000001';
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

/** Every displayed mean ties. The activity comparison must still recognize the one-atom cash gain. */
function account(candidate: boolean, delayed: boolean) {
  return {
    completedCycles: candidate ? 5 : 4,
    filledStarts: candidate ? 4 : 3,
    losingCycles: 0,
    feeOnly: 0,
    unsold: 0,
    failedFirst: 0,
    failedBuys: 0,
    failedSales: delayed ? (candidate ? 1 : 3) : 0,
    worstDrawdownBps: candidate ? 300 : 400,
    cashXor: candidate ? atom : '0',
    markedXor: candidate ? atom : '0',
    holdingHours: 30,
    postFailureHours: Number(delayed),
    feesXor: '1',
    networkFeesXor: '0.9',
    poolFeesXor: '0.1',
  };
}

/** Build all three views from the same totals. Keep other policy slots present but distinct. */
function study(changes: Record<number, Partial<ReturnType<typeof account>>> = {}, failed: string[] = []) {
  const rows = ['direct', 'delay', 'delayHalf'].flatMap((scenario, clock) =>
    [false, true].map((daily) => {
      const accepted = daily ? 117 : 10,
        scheduled = daily ? 177 : 14;
      const side = (candidate: boolean) => {
        const s = account(candidate, scenario !== 'direct');
        if (candidate) Object.assign(s, changes[2 * clock + Number(daily)]);
        const { completedCycles, filledStarts, failedFirst, feeOnly, worstDrawdownBps: worstBps } = s;
        const idle = accepted - filledStarts - feeOnly,
          fills = 2 * completedCycles + s.unsold;
        const failures = s.failedBuys + s.failedSales,
          saleSubmissions = completedCycles + s.failedSales;
        const attempts = fills + failures;
        const summary = {
          ...s,
          idle,
          fills,
          failures,
          pending: 0,
          partialSales: 0,
          saleSubmissions,
          settledSaleAttempts: saleSubmissions,
          pendingSales: 0,
        };
        const total = {
          idle,
          filledStarts,
          feeOnly,
          fills,
          failures,
          attempts,
          worstBps,
          pending: 0,
          open: s.unsold,
          losingTrips: s.losingCycles,
          totalCashXor: s.cashXor,
          totalMarkedXor: s.markedXor,
          totalFeesXor: s.feesXor,
          meanCashXor: '0',
          meanMarkedXor: '0',
        };
        const first = {
          idle,
          failedFirst,
          failedHours: failedFirst,
          filledFirst: accepted - idle - failedFirst,
          settledFirst: accepted - idle,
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
        first: { scenario, daily, accepted, baseline: b.first, candidate: c.first },
        total: { scenario, daily, accepted, scheduled, baseline: b.total, candidate: c.total },
        audit: {
          scenario,
          daily,
          accepted,
          scheduled,
          summary: {
            passage: { ...b.summary },
            windowEntry: { ...b.summary },
            windowExit: { ...b.summary },
            screen: b.summary,
            recheck: { ...b.summary },
            window: c.summary,
          },
        },
      };
    })
  );
  const flags = (names: string[]) => {
    const criteria = Object.fromEntries(names.map((key) => [key, key !== 'fewerFailedFirst' && !failed.includes(key)]));
    return { criteria, passed: Object.values(criteria).every(Boolean) };
  };
  const score = { ...flags(tempo), rows: rows.map((row) => row.first).reverse() };
  const comparison = { ...flags(inherited), rows: rows.map((row) => row.total) };
  const audit = rows.map((row) => row.audit);
  const files = new Map<string, unknown>([
    ['study/window/scorecard.json', { wait: score, screen: score, recheck: score }],
    ['study/window/comparison.json', { wait: comparison, screen: comparison, recheck: comparison, v22: {} }],
    ['study/attribution.json', audit],
  ]);
  const run = () =>
    windowVerdict('study', (file) => {
      expect(files.has(file)).toBe(true);
      return JSON.stringify(files.get(file));
    });
  return { audit, run };
}

it('maps only Window and leaves both inherited verdicts intact', () => {
  const { audit, run } = study();
  audit.reverse();
  const result = run();
  expect(result.candidate).toBe('window');
  expect(result.passed).toBe(true);
  expect(result.benchmarks.map((b) => b.reference)).toEqual(['wait', 'screen', 'recheck']);
  expect(result.inventory).toHaveLength(12);
  expect(result.riskOnly.passed).toBe(true);
  expect(result.activityOnly).toMatchObject({
    reference: 'screen',
    diagnosticOnly: true,
    disjointActivityGain: true,
    passed: true,
  });
  expect(result.activityOnly.rows[0]).toMatchObject({ scenario: 'delayHalf', daily: true, strictGain: true });
});

it('requires all three strict gains together on one disjoint delayed row, even if both daily rows improve', () => {
  const tie = { cashXor: '0', markedXor: '0' };
  for (const index of [2, 4]) {
    const one = study({ [index]: tie }, ['moreCash', 'moreMarked']).run();
    expect(one.passed).toBe(false);
    expect(one.activityOnly.passed).toBe(true);
    const split = study({ [index]: tie, [6 - index]: { filledStarts: 3 } }, [
      'moreCash',
      'moreMarked',
      'fewerIdle',
    ]).run();
    expect(split.activityOnly.rows.every((r) => r.passed)).toBe(true);
    expect(split.activityOnly).toMatchObject({ disjointActivityGain: false, passed: false });
    const cycles = study({ [index]: tie, [6 - index]: { completedCycles: 4 } }, [
      'moreCash',
      'moreMarked',
      'moreFills',
    ]).run();
    expect(cycles.activityOnly.passed).toBe(false);
  }
});

it('protects failed first purchases in each delayed row even if total failures decline', () => {
  for (const index of [2, 3, 4, 5]) {
    const result = study({ [index]: { failedFirst: 1, failedBuys: 1 } }).run();
    expect(result.riskOnly.passed).toBe(true);
    expect(result.activityOnly.passed).toBe(false);
    expect(result.activityOnly.rows[index].failed).toEqual(['failedFirst']);
  }
});

it('requires every delayed activity protection and both unchanged immediate checks', () => {
  const worse = {
    completedCycles: 2,
    filledStarts: 1,
    losingCycles: 1,
    worstDrawdownBps: 500,
    cashXor: '-0.000000000000000002',
    markedXor: '-' + atom,
  };
  const delayed = study({ 5: { ...worse, failedSales: 3, failedBuys: 1, failedFirst: 1, feeOnly: 1, unsold: 1 } }, [
    ...inherited.slice(3),
    'fewerIdle',
    'lowerDrawdown',
  ]).run();
  expect(delayed.activityOnly.passed).toBe(false);
  expect(delayed.activityOnly.rows[5].failed.sort()).toEqual(
    [
      'cashXor',
      'markedXor',
      'completedCycles',
      'failedFirst',
      'failures',
      'idle',
      'feeOnly',
      'losingCycles',
      'unsold',
      'worstDrawdownBps',
    ].sort()
  );
  for (const index of [0, 1]) {
    const direct = study({ [index]: { ...worse, markedXor: worse.cashXor } }, inherited.slice(0, 3)).run();
    expect(direct.activityOnly.passed).toBe(false);
    expect(direct.activityOnly.rows[index].failed).toEqual(direct.riskOnly.rows[index].failed);
  }
});

it('keeps holding time, fees, paid sale failures and exposure in the separate risk diagnostic', () => {
  const result = study({ 3: { holdingHours: 31, postFailureHours: 2, feesXor: '1.1', networkFeesXor: '1' } }).run();
  expect(result.riskOnly.passed).toBe(false);
  expect(result.riskOnly.rows[3].failed).toEqual(['postFailureHours', 'holdingHours', 'feesXor']);
  expect(result.activityOnly.passed).toBe(true);
  const tied = study({ 2: { failedSales: 3 }, 4: { failedSales: 3 } }, ['fewerFailures']).run();
  expect(tied.riskOnly.disjointSaleFailureReduction).toBe(false);
  expect(tied.activityOnly.passed).toBe(true);
});

it('rejects missing or mixed arms and does not substitute a component', () => {
  const { audit, run } = study();
  audit[2].summary.window.failedFirst++;
  expect(run).toThrow(/disagrees/);
  Reflect.deleteProperty(audit[2].summary, 'window');
  expect(run).toThrow(/Expected Window/);
});
