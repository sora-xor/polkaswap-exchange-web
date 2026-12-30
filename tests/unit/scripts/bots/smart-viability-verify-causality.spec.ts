/** The verifier's perturbation tools on synthetic books. The full check on the panels is a command. */
import { describe, expect, it } from 'vitest';
import {
  cutBooks,
  cutStarts,
  expiryCache,
  garbled,
  hazardCut,
  noise,
} from '../../../../scripts/bots/smart-viability-verify-causality';

type Books = Parameters<typeof cutBooks>[0][number];
type Start = Parameters<typeof cutStarts>[0][number];
const HOUR = 3_600_000;
const E18 = 10n ** 18n;

it('makes bounded, reproducible noise', () => {
  for (let i = 0; i < 200; i++) {
    const n = noise(i * HOUR, 3);
    expect(n >= 1n && n <= 1000n).toBe(true);
  }
  expect(noise(HOUR, 1)).toBe(noise(HOUR, 1));
  expect(new Set(Array.from({ length: 50 }, (_, i) => noise(i * HOUR, 1))).size).toBeGreaterThan(30);
  const { x, t } = garbled({ x: 200n, t: 200n }, HOUR, 1);
  expect(x >= 51n && x <= 1050n && t >= 51n && t <= 1050n).toBe(true);
});

/** A path that moves often enough for the event model. */
const books = (hours: number, start = 0): Books => {
  let v = 7;
  const ts = Array.from({ length: hours }, (_, i) => {
    if (i % 3) v *= Math.exp(0.04 * Math.sin(i * i));
    return BigInt(Math.round(v * 65e6)) * 10n ** 12n;
  });
  return { start, xs: ts.map(() => 65n * E18), ts };
};

describe('cuts', () => {
  it('keeps everything before the cut and changes everything after it', () => {
    const b = books(20);
    const [cut] = cutBooks([b], 10 * HOUR, 5);
    expect(cut.ts.slice(0, 10)).toEqual(b.ts.slice(0, 10));
    expect(cut.xs.slice(0, 10)).toEqual(b.xs.slice(0, 10));
    expect(cut.ts.slice(10).every((v, i) => v !== b.ts[10 + i])).toBe(true);
  });

  it('keeps the book at the decision itself in a primary start', () => {
    const pools = Array.from({ length: 838 }, () => ({ x: E18, t: 7n * E18 }));
    const start = { startMs: 1000 * HOUR, books: pools } as unknown as Start;
    const [cut] = cutStarts([start], 1010 * HOUR, 2);
    const same = cut.books.map((b, i) => b.x === pools[i].x && b.t === pools[i].t);
    expect(same.slice(0, 513).every(Boolean)).toBe(true);
    expect(same.slice(513).some(Boolean)).toBe(false);
  });
});

it(
  'finds no change in a forecast and shows the label cache that ignores the expiry chance',
  { timeout: 120_000 },
  () => {
    const first = 1000 * HOUR,
      tape = books(1600, first);
    const bid = {
      at: first + 1300 * HOUR + 450_000,
      pool: { x: tape.xs[1300], t: tape.ts[1300] },
      gross: (11n * E18) / 10n,
      timeLeftMs: 100 * HOUR,
      available: 2n * E18,
      ordinaryBps: 200n,
    };
    const { same, sensitive } = hazardCut([tape], bid, 1);
    expect(same).toBe(true);
    expect(typeof sensitive).toBe('boolean');
    const cache = expiryCache([tape], bid);
    expect(cache.stale).toBe(cache.halfOnReusedModel !== cache.halfOnFreshModel);
  }
);
