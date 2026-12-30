/** Post-score accounting for wallets sharing one book. A start is the unit
 * of comparison. Repeated wallets describe how proceeds were distributed.
 */
import assert from 'node:assert/strict';
import { units, xor } from './smart-validation-replay';

/** Each row represents a fresh allocation. Both balance changes are net of
 * fees, which are reported separately. A rejected allocation stays at zero.
 */
export type WalletRow = {
  scenario: string;
  arm: string;
  panel: string;
  phase: number;
  startMs: number;
  wallet: number;
  accepted: boolean;
  cashXor: string;
  markedXor: string;
  feesXor: string;
  drawdownBps: number;
  fills: number;
  failures: number;
  open: boolean;
  pending: boolean;
  cycles: number;
  failedBuys: number;
  failedSales: number;
  collisions: number;
  collisionMisses: number;
};

const counts = ['fills', 'failures', 'failedBuys', 'failedSales', 'cycles', 'collisions', 'collisionMisses'] as const;

/** Check wallet identities, exact amounts and event counts before grouping. */
function parse(r: WalletRow) {
  assert(
    [r.arm, r.panel, r.scenario].every((v) => typeof v === 'string' && v.trim()),
    'Missing cohort label'
  );
  assert(
    [r.accepted, r.open, r.pending].every((v) => typeof v === 'boolean'),
    'Invalid wallet state'
  );
  assert(
    [r.wallet, r.phase, r.startMs, r.drawdownBps, ...counts.map((k) => r[k])].every(
      (v) => Number.isSafeInteger(v) && v >= 0
    ),
    'Invalid count or identity'
  );
  assert(r.drawdownBps <= 10000, 'Invalid drawdown');
  assert(r.failedBuys + r.failedSales === r.failures, 'Inconsistent failed orders');
  assert(r.collisionMisses <= r.collisions && r.collisionMisses <= r.failures, 'Inconsistent collision misses');
  const cash = units(r.cashXor),
    marked = units(r.markedXor),
    fees = units(r.feesXor);
  assert(fees >= 0n, 'Negative fees');
  if (!r.accepted)
    assert(
      !r.open && !r.pending && !cash && !marked && !fees && !r.drawdownBps && counts.every((k) => !r[k]),
      'Changed refused wallet'
    );
  return { ...r, cash, marked, fees };
}
type Wallet = ReturnType<typeof parse>;

/** Keep one copy of every wallet at each start. Input order has no meaning. */
function calendar(rows: readonly WalletRow[]) {
  assert(rows.length, 'Empty wallet cohort');
  const { scenario, arm } = rows[0];
  const wallets = rows.map(parse).sort((a, b) => a.startMs - b.startMs || a.wallet - b.wallet);
  const labels = Array.from(new Set(wallets.map((w) => w.wallet))).sort((a, b) => a - b);
  const grants = Array.from(
    Map.groupBy(wallets, (r) => r.startMs),
    ([startMs, group]) => {
      const { panel, phase, accepted } = group[0];
      assert(
        group.every((w) => w.arm === arm && w.scenario === scenario),
        'Mixed arm or scenario'
      );
      assert(
        group.every((w) => w.panel === panel && w.phase === phase && w.accepted === accepted),
        'Inconsistent grant'
      );
      assert.deepEqual(
        group.map((w) => w.wallet),
        labels,
        'Missing or duplicate wallet'
      );
      return { startMs, panel, phase, accepted, group, cash: sum(group, 'cash'), marked: sum(group, 'marked') };
    }
  );
  return { scenario, arm, labels, grants, wallets };
}
type Calendar = ReturnType<typeof calendar>;

/** Add in codec units before computing any average or difference. */
function sum(rows: readonly Wallet[], key: 'cash' | 'marked' | 'fees') {
  return rows.reduce((s, r) => s + r[key], 0n);
}

/** Even samples use the midpoint, truncated toward zero at one XOR base unit. */
function median(rows: readonly Wallet[], key: 'cash' | 'marked') {
  const sorted = rows.map((r) => r[key]).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return xor((sorted[Math.floor((rows.length - 1) / 2)] + sorted[Math.floor(rows.length / 2)]) / 2n);
}

/** Distribution across all allocations including refusals. A wallet is
 * active after any submission, including a pending order or a paid failure.
 */
function summarize({ scenario, arm, labels, grants, wallets }: Calendar) {
  const n = BigInt(wallets.length);
  const count = (test: (w: Wallet) => boolean) => wallets.filter(test).length;
  const total = (key: (typeof counts)[number]) => {
    const result = wallets.reduce((s, w) => s + w[key], 0);
    assert(Number.isSafeInteger(result), 'Unsafe aggregate count');
    return result;
  };
  const accepted = count((w) => w.accepted);
  const idle = count((w) => w.accepted && !w.fills && !w.failures && !w.pending);
  const cash = sum(wallets, 'cash'),
    marked = sum(wallets, 'marked'),
    fees = sum(wallets, 'fees');
  const byWallet = Array.from(
    Map.groupBy(wallets, (r) => r.wallet),
    ([wallet, group]) => ({ wallet, cash: sum(group, 'cash') })
  );
  const worst = byWallet.reduce((a, b) => (b.cash < a.cash ? b : a));
  const winningGrants = grants
    .filter((g) => g.cash > 0n)
    .map(({ startMs, panel, phase, cash, group }) => {
      const winningWallets = group.filter((w) => w.cash > 0n).length;
      const losingWallets = group.filter((w) => w.cash < 0n).length;
      const unprofitableWallets = group.length - winningWallets;
      return {
        startMs,
        panel,
        phase,
        totalCashXor: xor(cash),
        winningWallets,
        losingWallets,
        unprofitableWallets,
        profitablePct: (100 * winningWallets) / group.length,
        unprofitablePct: (100 * unprofitableWallets) / group.length,
      };
    });
  const acceptedGrants = grants.filter((g) => g.accepted).length;
  return {
    scenario,
    arm,
    grants: grants.length,
    acceptedGrants,
    refusedGrants: grants.length - acceptedGrants,
    walletsPerGrant: labels.length,
    wallets: wallets.length,
    accepted,
    refused: wallets.length - accepted,
    active: accepted - idle,
    idle,
    feeOnly: count((w) => !!w.failures && !w.fills),
    filledWallets: count((w) => w.fills > 0),
    cashWins: count((w) => w.cash > 0n),
    cashTies: count((w) => w.cash === 0n),
    cashLosses: count((w) => w.cash < 0n),
    markedWins: count((w) => w.marked > 0n),
    markedTies: count((w) => w.marked === 0n),
    markedLosses: count((w) => w.marked < 0n),
    totalCashXor: xor(cash),
    meanCashXor: xor(cash / n),
    medianCashXor: median(wallets, 'cash'),
    totalMarkedXor: xor(marked),
    meanMarkedXor: xor(marked / n),
    medianMarkedXor: median(wallets, 'marked'),
    totalFeesXor: xor(fees),
    meanFeesXor: xor(fees / n),
    fills: total('fills'),
    cycles: total('cycles'),
    failures: total('failures'),
    failedBuys: total('failedBuys'),
    failedSales: total('failedSales'),
    collisions: total('collisions'),
    collisionMisses: total('collisionMisses'),
    open: count((w) => w.open),
    pending: count((w) => w.pending),
    worstDrawdownBps: wallets.reduce((m, w) => Math.max(m, w.drawdownBps), 0),
    worstWallet: worst.wallet,
    worstWalletMeanCashXor: xor(worst.cash / BigInt(grants.length)),
    unprofitableWalletsInWinningGrants: winningGrants.reduce((s, g) => s + g.unprofitableWallets, 0),
    winningGrants,
  };
}

/** Summarize one scenario, calendar and policy. Calls never mutate rows.
 * Winners have strictly positive cash. Unprofitable includes breakeven.
 */
export function cohortMetrics(rows: readonly WalletRow[]) {
  return summarize(calendar(rows));
}

/** Align every start and wallet before comparing cash. Matching group sizes
 * ensure that leaving out a start removes all wallets exposed to that book.
 */
function pair(before: Calendar, after: Calendar) {
  assert.equal(before.scenario, after.scenario, 'Different scenarios');
  assert.deepEqual(before.labels, after.labels, 'Different wallet identities');
  assert.equal(before.grants.length, after.grants.length, 'Different calendars');
  return before.grants.map(({ startMs, panel, phase, accepted, cash, marked }, i) => {
    const g = after.grants[i];
    assert.deepEqual(
      [startMs, panel, phase, accepted],
      [g.startMs, g.panel, g.phase, g.accepted],
      'Unpaired grant or approval'
    );
    return { startMs, panel, cash: g.cash - cash, marked: g.marked - marked };
  });
}
type Pair = ReturnType<typeof pair>[number];

/** Omit one entire start at a time. With a single start the sensitivity
 * check is unavailable. Use exact amounts for signs even if means round to zero.
 */
function sensitivity(rows: readonly Pair[], width: number) {
  const cash = rows.reduce((s, r) => s + r.cash, 0n),
    marked = rows.reduce((s, r) => s + r.marked, 0n);
  const high = rows.reduce((a, b) => (b.cash > a.cash ? b : a));
  const low = rows.reduce((a, b) => (b.cash < a.cash ? b : a));
  const n = BigInt(rows.length * width),
    left = n - BigInt(width);
  return {
    grants: rows.length,
    wallets: rows.length * width,
    meanCashXor: xor(cash / n),
    meanMarkedXor: xor(marked / n),
    wins: rows.filter((r) => r.cash > 0n).length,
    ties: rows.filter((r) => !r.cash).length,
    losses: rows.filter((r) => r.cash < 0n).length,
    leaveOneOutMinXor: left ? xor((cash - high.cash) / left) : null,
    leaveOneOutMaxXor: left ? xor((cash - low.cash) / left) : null,
    omittedBestStartMs: left ? high.startMs : null,
    positiveWithoutAnyStart: left > 0n && cash > high.cash,
  };
}

/** Paired changes are candidate minus baseline. Each gate uses exact sums.
 * Combine the separate primary scenarios outside this scorer. No confidence
 * test treats wallets in one grant or overlapping starts as independent.
 */
export function cohortComparison(baseline: readonly WalletRow[], candidate: readonly WalletRow[]) {
  const before = calendar(baseline),
    after = calendar(candidate);
  const paired = pair(before, after);
  const b = summarize(before),
    c = summarize(after);
  const cash = sensitivity(paired, b.walletsPerGrant);
  const panels = Array.from(
    Map.groupBy(paired, (g) => g.panel),
    ([panel, rows]) => ({
      panel,
      ...sensitivity(rows, b.walletsPerGrant),
    })
  );
  const diff = (key: 'totalCashXor' | 'totalMarkedXor' | 'totalFeesXor') => units(c[key]) - units(b[key]);
  const delta = {
    active: c.active - b.active,
    idle: c.idle - b.idle,
    feeOnly: c.feeOnly - b.feeOnly,
    filledWallets: c.filledWallets - b.filledWallets,
    fills: c.fills - b.fills,
    cycles: c.cycles - b.cycles,
    failures: c.failures - b.failures,
    failedBuys: c.failedBuys - b.failedBuys,
    failedSales: c.failedSales - b.failedSales,
    collisions: c.collisions - b.collisions,
    collisionMisses: c.collisionMisses - b.collisionMisses,
    open: c.open - b.open,
    pending: c.pending - b.pending,
    worstDrawdownBps: c.worstDrawdownBps - b.worstDrawdownBps,
    totalCashXor: xor(diff('totalCashXor')),
    totalMarkedXor: xor(diff('totalMarkedXor')),
    totalFeesXor: xor(diff('totalFeesXor')),
    meanCashXor: cash.meanCashXor,
    meanMarkedXor: cash.meanMarkedXor,
    meanFeesXor: xor(diff('totalFeesXor') / BigInt(b.wallets)),
  };
  const criteria = {
    positiveCash: units(c.totalCashXor) > 0n,
    moreCash: diff('totalCashXor') > 0n,
    moreFills: delta.fills > 0,
    fewerIdle: delta.idle < 0,
    fewerFailures: delta.failures < 0,
    lowerDrawdown: delta.worstDrawdownBps < 0,
    noMoreOpen: delta.open <= 0,
    nonWorseMarked: diff('totalMarkedXor') >= 0n,
    positiveWithoutAnyStart: cash.positiveWithoutAnyStart,
  };
  const failed = Object.entries(criteria)
    .filter(([, ok]) => !ok)
    .map(([key]) => key);
  return { baseline: b, candidate: c, delta, cash, panels, criteria, failed, passed: !failed.length };
}
