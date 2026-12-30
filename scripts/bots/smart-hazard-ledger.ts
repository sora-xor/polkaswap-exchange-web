/** Read archived full-policy replays as lot histories. Development evidence only.
 * Reprice every receipt on the recorded hourly books, name the cause of each paid
 * failure, and compare first lots with the isolated enumeration of the same rule. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import type { Grant } from './smart-hazard-outcomes';
import { priceCohortOrder } from './smart-cohort-book';
import { ahead, NETWORK, SELL_RATE } from './smart-dual-margin-model';
import { clusterRatio, weightedMean } from './smart-hazard-estimators';
import { GRID, lotLives, netInput, ORDER_LIFE, salePrice, Tape, type Delay, type Life } from './smart-hazard-paths';
import { CAPITAL, HOUR, HOURS, PRIOR, xor } from './smart-validation-replay';

export type Receipt = {
  wallet: number;
  quotedAt: number;
  due: number;
  side: 'buy' | 'sell';
  input: string;
  minimum: string;
  fee: string;
  sold: string;
  quoteX: string;
  quoteT: string;
  inclusionX: string;
  inclusionT: string;
  output: string | null;
  status: 'filled' | 'failed' | 'pending';
  collision: boolean;
  collisionMiss: boolean;
};
export type Replay = {
  carry: boolean;
  schedule: { name: string; users: number; profile: string; depth: 50 | 100; haircut: 25 | 50; seed: number };
  outcomes: { startMs: number; rows: { accepted: boolean }[]; traces: Receipt[] }[];
};
type Denial = { startMs: number; wallet: number; at: number; side: 'buy' | 'sell' };
export type Trial = { replay: Replay; denials: Denial[] };
export type Cause = 'delay' | 'peer';
export type LedgerLot = {
  startMs: number;
  wallet: number;
  /** Zero for the wallet's first purchase of the session. */
  order: number;
  gross: bigint;
  buy: Receipt;
  sales: Receipt[];
  state: Life['state'];
  failures: number;
  pending: boolean;
  /** Spendable change from this lot's own receipts. */
  net: bigint;
  marked: bigint;
  dual: boolean;
  spare: boolean;
};

/** Read one sealed gzip archive, one JSON record per line. */
export function archive<T>(file: string): T[] {
  assert(/^docs\/reports\/smart-[a-z-]+\/replay\.ndjson\.gz$/.test(file), 'Expected a development replay');
  return gunzipSync(readFileSync(file), { maxOutputLength: 1024 * 1024 * 1024 })
    .toString()
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line));
}

/** Invert the exact 0.6% purchase fee on the strategy's order grid. */
export function grossInput(net: bigint) {
  const gross = (net * 1000n + 993n) / 994n;
  assert(net > 0n && netInput(gross) === net);
  return gross;
}

/** Reprice a receipt from its signed terms. Return why it failed, if it did.
 * Without a competing fill the inclusion book must be a recorded one. */
export function receiptCause(o: Receipt, tape: Tape, terms: { depth: 50 | 100; haircut: 25 | 50; carry: boolean }) {
  assert.equal(BigInt(o.fee), NETWORK);
  const order = {
    kind: 'order' as const,
    at: o.quotedAt,
    side: o.side,
    input: BigInt(o.input),
    fee: NETWORK,
    minimum: BigInt(o.minimum),
    sold: BigInt(o.sold),
  };
  const price = (x: string, t: string, haircut: 25 | 50) =>
    priceCohortOrder({ x: BigInt(x), t: BigInt(t) }, order, { depth: terms.depth, haircut, sellRate: SELL_RATE });
  assert.equal(price(o.quoteX, o.quoteT, 50).output, order.minimum, 'Signed minimum differs from its quote');
  if (o.status === 'pending') {
    assert(o.due > tape.time(tape.length - 1) && !o.inclusionX);
    return;
  }
  const result = price(o.inclusionX, o.inclusionT, terms.haircut);
  assert.equal(result.filled, o.status === 'filled');
  if (result.filled) assert.equal(String(result.output), o.output);
  if (!terms.carry && !o.collision) {
    const hour = (at: number) => Math.floor((at - tape.time(0)) / HOUR);
    // Within the quoted hour the book can already hold an earlier fill that the quote saw.
    const same = hour(o.due) === hour(o.quotedAt) && o.inclusionX === o.quoteX && o.inclusionT === o.quoteT;
    const book = tape.pool(hour(o.due));
    assert(same || (String(book.x) === o.inclusionX && String(book.t) === o.inclusionT), 'Unrecorded inclusion book');
  }
  if (o.status === 'filled') return;
  if (o.collisionMiss) return 'peer';
  assert.equal(o.due - o.quotedAt, HOUR, 'A lone order failed without crossing an hourly book');
  return 'delay';
}

/** Split each wallet's receipts into lots and value them at expiry. */
export function ledgerLots(replay: Replay, tapes: ReadonlyMap<number, Tape>): LedgerLot[] {
  const lots: LedgerLot[] = [];
  for (const { startMs, traces } of replay.outcomes) {
    for (const orders of Map.groupBy(traces, (o) => o.wallet).values()) {
      orders.sort((a, b) => a.quotedAt - b.quotedAt);
      const tape = tapes.get(startMs)!;
      const launch = tape.pool(PRIOR),
        end = tape.pool(PRIOR + HOURS - 1);
      let cash = CAPITAL,
        order = 0;
      for (let i = 0; i < orders.length;) {
        const buy = orders[i++];
        assert.equal(buy.side, 'buy');
        const sales: Receipt[] = [];
        while (i < orders.length && orders[i].side === 'sell') sales.push(orders[i++]);
        const gross = grossInput(BigInt(buy.input));
        const paid = [buy, ...sales].filter((o) => o.status !== 'pending').length;
        let held = buy.status === 'filled' ? BigInt(buy.output!) : 0n,
          net = -BigInt(paid) * NETWORK - (held ? gross : 0n);
        for (const s of sales) {
          if (s.status !== 'filled') continue;
          held -= BigInt(s.input);
          net += BigInt(s.output!);
        }
        assert(held >= 0n && (held > 0n || buy.status !== 'pending'));
        const state = buy.status === 'filled' ? (held ? 'open' : 'closed') : 'missed';
        const exit = held ? salePrice(end, held, replay.schedule.depth, 50) - NETWORK : 0n;
        cash += net;
        const wins = (extra: bigint) =>
          state === 'closed' &&
          net > extra &&
          ahead(cash - extra, end.x, end.t, { capitalX: launch.x, capitalT: launch.t });
        lots.push({
          startMs,
          wallet: buy.wallet,
          order: order++,
          gross,
          buy,
          sales,
          state,
          failures: sales.filter((s) => s.status === 'failed').length,
          pending: [buy, ...sales].some((s) => s.status === 'pending'),
          net,
          marked: net + (exit > 0n ? exit : 0n),
          dual: wins(0n),
          spare: wins(NETWORK),
        });
      }
    }
  }
  return lots;
}

/** Development books of every requested grant, keyed by launch time. */
export function grantTapes(grants: readonly Grant[]) {
  return new Map(
    grants.map(({ startMs, market: m }) => [
      startMs,
      new Tape({ start: m.timestamps[0], xs: m.xorReserves, ts: m.tokenReserves }),
    ])
  );
}

const CLASSES = ['missed', 'closed0', 'closed1', 'closed2', 'closed3', 'open'] as const;
const lotClass = (l: LedgerLot) => (l.state === 'closed' ? 'closed' + Math.min(3, l.failures) : l.state);

/** Outcomes of archived lots with their distinct starts. Repeated wallets are not independent. */
export function ledgerTable(lots: readonly LedgerLot[], starts: readonly number[]) {
  const table = CLASSES.map((name) => {
    const own = lots.filter((l) => lotClass(l) === name);
    const mean = (value: (l: LedgerLot) => bigint) => {
      const m = weightedMean(own.map((l) => ({ value: value(l), weight: 1 })));
      return m === null ? null : xor(m);
    };
    return {
      outcome: name,
      lots: own.length,
      starts: new Set(own.map((l) => l.startMs)).size,
      buyHours: new Set(own.map((l) => Math.floor(l.buy.quotedAt / HOUR))).size,
      rate: clusterRatio(
        starts.map((s) => ({
          count: own.filter((l) => l.startMs === s).length,
          total: lots.filter((l) => l.startMs === s).length,
        }))
      ),
      meanXor: mean((l) => l.net),
      meanMarkedXor: mean((l) => l.marked),
      profitable: own.filter((l) => l.net > 0n).length,
      dual: own.filter((l) => l.dual).length,
      dualAfterCharge: own.filter((l) => l.spare).length,
      pending: own.filter((l) => l.pending).length,
    };
  });
  return { lots: lots.length, starts: new Set(lots.map((l) => l.startMs)).size, table };
}

/** Count included orders, paid failures by cause and the chance of another miss after k misses. */
export function ledgerFailures(replays: readonly Replay[], tapes: ReadonlyMap<number, Tape>) {
  const count = { orders: 0, lateOrders: 0, buyDelay: 0, buyPeer: 0, saleDelay: 0, salePeer: 0, pending: 0 };
  // The shipped app cannot include an order this long after its quote.
  const beyondLife = { filled: 0, failed: 0 };
  const attempts = [0, 1, 2, 3].map(() => ({
    made: 0,
    missed: 0,
    starts: new Set<number>(),
    hours: new Set<string>(),
  }));
  for (const replay of replays) {
    const { depth, haircut } = replay.schedule;
    for (const g of replay.outcomes)
      for (const o of g.traces) {
        const cause = receiptCause(o, tapes.get(g.startMs)!, { depth, haircut, carry: replay.carry });
        if (o.status === 'pending') count.pending++;
        else count.orders++;
        if (o.status !== 'pending' && o.due - o.quotedAt === HOUR) count.lateOrders++;
        if (o.status !== 'pending' && o.due - o.quotedAt > ORDER_LIFE) beyondLife[o.status]++;
        if (cause) count[`${o.side === 'buy' ? 'buy' : 'sale'}${cause === 'delay' ? 'Delay' : 'Peer'}`]++;
      }
    for (const lot of ledgerLots(replay, tapes)) {
      let k = 0;
      for (const s of lot.sales) {
        if (s.status === 'pending') continue;
        const row = attempts[Math.min(3, k)];
        row.made++;
        row.starts.add(lot.startMs);
        row.hours.add(lot.startMs + '/' + Math.floor(s.quotedAt / HOUR));
        if (s.status === 'failed') {
          row.missed++;
          k++;
        }
      }
    }
  }
  return {
    ...count,
    beyondLife,
    attempts: attempts.map((a, priorFailures) => ({
      priorFailures,
      made: a.made,
      missed: a.missed,
      starts: a.starts.size,
      saleHours: a.hours.size,
    })),
  };
}

/** Archived clocks as constant delays. The mixed clock has no single equivalent. */
export function ledgerDelay(profile: string): Delay {
  if (profile === 'hour') return GRID.hour;
  if (profile === 'slow') return GRID.ten;
  assert.equal(profile, 'normal');
  return GRID.minute;
}

/** Compare each filled first lot with the isolated rule at the same purchase.
 * Competition can refuse a sale at the enumerated hour, or leave a lower book after a peer's fill. */
export function matchFirstLots(trial: Trial, grants: ReadonlyMap<number, Grant>, tapes: ReadonlyMap<number, Tape>) {
  const { replay, denials } = trial;
  const { depth, haircut, profile } = replay.schedule;
  const tally = { lots: 0, same: 0, refused: 0, crowded: 0, shifted: 0, other: 0 };
  const refused = new Set(
    denials.filter((d) => d.side === 'sell').map((d) => [d.startMs, d.wallet, Math.floor(d.at / HOUR)].join('/'))
  );
  const fills = replay.outcomes.flatMap((g) =>
    g.traces.filter((o) => o.status === 'filled').map((o) => ({ startMs: g.startMs, ...o }))
  );
  for (const lot of ledgerLots(replay, tapes)) {
    if (lot.order || lot.state === 'missed') continue;
    const { check } = grants.get(lot.startMs)!;
    assert(check.rejection === undefined);
    const tape = tapes.get(lot.startMs)!;
    const hour = (at: number) => Math.floor((at - tape.time(0)) / HOUR);
    const terms = {
      at: hour(lot.buy.quotedAt),
      last: PRIOR + HOURS - 1,
      gross: lot.gross,
      available: 2n * 10n ** 18n,
      ordinaryBps: 100n * BigInt(check.impactLimit),
      launch: tape.pool(PRIOR),
    };
    const [life, ...rest] = lotLives(tape, terms, 'policy', ledgerDelay(profile), {
      depth,
      haircut,
      persistent: replay.carry,
    });
    assert(!rest.length);
    const actual = lot.sales.map((s) => ({ hour: hour(s.quotedAt), missed: s.status === 'failed' }));
    const model = [...life.attempts, ...(life.pending ? [{ hour: terms.last - 1, missed: false }] : [])];
    tally.lots++;
    const at = model.findIndex((m, i) => m.hour !== actual[i]?.hour || m.missed !== actual[i].missed);
    if (at < 0 && actual.length === model.length) tally.same++;
    else {
      const step = model[at < 0 ? model.length - 1 : at];
      const key = [lot.startMs, lot.wallet, Math.floor(tape.time(step?.hour ?? 0) / HOUR)].join('/');
      const other = actual[at < 0 ? model.length : at];
      // Persistent impact lasts from the latest recorded change. Otherwise it lasts within the hour.
      let since = step?.hour ?? 0;
      if (replay.carry) while (since > 0 && tape.nextChange(since - 1) > since) since--;
      const crowded = fills.some(
        (f) =>
          f.startMs === lot.startMs &&
          f.wallet !== lot.wallet &&
          f.due <= tape.time((step?.hour ?? 0) + 1) &&
          hour(f.due) >= since
      );
      if (step && refused.has(key)) tally.refused++;
      else if (step && crowded) tally.crowded++;
      else if (step && other && Math.abs(step.hour - other.hour) <= 1) tally.shifted++;
      else tally.other++;
    }
  }
  return tally;
}
