import { describe, expect, it } from 'vitest';
import { priceCohortOrder } from '../../../../scripts/bots/smart-cohort-book';
import { NETWORK, SELL_RATE } from '../../../../scripts/bots/smart-dual-margin-model';
import { FEE, SELL_RATE as LABEL_RATE } from '../../../../scripts/bots/smart-fillprice-labels';
import {
  bestMoves,
  calibrate,
  entryForecast,
  fitCalibration,
  fitParams,
  fitReversion,
  fitState,
  IDENTITY,
  legalSale,
  logDepth,
  logPrice,
  nextMove,
  observe,
  pathForecast,
  purchaseMinimum,
  purchaseSurvival,
  saleBounds,
  saleForecast,
  saleMinimum,
  saleSurvival,
  shifted,
  simulate,
  type Form,
  type History,
  type Params,
  type Pool,
  type Sample,
} from '../../../../scripts/bots/smart-fillprice-model';
import { flipSigns, generator, mean, revertingPath } from '../../../../scripts/bots/smart-fillprice-stats';

const UNIT = 10n ** 18n;
const QUOTE: Pool = { x: 86n * UNIT, t: 424n * UNIT };
const FORMS: Form[] = ['walk', 'reversion', 'state', 'calibrated'];
const NEUTRAL: Params = {
  reversion: { speed: 0, raw: 0, bias: 0, sd: 0, hours: 0 },
  state: { fresh: { update: 0.4, repeat: 0.5 }, stale: { update: 0.4, repeat: 0.5 } },
  calibration: { purchase: IDENTITY, sale: IDENTITY, passage: IDENTITY },
};

/** Swap-only books with a chosen update rate, size and repeat chance. */
function market(length: number, label: string, { rate = 0.4, size = 0.01, repeat = 0.5 } = {}) {
  const random = generator(label);
  const books: Pool[] = [QUOTE];
  let last = 1,
    z = 0;
  for (let i = 1; i < length; i++) {
    if (random() < rate) {
      last = random() < repeat ? last : -last;
      z += last * size * (0.5 + random());
      books.push(shifted(QUOTE, z));
    } else books.push(books[i - 1]);
  }
  return books;
}
const history = (books: readonly Pool[]): History => ({ xs: books.map((b) => b.x), ts: books.map((b) => b.t) });
const split = (books: readonly Pool[], at: number) => ({
  history: history(books.slice(at - 502, at)),
  quote: books[at],
});
const query = (books: readonly Pool[], at: number, form: Form, params = NEUTRAL) => ({
  ...split(books, at),
  gross: 1179921875000000000n,
  hours: 100,
  depth: 50 as const,
  profile: 'hour' as const,
  targets: [1179921875000000000n, 1400000000000000000n],
  params,
  form,
  label: 'q',
  count: 400,
});

describe('fillprice forecaster', () => {
  it('uses the observed charge and pool rate', () => {
    expect(FEE).toBe(NETWORK);
    expect(LABEL_RATE).toBe(SELL_RATE);
  });

  it('summarizes only the visible books', () => {
    const books = market(600, 'observe');
    const s = observe(history(books.slice(48, 550)), books[550]);
    const window = books.slice(48, 551);
    const moves = window.slice(1).map((b, i) => logPrice(b) - logPrice(window[i]));
    const updates = window.slice(1).filter((b, i) => b.x !== window[i].x).length;
    expect(s.sizes.length).toBe(updates);
    expect(s.update).toBe((updates + 1) / 504);
    expect(s.rms).toBeCloseTo(Math.sqrt(mean(moves.map((r) => r * r))), 12);
    expect(s.level).toBeCloseTo(mean(books.slice(382, 550).map(logPrice)), 12);
    let age = 0;
    while (moves[501 - age] === 0) age++;
    expect(s.age).toBe(age);
    expect(s.last).toBe(Math.sign(moves[501 - age]));
    // Older books than the 502-hour window change nothing.
    expect(observe(history(books.slice(0, 550)), books[550])).toEqual(s);
    expect(() => observe(history(books.slice(100, 550)), books[550])).toThrow('502');
  });

  it('handles a market that never moved', () => {
    const flat = Array.from({ length: 503 }, () => QUOTE);
    const s = observe(history(flat.slice(0, 502)), QUOTE);
    expect(s).toMatchObject({ update: 1 / 504, age: 502, last: 0, rms: 0, heat: 1, shock: 0 });
    for (const form of FORMS) {
      expect(saleSurvival(s, NEUTRAL, form)).toBeGreaterThan(0.75);
      const f = entryForecast({ ...query(flat, 502, form) });
      expect(f.passage[0].joint).toBeCloseTo((form === 'calibrated' ? f.fill : 1) / 402, 12);
      expect(f.quantiles[0]).toBe(saleMinimum(QUOTE, f.held, 50));
      expect(new Set(f.quantiles).size).toBe(1);
    }
  });

  it('never sees an observation at or after the decision', () => {
    const books = market(838, 'leak');
    const at = 640;
    const changed = books.map((b, i) => (i > at ? shifted(QUOTE, 0.4 * Math.sin(i)) : b));
    const seriesA = [history(books.slice(0, at))],
      seriesB = [history(changed.slice(0, at))];
    const none = { purchase: [], sale: [], passage: [] };
    const a = fitParams(seriesA, none, 'l'),
      b = fitParams(seriesB, none, 'l');
    expect(b).toEqual(a);
    for (const form of FORMS)
      expect(entryForecast(query(changed, at, form, b))).toEqual(entryForecast(query(books, at, form, a)));
    // The same change before the decision does matter.
    const earlier = books.map((v, i) => (i > at - 200 && i < at ? shifted(QUOTE, 0.4 * Math.sin(i)) : v));
    expect(entryForecast(query(earlier, at, 'walk'))).not.toEqual(entryForecast(query(books, at, 'walk')));
  });

  it('does not report a random walk as mean-reverting', () => {
    const fits = Array.from({ length: 40 }, (_, i) =>
      fitReversion([market(1500, `rw/${i}`).map(logPrice)], `${i}`, 60)
    );
    // The raw slope is biased towards reversion. The correction removes it.
    expect(mean(fits.map((f) => f.raw))).toBeGreaterThan(0.001);
    expect(Math.abs(mean(fits.map((f) => (f.raw - f.bias) / f.sd)))).toBeLessThan(0.5);
    expect(fits.filter((f) => f.speed === 0).length).toBeGreaterThanOrEqual(26);
    expect(mean(fits.map((f) => f.speed))).toBeLessThan(0.0015);
  });

  it('recovers a strong pull and ignores constant or short series', () => {
    const base = market(4000, 'ou', { rate: 0.6 }).map(logPrice);
    const pulled = Array.from(revertingPath(base, 12, generator('ou')));
    const fit = fitReversion([pulled], 'ou');
    expect(fit.speed).toBeGreaterThan(0.03);
    expect(fit.speed).toBeLessThan(0.08); // ln(2)/12 = 0.058
    expect(fitReversion([Array(400).fill(1)], 'flat').speed).toBe(0);
    expect(fitReversion([[1, 2, 3]], 'short')).toMatchObject({ speed: 0, hours: 0 });
    const trend = Array.from({ length: 1000 }, (_, i) => i * 0.01);
    expect(fitReversion([trend], 'trend').speed).toBe(0);
  });

  it('recovers update persistence and shrinks sparse states', () => {
    const books = market(20000, 'state', { rate: 0.3, repeat: 0.7 });
    const { fresh, stale } = fitState([books]);
    for (const s of [fresh, stale]) {
      expect(s.update).toBeCloseTo(0.3, 1);
      expect(Math.abs(s.repeat - 0.7)).toBeLessThan(0.03);
    }
    const none = fitState([]);
    expect(none).toEqual({ fresh: { update: 0.5, repeat: 0.5 }, stale: { update: 0.5, repeat: 0.5 } });
    // One observed repeat moves the estimate by one part in fifty.
    const three = fitState([[QUOTE, shifted(QUOTE, 0.01), shifted(QUOTE, 0.02), shifted(QUOTE, 0.03)]]);
    expect(three.fresh.repeat).toBeCloseTo((2 + 12) / (2 + 24), 12);
  });

  it('prices moves with integer pools on the constant product', () => {
    for (const move of [-3, -0.2, 1e-9, 0.7, 4]) {
      const p = shifted(QUOTE, move);
      expect(logPrice(p) - logPrice(QUOTE)).toBeCloseTo(move, 12);
      expect(logDepth(p)).toBeCloseTo(logDepth(QUOTE), 12);
    }
    expect(shifted(QUOTE, 0)).toEqual(QUOTE);
    expect(() => shifted(QUOTE, NaN)).toThrow();
    const gross = 1179921875000000000n;
    const held = purchaseMinimum(QUOTE, gross);
    const net = (gross * 994n) / 1000n;
    expect(held).toBe((((net * QUOTE.t) / (QUOTE.x + net)) * 199n) / 200n);
    for (const depth of [50, 100] as const) {
      const f = depth === 50 ? 2n : 1n;
      const raw = (((held * (QUOTE.x / f)) / (QUOTE.t / f + held)) * (10n ** 20n - SELL_RATE)) / 10n ** 20n;
      expect(saleMinimum(QUOTE, held, depth)).toBe((raw * 199n) / 200n);
      const receipt = priceCohortOrder(
        QUOTE,
        { kind: 'order', at: 0, side: 'sell', input: held, sold: 0n, fee: NETWORK, minimum: 1n },
        { depth, haircut: 50, sellRate: SELL_RATE }
      );
      expect(saleMinimum(QUOTE, held, depth)).toBe(receipt.output);
      // Unhaircut impact held / (t + held) of at most 5%.
      expect(legalSale(QUOTE, held, depth)).toBe(20n * held <= QUOTE.t / f + held);
    }
  });

  it('inverts sale prices at the exact boundary', () => {
    const held = purchaseMinimum(QUOTE, UNIT);
    for (const target of [UNIT / 2n, UNIT, (6n * UNIT) / 5n]) {
      const { top, floor } = saleBounds(QUOTE, held, 50, target);
      expect(saleMinimum(shifted(QUOTE, top), held, 50)).toBeGreaterThanOrEqual(target);
      expect(saleMinimum(shifted(QUOTE, top + 1e-9), held, 50)).toBeLessThan(target);
      expect(legalSale(shifted(QUOTE, floor), held, 50)).toBe(true);
      expect(legalSale(shifted(QUOTE, floor - 1e-9), held, 50)).toBe(false);
    }
    expect(saleBounds(QUOTE, held, 100, 10n ** 30n).top).toBe(-Infinity);
  });

  it('splits one hour into fall, stay and rise', () => {
    const books = market(503, 'next');
    const s = observe(history(books.slice(0, 502)), books[502]);
    const walk = nextMove(s, NEUTRAL, 'walk');
    expect(walk.fall + walk.stay + walk.rise).toBeCloseTo(1, 12);
    expect(walk.fall).toBeCloseTo(s.update / 2, 12);
    expect(purchaseSurvival(s, NEUTRAL, 'walk')).toBeCloseTo(1 - s.update / 2, 12);
    const quarter = nextMove(s, NEUTRAL, 'walk', 0.25);
    expect((1 - (quarter.fall + quarter.rise)) ** 4).toBeCloseTo(walk.stay, 12);
    const state = { ...NEUTRAL, state: { fresh: { update: 0.9, repeat: 0.8 }, stale: { update: 0.1, repeat: 0.8 } } };
    const up = { ...s, age: 0, last: 1 as const };
    expect(nextMove(up, state, 'state').rise).toBeCloseTo(0.72, 12);
    expect(nextMove({ ...up, last: -1 }, state, 'state').rise).toBeCloseTo(0.18, 12);
    expect(nextMove({ ...up, last: 0 }, state, 'state').rise).toBeCloseTo(0.45, 12);
    expect(nextMove({ ...up, age: 4 }, state, 'state').rise).toBeCloseTo(0.08, 12);
    const pulled = { ...NEUTRAL, reversion: { ...NEUTRAL.reversion, speed: 0.05 } };
    expect(nextMove({ ...s, level: s.z + 1 }, pulled, 'reversion').rise).toBeCloseTo(s.update, 12);
    expect(nextMove({ ...s, level: s.z - 1 }, pulled, 'reversion').rise).toBe(0);
    for (const form of FORMS) {
      expect(saleSurvival(s, NEUTRAL, form, 1 / 300)).toBeGreaterThan(saleSurvival(s, NEUTRAL, form));
      expect(purchaseSurvival(s, NEUTRAL, form)).toBeLessThanOrEqual(1);
    }
  });

  it('simulates mirrored pairs with the right spread and reflection odds', () => {
    const books = market(503, 'sim');
    const s = observe(history(books.slice(0, 502)), books[502]);
    const hours = 300,
      paths = simulate(s, NEUTRAL, 'walk', hours, 'sim', 6000);
    const at = (p: number, h: number) => paths.moves[p * (hours + 1) + h];
    for (let h = 0; h <= hours; h += 60) expect(at(0, h)).toBeCloseTo(-at(1, h), 12);
    const ends = Array.from({ length: 6000 }, (_, p) => at(p, hours));
    const variance = s.update * mean(Array.from(s.sizes, (v) => v * v)) * hours;
    expect(mean(ends.map((v) => v * v)) / variance).toBeGreaterThan(0.93);
    expect(mean(ends.map((v) => v * v)) / variance).toBeLessThan(1.07);
    // P(min <= -b) is about 2 P(end <= -b), corrected for discrete steps by 0.5826 sd.
    const b = Math.sqrt(variance),
      step = Math.sqrt(variance / (s.update * hours));
    let hits = 0;
    for (let p = 0; p < 6000; p++) {
      let low = 0;
      for (let h = 1; h <= hours; h++) low = Math.min(low, at(p, h));
      hits += Number(low <= -b);
    }
    const tail = (v: number) => 0.5 * (1 - erf(v / Math.SQRT2));
    expect(hits / 6000).toBeCloseTo(2 * tail((b + 0.5826 * step) / Math.sqrt(variance)), 1);
    expect(Math.abs(hits / 6000 - 2 * tail((b + 0.5826 * step) / b))).toBeLessThan(0.02);
    // Repeating directions widen the distribution, reversals narrow it.
    const spread = (repeat: number) => {
      const state = { fresh: { update: s.update, repeat }, stale: { update: s.update, repeat } };
      const p = simulate(s, { ...NEUTRAL, state }, 'state', hours, 'sim', 2000);
      return mean(Array.from({ length: 2000 }, (_, i) => p.moves[i * (hours + 1) + hours] ** 2));
    };
    expect(spread(0.7) / variance).toBeGreaterThan(1.8); // 0.7 / 0.3 = 2.33
    expect(spread(0.3) / variance).toBeLessThan(0.6); // 0.43
    const pulled = simulate(
      { ...s, level: s.z },
      { ...NEUTRAL, reversion: { ...NEUTRAL.reversion, speed: 0.05 } },
      'reversion',
      hours,
      'sim',
      2000
    );
    expect(mean(Array.from({ length: 2000 }, (_, i) => pulled.moves[i * (hours + 1) + hours] ** 2))).toBeLessThan(
      variance / 10
    );
  });

  it('finds the best move that is legal and still fills', () => {
    const random = generator('best');
    const hours = 12,
      count = 200;
    const moves = new Float64Array(count * (hours + 1));
    for (let p = 0; p < count; p++)
      for (let h = 1; h <= hours; h++)
        moves[p * (hours + 1) + h] = random() < 0.4 ? moves[p * (hours + 1) + h - 1] : random() - 0.5;
    for (const profile of ['hour', 'prompt'] as const) {
      const best = bestMoves({ moves, count, hours }, -0.3, profile);
      for (let p = 0; p < count; p++) {
        const row = moves.slice(p * (hours + 1), (p + 1) * (hours + 1));
        const legal: number[] = [];
        for (let s = profile === 'hour' ? 2 : 1; s < hours; s++)
          if (row[s] >= -0.3 && (profile === 'prompt' || row[s + 1] <= row[s])) legal.push(row[s]);
        expect(best[p]).toEqual(legal.length ? Math.min(...legal) : NaN);
      }
    }
  });

  it('counts passages exactly on given paths', () => {
    const held = purchaseMinimum(QUOTE, UNIT);
    const hours = 5;
    // Row 1 falls 30% after a filled purchase. Row 2 falls at once, so the purchase misses.
    const moves = Float64Array.from([0, 0, 0, -0.3, -0.3, -0.3, 0, -0.3, -0.3, -0.3, -0.3, -0.3]);
    const s = observe(history(Array.from({ length: 502 }, () => QUOTE)), QUOTE);
    const target = saleMinimum(shifted(QUOTE, -0.3), held, 50);
    const f = (goal: bigint, depth: 50 | 100 = 50) =>
      pathForecast({ quote: QUOTE, held, depth, profile: 'hour', targets: [goal], params: NEUTRAL, form: 'walk' }, s, {
        moves,
        count: 2,
        hours,
      });
    expect(f(target - 1000n).passage[0]).toEqual({ held: 3 / 4, joint: 2 / 4 });
    expect(f(target + 1000n).passage[0]).toEqual({ held: 1 / 4, joint: 1 / 4 });
    expect(f(target).quantiles.every((v) => v === target)).toBe(true);
    // Full depth has less impact, so it pays more on the same path.
    expect(f(target, 100).quantiles[2]).toBeGreaterThan(target);
  });

  it('keeps joint odds within the fill and orders targets and quantiles', () => {
    const books = market(700, 'entry', { size: 0.03 });
    const params = fitParams([history(books.slice(0, 600))], { purchase: [], sale: [], passage: [] }, 'entry');
    for (const form of FORMS) {
      const f = entryForecast(query(books, 600, form, params));
      const [near, far] = f.passage;
      expect(near.joint).toBeGreaterThan(far.joint);
      expect(near.joint).toBeLessThanOrEqual(f.fill);
      expect(near.afterFill).toBeCloseTo(near.joint / f.fill, 12);
      for (let i = 1; i < f.quantiles.length; i++) expect(f.quantiles[i]).toBeGreaterThanOrEqual(f.quantiles[i - 1]);
      const { signal: _, ...direct } = saleForecast({ ...query(books, 600, form, params), held: f.held });
      expect(direct.quantiles).toEqual(f.quantiles);
      expect(entryForecast({ ...query(books, 600, form, params), profile: 'prompt' }).fill).toBe(1);
    }
  });

  it('survives an extreme jump and reserves at the numeric limits', () => {
    const books = market(503, 'jump');
    books[501] = shifted(QUOTE, 4);
    const f = entryForecast(query(books, 502, 'walk'));
    expect(f.signal.shock).toBeGreaterThanOrEqual(-3);
    expect(f.signal.heat).toBe(4);
    expect(f.quantiles.every((v) => v >= 0n)).toBe(true);
    const max = (1n << 128n) - 1n;
    expect(logPrice({ x: 1n, t: max })).toBeCloseTo(128 * Math.LN2, 9);
    expect(() => logPrice({ x: 0n, t: 1n })).toThrow();
    expect(saleMinimum({ x: 1n, t: 1n }, 5n, 50)).toBe(0n);
  });
});

/** Abramowitz and Stegun 7.1.26, absolute error below 1.5e-7. */
function erf(v: number) {
  const t = 1 / (1 + 0.3275911 * v);
  const poly = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  return 1 - poly * Math.exp(-v * v);
}

describe('fillprice recalibration', () => {
  const draw = (starts: number, each: number, truth: (p: number, heat: number, shock: number) => number) => {
    const random = generator(`cal/${starts}/${each}`);
    return Array.from({ length: starts * each }, (_, i): Sample => {
      const p = 0.05 + 0.9 * random(),
        heat = 0.5 + random(),
        shock = 2 * random() - 1;
      return { start: Math.floor(i / each), p, heat, shock, event: random() < truth(p, heat, shock) };
    });
  };
  const logistic = (v: number) => 1 / (1 + Math.exp(-v));
  const logit = (p: number) => Math.log(p / (1 - p));

  it('is the identity without expired starts', () => {
    expect(fitCalibration([])).toBe(IDENTITY);
    expect(calibrate(0.123456, { heat: 2, shock: 1 }, IDENTITY)).toBe(0.123456);
  });

  it('stays near the identity when the walk is right and learns a real distortion', () => {
    const right = fitCalibration(draw(60, 40, (p) => p));
    expect(Math.abs(right[0])).toBeLessThan(0.3);
    expect(Math.abs(right[1] - 1)).toBeLessThan(0.25);
    const wrong = fitCalibration(draw(400, 20, (p, _, s) => logistic(0.8 + 0.5 * logit(p) - 0.6 * s)));
    expect(wrong[0]).toBeCloseTo(0.8, 0);
    expect(Math.abs(wrong[1] - 0.5)).toBeLessThan(0.15);
    expect(Math.abs(wrong[3] + 0.6)).toBeLessThan(0.2);
    expect(calibrate(0.5, { heat: 1, shock: 0 }, wrong)).toBeGreaterThan(0.6);
  });

  it('weights a start by four however many hours it holds', () => {
    const few = draw(1, 10, () => 1),
      many = Array.from({ length: 50 }, () => few).flat();
    const a = fitCalibration(few),
      b = fitCalibration(many);
    a.forEach((v, i) => expect(b[i]).toBeCloseTo(v, 8));
    // Certain events in one start cannot produce a certain forecast.
    expect(calibrate(0.5, { heat: 1, shock: 0 }, a)).toBeLessThan(0.9);
  });

  it('matches a brute-force check of the penalized optimum', () => {
    const rows = draw(5, 12, (p) => p ** 2);
    const best = fitCalibration(rows);
    const loss = (b: readonly number[]) =>
      rows.reduce((s, r) => {
        const p = calibrate(r.p, r, [b[0], b[1], b[2], b[3]]);
        return s - (4 / 12) * Math.log(r.event ? p : 1 - p);
      }, 0) +
      b[0] ** 2 / 2 +
      2 * (b[1] - 1) ** 2 +
      2 * b[2] ** 2 +
      2 * b[3] ** 2;
    const value = loss(best);
    for (let i = 0; i < 4; i++)
      for (const step of [-0.02, 0.02])
        expect(loss(best.map((v, j) => v + (i === j ? step : 0)))).toBeGreaterThan(value);
  });

  it('keeps the null of the reversion fit a martingale', () => {
    const z = market(900, 'null').map(logPrice);
    const random = generator('null');
    const ends = Array.from({ length: 400 }, () => flipSigns(z, random).at(-1)!);
    const sd = Math.sqrt(mean(ends.map((v) => v * v)));
    expect(Math.abs(mean(ends) - z[0])).toBeLessThan((3 * sd) / 20 + 1e-9);
  });
});
