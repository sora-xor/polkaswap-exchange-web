import { describe, expect, it } from 'vitest';
import {
  brier,
  concordance,
  deletions,
  flipSigns,
  gapMoments,
  generator,
  jackknife,
  LEVELS,
  logLoss,
  mean,
  pinball,
  reliability,
  revertingPath,
  signFlip,
  startMean,
  trailingMean,
  varianceRatio,
  weightedQuantiles,
} from '../../../../scripts/bots/smart-fillprice-stats';

/** Random signs with a fixed update rate and size. */
function walk(length: number, label: string, rate = 1, size = 0.01) {
  const random = generator(label);
  const z = [0];
  for (let i = 1; i < length; i++) z.push(z[i - 1] + (random() < rate ? (random() < 0.5 ? size : -size) : 0));
  return z;
}

describe('fillprice statistics', () => {
  it('draws reproducible uniform numbers', () => {
    const a = generator('x'),
      b = generator('x'),
      c = generator('y');
    const first = Array.from({ length: 5 }, a);
    expect(Array.from({ length: 5 }, b)).toEqual(first);
    expect(Array.from({ length: 5 }, c)).not.toEqual(first);
    const many = Array.from({ length: 20000 }, generator('uniform'));
    expect(Math.min(...many)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...many)).toBeLessThan(1);
    expect(mean(many)).toBeCloseTo(0.5, 2);
    expect(mean(many.map((v) => (v - 0.5) ** 2))).toBeCloseTo(1 / 12, 2);
  });

  it('matches the textbook standard error and Student interval for a mean', () => {
    const values = [1, 4, 2, 8, 5];
    const { value, se, low, high, starts } = startMean(values);
    const centre = 4;
    const variance = values.reduce((s, v) => s + (v - centre) ** 2, 0) / 4;
    expect(value).toBe(centre);
    expect(se).toBeCloseTo(Math.sqrt(variance / 5), 12);
    expect(low).toBeCloseTo(centre - 2.776 * se!, 12);
    expect(high).toBeCloseTo(centre + 2.776 * se!, 12);
    expect(starts).toBe(5);
    expect(startMean([3])).toEqual({ value: 3, se: null, low: null, high: null, starts: 1 });
    expect(startMean([]).value).toBeNull();
    expect(jackknife(3, () => 7).se).toBe(0);
    expect(() => mean([])).toThrow();
    expect(() => mean([NaN])).toThrow();
  });

  it('enumerates every sign for the exact test', () => {
    expect(signFlip(Array(10).fill(0.3))).toEqual({ greater: 1 / 1024, twoSided: 2 / 1024 });
    expect(signFlip([0, 0, 0]).greater).toBe(1);
    // Signs (+,+), (+,-), (-,+), (-,-) give 3, -1, 1, -3 for values 1 and 2.
    expect(signFlip([1, 2])).toEqual({ greater: 0.25, twoSided: 0.5 });
    expect(signFlip([-1, 2])).toEqual({ greater: 0.5, twoSided: 1 });
    expect(() => signFlip([])).toThrow();
    expect(() => signFlip([Infinity])).toThrow();
  });

  it('deletes single starts and only calendar-adjacent pairs', () => {
    const result = deletions([0, 10, 20, 50], [4, 1, 1, -2], 10);
    expect(result.pairs).toBe(2);
    expect(result.one).toBeCloseTo(0, 12); // without the 4
    expect(result.pair).toBeCloseTo(-0.5, 12); // without 4 and 1
    expect(deletions([0, 100, 200], [1, 1, 1], 10).pair).toBeNull();
    expect(() => deletions([0, 0, 1], [1, 1, 1], 1)).toThrow();
  });

  it('scores probabilities properly', () => {
    expect(brier(0.5, true)).toBe(0.25);
    expect(logLoss(0.5, false)).toBeCloseTo(Math.LN2, 12);
    expect(logLoss(0, true)).toBeCloseTo(-Math.log(0.01), 12);
    expect(logLoss(1, false)).toBeCloseTo(-Math.log(0.01), 12);
    // Both rules are minimized in expectation by the true probability.
    const q = 0.3;
    for (const rule of [brier, logLoss]) {
      const risk = (p: number) => q * rule(p, true) + (1 - q) * rule(p, false);
      for (const p of [0.05, 0.2, 0.4, 0.7]) expect(risk(p)).toBeGreaterThan(risk(q));
    }
  });

  it('minimizes pinball loss at the true quantiles', () => {
    const sample = Array.from({ length: 1001 }, (_, i) => i / 1000);
    const risk = (q: number[]) => mean(sample.map((v) => pinball(q, v)));
    const truth = [...LEVELS];
    expect(weightedQuantiles(sample)).toEqual([0.1, 0.25, 0.5, 0.75, 0.9]);
    const best = risk(truth);
    for (const shift of [-0.1, 0.1]) expect(risk(truth.map((v) => v + shift))).toBeGreaterThan(best);
    expect(pinball([1, 1, 1, 1, 1], 1)).toBe(0);
    expect(weightedQuantiles([5, 1], [1, 3])).toEqual([1, 1, 1, 1, 5]);
    expect(weightedQuantiles([-Infinity, 2])[0]).toBe(-Infinity);
  });

  it('bins forecasts and ranks events', () => {
    const rows = [
      { p: 0.1, event: false, weight: 1 },
      { p: 0.15, event: true, weight: 3 },
      { p: 1, event: true, weight: 1 },
    ];
    const bins = reliability(rows);
    expect(bins.map((b) => b.count)).toEqual([2, 0, 0, 0, 1]);
    expect(bins[0].observed).toBe(0.75);
    expect(bins[0].forecast).toBeCloseTo(0.1375, 12);
    expect(bins[1].observed).toBeNull();
    expect(concordance(rows)).toBe(1);
    expect(
      concordance([
        { p: 0.5, event: true },
        { p: 0.5, event: false },
      ])
    ).toBe(0.5);
    expect(concordance([{ p: 0.5, event: true }])).toBeNull();
  });

  it('gives one for a random walk, less for reversal and more for trends', () => {
    const paths = Array.from({ length: 40 }, (_, i) => walk(2000, `vr/${i}`));
    expect(varianceRatio(paths, 24)).toBeGreaterThan(0.85);
    expect(varianceRatio(paths, 24)).toBeLessThan(1.15);
    const alternating = Array.from({ length: 100 }, (_, i) => i % 2);
    expect(varianceRatio([alternating], 2)).toBe(0);
    const trend = Array.from({ length: 100 }, (_, i) => i);
    expect(varianceRatio([trend], 7)).toBeCloseTo(7, 12);
    expect(() => varianceRatio([[1, 1, 1]], 1)).toThrow();
  });

  it('computes trailing means and gap moments without looking ahead', () => {
    const z = walk(60, 'gap');
    const level = trailingMean(z, 10);
    expect(Number.isNaN(level[9])).toBe(true);
    let cross = 0,
      square = 0;
    for (let i = 12; i + 5 < z.length; i++) {
      const gap = mean(z.slice(i - 10, i)) - z[i];
      expect(level[i]).toBeCloseTo(mean(z.slice(i - 10, i)), 12);
      cross += gap * (z[i + 5] - z[i]);
      square += gap * gap;
    }
    const m = gapMoments(z, 10, 5, 12);
    expect(m.cross).toBeCloseTo(cross, 12);
    expect(m.square).toBeCloseTo(square, 12);
  });

  it('keeps update times and sizes under both simulated nulls', () => {
    const z = walk(500, 'flip', 0.4);
    const flipped = flipSigns(z, generator('signs'));
    const pulled = revertingPath(z, 24, generator('pull'));
    let changed = 0;
    for (let i = 1; i < z.length; i++) {
      const r = z[i] - z[i - 1];
      expect(Math.abs(flipped[i] - flipped[i - 1])).toBeCloseTo(Math.abs(r), 12);
      expect(pulled[i] === pulled[i - 1]).toBe(r === 0);
      changed += Number(Math.sign(flipped[i] - flipped[i - 1]) !== Math.sign(r));
    }
    expect(changed).toBeGreaterThan(50);
    // Fast reversion keeps the path near its centre.
    const wide = Math.max(...z.map(Math.abs));
    expect(Math.max(...revertingPath(z, 1, generator('tight')).map(Math.abs))).toBeLessThan(wide);
  });
});
