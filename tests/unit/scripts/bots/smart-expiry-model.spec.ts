// @vitest-environment node
/** Independent forward scans and hand-computed receipts on synthetic books only. */
import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import {
  adverseMass,
  aggregate,
  bidRecovery,
  compareFirst,
  expiryBook,
  passage,
  type Branch,
  type Liquidation,
} from '../../../../scripts/bots/smart-expiry-model';

const hour = 3_600_000;
const h = BigInt(hour);
const terms: Liquidation = {
  cost: 100n,
  fee: 2n,
  available: 6n,
  held: 1000n,
  sellRate: 10n ** 19n,
  remainingMs: 7 * hour,
};
type Tick = Parameters<typeof passage>[0][number];
const ticks = (...values: bigint[]) => values.map((out) => ({ out, legal: true }));
const reserves = (v: bigint) => Array<bigint>(503).fill(v);

/** Process one hour at a time. A pending signed floor settles before another observation can qualify. */
function forward(book: readonly Tick[], q: Liquidation, opening: boolean, forced: boolean): Branch {
  let failures = forced ? 1 : 0;
  let paid = forced ? q.fee : 0n;
  const lastReceipt = forced ? (opening ? 3 : 1) : opening ? 1 : 0;
  let signed: bigint | undefined;
  let previous: bigint | undefined;
  for (let i = lastReceipt + 1; i < book.length; i++) {
    const { out, legal } = book[i];
    if (signed !== undefined) {
      paid += q.fee;
      if (out >= signed) return { sold: true, cash: out - q.cost - paid, hours: i, failures };
      failures++;
      signed = undefined;
      previous = undefined;
      continue;
    }
    if (paid + q.fee > q.available || !legal || out <= q.cost + paid + q.fee) {
      previous = undefined;
      continue;
    }
    if (!failures || (previous !== undefined && previous <= out)) signed = out;
    previous = out;
  }
  return { sold: false, cash: -q.cost - paid, hours: book.length - 1, failures };
}

/** Include repeated quotes, inaccessible books and exact fee boundaries above Number's safe integer limit. */
function synthetic(cost: bigint) {
  const moves = [-20n, -1n, 0n, 1n, 2n, 3n, 5n, 6n, 7n, 9n, 10n, 15n, 30n, 60n];
  let seed = 2027n;
  return Array.from({ length: 502 }, () => {
    seed = (seed * 48271n) % 2147483647n;
    return { out: cost + moves[Number(seed % BigInt(moves.length))], legal: seed % 5n !== 0n };
  });
}

describe('rolling whole-lot passage', () => {
  it('matches every origin of an independent forward scan for both initial states and varying fee limits', () => {
    const cost = 10n ** 25n + 1n;
    const book = synthetic(cost);
    for (const remainingMs of [6 * hour, 7 * hour, 24 * hour - 1, 73 * hour, 168 * hour, 336 * hour]) {
      const length = Math.floor(remainingMs / hour);
      for (const available of [3n, 5n, 6n, 14n, 300n]) {
        const q = { ...terms, cost, remainingMs, fee: 3n, available };
        for (const opening of [false, true]) {
          const expected = Array.from({ length: book.length - length + 1 }, (_, i) => {
            const window = book.slice(i, i + length);
            return { wait: forward(window, q, opening, false), failed: forward(window, q, opening, true) };
          });
          assert.deepEqual(
            passage(book, q, opening),
            expected,
            JSON.stringify({ remainingMs, budget: String(available), opening })
          );
        }
      }
    }
  });
  it('waits for a buy receipt or a skipped sale and starts a fresh pair after forced failures', () => {
    const book = ticks(110n, 110n, 110n, 110n, 110n, 110n, 110n);
    assert.deepEqual(passage(book, terms, true), [
      {
        wait: { cash: 8n, hours: 3, failures: 0, sold: true },
        failed: { cash: 6n, hours: 6, failures: 1, sold: true },
      },
    ]);
    assert.deepEqual(passage(book, terms, false), [
      {
        wait: { cash: 8n, hours: 2, failures: 0, sold: true },
        failed: { cash: 6n, hours: 4, failures: 1, sold: true },
      },
    ]);
    const shorter = passage(book, { ...terms, remainingMs: 7 * hour - 1 }, true);
    assert.equal(shorter.length, 2);
    assert.deepEqual(shorter[0].failed, { cash: -102n, hours: 5, failures: 1, sold: false });
  });
  it('checks impact at signing only and prices failed and unfunded retries at their actual costs', () => {
    const book = ticks(110n, 102n, 110n, 109n, 105n, 105n, 120n);
    book[6].legal = false;
    assert.deepEqual(passage(book, terms, false)[0].wait, { cash: 16n, hours: 6, failures: 1, sold: true });
    const stopped = { cash: -102n, hours: 6, failures: 1, sold: false };
    assert.deepEqual(passage(book, { ...terms, available: 3n }, false)[0].wait, stopped);
    for (const quote of [
      { out: 104n, legal: true },
      { out: 105n, legal: false },
      { out: 106n, legal: true },
    ]) {
      book[4] = quote;
      assert.deepEqual(passage(book, terms, false)[0].wait, stopped);
    }
    book[4] = { out: 105n, legal: true };
    book[6].out = 104n;
    assert.deepEqual(passage(book, terms, false)[0].wait, { cash: -104n, hours: 6, failures: 2, sold: false });
  });
  it('rejects incomplete horizons, invalid cash terms and negative receipts', () => {
    const book = ticks(0n, 101n, 102n, 0n, 101n, 100n, 102n);
    for (const override of [
      { cost: 0n },
      { fee: 0n },
      { available: 1n },
      { remainingMs: 6 * hour - 1 },
      { remainingMs: 7 * hour + 0.5 },
      { remainingMs: 336 * hour + 1 },
    ])
      assert.throws(() => passage(book, { ...terms, ...override }, true));
    assert.throws(() => passage(book.slice(1), terms, true));
    assert.throws(() => passage([...book, ...ticks(-1n)], terms, false));
    assert.throws(() => passage([...synthetic(100n), ...ticks(1n)], terms, true));
  });
});

describe('projected sale books and recovery cash', () => {
  it('floors the reserves, swap and haircut separately, checks exactly 5% and excludes the last close', () => {
    const xs = reserves(200001n),
      ts = reserves(100001n);
    ts.splice(1, 4, 19000n, 18999n, 38001n, 37999n);
    const full = expiryBook(terms, xs, ts, 1n);
    const half = expiryBook(terms, xs, ts, 2n);
    assert.equal(full.length, 502);
    assert.deepEqual(full.slice(0, 3), [
      { out: 1773n, legal: true },
      { out: 8955n, legal: true },
      { out: 8955n, legal: false },
    ]);
    assert.deepEqual(
      [half[0], half[3], half[4]],
      [
        { out: 1755n, legal: true },
        { out: 4477n, legal: true },
        { out: 4477n, legal: false },
      ]
    );
    xs[502] = 1n;
    ts[502] = 10n ** 33n;
    assert.deepEqual(expiryBook(terms, xs, ts, 2n), half);
    assert.throws(() => expiryBook(terms, xs.slice(1), ts, 1n));
    assert.throws(() => expiryBook({ ...terms, held: 0n }, xs, ts, 1n));
    assert.throws(() => expiryBook({ ...terms, sellRate: 10n ** 20n }, xs, ts, 1n));
    xs[501] = 1n;
    assert.throws(() => expiryBook(terms, xs, ts, 2n));
  });
  it('revalues the identical guaranteed inventory at both depths through the last possible receipt', () => {
    const q = { ...terms, cost: 4500n, fee: 3n };
    const result = bidRecovery(q, reserves(200001n), reserves(38001n));
    // All 496 paths clear 4591 at full depth. The half-depth floor of 4477 never pays for a sale.
    const count = 496;
    const expected = (net: bigint, hours: number, failed: boolean) => ({
      paths: count,
      recovered: net > 0n ? count : 0,
      hours: hours * count,
      failures: failed ? count : 0,
      cash: String(net * 496n),
      withoutBest: String(net * (net > 0n ? 495n : 496n)),
    });
    assert.deepEqual(result, {
      full: { ordinary: expected(88n, 3, false), failed: expected(85n, 6, true) },
      half: { ordinary: expected(-4500n, 6, false), failed: expected(-4503n, 6, true) },
    });
  });
  it('deletes only the strongest positive path and retains the full cash deficit for censored lots', () => {
    const huge = 10n ** 29n;
    const unsold = { sold: false, hours: 9, failures: 2, cash: -huge };
    const sold = { sold: true, hours: 4, failures: 1, cash: huge + 1n };
    assert.deepEqual(aggregate([unsold, sold, { ...sold, cash: 10n }]), {
      paths: 3,
      recovered: 2,
      hours: 17,
      failures: 4,
      cash: '11',
      withoutBest: String(10n - huge),
    });
    assert.equal(aggregate([unsold]).withoutBest, String(-huge));
    assert.throws(() => aggregate([]));
  });
});

describe('price-conditioned delay and first sale comparison', () => {
  it('matches rising, falling and flat moves exactly and only compares settled responses', () => {
    const book = ticks(100n, 110n, 99n, 99n, 99n, 100n, 120n, 105n, 103n, 100n);
    book[7].legal = false;
    const lag = hour / 4;
    const mass = (samples: number, stale: number) => ({
      samples,
      stale,
      bad: BigInt(2 * stale + 1) * BigInt(lag),
      mass: BigInt(2 * samples + 2) * h,
    });
    assert.deepEqual(adverseMass(book, 110n, 100n, lag), mass(2, 2));
    assert.deepEqual(adverseMass(book, 90n, 100n, lag), mass(1, 0));
    assert.deepEqual(adverseMass(book, 100n, 100n, lag), mass(2, 0));
    assert.deepEqual(adverseMass(book, 100n, undefined, lag), mass(7, 3));
    const price = 10n ** 30n;
    assert.deepEqual(adverseMass(ticks(price, price + 1n, price), price + 2n, price, lag), mass(0, 0));
    assert.deepEqual(adverseMass(ticks(price, price + 1n, price), price + 1n, price, lag), mass(1, 1));
    assert.deepEqual(adverseMass(ticks(0n, 2n, 3n, 0n), 5n, undefined, lag), mass(1, 1));
  });
  it('keeps the no-match prior at half the lag fraction and validates prices and the measured clock', () => {
    const book = ticks(110n, 110n, 110n);
    for (const lag of [1, hour / 2, hour])
      assert.deepEqual(adverseMass(book, 111n, 110n, lag), { samples: 0, stale: 0, bad: BigInt(lag), mass: 2n * h });
    for (const lag of [-1, 0, 0.5, hour + 1]) assert.throws(() => adverseMass(book, 110n, undefined, lag));
    assert.throws(() => adverseMass(book.slice(0, 2), 110n, undefined, hour));
    assert.throws(() => adverseMass(ticks(110n, 100n, -1n), 110n, undefined, hour));
    for (const price of [-1n, 0n]) {
      assert.throws(() => adverseMass(book, price, undefined, hour));
      assert.throws(() => adverseMass(book, 110n, price, hour));
    }
  });
  it('deletes an outlier only from the side it favors and withholds a verdict on one path', () => {
    for (const length of [7, 9]) {
      const count = BigInt(length - 6);
      const result = (out: bigint) => compareFirst(terms, ticks(...Array<bigint>(length).fill(out)), 105n, 101n, hour);
      // No moves match. The current gain is 3, so the two possible submit values are 3 - 102 and 3 + 6.
      const low = result(100n),
        high = result(110n);
      assert.equal(low.robustNow, String(101n * (count - 1n) * h));
      assert.equal(low.robustLater, String(-101n * count * h));
      assert.equal(high.robustNow, String(-7n * count * h));
      assert.equal(high.robustLater, String(7n * (count - 1n) * h));
    }
  });
  it('compares matching origins using the signed gain or paid continuation and removes both extreme advantages', () => {
    const book = ticks(100n, 110n, 120n, 100n, 110n, 115n, 100n, 100n, 100n);
    const q = { ...terms, remainingMs: 6 * hour };
    assert.throws(() => compareFirst(q, book, 102n, undefined, hour));
    for (const lag of [1, hour / 2, hour]) {
      const result = compareFirst(q, book, 114n, undefined, lag);
      const bad = 5n * BigInt(lag),
        mass = 16n * h;
      const submitted = (failed: bigint) => (mass - bad) * 12n + bad * failed;
      // Paired (wait, failed) cash is (18,-102), (-104,-104), (13,-104), (13,-102).
      const deltas = [
        submitted(-102n) - mass * 18n,
        submitted(-104n) + mass * 104n,
        submitted(-104n) - mass * 13n,
        submitted(-102n) - mass * 13n,
      ];
      const sum = deltas.reduce((s, n) => s + n, 0n);
      assert.deepEqual(result, {
        samples: 7,
        stale: 2,
        bad: String(bad),
        mass: String(mass),
        failed: { paths: 4, recovered: 0, hours: 20, failures: 6, cash: '-412', withoutBest: '-412' },
        wait: { paths: 4, recovered: 3, hours: 12, failures: 2, cash: '-60', withoutBest: '-78' },
        submit: String(2n * (submitted(-102n) + submitted(-104n))),
        robustNow: String(sum - deltas[1]),
        robustLater: String(deltas[0] - sum),
      });
    }
  });
});
