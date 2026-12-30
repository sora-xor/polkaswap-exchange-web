// @vitest-environment node
/** Synthetic isolated offers and exhaustive checks of integer network charges. */
import { expect, it } from 'vitest';
import { idleFees, saleFeeWindows } from '../../../../scripts/bots/smart-affordable-idle';
import { NETWORK } from '../../../../scripts/bots/smart-dual-margin-model';
import { CAPITAL, HOUR, HOURS, PRIOR, units, xor } from '../../../../scripts/bots/smart-validation-replay';

type Ticks = Parameters<typeof saleFeeWindows>[3];

/** Reference replay for one fee. Each failed settlement restarts the search
 * strictly after inclusion with a new pair of confirming observations. */
function brute(fee: bigint, gross: bigint, available: bigint, minimum: bigint, ticks: Ticks) {
  let charges = fee,
    from = 0;
  const legal = (j: number) => ticks[j].impactOk && ticks[j].out - gross > charges + fee;
  for (let j = 0; j + 1 < ticks.length && charges + fee <= available; j++) {
    if (!legal(j)) continue;
    if (from && (j === from || !legal(j - 1) || ticks[j - 1].out > ticks[j].out)) continue;
    charges += fee;
    if (ticks[j + 1].out >= ticks[j].out) {
      const profit = ticks[j + 1].out - gross - charges;
      return { dual: profit >= minimum, buffered: profit >= minimum + fee && charges + fee <= available };
    }
    from = j + 2;
    j++;
  }
  return { dual: false, buffered: false };
}

it('agrees with exhaustive integer charges across short books including fee ties and depth blocks', () => {
  const alphabet = [
    { out: 0n, impactOk: true },
    { out: 7n, impactOk: true },
    { out: 16n, impactOk: true },
    { out: 20n, impactOk: false },
  ];
  for (let code = 0; code < 4 ** 6; code++) {
    const ticks = Array.from({ length: 6 }, (_, i) => alphabet[(code >> (2 * i)) & 3]);
    const gross = 3n,
      available = 11n,
      minimum = 2n;
    const { windows } = saleFeeWindows(gross, available, minimum, ticks);
    for (let fee = 0n; fee <= available / 2n; fee++) {
      const expected = brute(fee, gross, available, minimum, ticks);
      for (const key of ['dual', 'buffered'] as const) {
        const actual = windows[key].filter(({ from, to }) => from <= fee && fee <= to).length;
        if (actual !== Number(expected[key])) throw new Error(`Book ${code} disagrees at fee ${fee} for ${key}`);
      }
    }
  }
});

it('retains gaps between winning intervals, charges repeated misses and caps the extra fee by budget', () => {
  const ticks = (...outputs: bigint[]) => outputs.map((out) => ({ out, impactOk: true }));
  const split = saleFeeWindows(10n, 40n, 2n, ticks(13n, 13n, 29n, 29n));
  expect(split.windows.dual).toEqual([
    { from: 0n, to: 0n },
    { from: 2n, to: 8n },
  ]);
  expect(split.windows.buffered).toEqual([
    { from: 0n, to: 0n },
    { from: 2n, to: 5n },
  ]);
  const retry = saleFeeWindows(10n, 12n, 1n, ticks(24n, 10n, 30n, 31n, 10n, 36n, 37n, 38n));
  expect(retry.windows).toEqual({ dual: [{ from: 0n, to: 3n }], buffered: [{ from: 0n, to: 2n }] });
  expect(() => saleFeeWindows(10n, 12n, 0n, ticks(22n, 23n))).toThrow();
});

/** One hourly book and a single offered lot at the first quote. */
function group(day: number, changes: Record<number, string>): Parameters<typeof idleFees>[0][number] {
  const t = units('100'),
    net = units('0.994');
  const timestamps = Array.from({ length: PRIOR + HOURS }, (_, i) => (day * HOURS + i + 1) * HOUR);
  const startMs = timestamps[PRIOR];
  return {
    startMs,
    market: {
      timestamps,
      xorReserves: timestamps.map((_, i) => units(changes[i - PRIOR] ?? '100')),
      tokenReserves: timestamps.map(() => t),
    },
    offers: [
      {
        startMs,
        at: startMs + 30000,
        wallet: 0,
        source: 'extra',
        cash: String(CAPITAL),
        available: String(units('2')),
        gross: String(units('1')),
        held: String((((net * t) / (t + net)) * 199n) / 200n),
        x: String(t),
        t: String(t),
        signed: false,
        forecast: { horizon: 4, reason: 'expiry', add: false, avoid: false },
      },
    ],
  };
}

it('counts a date-hour once and finds no common fee when profitable ranges are disjoint', () => {
  const late = group(1, { 2: '110', 3: '105', 4: '200', 5: '200' });
  const small = group(0, { 2: '106', 3: '106' });
  const miss = group(2, { 1: '200' });
  const result = idleFees([late, small, late, miss, { ...miss, offers: [] }]);
  expect(result.total).toMatchObject({
    groups: 5,
    withOffer: 4,
    hours: 3,
    dual: { atActual: 1, atHalf: 1, atZero: 1, impossible: 1, nonmonotone: 1, maxHours: 1, coverHalfXor: null },
  });
  expect(result.dates[0].startMs).toBe(small.startMs);
  expect(result.example).toMatchObject({ startMs: late.startMs, hour: 0 });
  expect(result.example?.dual[0].toXor).toBe(result.total.dual.maxXor);
  expect(result.dates[1].dual.coverHalfXor).toBe(result.total.dual.maxXor);
});

it('keeps the extra charge inside the budget and respects expiry, retries and the DAI hurdle', () => {
  const early = group(0, { 2: '200', 3: '200' });
  early.offers[0].available = String(2n * NETWORK);
  const rebound = group(1, { 2: '200', 4: '200', 5: '200', 6: '200' });
  const down = group(2, { 2: '200', 3: '200', [HOURS - 1]: '200' });
  const late = group(3, { [HOURS - 2]: '200', [HOURS - 1]: '200' });
  const result = idleFees([early, rebound, down, late]);
  expect(result.dates[0].dual).toMatchObject({ atActual: 1, maxXor: xor(NETWORK) });
  expect(result.dates[0].buffered).toMatchObject({ atActual: 0, maxXor: xor((2n * NETWORK) / 3n) });
  expect(result.total.dual).toMatchObject({ atActual: 2, maxHours: 2, coverHalfXor: xor(NETWORK) });
  expect(result.total.buffered).toMatchObject({ atActual: 1, impossible: 2 });
  for (const s of [result.total.dual, result.total.buffered]) {
    expect([0, 10, 20].map((i) => s.atFivePercentSteps[i])).toEqual([s.atZero, s.atHalf, s.atActual]);
  }
  expect(idleFees([])).toMatchObject({
    total: { hours: 0, dual: { maxXor: null, coverHalfXor: null } },
    example: null,
  });
  early.offers[0].signed = true;
  expect(() => idleFees([early])).toThrow();
});
