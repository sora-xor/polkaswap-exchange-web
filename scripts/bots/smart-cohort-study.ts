/** Offline execution experiment. Run smart-cohort-study.ts NEW_DIR [PART COUNT]
 * in the archived snapshot. Parts partition complete schedules, never wallets. */
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { QuantReplay } from '@/features/bot-trading/quant-loop';
import { shareBook } from './smart-cohort-book';
import { cohortTime, type Arm, type Profile } from './smart-cohort-clock';
import { withCohortLedger, type WalletLedger } from './smart-cohort-ledger';
import { cohortComparison, type WalletRow } from './smart-cohort-metrics';
import { cohortPanels } from './smart-cohort-panels';
import { executionResult } from './smart-execution';
import { GrantHistory } from './smart-latency-history';
import { CASH, HOUR, HOURS, PRIOR, units, xor } from './smart-validation-replay';

type Data = ReturnType<typeof cohortPanels>;
type Grant = Data['grants'][number];
type Receipt = ReturnType<typeof shareBook>['receipts'][number];
export type Schedule = {
  name: string;
  calendar: 'primary' | 'daily' | 'quarter';
  users: 1 | 5 | 10;
  profile: Profile;
  seed: number;
  depth: 50 | 100;
  haircut: 25 | 50;
  isolated: boolean;
  primary: boolean;
};

/** Fix the design in advance. Do not give repeated seeds or wallets votes as new starts. */
export function cohortSchedules() {
  const rows: Schedule[] = [];
  const add = (
    calendar: Schedule['calendar'],
    users: Schedule['users'],
    profile: Profile,
    depth: Schedule['depth'],
    haircut: Schedule['haircut'],
    seed = 17,
    isolated = false
  ) => {
    const name = [calendar, users, profile, depth, haircut, seed, isolated ? 'separate' : 'shared'].join('-');
    const primary = calendar === 'primary' && users > 1 && profile === 'mixed' && !isolated;
    rows.push({ name, calendar, users, profile, depth, haircut, seed, isolated, primary });
  };
  for (const depth of [100, 50] as const) {
    for (const profile of ['prompt', 'hour'] as const) add('primary', 1, profile, depth, 50);
    for (const profile of ['prompt', 'normal', 'slow', 'hour'] as const) add('primary', 5, profile, depth, 50);
    add('primary', 5, 'mixed', depth, 50, 17, true);
    add('daily', 5, 'mixed', depth, 50);
    for (const haircut of [50, 25] as const) {
      add('primary', 1, 'mixed', depth, haircut);
      for (const seed of [17, 29, 43])
        for (const users of [5, 10] as const) add('primary', users, 'mixed', depth, haircut, seed);
      for (const profile of ['prompt', 'normal', 'slow', 'mixed', 'q15', 'q30', 'q45', 'hour'] as const)
        add('quarter', 5, profile, depth, haircut);
    }
  }
  for (const profile of ['prompt', 'q15', 'q30', 'q45', 'hour'] as const) add('quarter', 1, profile, 100, 50);
  assert.equal(new Set(rows.map((s) => s.name)).size, rows.length);
  return rows;
}

/** Use only observations at or before the quote. Do not extend the
 * last book through an unobserved hour. Missing quarter books fail closed. */
export function cohortTape(data: Data, g: Grant, s: Schedule) {
  const step = s.calendar === 'quarter' ? HOUR / 4 : HOUR;
  const books = Array.from({ length: 1 + ((HOURS - 1) * HOUR) / step }, (_, i) => {
    const at = g.startMs + i * step;
    if (at % HOUR) {
      const pair = data.pools.get(at);
      assert(pair, 'Missing quarter book');
      return { x: pair[0], t: pair[1] };
    }
    const index = PRIOR + (at - g.startMs) / HOUR;
    assert.equal(g.market.timestamps[index], at);
    const x = g.market.xorReserves[index],
      t = g.market.tokenReserves[index];
    if (step !== HOUR) assert.deepEqual(data.pools.get(at), [x, t]);
    return { x, t };
  });
  return {
    books,
    step,
    start: g.startMs,
    depth: s.depth,
    haircut: s.haircut,
    sellRate: units(data.rates.sellSwapFeePercent),
  };
}

/** Independently reconcile all included and pending orders to signed terms,
 * fee debits, net pool inputs, actual credit, outstanding inventory and cash. */
export function reconcileWallet(a: QuantReplay, orders: readonly Receipt[], last: number) {
  const rows = [...a.fills, ...(a.failedFills ?? [])].sort((x, y) => x.timestamp - y.timestamp);
  const result = executionResult(a);
  let cash = 0n,
    held = 0n,
    cycles = 0,
    failedBuys = 0,
    failedSales = 0,
    poolFees = 0n,
    network = 0n;
  assert.equal(orders.length, rows.length + Number(result.pending));
  for (const [i, o] of orders.entries()) {
    const r = rows[i];
    assert(!i || o.quotedAt > orders[i - 1].due);
    assert(o.due >= o.quotedAt && o.quotedAt <= last);
    if (o.status === 'pending') {
      assert(!r && o.due > last && o.output === null && result.pending);
      continue;
    }
    assert(
      r &&
        r.quotedAt === o.quotedAt &&
        r.side === o.side &&
        r.timestamp === o.due &&
        o.due <= last &&
        units(r.fee) === BigInt(o.fee)
    );
    cash -= units(r.fee);
    network += units(r.fee);
    if ('reason' in r) {
      assert(o.status === 'failed' && r.reason === 'slippage' && o.output === null);
      if (o.side === 'buy') failedBuys++;
      else failedSales++;
      continue;
    }
    assert(r.swapFeeXor !== undefined, 'Missing settled pool fee');
    const amount = units(r.input),
      credit = units(r.output),
      pool = units(r.swapFeeXor);
    assert(o.status === 'filled' && o.output === String(credit) && credit >= BigInt(o.minimum));
    poolFees += pool;
    if (o.side === 'buy') {
      assert(held === 0n && amount - pool === BigInt(o.input));
      cash -= amount;
      held = credit;
    } else {
      assert(held >= amount && amount === BigInt(o.input));
      cash += credit;
      held -= amount;
      assert.equal(!!r.partial, held > 0n);
      if (!held) cycles++;
    }
  }
  assert.equal(result.cash, cash);
  assert.equal(result.unsold, held > 0n);
  assert.equal(result.fees, network + poolFees);
  assert.equal(result.failures, failedBuys + failedSales);
  assert(network <= units('2'));
  return { cycles, failedBuys, failedSales };
}

/** Run all wallets concurrently for one grant. A separate history belongs
 * to each wallet, calendar phase, arm and schedule. Keep refusals in cash. */
export function cohortGrant(run: WalletLedger, data: Data, g: Grant, s: Schedule, arm: Arm, history: GrantHistory) {
  const { startMs, panel, phase, market, check } = g;
  const wallets = Array.from({ length: s.users }, (_, i) => i);
  const traces: Receipt[] = [];
  const rows: WalletRow[] = [];
  const record = (wallet: number, a?: QuantReplay) => {
    const orders = traces.filter((r) => r.wallet === wallet);
    const result = a ? executionResult(a) : CASH;
    const counts = a
      ? reconcileWallet(a, orders, market.timestamps.at(-1)!)
      : { cycles: 0, failedBuys: 0, failedSales: 0 };
    rows.push({
      scenario: s.name,
      arm,
      panel,
      phase,
      startMs,
      wallet,
      accepted: !!a,
      cashXor: xor(result.cash),
      markedXor: xor(result.marked),
      feesXor: xor(result.fees),
      drawdownBps: Number(result.drawdown),
      fills: result.fills,
      failures: result.failures,
      open: result.unsold,
      pending: result.pending,
      ...counts,
      collisions: orders.filter((o) => o.collision).length,
      collisionMisses: orders.filter((o) => o.collisionMiss).length,
    });
  };
  if (check.rejection !== undefined) {
    for (const wallet of wallets) record(wallet);
    return { startMs, rows, traces };
  }
  const tape = cohortTape(data, g, s);
  const chains = wallets.map((w) => history.open(panel, phase, [s.name, arm, w].join('/'), startMs));
  const clocks = wallets.map(() => new Map<number, ReturnType<typeof cohortTime>>());
  const timing = (wallet: number, close: number) => {
    const saved = clocks[wallet].get(close);
    if (saved) return saved;
    const c = cohortTime(s.profile, arm, s.seed, wallet, close);
    clocks[wallet].set(close, c);
    return c;
  };
  const actors = wallets.map((wallet) =>
    run(market, data.strategy, PRIOR, PRIOR + HOURS, data.rates, undefined, undefined, {
      production: { grantHours: HOURS, quoteMinute: 0 },
      opportunity: true,
      patience: true,
      entryMode: 'recheck',
      unwindMode: 'screen',
      replacementMode: 'replacement',
      conservativeMarks: true,
      fillSlippageBps: BigInt(s.haircut),
      exitDepthPercent: BigInt(s.depth),
      impactLimit: BigInt(check.impactLimit),
      bidObservations: chains[wallet].history,
      cohortOffset: (close) => timing(wallet, close).offsetMs,
    })
  );
  const groups = s.isolated ? wallets.map((w) => [w]) : [wallets];
  for (const group of groups) {
    const { receipts, accounts } = shareBook(
      group.map((w) => actors[w]),
      tape,
      (w, close) => timing(group[w], close)
    );
    traces.push(...receipts.map((r) => ({ ...r, wallet: group[r.wallet] })));
    for (const [index, wallet] of group.entries()) {
      chains[wallet].close(accounts[index]);
      record(wallet, accounts[index]);
    }
  }
  return { startMs, rows, traces };
}

/** Match all previous synchronized solo outcomes including ineligible starts,
 * before counting any change from multiple participants. */
export function checkSolo(s: Schedule, rows: readonly WalletRow[]) {
  if (s.users !== 1 || s.profile === 'mixed') return 0;
  const lag = { prompt: 0, q15: 15, q30: 30, q45: 45, hour: 60 }[
    s.profile as 'prompt' | 'q15' | 'q30' | 'q45' | 'hour'
  ];
  const scenario =
    s.calendar === 'quarter'
      ? 'quote0lag' + lag
      : lag === 0
        ? s.depth === 100
          ? 'direct'
          : 'half'
        : s.depth === 100
          ? 'delay'
          : 'delayHalf';
  const refs = readFileSync('docs/reports/smart-feecover/feecover/grants.csv', 'utf8')
    .trimEnd()
    .split('\n')
    .slice(1)
    .map((r) => r.split(','))
    .filter((r) => r[4] === 'feecover' && r[3] === scenario && r[2] === '0');
  assert.equal(refs.length, rows.length);
  rows.forEach((r, i) => {
    const p = refs[i];
    assert.equal(r.arm, 'sync');
    assert.deepEqual(
      [
        r.startMs,
        r.panel,
        r.accepted,
        r.cashXor,
        r.markedXor,
        r.feesXor,
        r.drawdownBps,
        r.fills,
        r.open,
        r.failures,
        r.pending,
      ],
      [
        Date.parse(p[0]),
        p[1],
        p[5] === 'accepted',
        p[6],
        p[7],
        p[8],
        Number(p[9]),
        Number(p[10]),
        p[12] === 'true',
        Number(p[13]),
        p[14] === 'true',
      ]
    );
  });
  return refs.length;
}

/** Paired synchronized and independently staggered accounts on the same clock. */
export function cohortStudy(run: WalletLedger, data: Data, s: Schedule) {
  const grants =
    s.calendar === 'quarter' ? [data.latest] : data.grants.filter((g) => s.calendar === 'daily' || !g.phase);
  const play = (arm: Arm) => {
    const history = new GrantHistory();
    return grants.map((g) => cohortGrant(run, data, g, s, arm, history));
  };
  const sync = play('sync'),
    spread = play('spread');
  const a = sync.flatMap((r) => r.rows),
    b = spread.flatMap((r) => r.rows);
  const controls = checkSolo(s, a);
  return { schedule: s, controls, summary: cohortComparison(a, b), sync, spread };
}

/** Keep a full nonoverlapping history per shard even when distributing the work. */
export function runCohort(dir: string, part = 0, count = 1) {
  const schedules = cohortSchedules();
  assert(
    Number.isInteger(count) &&
      count >= 1 &&
      count <= schedules.length &&
      Number.isInteger(part) &&
      part >= 0 &&
      part < count
  );
  mkdirSync(dir, { recursive: true });
  const data = cohortPanels();
  withCohortLedger((run) => {
    for (const [i, s] of schedules.entries()) {
      if (i % count !== part) continue;
      const result = cohortStudy(run, data, s);
      writeFileSync(join(dir, s.name + '.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
    }
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 || process.argv.length === 5);
  runCohort(process.argv[2], ...process.argv.slice(3).map(Number));
}
