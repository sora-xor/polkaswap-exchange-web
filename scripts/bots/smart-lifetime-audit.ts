/** Independent audit of an archived replay with expiring orders.
 *
 * Pure functions over the ledger and the pinned hourly reserves. This module
 * imports no replay code, book, clock, reservation or older audit. The delay
 * draws, slot rotation, pool formula and balances are written out again here,
 * so an error shared with the simulator would have to be made twice.
 *
 * auditArm(arm, schedule, carry, grants, lifeMs) throws on the first violation
 * and returns counts. sharedPrefix(arm, reference) compares one arm with the
 * reference up to its first expiry. Amounts are bigint base units. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { Expiry, LifeTrial } from './smart-lifetime-study';

type Trial = LifeTrial['trial'];
type Schedule = Pick<Trial['replay']['schedule'], 'users' | 'profile' | 'seed' | 'depth' | 'haircut' | 'name'>;
type Trace = Trial['replay']['outcomes'][number]['traces'][number];
type Log = Trial['replay']['logs'][number];
export type AuditGrant = {
  startMs: number;
  panel: string;
  phase: number;
  check: { rejection?: unknown };
  market: { timestamps: readonly number[]; xorReserves: readonly bigint[]; tokenReserves: readonly bigint[] };
};
/** One signed order, whatever became of it. */
type Signed = Omit<Expiry, 'startMs' | 'delayMs'> & { drawnMs: number; trace?: Trace };
type Pool = { x: bigint; t: bigint };

const HOUR = 3_600_000;
const HOURS = 336;
const PRIOR = 502;
const LAST = (HOURS - 1) * HOUR;
const QUARTER = 900_000;
const ONE = 10n ** 18n;
export const CHARGE = 100020612589707326n;
const SALE_KEEP = 10n ** 20n - 600000000000000018n;
const DELAYS: Record<string, readonly number[]> = {
  normal: [12, 30, 60, 90],
  slow: [180, 300, 600, 900],
  stress: [900, 1800, 2700, 3600],
};

/** Uniform draw below `range` from a named hash stream, rejecting a biased tail. */
export function draw(key: string, range: number) {
  const space = 4294967296;
  for (let n = 0; ; n++) {
    const word = parseInt(createHash('sha256').update(`cohort-v1/${key}/${n}`).digest('hex').slice(0, 8), 16);
    if (word < space - (space % range)) return word % range;
  }
}

/** Time from quote to inclusion for one wallet and hour, in milliseconds. */
export function drawnDelay(profile: string, seed: number, wallet: number, close: number) {
  if (profile === 'hour') return HOUR;
  assert(['mixed', 'normal', 'slow'].includes(profile), 'Unexpected delay profile');
  let regime = profile;
  if (profile === 'mixed') {
    const bucket = draw(`epoch/${seed}/${Math.floor(close / (6 * HOUR))}`, 10);
    regime = bucket < 7 ? 'normal' : bucket < 9 ? 'slow' : 'stress';
  }
  return DELAYS[regime][draw(`delay/${seed}/${wallet}/${close}`, 4)] * 1000;
}

/** Signed decimal string to base units. Refuses more than 18 decimals. */
export function toUnits(text: string) {
  const parts = /^(-?)(\d+)(?:\.(\d{1,18}))?$/.exec(text);
  assert(parts, 'Invalid amount');
  const value = BigInt(parts[2]) * ONE + BigInt((parts[3] ?? '').padEnd(18, '0'));
  return parts[1] ? -value : value;
}

/** Constant-product swap at the schedule's depth and haircut. A purchase enters
 * net of the pool fee. A sale pays it on the output. Half depth affects sales only. */
export function swap(pool: Pool, o: { side: string; input: bigint; sold: bigint }, depth: number, haircut: number) {
  const share = o.side === 'sell' && depth === 50 ? 2n : 1n;
  const x = pool.x / share,
    t = pool.t / share;
  const gross =
    o.side === 'buy' ? (o.input * t) / (x + o.input) : (o.input * ((x * t) / (t + o.sold))) / (t + o.sold + o.input);
  const paid = o.side === 'buy' ? gross : (gross * SALE_KEEP) / 10n ** 20n;
  return {
    output: (paid * BigInt(10000 - haircut)) / 10000n,
    after:
      o.side === 'buy'
        ? { x: pool.x + o.input, t: pool.t - gross }
        : { x: pool.x - share * gross, t: pool.t + share * o.input },
  };
}

/** Evenly spaced slots in the first quarter hour, ordered by each wallet's
 * launch draw. A wallet moves one place later per hour, except that an unsigned
 * watch or sale offer keeps its offset for exactly one more quote. */
export function quoteTimes(schedule: Pick<Schedule, 'users' | 'seed'>, startMs: number, log: Log) {
  const { users, seed } = schedule;
  const launch = Array.from({ length: users }, (_, w) => draw(`offset/${seed}/${w}/${startMs}`, QUARTER / 1000));
  const rank = launch.filter((v, w) => v < launch[log.wallet] || (v === launch[log.wallet] && w < log.wallet)).length;
  const held = new Set([...log.watched, ...log.sales]);
  let offset = 0;
  return Array.from({ length: HOURS }, (_, h) => {
    if (!held.has(h - 1)) offset = (QUARTER / users) * (((rank + h) % users) + 0.5);
    return startMs + h * HOUR + offset;
  });
}

/** Rebuild the pool through every signature and receipt of one start. */
function checkPrices(
  signed: readonly Signed[],
  observed: { at: number; x: string; t: string }[],
  book: Pool[],
  s: Schedule,
  carry: boolean,
  startMs: number
) {
  type Event = { at: number; rank: number; order: number; run: () => void };
  let pool = book[0],
    hour = 0,
    filled = 0,
    failed = 0;
  const same = (x: string, t: string, message: string) => assert(x === String(pool.x) && t === String(pool.t), message);
  const events: Event[] = [];
  for (const o of signed) {
    const terms = { side: o.side, input: BigInt(o.input), sold: BigInt(o.sold) };
    events.push({
      at: o.quotedAt,
      rank: 1,
      order: 0,
      run: () => {
        same(o.quoteX, o.quoteT, 'Signed on another pool');
        assert.equal(String(swap(pool, terms, s.depth, 50).output), o.minimum, 'Changed signed minimum');
      },
    });
    const r = o.trace;
    if (!r || r.status === 'pending') continue;
    events.push({
      at: o.due,
      rank: 0,
      order: draw(`priority/${s.seed}/${o.wallet}/${Math.floor(o.quotedAt / HOUR) * HOUR}`, 4294967296),
      run: () => {
        same(r.inclusionX, r.inclusionT, 'Included on another pool');
        const { output, after } = swap(pool, terms, s.depth, s.haircut);
        const met = output >= BigInt(o.minimum);
        assert.equal(r.status, met ? 'filled' : 'failed', 'Wrong receipt');
        assert.equal(r.output, met ? String(output) : null, 'Wrong proceeds');
        if (met) {
          pool = after;
          filled++;
        } else failed++;
      },
    });
  }
  for (const q of observed)
    events.push({ at: q.at, rank: 1, order: 0, run: () => same(q.x, q.t, 'Unsigned quote on another pool') });
  events.sort((a, b) => a.at - b.at || a.rank - b.rank || a.order - b.order);
  for (const e of events) {
    for (const now = Math.floor((e.at - startMs) / HOUR); hour < now;) {
      const prior = book[hour],
        next = book[++hour];
      assert(next, 'Event after the last observation');
      if (!carry || next.x !== prior.x || next.t !== prior.t) pool = next;
    }
    e.run();
  }
  return { filled, failed };
}

/** Rebuild one wallet from its receipts. The archive stores purchases net of the
 * pool fee, so the gross debit is known within one base unit per purchase. */
function checkWallet(row: Trial['replay']['outcomes'][number]['rows'][number], orders: readonly Signed[], s: Schedule) {
  let spent = 0n,
    earned = 0n,
    poolLow = 0n,
    poolHigh = 0n,
    network = 0n,
    held = 0n,
    sold = 0n,
    until = -Infinity;
  const n = { fills: 0, failedBuys: 0, failedSales: 0, cycles: 0, pending: 0 };
  for (const o of orders) {
    assert(o.quotedAt > until, 'Signed while an earlier order was outstanding');
    until = o.due;
    const buy = o.side === 'buy',
      input = BigInt(o.input),
      r = o.trace;
    assert.equal(BigInt(o.fee), CHARGE, 'Unexpected charge');
    assert(buy ? held === 0n && BigInt(o.sold) === 0n : held >= input && BigInt(o.sold) === sold, 'Wrong inventory');
    // Every purchase must leave room for its own charge and one sale charge.
    assert(network + (buy ? 2n : 1n) * CHARGE <= 2n * ONE, 'Fee budget exceeded');
    if (!r) continue;
    if (r.status === 'pending') {
      n.pending++;
      continue;
    }
    network += CHARGE;
    if (r.status === 'failed') {
      n[buy ? 'failedBuys' : 'failedSales']++;
      continue;
    }
    n.fills++;
    const output = BigInt(r.output!);
    if (buy) {
      spent += input;
      poolLow += (input * 1000n + 993n) / 994n - input;
      poolHigh += ((input + 1n) * 1000n - 1n) / 994n - input;
      held = output;
      continue;
    }
    const share = s.depth === 50 ? 2n : 1n,
      x = BigInt(r.inclusionX) / share,
      t = BigInt(r.inclusionT) / share;
    const gross = (input * ((x * t) / (t + sold))) / (t + sold + input),
      charge = gross - (gross * SALE_KEEP) / 10n ** 20n;
    poolLow += charge;
    poolHigh += charge;
    earned += output + charge;
    held -= input;
    sold = held ? sold + input : 0n;
    if (!held) n.cycles++;
  }
  const fees = toUnits(row.feesXor);
  assert(fees >= network + poolLow && fees <= network + poolHigh, 'Fees do not reconcile');
  assert.equal(toUnits(row.cashXor), earned - spent - fees, 'Cash does not reconcile');
  assert(held > 0n || row.cashXor === row.markedXor, 'Valued inventory that was sold');
  assert.deepEqual(
    [row.fills, row.failedBuys, row.failedSales, row.failures, row.cycles, row.open, row.pending],
    [n.fills, n.failedBuys, n.failedSales, n.failedBuys + n.failedSales, n.cycles, held > 0n, n.pending > 0],
    'Counts do not reconcile'
  );
}

/** Check one complete arm. Throws on the first violation. */
export function auditArm(
  { trial, expired }: LifeTrial,
  expected: { schedule: Schedule; carry: boolean },
  grants: ReadonlyMap<number, AuditGrant>,
  lifeMs: number
) {
  const { schedule: s, carry } = expected;
  assert(trial.policy === 'guard' && trial.replay.mode === 'spaced' && trial.replay.carry === carry);
  assert.deepEqual(trial.replay.schedule, s, 'Changed schedule');
  const late = Map.groupBy(expired, (e) => e.startMs),
    denials = Map.groupBy(trial.denials, (d) => d.startMs),
    watches = Map.groupBy(trial.checks, (c) => c.startMs),
    logs = Map.groupBy(trial.replay.logs, (l) => l.startMs);
  const counts = {
    sessions: 0,
    approved: 0,
    signed: 0,
    included: 0,
    filled: 0,
    failed: 0,
    pending: 0,
    expired: 0,
    /** Same-side signatures made while the reference would still have held the reservation. */
    reusedReservations: 0,
    refusals: 0,
    refusalsByExpiringHolder: 0,
    earlyEntries: 0,
    walletsWithOnlyExpiredOrders: 0,
  };
  for (const { startMs, rows, traces } of trial.replay.outcomes) {
    const data = grants.get(startMs);
    assert(data && data.market.timestamps[PRIOR] === startMs, 'Unknown start');
    const last = startMs + LAST;
    assert.equal(rows.length, s.users);
    const accepted = data.check.rejection === undefined;
    counts.sessions += rows.length;
    const signed: Signed[] = [];
    for (const r of traces) {
      const drawnMs = drawnDelay(s.profile, s.seed, r.wallet, Math.floor(r.quotedAt / HOUR) * HOUR);
      assert(drawnMs <= lifeMs && r.due === r.quotedAt + drawnMs, 'Included after the window closed');
      assert.equal(r.status === 'pending', r.due > last, 'Wrong pending order');
      assert(['filled', 'failed', 'pending'].includes(r.status), 'Unexpected status');
      assert.equal(r.collisionMiss, false, 'Participating peer caused a failure');
      signed.push({ ...r, drawnMs, trace: r });
    }
    const lapsed = late.get(startMs) ?? [];
    late.delete(startMs);
    for (const { startMs: _, delayMs, ...e } of lapsed) {
      const drawnMs = drawnDelay(s.profile, s.seed, e.wallet, Math.floor(e.quotedAt / HOUR) * HOUR);
      assert(drawnMs > lifeMs && drawnMs === delayMs, 'Expired although it was in time');
      assert(e.due === e.quotedAt + lifeMs && e.due <= last, 'Wrong expiry time');
      assert(!('output' in e) && !('status' in e) && !('inclusionX' in e), 'Expired order has a receipt');
      signed.push({ ...e, drawnMs });
    }
    signed.sort((a, b) => a.quotedAt - b.quotedAt || a.wallet - b.wallet);
    counts.signed += signed.length;
    counts.expired += lapsed.length;
    counts.pending += traces.filter((r) => r.status === 'pending').length;

    // One reservation per side. Its interval includes the quote instant and excludes the release.
    const refused = denials.get(startMs) ?? [];
    denials.delete(startMs);
    for (const side of ['buy', 'sell'] as const) {
      const queue = signed.filter((o) => o.side === side);
      for (const [i, o] of queue.entries()) {
        const next = queue[i + 1];
        assert(!next || (next.quotedAt >= o.due && next.quotedAt > o.quotedAt), 'Overlapping reservations');
        if (!o.trace) counts.reusedReservations += Number(!!next && next.quotedAt < o.quotedAt + o.drawnMs);
      }
    }
    for (const d of refused) {
      const holder = signed.find((o) => o.wallet === d.holder && o.quotedAt === d.since && o.side === d.side);
      assert(holder && d.wallet !== d.holder && d.at >= d.since, 'Refused without a holder');
      assert(d.at === d.since || d.at < holder.due, 'Refused after the reservation was released');
      counts.refusals++;
      if (!holder.trace) counts.refusalsByExpiringHolder++;
    }

    // Decisions fall on the published rotation. A quote is skipped only while an order is outstanding.
    const clocks = logs.get(startMs) ?? [];
    logs.delete(startMs);
    assert.equal(clocks.length, accepted ? s.users : 0, 'Missing quote log');
    const times = new Map<number, number[]>();
    for (const log of clocks) {
      const at = quoteTimes(s, startMs, log);
      const own = signed.filter((o) => o.wallet === log.wallet);
      times.set(log.wallet, at);
      const skipped = at.flatMap((v, h) => (v > last || own.some((o) => o.quotedAt < v && v <= o.due) ? [h] : []));
      assert.deepEqual(log.missing, skipped, 'Unexplained missing quote');
      assert.equal(log.quotes, HOURS - skipped.length);
    }
    const scheduled = (wallet: number, at: number) => {
      const h = Math.floor((at - startMs) / HOUR);
      assert.equal(times.get(wallet)?.[h], at, 'Decision outside the quote schedule');
    };
    for (const o of signed) scheduled(o.wallet, o.quotedAt);
    for (const d of refused) scheduled(d.wallet, d.at);

    const first = watches.get(startMs) ?? [];
    watches.delete(startMs);
    const early = first.filter((c) => c.advanced);
    assert(early.length <= 1, 'More than one early entry');
    for (const c of first) {
      scheduled(c.wallet, c.at);
      assert(!signed.some((o) => o.wallet === c.wallet && o.quotedAt < c.at), 'Early entry after a signature');
      const order = signed.find((o) => o.wallet === c.wallet && o.quotedAt === c.at);
      assert.equal(!!order, c.advanced, 'Watch and signature disagree');
      if (order) assert(order.side === 'buy' && order.minimum === c.minimum, 'Changed early entry');
    }
    counts.earlyEntries += early.length;

    const book = Array.from({ length: HOURS }, (_, i) => ({
      x: data.market.xorReserves[PRIOR + i],
      t: data.market.tokenReserves[PRIOR + i],
    }));
    const observed = [...refused, ...first].map((q) => ({ at: q.at, x: q.quoteX, t: q.quoteT }));
    const priced = checkPrices(signed, observed, book, s, carry, startMs);
    counts.filled += priced.filled;
    counts.failed += priced.failed;
    counts.included += priced.filled + priced.failed;

    for (const [w, row] of rows.entries()) {
      assert(row.wallet === w && row.startMs === startMs && row.panel === data.panel && row.phase === data.phase);
      assert.equal(row.accepted, accepted, 'Changed launch approval');
      const own = signed.filter((o) => o.wallet === w);
      if (!accepted) assert(!own.length && !toUnits(row.cashXor) && !toUnits(row.markedXor) && !toUnits(row.feesXor));
      else counts.approved++;
      checkWallet(row, own, s);
      if (own.length && own.every((o) => !o.trace)) counts.walletsWithOnlyExpiredOrders++;
    }
  }
  for (const rest of [late, denials, watches, logs]) assert.equal(rest.size, 0, 'Record without a start');
  return counts;
}

/** Compare one arm with the reference up to its first expiry in every chain of
 * starts. A chain is one panel and phase, through which receipts carry over. Up
 * to that instant the reference order is outstanding too, so nothing may differ. */
export function sharedPrefix({ trial, expired }: LifeTrial, reference: Trial) {
  const counts = { identicalStarts: 0, comparedStarts: 0, laterStarts: 0, identicalOrders: 0 };
  const diverged = new Set<string>();
  const of = <T extends { startMs: number }>(rows: readonly T[], startMs: number) =>
    rows.filter((r) => r.startMs === startMs);
  assert.equal(trial.replay.outcomes.length, reference.replay.outcomes.length);
  for (const [i, g] of trial.replay.outcomes.entries()) {
    const r = reference.replay.outcomes[i],
      { startMs, rows } = g,
      chain = rows[0].panel + '/' + rows[0].phase;
    assert.equal(r.startMs, startMs, 'Different calendars');
    if (diverged.has(chain)) {
      counts.laterStarts++;
      continue;
    }
    const lapsed = of(expired, startMs);
    if (!lapsed.length) {
      assert.deepEqual(g, r, 'Changed before any expiry');
      for (const key of ['denials', 'checks'] as const)
        assert.deepEqual(
          of<{ startMs: number }>(trial[key], startMs),
          of<{ startMs: number }>(reference[key], startMs)
        );
      assert.deepEqual(of(trial.replay.logs, startMs), of(reference.replay.logs, startMs));
      counts.identicalStarts++;
      counts.identicalOrders += g.traces.length;
      continue;
    }
    diverged.add(chain);
    counts.comparedStarts++;
    const until = Math.min(...lapsed.map((e) => e.due));
    const settled = (traces: readonly Trace[]) => traces.filter((t) => t.due < until);
    assert.deepEqual(settled(g.traces), settled(r.traces), 'Receipts differ before the first expiry');
    const terms = (rows: readonly (Trace | Expiry)[]) =>
      rows
        .filter((o) => o.quotedAt < until)
        .map((o) =>
          (['quotedAt', 'wallet', 'side', 'input', 'minimum', 'fee', 'sold', 'quoteX', 'quoteT'] as const).map(
            (key) => o[key]
          )
        )
        .sort((a, b) => Number(a[0]) - Number(b[0]) || Number(a[1]) - Number(b[1]));
    const before = terms(r.traces);
    assert.deepEqual(terms([...g.traces, ...lapsed]), before, 'Signatures differ before the first expiry');
    for (const key of ['denials', 'checks'] as const)
      assert.deepEqual(
        of<{ startMs: number; at: number }>(trial[key], startMs).filter((d) => d.at < until),
        of<{ startMs: number; at: number }>(reference[key], startMs).filter((d) => d.at < until),
        'Decisions differ before the first expiry'
      );
    counts.identicalOrders += before.length;
  }
  return counts;
}
