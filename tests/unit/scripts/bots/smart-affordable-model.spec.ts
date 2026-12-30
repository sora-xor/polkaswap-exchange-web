// @vitest-environment node
/** Independent enumeration at tiny fee values and synthetic pre-quote books. */
import { expect, it } from 'vitest';
import { affordableForecast, feeLimit, requiredGain } from '../../../../scripts/bots/smart-affordable-model';
import { NETWORK, dualForecast } from '../../../../scripts/bots/smart-dual-margin-model';
import { CAPITAL, HOUR, PRIOR, units } from '../../../../scripts/bots/smart-validation-replay';
const bid = {
  gross: units('1'),
  held: units('1.5'),
  capitalX: 100n,
  capitalT: 100n,
  cash: CAPITAL,
  available: units('2'),
  timeLeftMs: 24 * HOUR,
};
const win = { proceeds: 13n, paid: 2, minimum: 1n, filled: true };
const missed = { proceeds: 0n, paid: 1, minimum: null, filled: false };
const open = { proceeds: -5n, paid: 3, minimum: null, filled: true };
it('rounds strict XOR and DAI barriers at base-unit precision, including earlier losses and gains', () => {
  expect(requiredGain(bid, 10n, 10n)).toBe(1n);
  expect(requiredGain({ ...bid, cash: CAPITAL - NETWORK }, 10n, 10n)).toBe(NETWORK + 1n);
  expect(requiredGain({ ...bid, cash: CAPITAL + 1n }, 10n, 11n)).toBe(1n);
  expect(requiredGain(bid, 4n, 3n)).toBe(CAPITAL / 3n + 1n);
  expect(() => requiredGain(bid, 0n, 1n)).toThrow();
});
it('distinguishes free-only and impossible paths and respects losses, budget and the additional charge', () => {
  const run = (row: typeof win, reserve = false, available = 100n) =>
    feeLimit(Array(50).fill(row), available, reserve).cap;
  expect(run(win)).toBe('6');
  expect(run(win, true)).toBe('4');
  expect(run(win, true, 11n)).toBe('3');
  expect(run({ ...win, minimum: 13n })).toBe('0');
  expect(run({ ...win, minimum: 14n })).toBeNull();
  expect(feeLimit([...Array(24).fill(win), ...Array(24).fill(missed)], 100n, false).cap).toBeNull();
  expect(() => feeLimit(Array(24).fill(win), 1n, true)).toThrow();
});
it('matches brute force over every day omission, including binding cash and failed-sale charges', () => {
  for (let seed = 1; seed <= 12; seed++) {
    const rows = Array.from({ length: 53 + seed }, (_, i) => {
      const k = (seed * 11 + 7 * i) % 23;
      return k < 2
        ? missed
        : k < 4
          ? open
          : { ...win, proceeds: BigInt(k + seed), paid: 2 + (k % 2), minimum: BigInt(1 + (k % 6)) };
    });
    for (const reserve of [true, false]) {
      let expected: string | null = null;
      for (let fee = 0n; fee <= 15n; fee++) {
        const works = Array.from({ length: rows.length - 22 }, (_, i) =>
          i === 0 ? rows : rows.filter((_, j) => j < i - 1 || j >= i + 23)
        ).every((group) => {
          let sum = 0n,
            n = 0;
          for (const r of group) {
            const debit = fee * BigInt(r.paid + Number(r.filled && reserve));
            if (debit > 31n) return false;
            const gain = r.proceeds - debit;
            sum += gain;
            if (r.minimum !== null && gain >= r.minimum) n++;
          }
          return sum > 0n && n * 2 > group.length;
        });
        if (works) expected = String(fee);
      }
      expect(feeLimit(rows, 31n, reserve).cap).toEqual(expected);
    }
  }
});
it('matches the original rule before adding a retry, and ignores the current and future quote', () => {
  const xs = Array(PRIOR + 1).fill(units('100')),
    ts = xs.slice();
  const result = affordableForecast(bid, xs, ts);
  expect(result.enter).toBe(true);
  expect(result.full?.base.wins).toBe(PRIOR - 24);
  expect(result.half?.retry.cap).toBe(result.retry);
  ts[PRIOR] = 1n;
  expect(affordableForecast(bid, xs, ts)).toEqual(result);
  expect(affordableForecast({ ...bid, timeLeftMs: 5 * HOUR - 1 }, xs, ts).reason).toBe('expiry');
  for (const held of ['1.01', '1.22', '1.25', '1.5']) {
    const q = { ...bid, held: units(held) };
    const a = affordableForecast(q, xs, ts);
    expect(a.base != null && BigInt(a.base) >= NETWORK).toBe(dualForecast(q, xs, ts).enter);
    if (held === '1.25') {
      expect(a.enter).toBe(false);
      expect(BigInt(a.base!)).toBeGreaterThan(NETWORK);
    }
  }
});
