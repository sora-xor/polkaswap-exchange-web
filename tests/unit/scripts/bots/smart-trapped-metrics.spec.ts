// @vitest-environment node
/** Synthetic receipt and mark histories for the post-failure exposure audit. */
import { describe, expect, it } from 'vitest';
import type { QuantEquityPoint, QuantFailedFill, QuantFill, QuantReplay } from '@/features/bot-trading/quant-loop';
import { trappedMetrics } from '../../../../scripts/bots/smart-trapped-metrics';

const minute = 60_000;
const amount = '1.000000000000000001';
const inventory = '1000000000000000001';
const empty = { episodes: 0, unresolved: 0, exposedMs: 0, blockedMs: 0, partialMs: 0, longestMs: 0 };

/** A full exit defaults to selling the original size. Partial lots specify their exact input. */
function fill(at: number, side: QuantFill['side'], input = amount, partial = false): QuantFill {
  return {
    timestamp: at * minute,
    side,
    input,
    output: amount,
    fee: '0.1',
    price: '1',
    pnlPercent: '0',
    impactPercent: '0',
    ...(partial && { partial: true }),
  };
}

/** The submission predates its receipt by 15 minutes. */
function failure(at: number, side: QuantFailedFill['side'] = 'sell'): QuantFailedFill {
  return {
    timestamp: at * minute,
    decisionAt: (at - 15) * minute,
    quotedAt: (at - 15) * minute,
    side,
    reason: 'slippage',
    fee: '0.1',
  };
}

/** A blocked quote may have positive theoretical proceeds while executable credit stays zero. */
function point(
  at: number,
  status?: 'quoted' | 'blocked' | 'unavailable',
  held = inventory,
  quoted?: string
): QuantEquityPoint {
  return {
    timestamp: at * minute,
    value: '10',
    ...(status && {
      liquidation: {
        status,
        heldDaiCodec: held,
        netXorCodec: status === 'unavailable' ? '0' : '1',
        creditedXorCodec: status === 'quoted' ? '1' : '0',
        ...(quoted && { quotedDaiCodec: quoted }),
      },
    }),
  };
}

/** Construct a complete in-memory ledger without loading any historical observations. */
function replay(fills: QuantFill[], failedFills: QuantFailedFill[], equity: QuantEquityPoint[]): QuantReplay {
  return {
    fills,
    failedFills,
    equity,
    trades: fills.length,
    failedSwaps: failedFills.length,
    returnPercent: '0',
    drawdownPercent: '0',
    maxImpactPercent: '0',
  };
}

describe('Smart inventory after failed sales', () => {
  it('ignores unsold lots without a paid exit failure, failed buys and pending orders', () => {
    const trace = replay(
      [fill(60, 'buy')],
      [failure(30, 'buy'), { ...failure(120), fee: '0' }],
      [point(30), point(60, 'blocked'), point(120, 'blocked')]
    );
    expect(trappedMetrics({ ...trace, pendingSwap: true }, 180 * minute)).toEqual(empty);
    expect(trappedMetrics(replay([], [], []), minute)).toEqual(empty);
  });

  it('charges one episode through repeated failures and a partial fill with one DAI base unit left', () => {
    const trace = replay(
      [fill(0, 'buy'), fill(150, 'sell', '1', true), fill(210, 'sell', '0.000000000000000001')],
      [failure(75), failure(135)],
      [
        point(0, 'blocked'),
        point(60, 'quoted'),
        point(75, 'blocked', inventory, '1'),
        point(120, 'quoted', inventory, '1'),
        point(135, 'quoted'),
        point(150, 'quoted', '1'),
        point(180, 'unavailable', '1'),
        point(210),
        point(240),
      ]
    );
    expect(trappedMetrics(trace, 270 * minute)).toEqual({
      episodes: 1,
      unresolved: 0,
      exposedMs: 135 * minute,
      blockedMs: 75 * minute,
      partialMs: 15 * minute,
      longestMs: 135 * minute,
    });
    expect(trappedMetrics(trace, 210 * minute)).toMatchObject({ episodes: 1, unresolved: 1, longestMs: 135 * minute });
    expect(trappedMetrics(trace, 75 * minute)).toEqual(empty);
  });

  it('separates round trips and censors an unfinished second episode within a mark interval', () => {
    const dust = point(285, 'quoted');
    dust.liquidation!.netXorCodec = '0';
    dust.liquidation!.creditedXorCodec = '0';
    const trace = replay(
      [fill(0, 'buy'), fill(120, 'sell'), fill(180, 'buy')],
      [failure(60), failure(240)],
      [point(0, 'quoted'), point(60, 'quoted'), point(120), point(180, 'blocked'), point(240, 'blocked'), dust]
    );
    expect(trappedMetrics({ ...trace, pendingSwap: true }, 310 * minute)).toEqual({
      episodes: 2,
      unresolved: 1,
      exposedMs: 130 * minute,
      blockedMs: 70 * minute,
      partialMs: 0,
      longestMs: 70 * minute,
    });
  });

  it('does not invent credit or extrapolate through incomplete marks and inconsistent fills', () => {
    const trace = replay([fill(0, 'buy')], [failure(60)], [point(0, 'quoted'), point(60, 'blocked')]);
    expect(() => trappedMetrics(trace, NaN)).toThrow();
    expect(() => trappedMetrics(trace, 121 * minute)).toThrow(/Missing hourly/);
    expect(() => trappedMetrics({ ...trace, equity: trace.equity.slice(0, 1) }, 120 * minute)).toThrow(
      /Missing receipt/
    );
    expect(() => trappedMetrics({ ...trace, equity: [point(0, 'quoted'), point(60)] }, 120 * minute)).toThrow(
      /inventory mark/
    );
    expect(() =>
      trappedMetrics({ ...trace, equity: [point(0, 'quoted'), point(60, 'quoted', '1')] }, 120 * minute)
    ).toThrow(/inventory mark/);
    expect(() => trappedMetrics({ ...trace, equity: [...trace.equity, point(60, 'quoted')] }, 120 * minute)).toThrow(
      /clock/
    );
    expect(() => trappedMetrics({ ...trace, fills: [] }, 120 * minute)).toThrow(/without inventory/);
    expect(() =>
      trappedMetrics(
        { ...trace, fills: [...trace.fills, fill(90, 'sell', '1')], equity: [...trace.equity, point(90)] },
        120 * minute
      )
    ).toThrow(/partial sale/);
  });
});
