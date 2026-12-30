// @vitest-environment node
/** Fee schedule and break-even arithmetic, checked against recorded charges and independent formulas. */
import { describe, expect, it } from 'vitest';
import {
  FLAT_SWAP,
  KEEP_BUY,
  KEEP_SELL,
  MAX_LIFESPAN,
  ONE,
  POOL,
  TRIPS,
  costTable,
  cut,
  lengthFee,
  makerFee,
  perTrip,
  percent,
  pooledFee,
  requiredDrop,
  requiredDropInPool,
  root,
  show,
  swapFee,
  tripFees,
  weightFee,
  withdrawFee,
} from '../../../../scripts/bots/smart-architecture-costs';
import { breakEvenRatio } from '../../../../scripts/bots/smart-breakeven-model';

const DAY = 86_400_000n;
const MINIMUM = 1_000_206_125_897_073_260n;
const MAXIMUM = 1_179_979_387_410_292_674n;

describe('network charges', () => {
  it('reproduces the two recorded charges from one flat part and their encoded lengths', () => {
    expect(swapFee()).toBe(100_020_612_589_707_326n);
    expect(swapFee(215n)).toBe(100_021_312_589_707_326n);
    expect(lengthFee(1n)).toBe(100_000_000_000n);
    expect(() => lengthFee(0n)).toThrow();
  });

  it('charges ten flat parts to withdraw liquidity', () => {
    expect(withdrawFee() - lengthFee(208n)).toBe(10n * FLAT_SWAP);
  });

  it('prices resting orders between two sevenths and one half of a swap', () => {
    const flat = (life: bigint) => makerFee(life) - lengthFee(208n);
    expect(flat(MAX_LIFESPAN)).toBe(FLAT_SWAP / 2n);
    // One millisecond adds one third of a billionth of the constant part, so only the start matches.
    expect(flat(1n) - (FLAT_SWAP * 2n) / 7n).toBeLessThan(10n ** 8n);
    expect(flat(1n)).toBeGreaterThan((FLAT_SWAP * 2n) / 7n);
    // Fourteen of thirty days: 4/14 + 3/14 * 14/30 = 27/70 of the swap charge.
    expect(flat(14n * DAY)).toBe((FLAT_SWAP * 27n) / 70n);
    expect(flat(14n * DAY)).toBeGreaterThan(flat(7n * DAY));
    for (const bad of [0n, -1n, MAX_LIFESPAN + 1n]) expect(() => makerFee(bad)).toThrow();
  });

  it('makes one batched swap dearer than fourteen direct swaps', () => {
    const refTime = 346_169_000n + 14n * 25_000_000n + 8n * 100_000_000n;
    expect(weightFee(refTime)).toBeGreaterThan(14n * swapFee());
    // 10^8 reference time costs exactly one flat swap charge under 7,000,000 per unit.
    expect(weightFee(100_000_000n) - lengthFee(208n)).toBe(FLAT_SWAP);
    expect(() => weightFee(0n)).toThrow();
  });
});

describe('break-even move', () => {
  it('matches the published reference values', () => {
    const { trip } = TRIPS.shipped;
    const fall = (lot: bigint, failed = 0n) => Number(requiredDrop(lot, trip, failed)) / 1e16;
    expect(fall(MAXIMUM)).toBeCloseTo(16.36, 2);
    expect(fall(MAXIMUM, 1n)).toBeCloseTo(22.01, 2);
    expect(fall(MINIMUM)).toBeCloseTo(18.48, 2);
    expect(fall(MINIMUM, 1n)).toBeCloseTo(24.76, 2);
    expect(fall(2n * ONE)).toBeCloseTo(11.08, 2);
    expect(fall(3n * ONE)).toBeCloseTo(8.3, 2);
  });

  it('agrees with an explicit buy and sale at the threshold', () => {
    for (const { trip } of Object.values(TRIPS))
      for (const lot of [MINIMUM, MAXIMUM, 7n * ONE])
        for (const failed of [0n, 1n, 3n]) {
          const charges = tripFees(trip, failed);
          // Buy at price 1, sell after the fall. All divisions round against the trader.
          const settle = (fall: bigint) => {
            const dai = (lot * trip.keepBuy) / ONE;
            return (dai * trip.keepSell) / (ONE - fall) - lot - charges;
          };
          const fall = requiredDrop(lot, trip, failed);
          const slack = lot / 10n ** 14n;
          expect(settle(fall)).toBeGreaterThanOrEqual(-slack);
          expect(settle(fall - 10n ** 12n)).toBeLessThan(0n);
        }
  });

  it('falls with lot size and rises with charged failures only', () => {
    const { shipped, separateSale, separateSaleTight } = TRIPS;
    expect(requiredDrop(2n * ONE, shipped.trip)).toBeLessThan(requiredDrop(ONE, shipped.trip));
    expect(requiredDrop(ONE, shipped.trip, 1n)).toBeGreaterThan(requiredDrop(ONE, shipped.trip));
    expect(requiredDrop(ONE, separateSale.trip, 5n)).toBe(requiredDrop(ONE, shipped.trip));
    expect(requiredDrop(ONE, separateSale.trip, 0n, 1n)).toBe(requiredDrop(ONE, shipped.trip, 0n, 1n));
    expect(requiredDrop(ONE, separateSaleTight.trip)).toBeLessThan(requiredDrop(ONE, separateSale.trip));
    expect(() => requiredDrop(0n, shipped.trip)).toThrow();
    expect(() => tripFees(shipped.trip, -1n)).toThrow();
  });

  it('applies haircuts to the retained share', () => {
    expect(cut(KEEP_BUY, 0n)).toBe(KEEP_BUY);
    expect(cut(ONE, 50n)).toBe(995n * 10n ** 15n);
    expect(KEEP_SELL).toBe(ONE - 6_000_000_000_000_001n);
    expect(() => cut(ONE, 10_000n)).toThrow();
    expect(() => cut(ONE + 1n, 0n)).toThrow();
  });
});

describe('break-even move with price impact', () => {
  it('agrees with the break-even study to one part in 10^12', () => {
    for (const lot of [MINIMUM, MAXIMUM, 3n * ONE, 8n * ONE])
      for (const pool of [65n, 81n, 100n])
        for (const failed of [0n, 1n, 2n])
          for (const depth of [1n, 2n] as const) {
            const other = breakEvenRatio(lot, pool * ONE, 2 + Number(failed), {
              haircut: 50,
              depth: depth === 1n ? 100 : 50,
            });
            const gap = ONE - other - requiredDropInPool(lot, TRIPS.shipped.trip, pool * ONE, depth, failed);
            expect(gap < 0n ? -gap : gap).toBeLessThan(10n ** 6n);
          }
  });

  it('matches the verified reference values', () => {
    const { trip } = TRIPS.shipped;
    expect(percent(requiredDropInPool(MAXIMUM, trip, POOL))).toBe('20.98%');
    expect(percent(requiredDropInPool(MAXIMUM, trip, POOL, 2n, 1n))).toBe('26.42%');
    expect(percent(requiredDropInPool(3n * ONE, trip, POOL))).toBe('20.12%');
    expect(percent(requiredDropInPool(MAXIMUM, trip, 100n * ONE))).toBe('19.40%');
    expect(percent(requiredDropInPool(3n * ONE, trip, 100n * ONE))).toBe('16.23%');
  });

  it('settles every design at the threshold on explicit reserves', () => {
    const near = (value: number, target: number) => expect(Math.abs(value / target - 1)).toBeLessThan(1e-9);
    for (const { trip } of Object.values(TRIPS))
      for (const lot of [1.18, 3]) {
        const units = BigInt(Math.round(lot * 100)) * 10n ** 16n;
        const ratio = Number(ONE - requiredDropInPool(units, trip, POOL)) / 1e18;
        const share = (value: bigint) => Number(value) / 1e18;
        const [x, t] = [65, 130];
        const pays = trip.swaps === 'none' ? 0 : lot * share(KEEP_BUY);
        const held = (t * share(trip.keepBuy) * lot) / (x + pays);
        const [sx, st] = [x / Math.sqrt(ratio), t * Math.sqrt(ratio)];
        const got =
          trip.swaps === 'both'
            ? (share(trip.keepSell) * (sx / 2) * held) / (st / 2 + held)
            : (share(trip.keepSell) * held * sx) / st;
        near(got, lot + share(tripFees(trip)));
      }
  });

  it('exceeds the figure without impact, approaches it in a deep pool and rejects bad input', () => {
    for (const { trip } of Object.values(TRIPS)) {
      const plain = requiredDrop(MAXIMUM, trip);
      const deep = requiredDropInPool(MAXIMUM, trip, 10n ** 9n * ONE);
      expect(requiredDropInPool(MAXIMUM, trip, POOL)).toBeGreaterThanOrEqual(plain - 10n);
      expect(deep - plain).toBeLessThan(10n ** 10n);
    }
    expect(() => requiredDropInPool(ONE, TRIPS.shipped.trip, 0n)).toThrow();
    expect(() => requiredDropInPool(0n, TRIPS.shipped.trip, POOL)).toThrow();
  });

  it('takes exact integer roots', () => {
    for (const n of [0n, 1n, 2n, 3n, 4n, 99n, 100n, 2n ** 200n - 1n, 2n ** 200n]) {
      const r = root(n);
      expect(r * r <= n && (r + 1n) * (r + 1n) > n).toBe(true);
    }
    expect(() => root(-1n)).toThrow();
  });
});

describe('shared and session costs', () => {
  it('spreads a final sweep and never understates it', () => {
    const { trip } = TRIPS.separateSale;
    expect(perTrip(trip, swapFee(), 1n)).toBe(3n * swapFee());
    expect(3n * (perTrip(trip, swapFee(), 3n) - trip.fees)).toBeGreaterThanOrEqual(swapFee());
    expect(() => perTrip(trip, 0n, 0n)).toThrow();
  });

  it('gives a pool no fee advantage on a single trip', () => {
    for (const members of [1n, 2n, 10n, 1_000_000n]) {
      expect(pooledFee(members, 1n)).toBeGreaterThan(2n * swapFee());
    }
    expect(pooledFee(10n, 2n)).toBeLessThan(4n * swapFee());
    expect(() => pooledFee(0n, 1n)).toThrow();
  });

  it('formats by truncation and reports every design', () => {
    expect(show(ONE + 999n, 6)).toBe('1.000000');
    expect(show(5n * ONE, 0)).toBe('5');
    expect(() => show(-1n)).toThrow();
    expect(percent(ONE / 8n)).toBe('12.50%');
    expect(percent(ONE / 10_000n / 2n)).toBe('0.01%');
    expect(percent(ONE / 10_000n / 2n - 1n)).toBe('0.00%');
    expect(() => percent(-1n)).toThrow();
    const table = costTable();
    expect(table.map(({ name }) => name)).toEqual(Object.keys(TRIPS));
    expect(table[0].drop[1]).toEqual({
      lot: '1.179',
      clean: '16.36%',
      oneFailedSale: '22.01%',
      cleanInPool: '20.98%',
      oneFailedSaleInPool: '26.42%',
    });
  });
});
