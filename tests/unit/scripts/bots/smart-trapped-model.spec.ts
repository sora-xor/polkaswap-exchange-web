// @vitest-environment node
/** Synthetic, fully observed 24-hour paths for the opening inventory model. */
import { describe, expect, it, vi } from 'vitest';
import { durationCap, projectTraps, recoveryBook, trappedOpening } from '../../../../scripts/bots/smart-trapped-model';

vi.mock('../../../../scripts/bots/super-smart-compare', () => ({}));
vi.mock('../../../../scripts/bots/smart-validation-replay', () => ({}));

const anchor = {
  x: 20_000n,
  t: 1_900n,
  held: 100n,
  target: 1_000n,
  fee: 10n,
  available: 100n,
  sellRate: 0n,
  slip: 0n,
};
const flat = { paths: 143, failed: 0, exposed: 0, blocked: 0, unresolved: 0 };
const failedOnce = { ...flat, failed: 1 };
const falling = Array.from({ length: 168 }, (_, i) => anchor.x - BigInt(i));

/** Only the final starting window can see the supplied suffix at its first receipt. */
function history(initial: bigint, ...suffix: bigint[]) {
  const values = Array<bigint>(168).fill(initial);
  values.splice(143, suffix.length, ...suffix);
  return values;
}

describe('Smart post-failure exposure', () => {
  it('ignores future shocks after a successful receipt and counts only the first failed sale of each path', () => {
    const ts = history(anchor.t);
    expect(projectTraps(anchor, history(anchor.x), ts)).toEqual(flat);
    const xs = history(anchor.x, 19_999n, 20_200n, 20_200n, 1n);
    expect(projectTraps(anchor, xs, ts)).toEqual({ ...failedOnce, exposed: 2 });
  });

  it('separates funded but unprofitable sales from exhausted retry funds', () => {
    const ts = history(anchor.t);
    const all = { ...flat, failed: 143, exposed: 143 * 24, unresolved: 143 };
    expect(projectTraps(anchor, falling, ts)).toEqual(all);
    expect(projectTraps({ ...anchor, available: anchor.fee }, falling, ts)).toEqual({ ...all, blocked: 143 * 24 });
  });

  it('floors both empirical reserve ratios and distinguishes the exact 5% boundary from a blocked hour', () => {
    const xs = history(60_000n, 59_999n, 60_600n, 60_600n, 60_600n);
    const ts = history(3_800n, 3_800n, 3_799n);
    // The projected DAI reserve is 1,899 at hour two and exactly 19 times inventory at hour three.
    expect(projectTraps(anchor, xs, ts)).toEqual({ ...failedOnce, exposed: 3, blocked: 1 });
  });

  it('skips receipt hours, rejects a stale retry and adds its paid fee to the next target', () => {
    // The 1,100 quote fails at 1,020. The next quote of 1,019 falls short of the two-fee target.
    const xs = history(anchor.x, 19_999n, 22_000n, 20_400n, 20_399n, 20_400n, 20_400n);
    expect(projectTraps(anchor, xs, history(anchor.t))).toEqual({ ...failedOnce, exposed: 5 });
  });

  it('deducts pool cost and slippage with separate integer floors before accepting a recovery quote', () => {
    const charged = { ...anchor, target: 985n, fee: 11n, sellRate: 10n ** 18n, slip: 5n * 10n ** 17n };
    // Gross 1,012 yields 995 after both floors. Combining the rates would incorrectly credit 996.
    const xs = history(anchor.x, 19_999n, 20_240n, 20_260n, 20_260n);
    expect(projectTraps(charged, xs, history(anchor.t))).toEqual({ ...failedOnce, exposed: 3 });
  });

  it('distinguishes resolution at the last receipt from an equally long censored exposure', () => {
    const xs = history(anchor.x, 19_999n);
    const ts = history(anchor.t);
    xs[166] = xs[167] = 20_200n;
    expect(projectTraps(anchor, xs, ts)).toEqual({ ...failedOnce, exposed: 24 });
    xs[167] -= 1n;
    expect(projectTraps(anchor, xs, ts)).toEqual({ ...failedOnce, exposed: 24, unresolved: 1 });
  });

  it('rejects incomplete, oversized or nonpositive history on either side of the pool', () => {
    const ok = history(anchor.x);
    for (const bad of [ok.slice(1), [...ok, 1n], history(anchor.x, 0n), history(anchor.x, -1n)]) {
      expect(() => projectTraps(anchor, bad, ok)).toThrow();
      expect(() => projectTraps(anchor, ok, bad)).toThrow();
    }
  });
});

describe('Smart duration-adjusted principal', () => {
  it('agrees with every integer size tested against the integrated exposure budget', () => {
    for (const stats of [
      flat,
      { ...failedOnce, exposed: 24, blocked: 1 },
      { ...flat, failed: 71, exposed: 1_030, blocked: 445, unresolved: 20 },
      { ...flat, failed: 143, exposed: 143 * 24, blocked: 143 * 24, unresolved: 143 },
    ]) {
      const hours = 24n * BigInt(stats.paths);
      for (let room = 1n; room <= 20n; room++) {
        for (let fee = 1n; fee <= 7n; fee++) {
          let best = 0n;
          for (let q = 1n; q <= room; q++) {
            const charge = fee * BigInt(stats.exposed) + q * BigInt(stats.blocked);
            if (charge <= (room - q) * hours) best = q;
          }
          expect(durationCap(room, fee, stats)).toBe(best);
        }
      }
    }
  });

  it('rejects impossible denominators and exposure totals', () => {
    for (const invalid of [{ paths: 0 }, { failed: 144 }, { exposed: 25 }, { blocked: 1 }, { unresolved: 2 }]) {
      expect(() => durationCap(100n, 10n, { ...failedOnce, ...invalid })).toThrow();
    }
  });
});

const unit = 10n ** 18n;
const scale = 100n * unit;
const book = {
  x: 1_000n * unit + 1n,
  t: 2_500n * unit + 7n,
  base: 2n * unit,
  preferred: 2n * unit,
  available: 2n * unit,
  costs: {
    buyFee: unit / 10n,
    sellFee: unit / 10n,
    buyRate: 600_000_000_000_000_000n,
    sellRate: 600_000_000_000_000_018n,
    slip: unit / 2n,
  },
  reference: {
    price36: unit ** 2n,
    bufferPercent: 10n,
    budget: { cash: 10n * unit, peak: 10n * unit, costBps: 220n, impactBps: 400n, limitBps: 400n },
    regime: { tailBps: 1000n, delayBps: 150n, trendBps: 0n },
  },
} satisfies Parameters<typeof recoveryBook>[0];

describe('Smart recovery anchor and opening order', () => {
  it('anchors on whole inventory, pays both network fees and retains at least one base unit after pool charges', () => {
    const sale = recoveryBook(book, unit);
    const { buyFee, sellFee, buyRate, sellRate, slip } = book.costs;
    const paid = (unit * (scale - buyRate)) / scale;
    expect(sale.held).toBe((paid * book.t) / (book.x + paid));
    expect(sale.target).toBe(unit + buyFee + sellFee + 1n);
    expect(sale.available).toBe(book.available - buyFee);
    const k = (book.x / 2n) * (book.t / 2n);
    expect(sale.x).toBe(k / sale.t);
    expect(sale.t >= 19n * sale.held).toBe(true);
    const gross = (sale.x * sale.held) / (sale.t + sale.held);
    const net = (gross * (scale - sellRate)) / scale;
    expect((net * (scale - slip)) / scale >= sale.target).toBe(true);
  });

  it('uses the exact impact boundary when gross rounding leaves no room for another reserve unit', () => {
    const costs = { buyFee: 1n, sellFee: 1n, buyRate: 0n, sellRate: 0n, slip: 0n };
    const small = { ...book, x: 380n, t: 52n, available: 5n, costs };
    expect(recoveryBook(small, 10n)).toEqual({
      x: 260n,
      t: 19n,
      held: 1n,
      target: 13n,
      fee: 1n,
      available: 4n,
      sellRate: 0n,
      slip: 0n,
    });
    expect(() => recoveryBook({ ...small, x: 379n }, 10n)).toThrow();
  });

  it('retains the pre-sizing forecast, respects grid steps and isolates changes outside the trailing week', () => {
    const step = book.base / 25_600n;
    const room = (128n * unit) / 100n - book.costs.buyFee;
    const ceiling = (room / step) * step;
    const ts = history(anchor.t);
    const all = [9n, ...falling, 8n];
    const sized = trappedOpening(book, all.slice(1, 169), ts);
    expect(sized.forecast).toEqual(projectTraps(recoveryBook(book, ceiling), falling, ts));
    expect(sized.forecast?.exposed).toBe(143 * 24);
    expect(sized.amount).toBe(((room - book.costs.sellFee) / step) * step);
    all[0] = 0n;
    all[169] = 1n << 100n;
    expect(trappedOpening(book, all.slice(1, 169), ts)).toEqual(sized);
    expect(trappedOpening(book, history(anchor.x), ts)).toEqual({ amount: ceiling, forecast: flat });
    expect(trappedOpening(book, falling, ts)).toEqual(sized);
    expect(trappedOpening({ ...book, available: 0n }, falling, ts)).toEqual({ amount: 0n });
  });
});
