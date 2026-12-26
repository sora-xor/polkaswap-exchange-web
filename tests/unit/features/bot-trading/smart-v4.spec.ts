// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import { quantImpactCeilingFrom } from '@/features/bot-trading/quant-deploy';
import { replayQuantCandidate, type QuantExecutionScenario } from '@/features/bot-trading/quant-loop';
import { defaultStudioState, STUDIO_SMART_RECIPE, studioCandidate } from '@/features/bot-trading/quant-studio';
import {
  minimumExitOutput,
  orbitReducedOpening,
  quoteReference,
  quoteTermKeys,
  saleImpactLimit,
  stagedSaleFees,
  stagedSaleInput,
  stagedSaleMinimum,
  superSmartOrder,
  usesStagedExits,
} from '@/features/bot-trading/quote-target';
import { comparisonPanels, reviewLimit } from '../../../../scripts/bots/super-smart-compare';
import forward from '../../../fixtures/bot-trading/xorDaiSmartForward20261216.json';

vi.unmock('@/lib/substrate/sdk/assets/consts');

const X = 10n ** 18n;
const maximum = 3n * X;
const hour = 3600000;
const market = comparisonPanels('smart-depth').latest;
const last = market.timestamps.length;
const candidate = { ...studioCandidate(defaultStudioState(STUDIO_SMART_RECIPE)), quotePolicy: 'smart-v4' } as const;
const rates = { ...forward.fees, slippagePercent: '0.5' };
const fee = BigInt(rates.networkFeeCodec);
const units = (n: string) => BigInt(toCodec(n, 18));

/** Retain the preceding review's buy limit in every stress scenario. */
function replay(scenario: QuantExecutionScenario = {}, quotePolicy: 'smart-v3' | 'smart-v4' = 'smart-v4') {
  const strategy = { ...candidate, quotePolicy };
  const prior = replayQuantCandidate(market, strategy, last - 671, last - 335, rates);
  const limit = reviewLimit(market, last - 336, prior.maxImpactPercent, maximum);
  expect(limit).toBe(4n);
  return replayQuantCandidate(market, strategy, last - 336, last, rates, undefined, {
    impactLimit: limit!,
    conservativeMarks: true,
    ...scenario,
  });
}

describe('Smart depth and proceeds', () => {
  it('retains the v4 policy with an independent 5% exit limit and its own review terms', () => {
    expect(quoteTermKeys(candidate.quotePolicy).slice(0, 3)).toEqual([
      'bots.studio.smartDepthTarget',
      'bots.studio.orbitTarget',
      'bots.studio.smartRisk',
    ]);
    expect(quoteTermKeys('smart-v3')).not.toContain('bots.studio.smartDepthTarget');
    expect(quantImpactCeilingFrom(['9'], undefined, 'smart-v4')).toBe('5');
    expect(saleImpactLimit('smart-v4', 400n)).toBe(500n);
    expect(usesStagedExits('smart-v2')).toBe(false);
  });

  it('inverts the rounded-up full impact conservatively and limits the number of partial orders', () => {
    const piece = (bps: bigint, parts = 0, held = 3000n) => stagedSaleInput('smart-v4', held, bps, parts);
    expect(piece(500n)).toBe(0n);
    expect(piece(501n)).toBe(2000n);
    expect(piece(1000n)).toBe(1421n);
    expect(piece(900n, 1)).toBe(1500n);
    expect(piece(1000n, 1)).toBe(0n);
    expect(piece(600n, 2)).toBe(0n);
    expect(piece(600n, 0, 2n)).toBe(0n);
    expect(piece(1363n)).toBe(1000n);
    expect(piece(1364n)).toBe(0n);
    expect(piece(1500n)).toBe(0n);
    expect(stagedSaleInput('smart-v3', 3000n, 1000n, 0)).toBe(1500n);
    expect(stagedSaleInput('smart-v2', 3000n, 1000n, 0)).toBe(0n);
    for (let i = 501n; i < 1500n; i++) {
      const amount = piece(i, 0, 100000000000000000003n);
      expect(19n * amount * i).toBeLessThanOrEqual(100000000000000000003n * (10000n - i));
    }
  });

  it('reserves a fee for every remaining order and rounds the cumulative target up to the next base unit', () => {
    expect(stagedSaleFees('smart-v4', 101n, 49n)).toBe(3n);
    expect(stagedSaleFees('smart-v4', 101n, 50n)).toBe(2n);
    expect(stagedSaleFees('smart-v4', 101n, 101n)).toBe(1n);
    expect(stagedSaleFees('smart-v3', 101n, 50n)).toBe(2n);
    for (const amount of [0n, 102n])
      expect(() => stagedSaleFees('smart-v4', 101n, amount)).toThrow('bots.errors.amount');
    expect(stagedSaleMinimum(101n, 7n, 3n, 7n, 0n)).toBe(44n);
    expect(stagedSaleMinimum(101n, 4n, 2n, 7n, 50n)).toBe(23n);
    expect(stagedSaleMinimum(101n, 2n, 2n, 7n, 73n)).toBe(28n);
    expect(stagedSaleMinimum(101n, 2n, 2n, 7n, 105n)).toBe(0n);
    expect(() => stagedSaleMinimum(101n, 7n, 2n, 7n, 1n)).toThrow('bots.errors.amount');
    expect(() => stagedSaleMinimum(101n, 2n, 3n, 7n, 73n)).toThrow('bots.errors.amount');
  });

  it('permits a 90% opening only with headroom in the existing risk and fee budgets', () => {
    const ref = quoteReference(Array<bigint>(168).fill(20n * X * X), candidate.rules, 'smart-v4', true);
    ref.budget = { cash: 10n * X, peak: 10n * X, limitBps: 500n, impactBps: 521n, costBps: 221n };
    ref.regime = { trendBps: 200n, delayBps: 50n, tailBps: 1001n };
    const order = (18n * X) / 10n;
    expect(orbitReducedOpening(order, 2n * X, 'smart-v4')).toBe(true);
    expect(orbitReducedOpening(order, 2n * X, 'smart-v3')).toBe(false);
    expect(superSmartOrder(maximum, ref, undefined, 2n * fee)).toBe(order);
    expect(superSmartOrder(maximum, ref, undefined, X / 4n + 1n)).not.toBe(order);
    ref.budget.peak = 11n * X;
    expect(superSmartOrder(maximum, ref, undefined, 2n * fee)).toBe(0n);
  });

  it('requires a net 1% for early exits near day four with less than three quarters of the repeat banked', () => {
    const floor = (gain: bigint, age = 6) =>
      minimumExitOutput(maximum, fee, fee, 'smart-v4', 110 * hour, age * hour, false, gain, false, maximum);
    const threshold = maximum + fee * 2n + maximum / 100n;
    expect(floor(2n * X)).toBe(threshold);
    expect(floor((3n * maximum) / 4n - 1n)).toBe(threshold);
    expect(floor((3n * maximum) / 4n)).toBeGreaterThan(threshold);
    expect(floor(2n * X, 7)).toBeGreaterThan(threshold);
    const smaller = maximum - 1n;
    const reduced = minimumExitOutput(
      smaller,
      fee,
      fee,
      'smart-v4',
      110 * hour,
      1 * hour,
      false,
      2n * X,
      false,
      maximum
    );
    expect(reduced).toBeGreaterThan(threshold);
  });

  it('changes only realized output under improved fills and rejects invalid slippage assumptions', () => {
    const base = replay();
    expect(base).toEqual(replay({ fillSlippageBps: 50n }));
    expect(base).toMatchObject({ trades: 14, drawdownPercent: '3.56' });
    expect(base.equity.at(-1)?.value).toBe('12.049518130389865405');
    const better = replay({ fillSlippageBps: 0n });
    expect(better.fills[0].timestamp).toBe(base.fills[0].timestamp);
    expect((units(better.fills[0].output) * 995n) / 1000n).toBe(units(base.fills[0].output));
    expect(better).toMatchObject({ trades: 14, drawdownPercent: '3.46' });
    expect(better.equity.at(-1)?.value).toBe('12.280639035812659514');
    expect(replay({ fillSlippageBps: 0n }, 'smart-v3').trades).toBe(12);
    for (const fillSlippageBps of [-1n, 51n, 1 as unknown as bigint])
      expect(() => replay({ fillSlippageBps })).toThrow('bots.errors.policy');
  });

  it('sells once per completed hour, depletes depth and charges all four fees to one opening', () => {
    const shock = { exitDepthPercent: 20n };
    expect(replay(shock, 'smart-v3')).toMatchObject({
      trades: 2,
      drawdownPercent: '24.01',
      xorBalance: '8.566564813404260595',
    });
    const result = replay(shock);
    expect(result).toMatchObject({ trades: 4, drawdownPercent: '14.23', maxImpactPercent: '5.00' });
    expect(result.xorBalance).toBeUndefined();
    const [buy, ...sales] = result.fills;
    expect(sales.map((f) => f.partial)).toEqual([true, true, undefined]);
    expect(sales.map((f) => f.timestamp - sales[0].timestamp)).toEqual([0, hour, 2 * hour]);
    expect(sales.reduce((n, f) => n + units(f.input), 0n)).toBe(units(buy.output));
    expect(sales.reduce((n, f) => n + units(f.output), 0n) - units(buy.input) - 4n * fee).toBe(417132483661232859n);
    expect(sales.map((f) => f.roundTripNetXor)).toEqual([undefined, undefined, '0.417132483661232859']);
    expect(replay({ ...shock, lagHours: 2 }).fills.at(-1)?.roundTripNetXor).toBe('0.288915792568078795');
    expect(replay({ exitDepthPercent: 25n })).toMatchObject({ trades: 3, drawdownPercent: '11.55' });
  });

  it('keeps the residual position and cash separate if the last quote cannot clear', () => {
    const r = replay({ exitDepthPercent: 15n });
    expect(r).toMatchObject({ trades: 3, drawdownPercent: '24.01', xorBalance: '9.235199288717041162' });
    expect(r.fills.at(-1)?.partial).toBe(true);
    expect(r.fills.some((f) => f.roundTripNetXor !== undefined)).toBe(false);
  });
});
