// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import {
  exactSignals,
  quantScreenCosts,
  replayQuantCandidate,
  screenQuantReplay,
  type QuantDecisionStress,
  type QuantProductionClock,
} from '@/features/bot-trading/quant-loop';
import { defaultStudioState, studioCandidate, STUDIO_SMART_RECIPE } from '@/features/bot-trading/quant-studio';
import { comparisonPanels } from '../../../../scripts/bots/super-smart-compare';
import { smartIntrahour } from '../../../../scripts/bots/smart-intrahour';
import snapshot from '../../../fixtures/bot-trading/xorDaiSmartTen20261216.json';

vi.unmock('@/lib/substrate/sdk/assets/consts');
const { latest: market } = comparisonPanels('smart-ten-forward');
const { pools } = smartIntrahour(15);
const v10 = { ...studioCandidate(defaultStudioState(STUDIO_SMART_RECIPE)), quotePolicy: 'smart-v10' as const };
const costs = { ...snapshot.fees, slippagePercent: '0.5' };
const fee = costs.networkFeeXor;
const start = market.timestamps.length - 336,
  close = market.timestamps[start],
  end = market.timestamps.length;
const minute = 60_000,
  hour = 60 * minute;
const regular: QuantProductionClock = { grantHours: 336, quoteMinute: 0 };

/** Score a prefix of the same launch. A shortened study must not advance the grant clock. */
function run(overrides: Partial<QuantProductionClock> = {}, hours = 7, exitDepthPercent = 100n) {
  return replayQuantCandidate(market, v10, start, start + hours, costs, undefined, {
    impactLimit: 4n,
    exitDepthPercent,
    production: { ...regular, ...overrides },
  });
}

/** Replace evidence on one hourly decision without changing any other quote. */
function at(index: number, stress: QuantDecisionStress): Partial<QuantProductionClock> {
  return { byClose: new Map([[close + index * hour, stress]]) };
}

describe('Smart production clock', () => {
  it('keeps the current Smart chart preview on the same grant and counts each holding once', () => {
    const v11 = { ...v10, quotePolicy: 'smart-v11' as const };
    const live = replayQuantCandidate(market, v11, start, end, costs);
    const trace = { buys: [] as number[], sells: [] as number[], value: new Float64Array(336) };
    const screen = screenQuantReplay(
      market,
      exactSignals(market, v11),
      3,
      start,
      end,
      quantScreenCosts(costs),
      trace,
      undefined,
      v11
    );
    expect(screen.trades).toBe(live.trades);
    expect(screen.holding).toBe(live.equity.filter((p) => p.liquidation).length / 336);
    expect(trace.buys).toEqual(
      live.fills.filter((f) => f.side === 'buy').map((f) => market.timestamps.indexOf(f.timestamp))
    );
    expect(trace.sells).toEqual(
      live.fills.filter((f) => f.side === 'sell').map((f) => market.timestamps.indexOf(f.timestamp))
    );
    expect(screen.mdd * 100).toBeCloseTo(Number(live.drawdownPercent), 1);
  });
  it('defaults to the launch clock only for v11 within its grant and preserves explicit delay studies', () => {
    const v11 = { ...v10, quotePolicy: 'smart-v11' as const };
    for (const hours of [168, 336]) {
      const live = replayQuantCandidate(market, v11, end - hours, end, costs);
      expect(live).toEqual(
        replayQuantCandidate(market, v11, end - hours, end, costs, undefined, { production: regular })
      );
      expect(live.failedSwaps).toBe(0);
    }
    expect(replayQuantCandidate(market, v10, start, end, costs).failedSwaps).toBeUndefined();
    expect(replayQuantCandidate(market, v11, start - 1, end, costs).failedSwaps).toBeUndefined();
    expect(
      replayQuantCandidate(market, v11, start, end, costs, undefined, { lagHours: 1 }).failedSwaps
    ).toBeUndefined();
  });
  it('preserves a fourteen-day expiry when measuring a fresh seven-day prefix', () => {
    const launch = replayQuantCandidate(market, v10, end - 168, end, costs, undefined, {
      impactLimit: 4n,
      production: regular,
    });
    const short = replayQuantCandidate(market, v10, end - 168, end, costs, undefined, {
      impactLimit: 4n,
      production: { ...regular, grantHours: 168 },
    });
    expect([launch.trades, launch.xorBalance, launch.equity.at(-1)?.value]).toEqual([
      1,
      '8.122201609632514897',
      '9.742111647608983528',
    ]);
    expect([short.trades, short.xorBalance, short.equity.at(-1)?.value]).toEqual([
      6,
      undefined,
      '10.118472313817596792',
    ]);
    const full = run({}, 336);
    expect(run({}, 168).fills).toEqual(full.fills.filter((f) => f.timestamp < close + 168 * hour));
    expect(full.equity.at(-1)?.value).toBe('11.917041053472438589');
  });
  it.each([0, 15, 30, 45] as const)('quotes only on the current close at minute %i', (quoteMinute) => {
    const r = run({ quoteMinute, pools });
    expect(r.fills[0]).toMatchObject({
      decisionAt: close,
      quotedAt: close + quoteMinute * minute,
      timestamp: close + quoteMinute * minute,
      side: 'buy',
      input: '1.875',
    });
    expect(r.fills.every((f) => Math.floor(f.quotedAt! / hour) * hour === f.decisionAt)).toBe(true);
    expect(new Set(r.fills.map((f) => f.decisionAt)).size).toBe(r.trades);
    expect(r.equity.every((p, i) => !i || p.timestamp > r.equity[i - 1].timestamp)).toBe(true);
    expect(r.equity.at(-1)?.timestamp).toBe(close + 6 * hour);
  });
  it('separates signing from inclusion and consumes a close occupied by a prior receipt', () => {
    const r = run({ inclusionMinutes: 60 });
    expect(r.fills.map((f) => [f.decisionAt, f.quotedAt, f.timestamp])).toEqual([
      [close, close, close + hour],
      [close + 2 * hour, close + 2 * hour, close + 3 * hour],
    ]);
    expect(r.missedCloses).toBe(2);
    expect(r.equity).toHaveLength(7);
  });
  it('does not use a later inclusion pool when scoring an earlier prefix', () => {
    const r = run({ inclusionMinutes: 60 }, 1);
    expect(r).toMatchObject({ pendingSwap: true, failedSwaps: 0, trades: 0, failedFeesXor: '0' });
    expect(r.equity).toEqual([{ timestamp: close, value: '10' }]);
    expect(run({ inclusionMinutes: 60 }, 2).fills[0].timestamp).toBe(close + hour);
  });
  it('does not fill off a future close after a missing quote, stale signal or offline tick', () => {
    for (const opts of [
      at(0, { stale: true }),
      at(0, { skip: true }),
      { quoteMinute: 15 as const, pools: new Map() },
    ]) {
      const r = run(opts, 2);
      expect(r.missedCloses).toBe(1);
      expect(r.failedFeesXor).toBe('0');
      expect(r.fills.every((f) => f.decisionAt !== close)).toBe(true);
    }
    expect(run({ inclusionMinutes: 15 })).toMatchObject({ trades: 0, pendingSwap: true, failedSwaps: 0 });
  });
  it('charges a paid failure when a later pool violates the signed minimum', () => {
    const r = run({ quoteMinute: 45, inclusionMinutes: 60, pools });
    const prefix = run({ quoteMinute: 45, inclusionMinutes: 60, pools }, 2);
    expect(prefix.pendingSwap).toBe(true);
    expect(prefix.equity.map((p) => p.timestamp)).toEqual([close, close + hour]);
    expect(r.equity.slice(0, 2)).toEqual(prefix.equity);
    expect(r.fills).toEqual([]);
    expect(r.failedFills).toEqual([
      {
        decisionAt: close,
        quotedAt: close + 45 * minute,
        timestamp: close + 105 * minute,
        fee,
        side: 'buy',
        reason: 'slippage',
      },
    ]);
    expect(r.equity.at(-1)?.value).toBe('9.899979387410292674');
  });
  it('accepts the minimum exactly but charges a fee when actual slippage is a basis point worse', () => {
    expect(run(at(0, { fillSlippageBps: 50n }), 1).trades).toBe(1);
    const r = run(at(0, { fillSlippageBps: 51n }), 1);
    expect(r).toMatchObject({ failedSwaps: 1, failedFeesXor: fee, trades: 0, pendingSwap: false });
    expect(r.failedFills![0].reason).toBe('slippage');
    expect(r.equity.at(-1)?.value).toBe('9.899979387410292674');
  });
  it('charges the observed buy and sell fees separately without resizing a signed entry', () => {
    const r = run({
      byClose: new Map<number, QuantDecisionStress>([
        [close, { feeCodec: 100000000000000000n }],
        [close + 2 * hour, { sellFeeCodec: 123000000000000000n }],
      ]),
    });
    expect(r.fills.map((f) => f.fee)).toEqual(['0.1', '0.123']);
    expect(r.fills[1].roundTripNetXor).toBe('0.795546358792296738');
    expect(r.equity.at(-1)?.value).toBe('10.795546358792296738');
    const rejected = run(at(0, { feeCodec: 140000000000000000n }), 1);
    expect(rejected).toMatchObject({ trades: 0, skippedQuotes: 1, failedSwaps: 0 });
  });
  it('debits failed buys and sells once each without creating synthetic trades', () => {
    const r = run({
      byClose: new Map([
        [close, { failed: true }],
        [close + 2 * hour, { failed: true }],
      ]),
    });
    expect(r.failedFills?.map((f) => f.side)).toEqual(['buy', 'sell']);
    expect(r.failedFeesXor).toBe('0.200041225179414652');
    expect(r.fills.map((f) => f.timestamp)).toEqual([close + hour, close + 3 * hour]);
    expect(r.fills.at(-1)?.roundTripNetXor).toBe('0.71848452102317476');
    expect(r.equity.at(-1)?.value).toBe('10.618463908433467434');
  });
  it.each([2, 3])('retains failed sale fees on either side of the first partial sale at offset %i', (index) => {
    const r = run(at(index, { failed: true }), 7, 25n);
    expect(r).toMatchObject({ failedFeesXor: fee, failedSwaps: 1, trades: 3 });
    expect(r.fills[1].partial).toBe(true);
    expect(r.fills[2].roundTripNetXor).toBe('0.356695021077924692');
    expect(r.equity.at(-1)?.value).toBe('10.356695021077924692');
  });
  it('refuses a final remainder that could repay the original fees but cannot repay a failed sale', () => {
    const regularExit = run({}, 336, 14n),
      failedExit = run(at(7, { failed: true }), 336, 14n);
    expect(regularExit.fills[3].roundTripNetXor).toBe('0.06755198499928788');
    expect(failedExit).toMatchObject({ failedSwaps: 1, trades: 3, xorBalance: '9.407878052149958348' });
    expect(failedExit.equity.at(-1)?.liquidation?.heldDaiCodec).toBe('2628799772251380451');
  });
  it('distinguishes a competitor visible on refresh from a race after signature', () => {
    const visible = run({ preQuoteCompetitors: 1 }, 1);
    expect(visible).toMatchObject({ trades: 0, skippedQuotes: 1, failedFeesXor: '0' });
    const late = run({ competitors: 1 }, 1);
    expect(late).toMatchObject({ trades: 0, failedSwaps: 1, failedFeesXor: fee });
    const sold = run(at(2, { preQuoteCompetitors: 1 }));
    expect(sold.fills[1].output).toBe('2.774641233304287305');
    expect(sold.failedSwaps).toBe(0);
    const raced = run(at(2, { competitors: 1 }));
    expect(raced.failedFills![0]).toMatchObject({ side: 'sell', reason: 'slippage' });
    expect(raced.equity.at(-1)?.value).toBe('10.71848452102317476');
  });
  it('rejects incompatible modes, unbound reserves and malformed clock settings', () => {
    expect(() =>
      replayQuantCandidate(market, v10, start, end, costs, undefined, { production: regular, lagHours: 1 })
    ).toThrow('bots.errors.policy');
    expect(() => run({ pools: new Map([[close, [1n, 1n] as const]]) })).toThrow('bots.errors.history');
    expect(() => run({ quoteMinute: 15, pools: new Map([[close + 15 * minute, [0n, 1n] as const]]) })).toThrow(
      'bots.errors.history'
    );
    expect(() => run({ grantHours: 337 })).toThrow('bots.errors.policy');
    expect(() => run({ grantHours: 6 })).toThrow('bots.errors.policy');
    expect(() => run({ competitors: 1.1 })).toThrow('bots.errors.policy');
    expect(() => run(at(0, { fillSlippageBps: 10001n }))).toThrow('bots.errors.policy');
    expect(() => run(at(0, { sellFeeCodec: 0n }))).toThrow('bots.errors.amount');
  });
});
