// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { fromCodec, toCodec } from '@/features/bot-trading/amounts';
import {
  fitsGuardedBudget,
  guardedFeesFit,
  guardedOrder,
  guardedRegime,
  guardedRoute,
  impactBps,
  reducedPrincipal,
  type GuardedBudget,
} from '@/features/bot-trading/guarded-order';
import { replayQuantCandidate, prefixSums, type QuantExecutionScenario } from '@/features/bot-trading/quant-loop';
import { studioCandidate, defaultStudioState } from '@/features/bot-trading/quant-studio';
import {
  quoteReference,
  smartEntryQuote,
  superSmartExpandedOrder,
  superSmartOrder,
  usesPulseRules,
} from '@/features/bot-trading/quote-target';
import { capturedMarket } from './quant-hourly-market';
import fees from '../../../fixtures/bot-trading/mainnetFees20260914.json';

vi.unmock('@/lib/substrate/sdk/assets/consts');

const UNIT = 10n ** 18n;
const budget: GuardedBudget = { cash: 10n * UNIT, peak: 10n * UNIT, impactBps: 300n, limitBps: 500n, costBps: 220n };
const calm = { delayBps: 0n, tailBps: 0n, trendBps: 0n };
const cost = UNIT / 5n;
const candidate = {
  ...studioCandidate(defaultStudioState('super-smart-flex')),
  quotePolicy: 'super-smart-guarded' as const,
};
const costs = { networkFeeXor: fees.networkFeeXor, swapFeePercent: '0.6', slippagePercent: '0.5' };

describe('Super Smart guarded sizing', () => {
  it('keeps fractional impacts, adverse two-hour tails and jump reversals conservative', () => {
    expect(impactBps(1n, 10001n)).toBe(1n);
    expect(impactBps(3n, 4n)).toBe(7500n);
    expect(() => impactBps(1n, 0n)).toThrow('bots.errors.quote');
    const flat = Array<bigint>(50).fill(100n);
    expect(guardedRegime(flat)).toEqual(calm);
    expect(guardedRegime([...flat.slice(1), 90n])).toEqual({ delayBps: 21n, tailBps: 200n, trendBps: -1000n });
    expect(guardedRegime([...flat.slice(1), 120n])).toEqual({ delayBps: 1667n, tailBps: 0n, trendBps: 2000n });
    expect(() => guardedRegime(flat.slice(1))).toThrow('bots.errors.history');
    expect(() => guardedRegime([...flat.slice(1), 0n])).toThrow('bots.errors.history');
  });

  it('uses only observed trend, price tail and size-matched liquidity to route the bid', () => {
    expect(guardedRoute(calm, 300n)).toBe('range');
    const rebound = { ...calm, trendBps: 1n, tailBps: 500n };
    expect(guardedRoute(rebound, 500n)).toBe('rebound');
    expect(guardedRoute(rebound, 501n)).toBe('defensive');
    expect(guardedRoute({ ...rebound, tailBps: 1500n }, 300n)).toBe('defensive');
    expect(guardedRoute({ ...calm, trendBps: -1000n }, 100n)).toBe('defensive');
    expect(guardedRoute({ ...calm, trendBps: -1n, tailBps: 1000n }, 100n)).toBe('defensive');
    expect(usesPulseRules('super-smart-guarded')).toBe(true);
    expect(usesPulseRules('super-smart-edge')).toBe(false);
  });

  it('requires the second sustained daily high in a stressed quiet decline', () => {
    const prices = Array.from({ length: 168 }, (_, i) => (i < 144 ? 120n : 100n) * UNIT * UNIT);
    const ref = quoteReference(prices, candidate.rules, 'super-smart-guarded', true);
    expect(superSmartOrder(3n * UNIT, ref, undefined, cost)).toBe(0n);
    const quote = () =>
      smartEntryQuote(ref, 150 * 3600000, 18, 2n * UNIT, cost / 2n, cost / 2n, undefined, undefined, 3n * UNIT);
    expect(quote).toThrow('bots.errors.quote');
    ref.budget = budget;
    ref.smart!.support!.sustained.second = 100n * UNIT * UNIT;
    expect(quote().minimum * 100n).toBeGreaterThanOrEqual(2n * UNIT + cost);
    expect(superSmartExpandedOrder(3n * UNIT, UNIT, 'super-smart-guarded', cost)).toBe(2n * UNIT + (2n * UNIT) / 3n);
  });

  it('steps down with depth or a shrinking risk budget, and refuses uneconomic or missing quotes', () => {
    const size = (change: Partial<GuardedBudget>, fees = cost) =>
      guardedOrder(2n * UNIT, 2n * UNIT, 3n * UNIT, fees, { ...budget, ...change }, calm);
    expect(size({})).toBe(2n * UNIT);
    expect(size({ impactBps: 600n })).toBe((3n * UNIT) / 2n);
    expect(size({ impactBps: 800n }, cost / 2n)).toBe(UNIT);
    expect(size({ impactBps: 800n })).toBe(0n);
    expect(size({ impactBps: 0n })).toBe(0n);
    expect(size({ impactBps: 10000n })).toBe(0n);
    expect(size({ cash: (97n * UNIT) / 10n })).toBe(2n * UNIT);
    expect(size({ cash: (97n * UNIT) / 10n - 1n })).toBe((3n * UNIT) / 2n);
    expect(size({ cash: (92n * UNIT) / 10n })).toBe(0n);
    expect(size({ peak: 9n * UNIT })).toBe(0n);
    expect(guardedOrder(2n * UNIT, 2n * UNIT, 3n * UNIT, cost, budget, { ...calm, delayBps: 3000n })).toBe(
      (3n * UNIT) / 2n
    );
    expect(reducedPrincipal(UNIT, 2n * UNIT)).toBe(true);
    expect(reducedPrincipal(UNIT + 1n, 2n * UNIT)).toBe(false);
  });

  it('retains the same fee limits for a fresh offer on every principal', () => {
    expect(guardedFeesFit(UNIT, UNIT, UNIT / 4n)).toBe(true);
    expect(guardedFeesFit(UNIT, UNIT, UNIT / 4n + 1n)).toBe(false);
    expect(guardedFeesFit(UNIT, 2n * UNIT, (15n * UNIT) / 100n)).toBe(true);
    expect(guardedFeesFit(UNIT, 2n * UNIT, (15n * UNIT) / 100n + 1n)).toBe(false);
  });

  it('charges both fixed fees and three impact allowances, and enforces the critical SDK threshold', () => {
    const wide = { ...budget, limitBps: 2000n };
    expect(fitsGuardedBudget(UNIT, cost, wide, calm, 1499n)).toBe(true);
    expect(fitsGuardedBudget(UNIT, cost, wide, calm, 1500n)).toBe(false);
    const proceeds = (2n * UNIT * 9780n * 9700n * 8120n * 9400n) / 10000n ** 4n;
    const maxFee = (8n * UNIT) / 10n - (2n * UNIT - proceeds);
    expect(fitsGuardedBudget(2n * UNIT, maxFee, wide, { ...calm, delayBps: 1880n }, 300n)).toBe(true);
    expect(fitsGuardedBudget(2n * UNIT, maxFee + 1n, wide, { ...calm, delayBps: 1880n }, 300n)).toBe(false);
  });
});

describe('Guarded reserve accounting and delayed execution', () => {
  const market = capturedMarket('pulse');
  const end = market.timestamps.length,
    from = end - 336,
    prefix = prefixSums(market);
  const run = (scenario?: QuantExecutionScenario) =>
    replayQuantCandidate(market, candidate, from, end, costs, prefix, scenario);
  it('uses a current full-lot mark and gives a blocked exit zero credit while retaining the inventory', () => {
    const replay = run();
    expect(replay.trades).toBe(12);
    expect(replay.xorBalance).toBeUndefined();
    const first = replay.fills[0];
    const held = BigInt(toCodec(first.output, 18));
    const x = market.xorReserves[from + 1],
      y = market.tokenReserves[from + 1];
    const fee = BigInt(fees.networkFeeCodec);
    const expected = (((((held * x) / (held + y)) * 994n) / 1000n) * 995n) / 1000n - fee;
    expect(replay.equity[1].liquidation).toEqual({
      status: 'quoted',
      heldDaiCodec: String(held),
      netXorCodec: String(expected),
      creditedXorCodec: String(expected),
    });
    const blocked = run({ impactLimit: 4n, exitDepthPercent: 25n });
    expect(blocked.trades).toBe(1);
    const last = blocked.equity.at(-1)!;
    expect(last.liquidation).toMatchObject({ status: 'blocked', heldDaiCodec: String(held), creditedXorCodec: '0' });
    expect(BigInt(last.liquidation!.netXorCodec)).toBeGreaterThan(0n);
    expect(last.value).toBe(blocked.xorBalance);
    expect(last.value).toBe(fromCodec(String(10n * UNIT - fee - BigInt(toCodec(first.input, 18))), 18));
    // A prior stressed run cannot poison a cached reference or the next portfolio's peak.
    expect(run()).toEqual(replay);
  });

  it('compares the old strategy under common marks without changing its decisions', () => {
    const old = { ...candidate, quotePolicy: 'super-smart-pulse' as const };
    const scenario = { impactLimit: 4n, exitDepthPercent: 25n };
    const a = replayQuantCandidate(market, old, from, end, costs, prefix, scenario);
    const b = replayQuantCandidate(market, old, from, end, costs, prefix, { ...scenario, conservativeMarks: true });
    expect(a.fills).toEqual(b.fills);
    expect(a.equity.at(-1)?.value).not.toBe(a.xorBalance);
    expect(b.equity.at(-1)?.value).toBe(b.xorBalance);
  });

  it('never uses the next close for a delayed decision and invalidates outstanding offers after every fill', () => {
    const lagged = run({ lagHours: 2 });
    expect(lagged.fills.length).toBeGreaterThan(1);
    for (const [i, fill] of lagged.fills.entries()) {
      const index = market.timestamps.indexOf(fill.timestamp);
      expect(fill.price).toBe(fromCodec(String(market.closeUnits[index - 2]), 36));
      expect(fill.side).toBe(i % 2 === 0 ? 'buy' : 'sell');
      expect(index).toBeGreaterThanOrEqual(i ? market.timestamps.indexOf(lagged.fills[i - 1].timestamp) + 2 : from + 2);
    }
    for (const invalid of [
      { impactLimit: 21n },
      { exitDepthPercent: 0n },
      { exitDepthPercent: 101n },
      { lagHours: 3 as 1 },
    ])
      expect(() => run(invalid)).toThrow('bots.errors.policy');
  });
});
