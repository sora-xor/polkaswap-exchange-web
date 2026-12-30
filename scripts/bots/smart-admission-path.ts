/** Offline first-purchase projection. Only a watch, past closes, known
 * receipt history and standing wallet settings enter the synthetic book. */
import assert from 'node:assert/strict';
import { shareBook, type Participant } from './smart-cohort-book';
import { cohortTime } from './smart-cohort-clock';
import type { WalletLedger } from './smart-cohort-ledger';
import { Reservations, type Draft } from './smart-queue-reservations';
import type { Watch } from './smart-recheck-rule';
import type { Opening } from './smart-rotate-clock';
import { HOUR } from './smart-validation-replay';

type Args = Parameters<WalletLedger>;
type Market = Args[0];
export type Setting = {
  asset: Market['asset'];
  strategy: Args[1];
  rates: Args[4];
  impactLimit: bigint;
  history: Args[7]['bidObservations'];
  users: number;
};
export type Prefix = Setting & {
  close: number;
  hours: number;
  lotCap: bigint;
  watch: Omit<Watch, 'at'>;
  x: bigint;
  t: bigint;
  xs: readonly bigint[];
  ts: readonly bigint[];
};

/** Scale each reserve independently from an earlier joint origin. The last
 * synthetic observation must predate the decision in the source series. */
export function admissionMarket(q: Prefix, origin: number) {
  const { xs, ts, close, hours } = q;
  assert(xs.length === 503 && ts.length === 503 && Number.isInteger(origin) && origin >= 0 && origin + hours <= 502);
  assert(Number.isInteger(hours) && hours > 25 && hours <= 336 && close % HOUR === 0);
  const xorReserves = [...xs],
    tokenReserves = [...ts];
  const books = [{ x: q.x, t: q.t }];
  for (let h = 1; h < hours; h++) {
    const x = (q.x * xs[origin + h]) / xs[origin],
      t = (q.t * ts[origin + h]) / ts[origin];
    assert(x > 0n && t > 0n);
    xorReserves.push(x);
    tokenReserves.push(t);
    books.push({ x, t });
  }
  const closeUnits = xorReserves.map((x, i) => (x * 10n ** 36n) / tokenReserves[i]);
  const market: Market = {
    asset: q.asset,
    xorReserves,
    tokenReserves,
    closeUnits,
    timestamps: closeUnits.map((_, i) => close + (i - 502) * HOUR),
    // The exact ledger reads closeUnits. The ranking screen never runs here.
    closes: new Float64Array(closeUnits.length),
    medianXorDepth: 0,
  };
  return { market, books };
}

/** The initial watch fixes exactly the next slot. Further reservations
 * depend on fresh watch callbacks. Re-reading a signing offset is idempotent. */
export function admissionClock(close: number, slot: number, users: number) {
  assert([5, 10].includes(users) && Number.isInteger(slot) && slot >= 0 && slot < users);
  const width = 900000 / users;
  let current = close,
    offset = slot * width + width / 2,
    held = true;
  const cohortOffset = (t: number) => {
    if (t === current) return offset;
    assert.equal(t, current + HOUR);
    current = t;
    if (!held) offset = ((slot + (t - close) / HOUR) % users) * width + width / 2;
    held = false;
    return offset;
  };
  const observe = (e: Opening) => {
    if (e.action !== 'opening') return;
    assert.equal(e.at, current + offset);
    if (e.timing?.from !== undefined) assert.equal(e.at - e.timing.from, HOUR);
    held = !e.admitted && e.timing?.action === 'watch';
  };
  return { cohortOffset, observe };
}

/** Run the real entry generator until a signed buy or expiry. Denial
 * continues the original hourly policy without creating a receipt. */
function* firstOrder(
  run: WalletLedger,
  q: Prefix,
  market: Market,
  slot: number,
  locks: Reservations
): Participant<bigint | null> {
  const clock = admissionClock(q.close, slot, q.users);
  const watch = { ...q.watch, at: q.close + clock.cohortOffset(q.close) };
  let opening: Watch | undefined;
  const options = {
    production: { grantHours: q.hours - 1, quoteMinute: 0 as const },
    opportunity: true,
    patience: true as const,
    entryMode: 'recheck' as const,
    unwindMode: 'screen' as const,
    replacementMode: 'replacement' as const,
    conservativeMarks: true,
    impactLimit: q.impactLimit,
    bidObservations: q.history,
    resumeWatch: { watch, lotCap: q.lotCap },
    cohortOffset: clock.cohortOffset,
    observePatience: (e: Opening & Partial<Watch>) => {
      clock.observe(e);
      if (e.action === 'opening' && e.admitted) {
        assert(e.input && e.minimum && e.fee);
        opening = { at: e.at, input: e.input, fee: e.fee, minimum: e.minimum };
      }
    },
    reserveOutput: (d: Draft) => locks.admit(slot, d),
  };
  const actor = run(market, q.strategy, 503, market.timestamps.length, q.rates, undefined, undefined, options);
  let step = actor.next();
  while (!step.done) {
    const event = step.value;
    if (event.kind === 'order') {
      assert(event.side === 'buy' && opening && opening.at === event.at);
      const gross = BigInt(opening.input);
      assert.equal((gross * 994n) / 1000n, event.input);
      assert.equal(BigInt(opening.minimum), event.minimum);
      assert.equal(BigInt(opening.fee), event.fee);
      locks.submit(slot, event);
      const receipt = yield event;
      assert(receipt, 'Smart must leave at least a day for the first purchase');
      locks.release(slot, 'buy', receipt.at);
      return gross;
    }
    step = actor.next(yield event);
  }
  return null;
}

/** Project coincident demand at all ranks. Each hypothetical peer starts
 * with the same information, never another wallet's actual future intents.
 * Use an independent mixed clock keyed to historical hours, not trial seeds. */
export function admissionPath(run: WalletLedger, q: Prefix, origin: number) {
  const { market, books } = admissionMarket(q, origin);
  const locks = new Reservations(q.close, q.users, 'guard');
  const actors = Array.from({ length: q.users }, (_, slot) => firstOrder(run, q, market, slot, locks));
  const clock = (slot: number, t: number) => cohortTime('mixed', 'sync', 0, slot, t - (502 - origin) * HOUR);
  const { accounts, receipts } = shareBook(
    actors,
    { start: q.close, step: HOUR, books, depth: 100, haircut: 50, sellRate: 600000000000000018n },
    clock
  );
  locks.finish([]);
  assert.equal(receipts.length, accounts.filter((v) => v !== null).length);
  const results = accounts.map((input, slot) => {
    const r = receipts.find((s) => s.wallet === slot);
    const blocked = locks.denied.some((d) => d.wallet === slot);
    const nowLag = clock(slot, q.close).delayMs;
    if (input === null) {
      assert(!r);
      return { blocked, nowLag, buy: null };
    }
    assert(r && r.status !== 'pending' && r.side === 'buy');
    return {
      blocked,
      nowLag,
      buy: { input, at: r.quotedAt, due: r.due, held: r.output === null ? 0n : BigInt(r.output) },
    };
  });
  return { books, results };
}
