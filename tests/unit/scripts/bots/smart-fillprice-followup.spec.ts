import { describe, expect, it } from 'vitest';
import {
  archivedDelays,
  offsetNull,
  repriced,
  reversionByStart,
} from '../../../../scripts/bots/smart-fillprice-followup';
import { logDepth, logPrice, shifted, type Pool } from '../../../../scripts/bots/smart-fillprice-model';
import { generator, revertingPath } from '../../../../scripts/bots/smart-fillprice-stats';
import { HOUR, HOURS, PRIOR } from '../../../../scripts/bots/smart-validation-replay';

const UNIT = 10n ** 18n;
const QUOTE: Pool = { x: 86n * UNIT, t: 424n * UNIT };

function starts(count: number, label: string, halfLife?: number) {
  return Array.from({ length: count }, (_, k) => {
    const random = generator(`${label}/${k}`);
    const z = [0];
    while (z.length < PRIOR + HOURS) z.push(z.at(-1)! + (random() < 0.4 ? (random() - 0.5) * 0.1 : 0));
    const path = halfLife ? revertingPath(z, halfLife, random) : z;
    return { startMs: (1700000 + k * HOURS) * HOUR, books: Array.from(path, (v) => shifted(QUOTE, v)) };
  });
}

describe('fillprice follow-up checks', () => {
  it('separates a random walk from reversion start by start', () => {
    const walk = reversionByStart(starts(6, 'walk'), 100);
    expect(walk.ratio24.p).toBeGreaterThan(0.025);
    expect(walk.ratio24.nullMean).toBeGreaterThan(0.85);
    const pulled = reversionByStart(starts(6, 'pull', 6), 100);
    expect(pulled.ratio24.p).toBeLessThan(0.02);
    expect(pulled.largestRatio24).toBeLessThan(walk.ratio24.value!);
    expect(pulled.byStart).toHaveLength(6);
  });

  it('gives a negative offset slope without any reversion', () => {
    // The shared current price alone produces it, so zero is not the right reference.
    const result = offsetNull(starts(2, 'offset'), 9);
    expect(result.nullMean).toBeLessThan(-0.1);
    expect(result.low).toBeLessThan(result.high);
    expect(result.p).toBeGreaterThanOrEqual(0.1); // one in ten is the smallest possible value
    expect(result.starts).toBe(2);
  }, 60_000);

  it('reprices books without changing liquidity', () => {
    const [s] = starts(1, 'reprice');
    const z = s.books.map((b) => -logPrice(b));
    const books = repriced(s.books, z);
    books.forEach((b, i) => {
      expect(logPrice(b)).toBeCloseTo(z[i], 9);
      expect(logDepth(b)).toBeCloseTo(logDepth(s.books[i]), 9);
    });
    expect(() => repriced(s.books, z.slice(1))).toThrow();
    expect(() => repriced([QUOTE], [NaN])).toThrow('range');
    expect(() => repriced([QUOTE], [400])).toThrow('range');
  });

  it('counts failures by delay', () => {
    const at = 1700000 * HOUR;
    const trace = (delay: number, status: string) => ({ quotedAt: at, due: at + delay, status });
    const traces = [
      trace(12000, 'filled'),
      trace(HOUR - 1, 'filled'),
      trace(HOUR, 'failed'),
      trace(HOUR, 'pending'),
      trace(HOUR, 'filled'),
    ];
    const controls = [{ replay: { outcomes: [{ traces }] } }] as unknown as Parameters<typeof archivedDelays>[0];
    expect(archivedDelays(controls)).toEqual({
      schedules: 1,
      hour: { orders: 3, failed: 1, pending: 1, crossingAnHour: 3 },
      shorter: { orders: 2, failed: 0, pending: 0, crossingAnHour: 0 },
    });
  });
});
