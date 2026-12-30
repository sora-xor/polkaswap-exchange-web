// @vitest-environment node
/** Synthetic histories only. Verify matched origins and independently settle delayed orders hour by hour. */
import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { entryForecast, regimeOrigins } from '../../../../scripts/bots/smart-regime-model';
import type { RecoveryTerms } from '../../../../scripts/bots/smart-recovery-model';

const hour = 3_600_000;
const rate = 10n ** 20n;
const reserves = (v: bigint = 100_000n) => Array<bigint>(503).fill(v);
const terms: RecoveryTerms = {
  remainingMs: 7 * hour,
  opening: true,
  maximum: 2000n,
  ceiling: 1200n,
  lotCap: 2000n,
  x: 100_000n,
  t: 100_000n,
  gain: 0n,
  available: 300n,
  limitBps: 400n,
  costs: { buyFee: 100n, sellFee: 100n, slip: 5n * 10n ** 17n, buyRate: 0n, sellRate: 0n },
};

/** Follow one signed order at a time without the indexed passage implementation. */
function simulate(
  input: bigint,
  xs: readonly bigint[],
  ts: readonly bigint[],
  q: RecoveryTerms,
  at: number,
  horizon: number,
  depth: 1n | 2n
) {
  const { buyFee, sellFee, buyRate, sellRate } = q.costs;
  const x = (i: number) => (q.x * xs[at + i]) / xs[at];
  const t = (i: number) => (q.t * ts[at + i]) / ts[at];
  const effective = (input * (rate - buyRate)) / rate;
  const buy = (i: number) => (((effective * t(i)) / (effective + x(i))) * 9950n) / 10000n;
  const held = x(1) > 1n && t(1) > 1n ? buy(1) : 0n;
  if (held < buy(0)) return { stale: 1, failures: 1, sold: 0, cash: -buyFee, hours: 1 };
  if (held > q.lotCap) return { stale: 0, failures: 0, sold: 0, cash: -input - buyFee, hours: horizon };
  let failures = 0,
    fees = buyFee;
  let previous: bigint | undefined, signed: bigint | undefined;
  for (let h = 2; h <= horizon; h++) {
    const reserve = t(h) / depth;
    const gross = (held * (x(h) / depth)) / (reserve + held);
    const out = (((gross * (rate - sellRate)) / rate) * 9950n) / 10000n;
    if (signed !== undefined) {
      fees += sellFee;
      if (out >= signed) return { stale: 0, failures, sold: 1, cash: out - input - fees, hours: h };
      failures++;
      signed = undefined;
      previous = undefined;
    } else if (fees + sellFee > q.available || held * 100n > 5n * (held + reserve) || out <= input + fees + sellFee) {
      previous = undefined;
    } else {
      if (!failures || (previous !== undefined && previous <= out)) signed = out;
      previous = out;
    }
  }
  return { stale: 0, failures, sold: 0, cash: -input - fees, hours: horizon };
}

/** Compare exact integer proceeds, fees and deletion of the single largest positive outcome. */
function expected(input: bigint, xs: readonly bigint[], ts: readonly bigint[], q: RecoveryTerms, elapsedMs: number) {
  const match = regimeOrigins(xs, ts, q, elapsedMs);
  const summary = (depth: 1n | 2n) => {
    const paths = match.offsets.map((offset) => simulate(input, xs, ts, q, 502 - offset, match.horizon, depth));
    const count = (key: 'stale' | 'failures' | 'sold' | 'hours') => paths.reduce((s, p) => s + p[key], 0);
    const cash = paths.reduce((s, p) => s + p.cash, 0n);
    const peak = paths.reduce((s, p) => (s > p.cash ? s : p.cash), 0n);
    return {
      stale: count('stale'),
      failures: count('failures'),
      sold: count('sold'),
      cash: String(cash),
      robust: String(cash - peak),
      hours: count('hours'),
    };
  };
  return { ...match, full: summary(1n), half: summary(2n) };
}

/** Repeated histories vary both reserves at high precision and preserve occasional unchanged quotes. */
function synthetic(seed: bigint) {
  const next = () => {
    seed = (seed * 48271n) % 2147483647n;
    return (60_000n + (seed % 80_000n)) * 10n ** 19n + seed;
  };
  const xs = Array.from({ length: 503 }, next),
    ts = Array.from({ length: 503 }, next);
  for (let i = 6; i < 503; i += 7) {
    xs[i] = xs[i - 1];
    ts[i] = ts[i - 1];
  }
  return { xs: Object.freeze(xs), ts: Object.freeze(ts) };
}

describe('completed historical analogues', () => {
  it('never lets a future response or an incomplete hour supply an origin', () => {
    const { xs, ts } = synthetic(113n);
    for (const remainingMs of [7 * hour - 1, 7 * hour, 24 * hour, 168 * hour, 169 * hour, 336 * hour]) {
      const q = { ...terms, remainingMs };
      const { offsets, horizon } = regimeOrigins(xs, ts, q, hour);
      assert.equal(horizon, Math.min(168, Math.floor(remainingMs / hour) - 1));
      for (const [i, offset] of offsets.entries()) {
        const origin = 502 - offset;
        assert(Number.isInteger(origin) && origin >= 168 && origin + horizon < 502);
        for (const other of offsets.slice(i + 1)) assert(Math.abs(other - offset) >= 24);
      }
    }
  });
});

describe('matching prior price states', () => {
  it('breaks exact ties by freshness, allows a 24-hour separation and caps the path at one week', () => {
    const flat = { hour: 0, day: 0, week: 0, rank: 5000 };
    for (const [hours, horizon, offsets] of [
      [6, 5, [6, 30, 54, 78]],
      [7, 6, [7, 31, 55, 79]],
      [169, 168, [169, 193, 217]],
      [336, 168, [169, 193, 217]],
    ] as const) {
      assert.deepEqual(regimeOrigins(reserves(), reserves(), { ...terms, remainingMs: hours * hour }, hour), {
        state: flat,
        horizon,
        offsets,
      });
    }
    const exact = regimeOrigins(reserves(), reserves(), { ...terms, remainingMs: 7 * hour - 1 }, hour);
    assert.deepEqual(exact.offsets, [6, 30, 54, 78]);
  });
  it('prefers exact earlier matches over recent mismatches and ranks ratios independently of reserve scale', () => {
    const xs = reserves(),
      ts = reserves();
    for (const i of [170, 260, 359]) xs[i] = 200_000n;
    const offer = { ...terms, x: 200_000n };
    const ranked = regimeOrigins(xs, ts, offer, hour);
    assert.deepEqual(ranked.state, { hour: 6666, day: 6666, week: 6666, rank: 10000 });
    assert.deepEqual(ranked.offsets.slice(0, 3), [143, 242, 332]);
    const scale = (v: bigint, i: number) => v * (10n ** 30n + BigInt(i));
    assert.deepEqual(regimeOrigins(xs.map(scale), ts.map(scale), offer, hour), ranked);
  });
  it('uses the prior close for partial hours and truncates symmetric changes toward zero', () => {
    const xs = reserves(),
      ts = reserves();
    xs[501] = 80_000n;
    xs[478] = 120_000n;
    xs[334] = 50_000n;
    xs[502] = 110_000n;
    const state = (elapsed: number) => regimeOrigins(xs, ts, terms, elapsed).state;
    assert.deepEqual(state(hour), { hour: 2222, day: -1818, week: 6666, rank: 5000 });
    assert.deepEqual(state(hour / 2), { hour: -1904, day: -1818, week: 6666, rank: 5000 });
    xs[502] = 50_000n;
    assert.deepEqual(state(hour / 2), { hour: 13333, day: -1818, week: 6666, rank: 5416 });
    assert.equal(state(1).hour, 20000);
    xs[502] = 200_000n;
    assert.equal(state(1).hour, -20000);
  });
  it('resolves one base unit in the rank even when the change is below a basis point', () => {
    const size = 10n ** 35n;
    const q = { ...terms, x: size, t: size };
    const xs = reserves(size),
      ts = reserves(size);
    const rank = () => regimeOrigins(xs, ts, q, hour).state.rank;
    assert.equal(rank(), 5000);
    ts[501]++;
    assert.equal(rank(), 5208);
    xs[501] += 2n;
    assert.equal(rank(), 4791);
  });
  it('never treats the current close as a historical response or an hourly anchor on an exact hour', () => {
    const xs = reserves(),
      ts = reserves();
    const initial = entryForecast(1000n, xs, ts, terms, hour);
    xs[502] = 10n ** 36n;
    ts[502] = 2n;
    assert.deepEqual(entryForecast(1000n, xs, ts, terms, hour), initial);
    assert.notDeepEqual(regimeOrigins(xs, ts, terms, hour - 1).state, initial.state);
  });
});

describe('delayed bid, retries and sale proceeds', () => {
  it('charges only the buy fee for a stale bid one base unit below its signed minimum', () => {
    const xs = reserves(),
      ts = reserves();
    xs[496] = 100_010n;
    xs[497] = 99_900n;
    const project = () => entryForecast(1000n, xs, ts, terms, hour);
    const stuck = { stale: 0, failures: 0, sold: 0, cash: '-4400', robust: '-4400', hours: 24 };
    assert.deepEqual(project().full, stuck);
    xs[496]++;
    const stale = { stale: 1, failures: 1, sold: 0, cash: '-3400', robust: '-3400', hours: 19 };
    assert.deepEqual(project().full, stale);
    assert.deepEqual(project().half, stale);
    assert.deepEqual(project().offsets, [7, 31, 55, 79]);
  });
  it('signs the first sale at hour two and drops only the best positive cash path', () => {
    const xs = reserves(),
      ts = reserves();
    xs.splice(497, 4, 200_000n, 200_000n, 50_000n, 50_000n);
    const result = entryForecast(1000n, xs, ts, terms, hour);
    assert.deepEqual(result.offsets, [7, 31, 55, 79]);
    // One sale returns 1940 (1921 at half depth), three positions remain open at expiry.
    assert.deepEqual(result.full, { stale: 0, sold: 1, failures: 0, cash: '-2560', robust: '-3300', hours: 21 });
    assert.deepEqual(result.half, { stale: 0, sold: 1, failures: 0, cash: '-2579', robust: '-3300', hours: 21 });
    // The favorable hour-one receipt gives more tokens than originally guaranteed.
    xs[496] = 80_000n;
    xs[500] = 100_000n;
    const improved = entryForecast(1000n, xs, ts, terms, hour);
    assert(BigInt(improved.full.cash) > BigInt(result.full.cash));
    const capped = entryForecast(1000n, xs, ts, { ...terms, lotCap: 985n }, hour);
    assert.deepEqual(capped.full, { stale: 0, sold: 0, failures: 0, cash: '-4400', robust: '-4400', hours: 24 });
  });
  it('applies the five percent ceiling at signing only and floors the stressed reserve', () => {
    const xs = reserves(),
      ts = reserves();
    xs.splice(497, 4, 50_000n, 50_000n, 50_000n, 50_000n);
    ts[497] = 19n * 985n;
    ts[498] = ts[497] - 1n;
    const forecast = () => entryForecast(1000n, xs, ts, terms, hour);
    assert.equal(forecast().full.sold, 1);
    assert.equal(forecast().half.sold, 0);
    ts[497]--;
    assert.equal(forecast().full.sold, 0);
    ts[497] = 38n * 985n;
    ts[498] = ts[497] - 1n;
    xs[497] = xs[498] = 100_000n;
    assert.equal(forecast().half.sold, 1);
    ts[497]--;
    assert.equal(forecast().half.sold, 0);
  });
  it('charges failed sales before retrying only on a fresh pair and stops at the fee ceiling', () => {
    const xs = reserves(),
      ts = reserves();
    xs.splice(493, 8, 200_000n, 90_000n, 170_000n, 170_000n, 175_000n, 90_000n, 90_000n, 90_000n);
    const run = (available: bigint) =>
      entryForecast(1000n, xs, ts, { ...terms, available, remainingMs: 11 * hour }, hour);
    const result = run(300n);
    assert.deepEqual(result.offsets, [11, 35, 59, 83]);
    assert.deepEqual(result.full, { stale: 0, sold: 1, failures: 1, cash: '-2903', robust: '-3300', hours: 36 });
    assert.deepEqual(result.half, { stale: 0, sold: 1, failures: 1, cash: '-2919', robust: '-3300', hours: 36 });
    assert.deepEqual(run(299n).full, { stale: 0, sold: 0, failures: 1, cash: '-4500', robust: '-4500', hours: 40 });
    // A falling pair at hours 4–5 pushes the retry to hour 6. The hour-7 receipt now fails.
    xs[495] = 180_000n;
    assert.deepEqual(run(300n).full, { stale: 0, sold: 0, failures: 2, cash: '-4600', robust: '-4600', hours: 40 });
    // With three decreasing offers no later pair qualifies and the second fee stays unspent.
    xs[497] = 160_000n;
    assert.deepEqual(run(300n).full, run(299n).full);
  });
  it('matches a forward simulation on transported histories with variable fees, magnitudes and deadlines', () => {
    for (const seed of [23n, 115n, 853n]) {
      const { xs, ts } = synthetic(seed);
      for (const elapsedMs of [hour, hour / 3]) {
        for (const remainingMs of [6 * hour, 31 * hour - 1, 169 * hour, 336 * hour]) {
          for (const scale of [1n, 10n ** 21n]) {
            const q = {
              ...terms,
              x: 100_017n * scale,
              t: 125_091n * scale,
              ceiling: 1200n * scale,
              maximum: 2000n * scale,
              lotCap: 3000n * scale,
              available: 500n * scale,
              remainingMs,
              costs: {
                buyFee: 89n * scale,
                sellFee: 67n * scale,
                slip: rate / 200n,
                buyRate: rate / 173n,
                sellRate: rate / 97n,
              },
            };
            const input = 1099n * scale;
            assert.deepEqual(entryForecast(input, xs, ts, q, elapsedMs), expected(input, xs, ts, q, elapsedMs));
          }
        }
      }
    }
  });
});

describe('invalid model inputs', () => {
  it('rejects incomplete histories, invalid timing or non-opening states', () => {
    const xs = reserves(),
      ts = reserves();
    for (const elapsed of [0, -1, 0.5, Number.NaN, hour + 1])
      assert.throws(() => regimeOrigins(xs, ts, terms, elapsed));
    for (const override of [
      { x: 1n },
      { t: 0n },
      { opening: false },
      { remainingMs: 6 * hour - 1 },
      { remainingMs: 336 * hour + 1 },
      { remainingMs: 7 * hour + 0.5 },
    ])
      assert.throws(() => regimeOrigins(xs, ts, { ...terms, ...override }, hour));
    assert.throws(() => regimeOrigins(xs.slice(1), ts, terms, hour));
    assert.throws(() => regimeOrigins(xs, [...ts, 1n], terms, hour));
    xs[42] = 1n;
    assert.throws(() => regimeOrigins(xs, ts, terms, hour));
  });
  it('rejects impossible orders, unaffordable exits, unexpected slippage and invalid pool rates', () => {
    const xs = reserves(),
      ts = reserves();
    for (const input of [-1n, 0n, 1n, 1201n]) assert.throws(() => entryForecast(input, xs, ts, terms, hour));
    for (const costs of [
      { buyFee: 0n },
      { sellFee: -1n },
      { slip: rate / 200n + 1n },
      { buyRate: -1n },
      { sellRate: rate },
    ]) {
      assert.throws(() => entryForecast(1000n, xs, ts, { ...terms, costs: { ...terms.costs, ...costs } }, hour));
    }
    assert.throws(() => entryForecast(1000n, xs, ts, { ...terms, lotCap: 984n }, hour));
    assert.throws(() => entryForecast(1000n, xs, ts, { ...terms, available: 199n }, hour));
  });
});
