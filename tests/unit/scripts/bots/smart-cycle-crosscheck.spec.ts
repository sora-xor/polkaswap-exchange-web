// @vitest-environment node
/** Independent, forward-only replay on tapes with hand-enumerated buy origins. */
import { expect, it } from 'vitest';
import { cycleForecast } from '../../../../scripts/bots/smart-cycle-model';
import { NETWORK, SELL_RATE, type Bid } from '../../../../scripts/bots/smart-dual-margin-model';
import { CAPITAL, HOUR, PRIOR, units } from '../../../../scripts/bots/smart-validation-replay';

const bid: Bid = {
  gross: units('1'),
  held: units('0.95'),
  cash: CAPITAL,
  available: units('2'),
  capitalX: 100n,
  capitalT: 70n,
  timeLeftMs: 8 * HOUR,
};
type Book = { x: bigint; t: bigint };

/** Only the 100/100 book qualifies for this bid. Later equal observations are one run. */
function book(x: number, t = 100): Book {
  return { x: units(String(x)), t: units(String(t)) };
}

/** Walk one origin, charging only included orders. A retry must see two fresh,
 * legal, nondecreasing prices after the most recent failed receipt. */
function walk(q: Bid, books: Book[], start: number, depth: bigint) {
  const net = (q.gross * 994n) / 1000n;
  const buy = ({ x, t }: Book) => (((net * t) / (net + x)) * 995n) / 1000n;
  const sell = ({ x, t }: Book) => {
    const out = (q.held * (x / depth)) / (t / depth + q.held);
    return (((out * (10n ** 20n - SELL_RATE)) / 10n ** 20n) * 995n) / 1000n;
  };
  const missed = buy(books[start + 1]) < buy(books[start]);
  let fees = NETWORK,
    retries = 0,
    previous = 0n,
    exit = -1;
  let cash = missed ? -fees : -q.gross - fees;
  const end = start + Math.floor(q.timeLeftMs / HOUR);
  for (let h = start + 2; !missed && h < end && fees + NETWORK <= q.available; h++) {
    const out = sell(books[h]);
    const legal = q.held * 20n <= books[h].t / depth + q.held && out + cash > NETWORK;
    if (!legal || (retries && (!previous || previous > out))) {
      previous = legal ? out : 0n;
      continue;
    }
    const receipt = sell(books[++h]);
    fees += NETWORK;
    cash -= NETWORK;
    if (receipt >= out) {
      cash += receipt;
      exit = h;
      break;
    }
    retries++;
    previous = 0n;
  }
  const wealth = q.cash + cash;
  const wins = (h: number, charge = 0n) =>
    exit >= 0 &&
    wealth - charge > CAPITAL &&
    (wealth - charge) * books[h].t * q.capitalX > CAPITAL * q.capitalT * books[h].x;
  const atSale = wins(exit),
    terminal = wins(end),
    prior = exit === end ? end : end - 1;
  const confirmed = terminal && wins(prior);
  let credit = cash < 0n ? cash : 0n;
  if (confirmed) {
    let required = CAPITAL;
    for (const { x, t } of [books[prior], books[end]]) {
      const hurdle = (CAPITAL * q.capitalT * x - 1n) / (q.capitalX * t) + 1n;
      if (hurdle > required) required = hurdle;
    }
    credit = wealth - required < cash ? wealth - required : cash;
  }
  return { start, exit, cash, credit, retries, missed, atSale, terminal, confirmed, buffered: wins(end, NETWORK) };
}

/** Recompute sums from scratch after each possible 24-hour or common sale deletion. */
function oracle(q: Bid, books: Book[], starts: number[], depth: bigint) {
  const rows = starts.map((i) => walk(q, books, i, depth));
  const count = (predicate: (r: (typeof rows)[number]) => boolean) => rows.filter(predicate).length;
  const misses = count((r) => r.missed),
    open = count((r) => !r.missed && r.exit < 0);
  const confirmed = count((r) => r.confirmed),
    buffered = count((r) => r.buffered);
  const cash = rows.reduce((n, r) => n + r.cash, 0n),
    score = rows.reduce((n, r) => n + r.credit, 0n);
  let withoutDay = score,
    withoutWorstDay = cash,
    withoutSale = score;
  for (let h = -23; h < PRIOR; h++) {
    const kept = rows.filter((r) => r.start < h || r.start >= h + 24);
    const value = kept.reduce((n, r) => n + r.credit, 0n);
    const balance = kept.reduce((n, r) => n + r.cash, 0n);
    if (value < withoutDay) withoutDay = value;
    if (balance > withoutWorstDay) withoutWorstDay = balance;
    if (h < 0) continue;
    const other = rows.filter((r) => r.exit !== h).reduce((n, r) => n + r.credit, 0n);
    if (other < withoutSale) withoutSale = other;
  }
  return {
    paths: rows.length,
    misses,
    open,
    retries: rows.reduce((n, r) => n + r.retries, 0),
    atSale: count((r) => r.atSale),
    direct: count((r) => r.atSale && r.terminal),
    recovered: count((r) => !r.atSale && r.terminal),
    confirmed,
    buffered,
    cash: String(cash),
    score: String(score),
    withoutDay: String(withoutDay),
    withoutWorstDay: String(withoutWorstDay),
    withoutSale: String(withoutSale),
    add: confirmed > misses + open && withoutDay > 0n && withoutSale > 0n,
    avoid: misses > buffered && withoutWorstDay < 0n,
  };
}

/** Assert both depth profiles independently, including exact integer cash and scores. */
function check(q: Bid, books: Book[], starts: number[]) {
  const result = cycleForecast(
    q,
    books.map((b) => b.x),
    books.map((b) => b.t)
  );
  expect(result.full).toEqual(oracle(q, books, starts, 1n));
  expect(result.half).toEqual(oracle(q, books, starts, 2n));
  return result;
}

it('matches per-hour receipts through expiry, late recovery, missed sale, reversal and thin depth', () => {
  const starts = [0, 9, 19, 33, 48, 62, 76, 90, 104];
  const books = Array<Book>(PRIOR + 1).fill(book(110));
  for (const i of starts) books[i] = books[i + 1] = book(100);
  books[1] = book(110); // failed buy
  books[11] = books[12] = book(220); // later recovery, followed by an unsold lot at 19
  books[35] = books[36] = book(138);
  books[41] = book(250); // dual at sale only
  books.splice(50, 5, ...[220, 180, 185, 190, 200].map((x) => book(x)));
  books[64] = books[65] = book(138);
  books[69] = book(250); // no confirmation at the penultimate mark
  books[83] = books[84] = book(140); // sale lands exactly at expiry
  books[92] = books[93] = book(60, 30); // full depth alone meets the impact limit
  books[106] = books[107] = book(138);
  books[112] = book(143); // DAI limits the credit
  const both = check(bid, books, starts);
  expect(both.full).toMatchObject({
    paths: 9,
    misses: 1,
    open: 1,
    retries: 1,
    atSale: 4,
    direct: 3,
    recovered: 3,
    confirmed: 5,
  });
  expect(both.half?.open).toBe(2);
  expect(check({ ...bid, available: 2n * NETWORK }, books, starts).full?.open).toBe(2);
});

it('deletes a strongest elapsed day ending in a gap and a sale shared by separate days', () => {
  const books = Array<Book>(PRIOR + 1).fill(book(110));
  for (const i of [0, 10, 30]) books[i] = book(100);
  books[11] = books[31] = book(100);
  books[12] = books[13] = book(260);
  const sparse = check(bid, books, [0, 10, 30]);
  expect(sparse.full?.withoutDay).toBe(String(-bid.gross - 2n * NETWORK));
  const shared = Array<Book>(PRIOR + 1).fill(book(110));
  shared[0] = shared[1] = shared[30] = shared[31] = book(100);
  shared[32] = shared[33] = book(220);
  const r = check({ ...bid, timeLeftMs: 40 * HOUR }, shared, [0, 30]);
  expect(r.full?.withoutSale).toBe('0');
  expect(BigInt(r.full!.withoutDay)).toBeGreaterThan(0n);
});
