// @vitest-environment node
/** Synthetic reserve paths and independent accounting for a single Smart position. */
import { describe, expect, it } from 'vitest';
import { projectPosition, recoveryPaths, type RecoveryTerms } from '../../../../scripts/bots/smart-recovery-model';

const hour = 3_600_000;
const u = 10n ** 18n;
const fee = u / 10n;
const initial = { x: 99n * u, t: 100n * u }; // q = 1 buys exactly 1 DAI on this book.
const rich = { x: 202n * u, t: 100n * u };
const weak = { x: 30n * u, t: 100n * u };
const terms: RecoveryTerms = {
  ...initial,
  costs: { buyFee: fee, sellFee: fee, buyRate: 0n, sellRate: 0n, slip: 0n },
  available: 2n * u,
  ceiling: 2n * u,
  maximum: 3n * u,
  lotCap: 10n * u,
  opening: true,
  gain: 0n,
  limitBps: 400n,
  remainingMs: 336 * hour,
};
const initialLoss = u + 2n * fee - initial.x / 101n;

/** Use only the provided books and a neutral exit context. */
function project(books: (typeof initial)[], lag: 0 | 1 = 0, changes: Partial<RecoveryTerms> = {}, depth: 1n | 2n = 1n) {
  return projectPosition(
    { ...terms, remainingMs: books.length * hour, ...changes },
    u,
    {
      books,
      signal: () => ({ trend: false, room: false, wide: false, dip: false }),
    },
    lag,
    depth
  );
}

describe('Smart joint reserve histories before buying', () => {
  it('uses all complete daily offsets, rebases each reserve independently and includes the final closed observation', () => {
    const xs = Array.from({ length: 503 }, (_, i) => u + BigInt(i) * 100000001n);
    const ts = Array.from({ length: 503 }, (_, i) => u - BigInt(i) * 30000001n);
    const paths = recoveryPaths(terms, xs, ts);
    expect(paths).toHaveLength(7);
    for (const [i, path] of paths.entries()) {
      const k = 167 - i * 24;
      expect(path.books).toHaveLength(336);
      expect(path.books[0]).toEqual(initial);
      for (const h of [1, 24, 335])
        expect(path.books[h]).toEqual({ x: (initial.x * xs[k + h]) / xs[k], t: (initial.t * ts[k + h]) / ts[k] });
    }
    const short = recoveryPaths({ ...terms, remainingMs: 2 * hour }, xs, ts);
    expect(short).toHaveLength(21);
    expect(short.every((p) => p.books.length === 2)).toBe(true);
  });

  it('uses the last 47 completed closes and the projected prefix only for each sale decision', () => {
    const x = Array<bigint>(503).fill(initial.x);
    const t = Array<bigint>(503).fill(initial.t);
    x[455] = 2n * initial.x;
    const before = recoveryPaths(terms, x, t)[0];
    expect(before.signal(0)).toEqual({ trend: false, dip: false, room: true, wide: false });
    expect(before.signal(1).room).toBe(false);
    // Offset 167 is the newest starting point. Changing a projected hour two cannot alter hour one.
    x[169] = 3n * initial.x;
    const after = recoveryPaths(terms, x, t)[0];
    expect(after.books.slice(0, 2)).toEqual(before.books.slice(0, 2));
    expect(after.signal(1)).toEqual(before.signal(1));
    expect(after.signal(2).wide).toBe(true);
    expect(before.signal(2).wide).toBe(false);
    x[169] = initial.x;
    expect(after.books[2].x).toBe(3n * initial.x);
    expect(after.signal(2).wide).toBe(true);
    x[169] = 3n * initial.x;
    const repeat = recoveryPaths({ ...terms, opening: false }, x, t)[0];
    expect(repeat.signal(2).wide).toBe(false);
  });

  it('rejects a missing, extra or invalid observed reserve and invalid time bounds', () => {
    const valid = Array<bigint>(503).fill(u);
    for (const bad of [valid.slice(1), [...valid, u], [0n, ...valid.slice(1)]]) {
      expect(() => recoveryPaths(terms, bad, valid)).toThrow();
      expect(() => recoveryPaths(terms, valid, bad)).toThrow();
    }
    for (const remainingMs of [hour - 1, 336 * hour + 1, Infinity])
      expect(() => recoveryPaths({ ...terms, remainingMs }, valid, valid)).toThrow();
  });
});

describe('Smart entry through full disposal or expiry', () => {
  it('charges exactly one fee for a delayed buy below its signed minimum and never opens the position', () => {
    const oneShort = { ...initial, t: initial.t - 1n };
    expect(project([initial, oneShort, rich, rich], 1)).toEqual({
      net: -fee,
      shortfall: fee,
      area: 0n,
      hours: 0,
      failedBuys: 1,
      failedSells: 0,
      open: 0,
      recovered: 0,
    });
    expect(project([initial, initial, rich, rich], 1)).toEqual({
      net: u - 2n * fee,
      shortfall: initialLoss,
      area: initialLoss,
      hours: 2,
      failedBuys: 0,
      failedSells: 0,
      open: 0,
      recovered: 1,
    });
  });

  it('floors every pool charge, price impact and haircut separately, including half depth', () => {
    const scale = 10n ** 20n;
    const costs = {
      ...terms.costs,
      buyRate: 600000000000000000n,
      sellRate: 600000000000000018n,
      slip: 500000000000000000n,
    };
    const keep = (n: bigint, r: bigint) => n - (n * r + scale - 1n) / scale;
    const paid = keep(u, costs.buyRate);
    const held = keep((paid * initial.t) / (initial.x + paid), costs.slip);
    const gross = (held * (rich.x / 2n)) / (rich.t / 2n + held);
    const received = keep(keep(gross, costs.sellRate), costs.slip);
    expect(project([initial, rich], 0, { costs }, 2n)).toMatchObject({
      hours: 1,
      net: received - u - 2n * fee,
      open: 0,
      recovered: 1,
    });
  });

  it('measures every hour from purchase until expiry when no economic sale exists, even with zero rejected sales', () => {
    const path = [initial, ...Array<typeof initial>(335).fill(weak)];
    const loss = u + 2n * fee - weak.x / 101n;
    expect(project(path)).toEqual({
      net: -loss,
      shortfall: loss,
      area: initialLoss + 335n * loss,
      hours: 336,
      failedBuys: 0,
      failedSells: 0,
      open: 1,
      recovered: 0,
    });
    expect(project(path, 0, { lotCap: u - 1n })).toMatchObject({
      open: 1,
      hours: 336,
      net: -u - fee,
      area: 336n * (u + fee),
    });
  });

  it('distinguishes a profitable last mark from a receipt before exclusive expiry', () => {
    expect(project([initial, initial, rich], 1)).toMatchObject({
      hours: 2,
      failedSells: 0,
      open: 1,
      recovered: 0,
      net: u - 2n * fee,
    });
    expect(project([initial, initial, rich, rich], 1)).toMatchObject({
      hours: 2,
      open: 0,
      recovered: 1,
      net: u - 2n * fee,
    });
    expect(() => project([initial], 1)).toThrow();
  });

  it('separates a completed loss-limiting sale from economic recovery without charging another inventory hour', () => {
    const sale = { ...initial, x: 101n * u };
    expect(project([initial, sale])).toEqual({
      net: -2n * fee,
      shortfall: initialLoss,
      area: initialLoss,
      hours: 1,
      failedBuys: 0,
      failedSells: 0,
      open: 0,
      recovered: 0,
    });
  });

  it('requires a strictly positive closed cycle after both fees to count profitable recovery', () => {
    for (const delta of [-1n, 0n, 1n]) {
      const sale = { ...initial, x: 101n * (u + 2n * fee + delta) };
      expect(project([initial, sale])).toMatchObject({
        net: delta,
        open: 0,
        recovered: Number(delta > 0n),
        area: initialLoss,
        hours: 1,
      });
    }
  });

  it('charges a failed exit once, skips the receipt hour and retries only with the full remaining fee', () => {
    const path = [initial, initial, rich, initial, rich, rich];
    expect(project(path, 1, { available: 3n * fee })).toEqual({
      net: u - 3n * fee,
      shortfall: initialLoss + fee,
      area: 2n * initialLoss + fee,
      hours: 4,
      failedBuys: 0,
      failedSells: 1,
      open: 0,
      recovered: 1,
    });
    expect(project(path, 1, { available: 3n * fee - 1n })).toMatchObject({
      net: -u - 2n * fee,
      hours: 5,
      failedSells: 1,
      open: 1,
      recovered: 0,
    });
    expect(project(path.slice(0, 4), 1)).toMatchObject({
      net: -initialLoss - fee,
      hours: 3,
      failedSells: 1,
      open: 1,
      recovered: 0,
    });
    expect(() => project(path, 1, { available: 2n * fee - 1n })).toThrow();
  });

  it('honors a whole exit exactly at 5 percent and blocks a partial with too little time for the remainder', () => {
    const at = { x: 101n * u, t: 19n * u };
    expect(project([initial, at])).toMatchObject({ hours: 1, open: 0, recovered: 1, net: at.x / 20n - u - 2n * fee });
    expect(project([initial, { ...at, t: at.t - 1n }])).toMatchObject({
      hours: 2,
      open: 1,
      recovered: 0,
      net: -u - fee,
    });
  });

  it('uses the depleted book for the second sale and keeps partial inventory open through expiry', () => {
    const thin = { x: 101n * u, t: 18n * u };
    const lot = (55n * u) / 100n;
    const first = (lot * thin.x) / (thin.t + lot);
    const depleted = (thin.x * thin.t) / (thin.t + lot);
    const second = ((u - lot) * depleted) / (thin.t + u);
    expect(project([initial, thin, thin])).toMatchObject({
      hours: 2,
      net: first + second - u - 3n * fee,
      open: 0,
      recovered: 1,
    });
    expect(project([initial, thin, weak])).toMatchObject({
      hours: 3,
      net: first - u - 2n * fee,
      open: 1,
      recovered: 0,
    });
    expect(project([initial, thin, thin], 0, { opening: false })).toMatchObject({ hours: 3, open: 1, recovered: 0 });
  });
});
