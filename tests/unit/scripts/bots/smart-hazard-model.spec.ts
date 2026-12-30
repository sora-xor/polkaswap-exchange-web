// @vitest-environment node
/** The forecaster may use only matured labels and reserves observed before the quote. */
import { expect, it, vi } from 'vitest';
import { NETWORK } from '../../../../scripts/bots/smart-dual-margin-model';
import {
  cautiousMean,
  chainRates,
  classRates,
  formForecast,
  HazardModel,
  hazardForecast,
  pooledLots,
  purchaseState,
  STRESS,
  stressedChange,
  trainingHorizon,
  wholeParts,
  type Form,
  type HazardBid,
} from '../../../../scripts/bots/smart-hazard-model';
import { CLASSES, GRID, SHIPPED, type Books } from '../../../../scripts/bots/smart-hazard-paths';
import { HOUR, units } from '../../../../scripts/bots/smart-validation-replay';

// The recorded panels load slowly on a busy machine.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const start = 1_700_000_000_000 - (1_700_000_000_000 % HOUR);
const panel = (n: number, seed: number, from = start): Books => {
  let s = seed,
    dai = 6000;
  const ts = Array.from({ length: n }, () => {
    s = (s * 48271) % 2147483647;
    if (s % 3 === 0) dai = Math.min(9000, Math.max(3500, dai + ((s % 21) - 10) * 60));
    return units(String(dai / 10));
  });
  return { start: from, xs: ts.map(() => units('100')), ts };
};
const cut = (b: Books, n: number): Books => ({ start: b.start, xs: b.xs.slice(0, n), ts: b.ts.slice(0, n) });
const bid = (b: Books, hour: number, left = 60): HazardBid => ({
  at: b.start + hour * HOUR + 450_000,
  pool: { x: b.xs[hour], t: b.ts[hour] },
  gross: units('1'),
  timeLeftMs: left * HOUR - 450_000,
  available: units('2'),
});
const FORMS: Form[] = ['state', 'markov', 'frailty', 'pooled', 'independent'];

it('never gives training lots more time than the bid has', () => {
  expect([5, 6, 11, 12, 23, 24, 47, 48, 335].map(trainingHorizon)).toEqual([5, 5, 5, 12, 12, 24, 24, 48, 312]);
  expect(() => trainingHorizon(4)).toThrow();
  expect(() => trainingHorizon(336)).toThrow();
});

it('reads the purchase state from a full week of quotes', () => {
  const week = Array.from({ length: 168 }, (_, i) => BigInt(100 + i));
  expect(purchaseState(week)).toEqual({ low: false, range: 2.67 });
  expect(purchaseState([...week.slice(0, 167), 1n]).low).toBe(true);
  expect(purchaseState(Array(168).fill(5n))).toEqual({ low: false, range: 1 });
  expect(() => purchaseState(week.slice(1))).toThrow();
});

it('smooths class frequencies toward their prior', () => {
  expect(classRates([10, 0, 0, 0, 0])).toEqual([10.5 / 12.5, 0.5 / 12.5, 0.5 / 12.5, 0.5 / 12.5, 0.5 / 12.5]);
  const prior = [24, 12, 6, 3, 3];
  expect(classRates([0, 0, 0, 0, 0], prior)).toEqual(prior.map((v) => v / 48));
});

it('combines offer hazards and misses into the same totals as a direct enumeration', () => {
  // An offer arrives in hour 0, 1 or 2. After a miss the next one needs exactly two hours.
  const first = [0.2, 0.3, 0.1],
    later = [0, 0, 0.5];
  const law = { kind: 'markov', first: 0.4, later: 0.7 } as const;
  const rates = chainRates(0.1, first, later, law);
  const none = 0.9 * 0.6 * 0.6;
  // Only an offer in hour 0 leaves time for another try.
  const one = 0.9 * 0.2 * 0.4 * 0.5 * 0.3;
  expect(rates[0]).toBe(0.1);
  expect(rates[1]).toBeCloseTo(none, 12);
  expect(rates[2]).toBeCloseTo(one, 12);
  expect(rates[3]).toBe(0);
  expect(rates.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
  // Every order meets a certain miss, so nothing closes.
  expect(chainRates(0, [1, 0, 0], [0, 1, 0], { kind: 'markov', first: 1, later: 1 })[4]).toBeCloseTo(1, 12);
});

it('splits a probability vector into exact billionths', () => {
  const parts = wholeParts([1 / 3, 1 / 3, 1 / 3]);
  expect(parts).toEqual([333_333_334n, 333_333_333n, 333_333_333n]);
  expect(wholeParts([1, 0])).toEqual([1_000_000_000n, 0n]);
});

it('charges one more fee to every filled lot and drops the best day', () => {
  const lot = (net: bigint, state: 'closed' | 'missed') => ({ stressed: stressedChange([{ p: 1, net, state }]) });
  expect(lot(5n + NETWORK, 'closed').stressed).toBe(5_000_000_000n);
  expect(lot(-NETWORK, 'missed').stressed).toBe(-NETWORK * 1_000_000_000n);
  const lots = [...Array(24).fill(lot(NETWORK + 100n, 'closed')), ...Array(24).fill(lot(NETWORK - 3n, 'closed'))];
  expect(cautiousMean(lots)).toBe(-3n);
  // The best consecutive day is found anywhere, not only at the start.
  expect(cautiousMean([...lots.slice(24), ...lots.slice(0, 24)])).toBe(-3n);
  expect(() => cautiousMean(lots.slice(0, 24))).toThrow();
});

it('uses only labels that matured before the decision', () => {
  const books = panel(700, 5);
  const hour = 500;
  const lots = new HazardModel([books]).matured(bid(books, hour));
  // A 48-hour session starting at hour 451 ends at hour 499, the last book before the quote.
  expect(lots.map((l) => l.at)).toEqual(Array.from({ length: 452 }, (_, i) => i));
  expect(lots.at(-1)!.at + lots.at(-1)!.last).toBe(hour - 1);
});

it('gives the same forecast with and without later books in the model', () => {
  const books = panel(700, 5),
    earlier = panel(400, 9, start - 1000 * HOUR);
  const full = new HazardModel([earlier, books]);
  for (const hour of [300, 517])
    for (const form of FORMS) {
      const q = bid(books, hour);
      const known = hazardForecast([earlier, cut(books, hour)], q, form);
      expect(known.ready).toBe(true);
      expect(full.forecast(q, form)).toEqual(known);
    }
  const changed = { ...books, ts: books.ts.map((t, i) => (i > 300 ? units('777') : t)) };
  expect(new HazardModel([earlier, changed]).forecast(bid(books, 300))).toEqual(full.forecast(bid(books, 300)));
  expect(() => hazardForecast([cut(books, 301)], bid(books, 300))).toThrow('Unmatured');
  expect(() => hazardForecast([cut(books, 299)], bid(books, 300))).toThrow();
  expect(() => new HazardModel([books, books])).toThrow('Overlapping');
});

it('returns coherent probabilities and an ordered pair of integer results', () => {
  const books = panel(700, 5);
  const model = new HazardModel([books]);
  for (const assume of [STRESS, { ...STRESS, delay: GRID.ten }, { ...STRESS, delay: SHIPPED.limit }]) {
    const all = model.forecasts(bid(books, 600), FORMS, assume);
    if (!all.ready) throw new Error(all.reason);
    for (const f of all.forms) {
      const rates = CLASSES.map((c) => f.rates[c]);
      expect(rates.every((p) => p > 0 && p < 1)).toBe(true);
      expect(rates.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
      expect(typeof f.expected).toBe('bigint');
      expect(f.pessimistic <= f.expected).toBe(true);
      expect(model.forecast(bid(books, 600), f.form, assume)).toEqual({ ready: true, reason: 'forecast', ...f });
    }
  }
});

it('refuses to forecast without time, budget or history', () => {
  const books = panel(700, 5);
  const model = new HazardModel([books]);
  expect(model.forecast({ ...bid(books, 600), timeLeftMs: 4 * HOUR })).toEqual({ ready: false, reason: 'expiry' });
  expect(model.forecast({ ...bid(books, 600), available: 2n * NETWORK - 1n })).toEqual({
    ready: false,
    reason: 'budget',
  });
  expect(model.forecast({ ...bid(books, 600), available: 0n })).toEqual({ ready: false, reason: 'budget' });
  expect(model.forecast(bid(books, 180, 170))).toEqual({ ready: false, reason: 'history' });
});

it('shrinks a cell toward the pooled rates and reprices its own classes', () => {
  const books = panel(700, 5);
  const lots = new HazardModel([books]).matured(bid(books, 600));
  const totals = pooledLots(lots);
  expect(totals.counts.reduce((a, b) => a + b, 0)).toBeCloseTo(lots.length, 6);
  const state = formForecast(totals, { low: true, range: 9 }, 'state');
  const own = lots.filter((l) => l.low && l.range! > 1);
  expect(state.cell).toBeGreaterThan(0);
  expect(state.cell).toBeLessThan(own.length + 1);
  // An empty cell falls back to the pooled forecast.
  const none = formForecast(
    { ...totals, lots: lots.map(({ low: _, range: __, ...l }) => l) },
    { low: true, range: 9 },
    'state'
  );
  expect(none.cell).toBe(0);
  const pooled = formForecast(totals, { low: true, range: 9 }, 'pooled');
  for (const c of CLASSES) expect(none.rates[c]).toBeCloseTo(pooled.rates[c], 12);
});

it('answers the same from a reused model as from a fresh one, whatever part of the delay differs', () => {
  const books = panel(700, 5);
  const query = bid(books, 600);
  const base = SHIPPED.mixed;
  const delays = [
    base,
    // Only the chance of a free expiry differs. The cache once ignored it.
    { ...base, expires: 0.5 },
    { ...base, expires: 0 },
    { ...base, next: 0.5 },
    { ...base, late: 0.02 },
    { ...base, delayMs: 3_000_000 },
  ];
  const ask = (model: HazardModel, delay: (typeof delays)[number]) =>
    model.forecasts(query, FORMS, { ...STRESS, delay });
  const reused = new HazardModel([books]);
  for (const delay of [...delays, ...delays.toReversed()])
    expect(ask(reused, delay)).toEqual(ask(new HazardModel([books]), delay));
  // The comparison is only meaningful if expiry changes the answer.
  expect(ask(reused, delays[1])).not.toEqual(ask(reused, delays[0]));
});
