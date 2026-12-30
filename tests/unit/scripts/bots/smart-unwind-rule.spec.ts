// @vitest-environment node
/** Economic and time boundaries on artificial reserve paths. */
import { expect, it } from 'vitest';
import { probeBid } from '../../../../scripts/bots/smart-bid-rule';
import { bidRisk } from '../../../../scripts/bots/smart-latency-rule';
import { recheckEntry } from '../../../../scripts/bots/smart-recheck-rule';
import type { RecoveryTerms } from '../../../../scripts/bots/smart-recovery-model';
import { splitBook, unwindForecast } from '../../../../scripts/bots/smart-unwind-model';
import { partialPlan, screenAction, screenOpening } from '../../../../scripts/bots/smart-unwind-rule';

const HOUR = 3_600_000;
const at = 1000 * HOUR;
const terms: RecoveryTerms = {
  x: 100000n,
  t: 100000n,
  opening: true,
  maximum: 3000n,
  ceiling: 1500n,
  lotCap: 2000n,
  available: 2000n,
  limitBps: 400n,
  gain: 0n,
  remainingMs: 336 * HOUR,
  costs: { buyFee: 100n, sellFee: 100n, buyRate: 0n, sellRate: 0n, slip: 5n * 10n ** 17n },
};
const flat = Array<bigint>(503).fill(terms.t);
const high = flat.map((v) => 2n * v);
const waves = flat.map((v, i) => (i % 48 < 24 ? v : v * 2n));
const clock = bidRisk(at);
const proposal = probeBid(
  {
    at,
    close: at,
    q: 1000n,
    held: 985n,
    cap: 1500n,
    target: 990n,
    floor: 980n,
    ordinary: true,
    costs: terms.costs,
    delayBps: 0n,
    limitBps: 500n,
  },
  flat,
  flat,
  clock
)!;
const watch = recheckEntry('recheck', undefined, proposal, waves, flat, terms, clock).opening;
const signed = { ...watch, admitted: true, timing: { ...watch.timing, action: 'confirmed' as const } };
const forecast = (xs: bigint[], opts: Partial<RecoveryTerms> = {}) =>
  unwindForecast(1000n, 985n, xs, flat, { ...terms, ...opts });
const sale = {
  held: 1000n,
  x: 200000n,
  t: 100000n,
  sellRate: 0n,
  cost: 1100n,
  buyFee: 100n,
  fee: 100n,
  available: 200n,
  remainingMs: 24 * HOUR,
  lagMs: HOUR,
  originalMinimum: 600n,
};

it('retains every stranded debit including a forced failed fee in all eligible windows', () => {
  const estimates = forecast(flat);
  for (const result of [estimates.full, estimates.half]) {
    expect(result.ordinary).toEqual({
      paths: 167,
      sold: 0,
      episodes: 0,
      cash: '-183700',
      trimmed: '-183700',
      failures: 0,
    });
    expect(result.retry).toEqual({
      paths: 167,
      sold: 0,
      episodes: 0,
      cash: '-200400',
      trimmed: '-200400',
      failures: 167,
    });
    expect(result.recent || result.recentRetry).toBe(false);
  }
});
it('does not multiply one continuous rally into independent positive evidence', () => {
  const e = forecast(high);
  for (const result of [e.full, e.half]) {
    expect(result.ordinary).toMatchObject({ sold: 167, episodes: 1, trimmed: '0' });
    expect(result.retry).toMatchObject({ sold: 167, episodes: 1, trimmed: '0', failures: 167 });
    expect(result.recent && result.recentRetry).toBe(true);
  }
  expect(BigInt(e.half.ordinary.cash)).toBeLessThan(BigInt(e.full.ordinary.cash));
  expect(screenAction(signed, e)).toBe('veto');
});
it('excludes the last close, uses the actual remaining grant and pays for retries only when affordable', () => {
  expect(forecast(waves)).toEqual(forecast([...waves.slice(0, 502), 1n]));
  const last = forecast(high, { available: 200n, remainingMs: 25 * HOUR });
  expect(last.full.ordinary).toMatchObject({ paths: 478, sold: 478 });
  expect(last.full.retry).toMatchObject({ paths: 478, sold: 0, failures: 478 });
  expect(last.full.recent).toBe(true);
  expect(last.full.recentRetry).toBe(false);
  for (const change of [
    { available: 199n },
    { ceiling: 999n },
    { lotCap: 984n },
    { opening: false },
    { remainingMs: 24 * HOUR },
  ])
    expect(() => forecast(waves, change)).toThrow();
});
it('tests the latest week separately from an older recovery', () => {
  const prior = high.map((x, i) => (i < 334 ? x : flat[i]));
  const e = forecast(prior);
  expect(e.full.recent).toBe(false);
  expect(e.full.ordinary.sold).toBeGreaterThan(0);
  expect(screenAction(signed, e)).toBe('veto');
});
it('charges stale sale orders and requires a new profitable pair', () => {
  const before = flat.slice();
  before[2] = 200000n;
  before[3] = 100000n;
  before[4] = before[5] = before[6] = 200000n;
  const base = forecast(before);
  const fewer = forecast(before, { available: 200n });
  expect(base.full.ordinary.failures).toBeGreaterThan(0);
  expect(base.full.ordinary.sold).toBeGreaterThan(fewer.full.ordinary.sold);
});
it('advances only an initial quiet watch with repeatable prior exits after failure', () => {
  expect(watch.timing.action).toBe('watch');
  const e = forecast(waves);
  expect(screenOpening(watch, waves, flat, terms)).toMatchObject({ admitted: true, unwind: { decision: 'advance' } });
  for (const override of [{ from: at - HOUR }, { state: 'shock' as const }])
    expect(screenAction({ ...watch, timing: { ...watch.timing, ...override } }, e)).toBe('observe');
  expect(screenAction({ ...watch, earlier: '986' }, e)).toBe('observe');
  expect(screenAction({ ...watch, minimum: '984' }, e)).toBe('observe');
  for (const half of [
    { ...e.half, recentRetry: false },
    { ...e.half, retry: { ...e.half.retry, trimmed: '0' } },
  ])
    expect(screenAction(watch, { ...e, half })).toBe('observe');
  const pass = { ...watch, timing: { ...watch.timing, action: 'pass' as const } };
  expect(screenOpening(pass, waves, flat, terms)).toBe(pass);
});
it('leaves the reviewed price intact, withholds unsupported extensions and respects evidence at both depths', () => {
  expect(screenOpening(signed, waves, flat, terms)).toMatchObject({
    minimum: '985',
    input: '1000',
    admitted: true,
    unwind: { decision: 'retain' },
  });
  const weak = forecast(flat),
    good = forecast(waves);
  for (const key of ['fast', 'incumbent'] as const) {
    const standard = { ...signed, timing: { ...signed.timing, [key]: true } };
    expect(screenAction(standard, weak)).toBe('veto');
    expect(screenAction(standard, { ...weak, full: good.full })).toBe('retain');
  }
  expect(screenAction(signed, { ...weak, full: good.full })).toBe('veto');
  expect(screenAction(signed, { ...weak, half: good.half })).toBe('veto');
});
it('depletes exactly once and rounds pool fee before haircut on odd lots', () => {
  const held = 1001n,
    x = 200000n,
    t = 100000n,
    rate = 6n * 10n ** 17n;
  const p = splitBook(held, x, t, rate);
  expect([p.first, p.last]).toEqual([550n, 451n]);
  const credit = (gross: bigint) => (((gross * 994n) / 1000n) * 995n) / 1000n;
  expect(p.firstOut).toBe(credit((x * 550n) / (t + 550n)));
  expect(p.lastOut).toBe(credit((((x * t) / (t + 550n)) * 451n) / (t + 1001n)));
  expect(p.lastOut).toBeLessThan(credit((x * 451n) / (t + 451n)));
  expect(p.firstOut + p.lastOut).toBeLessThanOrEqual(credit((x * held) / (t + held)));
  for (const args of [
    [2n, x, t, rate],
    [held, 0n, t, rate],
    [held, x, t, 10n ** 20n],
  ] as const)
    expect(() => splitBook(args[0], args[1], args[2], args[3])).toThrow();
});
it('requires two fees, more than six hours, legal whole impact and observed slow inclusion', () => {
  const check = (change: Partial<typeof sale>) => partialPlan({ ...sale, ...change }).reason;
  expect(check({ lagMs: 300000 })).toBe('fast');
  expect(check({ remainingMs: 6 * HOUR })).toBe('expiry');
  expect(check({ available: 199n })).toBe('budget');
  expect(check({ t: 18999n })).toBe('impact');
  expect(check({ t: 19000n })).toBe('split');
  expect(check({ t: 19001n })).toBe('split');
  expect(check({ lagMs: 300001, remainingMs: 6 * HOUR + 1 })).toBe('split');
  for (const change of [{ fee: 0n }, { cost: 100n }, { lagMs: HOUR + 1 }, { available: 99n }])
    expect(() => check(change)).toThrow();
});
it('rejects one base unit short of either the first minimum or net profitability', () => {
  const p = splitBook(sale.held, sale.x, sale.t, sale.sellRate);
  const check = (change: Partial<typeof sale>) => partialPlan({ ...sale, ...change });
  expect(check({})).toMatchObject({ reason: 'split', minimum: '705', input: '550' });
  expect(check({ originalMinimum: p.firstOut })).toMatchObject({ reason: 'split', minimum: String(p.firstOut) });
  expect(check({ originalMinimum: p.firstOut + 1n }).reason).toBe('insufficient');
  const cost = p.firstOut + p.lastOut - 2n * sale.fee;
  expect(check({ cost })).toMatchObject({ reason: 'insufficient', surplus: '0' });
  expect(check({ cost: cost - 1n })).toMatchObject({ reason: 'split', surplus: '1' });
});
