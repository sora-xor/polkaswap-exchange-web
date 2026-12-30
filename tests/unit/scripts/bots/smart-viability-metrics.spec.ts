// @vitest-environment node
/** Hand-built ledgers only. Amounts are integer base units with 18 decimals. */
import { describe, expect, it } from 'vitest';
import { NETWORK } from '../../../../scripts/bots/smart-dual-margin-model';
import { CAPITAL, HOUR, units, xor } from '../../../../scripts/bots/smart-validation-replay';
import {
  delayTable,
  distinctHours,
  drawnDelays,
  failureEvents,
  failuresBySchedule,
  floorDiv,
  ledgerSessions,
  medianOf,
  omissions,
  percent,
  percentile,
  share,
  singleUser,
  SPAN,
  tailMean,
  valuation,
  viabilitySummary,
  walletLots,
} from '../../../../scripts/bots/smart-viability-metrics';
import {
  DAI,
  flat,
  GROSS,
  idle,
  ledger,
  NET,
  PERIOD,
  rates,
  refuse,
  score,
  sell,
  START,
  wallet,
  type Row,
  type Step,
} from './fixtures/smart-viability-ledger';

describe('exact arithmetic helpers', () => {
  it('rounds signed divisions down and refuses a nonpositive divisor', () => {
    expect([floorDiv(7n, 2n), floorDiv(-7n, 2n), floorDiv(-8n, 2n), floorDiv(0n, 3n)]).toEqual([3n, -4n, -4n, 0n]);
    expect(() => floorDiv(1n, 0n)).toThrow('Nonpositive divisor');
  });

  it('uses nearest ranks, midpoint medians and ceil(n / 20) tail sessions without mutating input', () => {
    const values = Array.from({ length: 21 }, (_, i) => BigInt(20 - i));
    expect(percentile(values, 5)).toBe(1n);
    expect(percentile(values, 50)).toBe(10n);
    expect(percentile(values, 100)).toBe(20n);
    expect(medianOf(values)).toBe(10n);
    expect(medianOf([1n, 4n])).toBe(2n);
    expect(medianOf([-4n, -1n])).toBe(-2n);
    // 21 sessions need two tail members: (0 + 1) / 2 truncates to zero.
    expect(tailMean(values)).toBe(0n);
    expect(tailMean([-3n, -4n, 10n])).toBe(-4n);
    expect(values[0]).toBe(20n);
    expect([medianOf([]), percentile([], 5), tailMean([])]).toEqual([null, null, null]);
    expect(() => percentile([1n], 0)).toThrow('Invalid percentile');
  });

  it('formats small and negative returns without floating point', () => {
    expect(percent(10n ** 18n)).toBe('100.000000');
    expect(percent(-(10n ** 16n))).toBe('-1.000000');
    expect(percent(-(10n ** 10n))).toBe('-0.000001');
    expect(percent(-1n)).toBe('0.000000');
    expect(percent(null)).toBeNull();
    expect([share(1, 3), share(0, 5), share(1, 0)]).toEqual([0.333333, 0, null]);
  });

  it('compares wealth with the launch DAI value at one-unit precision', () => {
    // P falls from 1 to 10/11, so 11 XOR are needed to keep 10 XOR of launch value.
    const down = valuation({ initial: flat, end: { x: '11', t: '10' } });
    expect(down.flatOrDown).toBe(true);
    expect([down.daiGain(units('1')), down.daiGain(units('1') + 1n)]).toEqual([false, true]);
    expect([down.daiLoss(units('1')), down.daiLoss(units('1') - 1n)]).toEqual([false, true]);
    expect(down.daiReturn(units('1'))).toBe(0n);
    expect(percent(down.daiReturn(0n))).toBe('-9.090909');
    const same = valuation({ initial: flat, end: { x: '7', t: '7' } });
    expect([same.flatOrDown, same.daiGain(0n), same.daiLoss(0n)]).toEqual([true, false, false]);
    expect(valuation({ initial: flat, end: { x: '1', t: '2' } }).flatOrDown).toBe(false);
    expect(() => valuation({ initial: flat, end: { x: '0', t: '1' } })).toThrow('Invalid spot');
  });
});

describe('receipts and lots', () => {
  it('keeps failed purchases out of lots and assigns repeated failed sales to their own lot', () => {
    const { traces } = wallet(START, 0, [
      { side: 'buy', status: 'failed' },
      { side: 'buy' },
      { side: 'sell', status: 'failed' },
      { side: 'sell', status: 'failed' },
      { side: 'sell', output: 2n * GROSS },
      { side: 'buy' },
      { side: 'sell', status: 'failed' },
    ]);
    const w = walletLots(traces, START + SPAN);
    expect(w.lots.map((l) => [l.failedSales, l.closedAt !== null])).toEqual([
      [2, true],
      [1, false],
    ]);
    expect(w).toMatchObject({ filledBuys: 2, failedBuys: 1, filledSales: 1, failedSales: 3, held: DAI });
    // First lot from hour 2 to hour 5. The second is held from hour 6 (plus the delay) to the end.
    expect(w.inventoryMs).toBe(3 * HOUR + (SPAN - 6 * HOUR - 60000));
    expect(w.weightedNetMs).toBe(NET * BigInt(w.inventoryMs));
  });

  it('weights partial inventory by the share still held', () => {
    const { traces } = wallet(START, 0, [
      { side: 'buy' },
      { side: 'sell', part: DAI / 5n, output: 1n },
      { side: 'sell', output: 1n },
    ]);
    const w = walletLots(traces, START + SPAN);
    expect(w.lots).toMatchObject([{ partialSales: 1, failedSales: 0, closedAt: START + 3 * HOUR + 60000 }]);
    expect(w.inventoryMs).toBe(2 * HOUR);
    expect(w.weightedNetMs).toBe(NET * BigInt(HOUR) + (NET * 4n * BigInt(HOUR)) / 5n);
  });

  it('rejects impossible receipt sequences', () => {
    const { traces } = wallet(START, 0, [{ side: 'buy' }, { side: 'sell', output: GROSS }]);
    const [buy, sale] = traces;
    const end = START + SPAN;
    expect(() => walletLots([sale], end)).toThrow('Order without inventory');
    expect(() => walletLots([buy, { ...buy, quotedAt: sale.quotedAt, due: sale.due }], end)).toThrow(
      'Order without inventory'
    );
    expect(() => walletLots([buy, { ...sale, quotedAt: buy.due }], end)).toThrow('Unordered receipts');
    expect(() => walletLots([{ ...buy, fee: '1' }], end)).toThrow('Unexpected network fee');
    expect(() => walletLots([{ ...buy, output: null }], end)).toThrow('Inconsistent receipt');
    expect(() => walletLots([{ ...buy, due: end + 1 }], end)).toThrow('Late receipt');
    expect(() => walletLots([{ ...buy, status: 'pending', output: null }], end)).toThrow('Early pending order');
  });

  it('reconciles cash and fees exactly and catches a single base unit', () => {
    const built = wallet(START, 0, [{ side: 'buy' }, sell(5n)], { salePool: 77n });
    const [s] = score([[built]]);
    expect(s).toMatchObject({ cash: 5n, network: 2n * NETWORK, poolBuys: GROSS - NET, pool: GROSS - NET + 77n });
    const change = (patch: Partial<Row>) => score([[{ ...built, row: { ...built.row, ...patch } }]]);
    const off = xor(units(built.row.cashXor) - 2n);
    expect(() => change({ cashXor: off, markedXor: off })).toThrow('Cash does not reconcile');
    expect(() => change({ markedXor: off })).toThrow('Unexpected inventory value');
    expect(() => change({ cycles: 0 })).toThrow('Counts do not reconcile');
    expect(() => change({ failures: 1, failedSales: 1 })).toThrow('Counts do not reconcile');
    expect(() => change({ accepted: false })).toThrow('Changed refused wallet');
    expect(() => change({ wallet: 1 })).toThrow('Unmatched wallet row');
    const run = ledger([[built]]);
    expect(() => ledgerSessions(run, new Map())).toThrow('Missing spot');
    run.outcomes[0].traces.push({ ...built.traces[0], wallet: 4 });
    expect(() => ledgerSessions(run, rates(run))).toThrow('Receipt without a wallet');
  });
});

describe('summary', () => {
  it('separates settled wins, further charges, inventory and idle approvals', () => {
    const groups = [
      [
        // Exactly one and two further charges leave zero, which is not a win.
        wallet(START, 0, [{ side: 'buy' }, sell(NETWORK)]),
        wallet(START, 1, [{ side: 'buy' }, sell(2n * NETWORK + 1n)]),
        wallet(START, 2, [{ side: 'buy', status: 'failed' }]),
        // Marked above launch, but unsold: never a joint gain.
        wallet(START, 3, [{ side: 'buy' }, { side: 'sell', status: 'pending' }], { mark: 2n * GROSS }),
        idle(START, 4),
      ],
      Array.from({ length: 5 }, (_, i) => idle(START + PERIOD, i)),
      Array.from({ length: 5 }, (_, i) => refuse(idle(START + 2 * PERIOD, i))),
    ];
    const all = score(groups);
    const s = viabilitySummary(all);
    expect(s.sessions).toMatchObject({
      scheduled: 15,
      refused: 5,
      approved: 10,
      active: 4,
      idle: 6,
      settled: 3,
      unfinished: 1,
      open: 1,
      pending: 1,
      openWithPendingSale: 1,
      idleShare: 0.6,
    });
    expect(s.groups).toEqual({ approved: 2, idle: 1 });
    expect(s.jointGains).toMatchObject({
      settled: 3,
      actual: { both: 2, xorOnly: 0, daiOnly: 0, neither: 1, bothFlatOrDown: 2 },
      afterOneCharge: { both: 1, neither: 2 },
      afterTwoCharges: { both: 1, neither: 2 },
      shareOfApproved: 0.2,
    });
    expect(s.orders).toMatchObject({
      filledBuys: 3,
      failedBuys: 1,
      filledSales: 2,
      failedSales: 0,
      pendingSales: 1,
      includedBuys: 4,
      includedSales: 2,
      failedBuyShare: 0.25,
      completedRoundTrips: 2,
      failedBuysPerActiveSession: { zero: 3, one: 1, two: 0, threePlus: 0 },
    });
    expect(s.lots).toMatchObject({ opened: 3, closed: 2, unsold: 1 });
    const open = -GROSS - NETWORK;
    expect(s.spendable).toMatchObject({
      totalXor: xor(2n * NETWORK + 1n + open),
      medianXor: '0',
      gains: 2,
      unchanged: 6,
      losses: 2,
      worstXor: xor(open),
      worst5PctMeanXor: xor(open),
      unfinishedShortfallXor: xor(open),
      settledTotalXor: xor(2n * NETWORK + 1n),
      settledLosses: 1,
    });
    expect(s.marked).toMatchObject({ inventoryXor: '2', losses: 1 });
    expect(units(s.marked.totalXor)).toBe(units(s.spendable.totalXor) + 2n * GROSS);
    // Six included orders, one of them failed. The purchases alone pay the pool here.
    expect(s.fees).toMatchObject({
      networkXor: xor(6n * NETWORK),
      poolXor: xor(3n * (GROSS - NET)),
      failedOrderNetworkXor: xor(NETWORK),
      networkPerRoundTripXor: xor(3n * NETWORK),
    });
    expect(units(s.fees.totalXor)).toBe(units(s.fees.networkXor) + units(s.fees.poolXor));
    expect(JSON.parse(JSON.stringify(s))).toEqual(s);
  });

  it('keeps DAI-only and XOR-only results apart at the exact boundary', () => {
    // XOR loses 1/11 of its DAI value. Beating launch needs strictly more than +1 XOR.
    const down = { x: '11', t: '10' },
      up = { x: '10', t: '11' };
    const run = (net: bigint, end: typeof down) =>
      viabilitySummary(score([[wallet(START, 0, [{ side: 'buy' }, sell(net)])]], end)).jointGains.actual;
    expect(run(GROSS, down)).toMatchObject({ both: 0, xorOnly: 1 });
    expect(run(GROSS + 1n, down)).toMatchObject({ both: 1, bothFlatOrDown: 1 });
    expect(run(-1n, up)).toMatchObject({ both: 0, daiOnly: 1 });
    expect(run(1n, up)).toMatchObject({ both: 1, bothFlatOrDown: 0 });
    expect(run(0n, flat)).toMatchObject({ both: 0, neither: 1 });
  });

  it('counts wallet-hours with inventory against every approved wallet', () => {
    const { utilization } = viabilitySummary(
      score([[wallet(START, 0, [{ side: 'buy' }, sell(0n)]), ...[1, 2, 3, 4].map((i) => idle(START, i))]])
    );
    expect(utilization).toMatchObject({ walletHours: 5 * 335, medianHoldHours: 1 });
    // One wallet-hour of 1,675 held inventory bought with 0.994 of 10 XOR.
    expect(utilization.inventoryShare).toBe(percent(10n ** 18n / 1675n));
    expect(utilization.capitalShare).toBe(percent((10n ** 18n * NET) / (1675n * CAPITAL)));
  });

  it('describes drawdowns and a set with refusals only', () => {
    const built = Array.from({ length: 5 }, (_, i) => wallet(START, i, [{ side: 'buy' }, sell(BigInt(i))]));
    built.forEach((w, i) => (w.row.drawdownBps = [100, 0, 501, 500, 0][i]));
    expect(viabilitySummary(score([built])).drawdown).toEqual({
      worstBps: 501,
      meanBps: 220.2,
      worst5PctMeanBps: 501,
      over500Bps: 1,
    });
    const none = viabilitySummary(score([[refuse(idle(START, 0))]]));
    expect(none.sessions).toMatchObject({ approved: 0, refused: 1, idleShare: null });
    expect([none.spendable.medianXor, none.fees.perRoundTripXor, none.drawdown.worstBps]).toEqual([null, null, 0]);
  });

  it('refuses empty, duplicated or mixed-book sets', () => {
    const all = score([[idle(START, 0)]]);
    expect(() => viabilitySummary([])).toThrow('Empty session set');
    expect(() => viabilitySummary([...all, ...all])).toThrow('Duplicate session');
    expect(() => viabilitySummary([...all, { ...all[0], id: 'other', carry: true }])).toThrow('Mixed liquidity books');
  });
});

describe('dependence and the single-user view', () => {
  const gains = [3n, -1n, 10n, 2n].map((n) => n * 10n ** 15n);
  const dates = [START, START + PERIOD, START + 2 * PERIOD, START + 4 * PERIOD];
  const groups = dates.map((startMs, i) => [wallet(startMs, 0, [{ side: 'buy' }, sell(gains[i])]), idle(startMs, 1)]);

  it('removes whole starts and only adjacent pairs of the same panel and phase', () => {
    const r = omissions(score(groups));
    const sum = gains.reduce((a, b) => a + b, 0n);
    expect(r.total).toMatchObject({ cashXor: xor(sum), dual: 3, roundTrips: 4, fills: 8, approved: 8 });
    expect(r.withoutOne.map((d) => d.cashXor)).toEqual(gains.map((g) => xor(sum - g)));
    expect(r.withoutPair.map((d) => d.omitted)).toEqual([dates.slice(0, 2), dates.slice(1, 3)]);
    expect(r.leastWithoutOne).toMatchObject({ cashXor: xor(sum - gains[2]), cashOmitted: [dates[2]], dual: 2 });
    expect(r.leastWithoutPair).toMatchObject({ cashXor: xor(sum - gains[1] - gains[2]), dual: 2 });
    const apart = groups.slice(0, 2).map((g, i) =>
      g.map((w) => ({
        ...w,
        row: { ...w.row, panel: i ? 'recent' : 'older' },
      }))
    );
    expect(omissions(score(apart)).leastWithoutPair).toBeNull();
  });

  it('gives each start one vote and adds fresh sessions without compounding', () => {
    const r = singleUser(score(groups));
    expect(r.allApprovedCashXor).toMatchObject({ sessions: 8, median: '0', worst5PctSessions: 1 });
    expect(r.allApprovedCashXor.worst5PctMean).toBe(xor(gains[1]));
    expect(r.activeOnlyCashXor.sessions).toBe(4);
    expect(r).toMatchObject({ startsWithPositiveMean: 3, startsWithPositiveMedian: 3 });
    expect(r.byStart[2]).toMatchObject({ sessions: 2, active: 1, both: 1, meanCashXor: xor(gains[2] / 2n) });
    // Two wallet slots: one collects every gain, the other never trades.
    expect(r.repeatedWalletCashXor).toMatchObject({ starts: 4, sessions: 2, gains: 1, losses: 0, min: '0' });
    expect(r.repeatedWalletCashXor.max).toBe(xor(gains.reduce((a, b) => a + b, 0n)));
  });

  it('collapses wallets quoting in the same hour and classifies every delay once', () => {
    const steps = (delay: number): Step[] => [
      { side: 'buy', delay },
      { side: 'sell', status: 'failed', delay: 1800 },
      sell(1n, 3n),
    ];
    const all = score([[wallet(START, 0, steps(12)), wallet(START, 1, steps(900)), idle(START, 2)]]);
    expect(distinctHours(all)).toEqual([
      {
        startMs: START,
        filledBuys: 2,
        distinctBuyHours: 1,
        mostBuysInOneHour: 2,
        distinctSaleHours: 1,
        dualSessions: 2,
        dualDistinctBuyHours: 1,
        failures: 2,
        distinctFailureHours: 1,
      },
    ]);
    expect(failureEvents(all)).toEqual([
      {
        startMs: START,
        quotedAt: new Date(START + 2 * HOUR).toISOString(),
        side: 'sell',
        delaySeconds: 1800,
        orders: 2,
        walletsPerGroup: [3],
        seeds: [17],
      },
    ]);
    expect(failureEvents(score([[idle(START, 0)]]))).toEqual([]);
    const [fast, slow, long] = delayTable(all);
    expect(fast).toMatchObject({ orders: 3, filledBuys: 1, filledSales: 2 });
    expect(slow).toMatchObject({ orders: 1, filledBuys: 1 });
    expect(long).toMatchObject({ orders: 2, failedSales: 2 });
    const odd = score([[wallet(START, 0, [{ side: 'buy', delay: 100 }])]]);
    expect(() => delayTable(odd)).toThrow('Unclassified delay');
  });
});

describe('exposure to later books', () => {
  // Wallets quote on the hour here. The fixture places a pending receipt after the last close.
  const steps = (delay: number): Step[] => [
    { side: 'buy', delay: 30 },
    { side: 'sell', status: 'failed', delay },
    { side: 'sell', status: 'pending' },
  ];
  const all = score([[wallet(START, 0, steps(1800)), wallet(START, 1, steps(2700)), idle(START, 2)]]);
  const hour = (_: number, at: number) => String(Math.floor(at / HOUR));

  it('counts each drawn delay and only included orders that met another book', () => {
    const rows = drawnDelays(all, hour);
    expect(rows.slice(0, 3).map((r) => r.seconds)).toEqual([30, 1800, 2700]);
    expect(rows).toHaveLength(4);
    expect(rows.reduce((n, r) => n + r.orders, 0)).toBe(all.flatMap((s) => s.orders).length);
    expect(rows.at(-1)).toMatchObject({ pending: 2, includedInLaterHour: 0, metChangedBook: 0 });
    expect(rows[1]).toMatchObject({ orders: 1, failed: 1, includedInLaterHour: 0, metChangedBook: 0 });
    // The same orders against a book that moves every half hour.
    const half = drawnDelays(all, (_, at) => String(Math.floor(at / (HOUR / 2))));
    expect(half[1]).toMatchObject({ metChangedBook: 1, failedOnChangedBook: 1 });
    expect(half[0]).toMatchObject({ metChangedBook: 0, failedOnChangedBook: 0 });
  });

  it('separates schedules with and without paid failures', () => {
    const quiet = ledger([[0, 1, 2].map((i) => idle(START, i))], 'quiet');
    const both = [...all, ...ledgerSessions(quiet, rates(quiet, flat))];
    const { schedules, withoutFailure, counts } = failuresBySchedule(both);
    expect([schedules, withoutFailure]).toEqual([2, 1]);
    expect(counts.map((c) => [c.failedBuys, c.failedSales])).toEqual([
      [0, 2],
      [0, 0],
    ]);
  });
});
