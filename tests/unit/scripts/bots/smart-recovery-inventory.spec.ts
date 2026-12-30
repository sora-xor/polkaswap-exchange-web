// @vitest-environment node
/** Synthetic single-position histories, with one minute as the test clock unit. */
import { describe, expect, it } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import type { QuantEquityPoint, QuantFailedFill, QuantFill, QuantReplay } from '@/features/bot-trading/quant-loop';
import { inventoryMetrics } from '../../../../scripts/bots/smart-recovery-inventory';
import { trappedMetrics } from '../../../../scripts/bots/smart-trapped-metrics';

const minute = 60_000;
const dust = '0.000000000000000001';
const whole = '1.000000000000000001';

/** Use a one-minute delay except at the initial close. */
function fill(at: number, side: QuantFill['side'], input = '1', output = '1', partial = false): QuantFill {
  return {
    timestamp: at * minute,
    quotedAt: Math.max(0, at - 1) * minute,
    side,
    input,
    output,
    fee: '0.1',
    swapFeeXor: '0.006',
    price: '1',
    pnlPercent: '0',
    impactPercent: '0',
    ...(partial && { partial: true }),
  };
}

/** A failed sale or purchase leaves the inventory unchanged. */
function failure(at: number, side: QuantFailedFill['side'] = 'sell', fee = '0.1'): QuantFailedFill {
  const quotedAt = Math.max(0, at - 1) * minute;
  return { timestamp: at * minute, decisionAt: quotedAt, quotedAt, side, reason: 'slippage', fee };
}

/** Omit credit when flat. A blocked sale still has hypothetical gross proceeds. */
function mark(at: number, credit?: string, inventory = '1', lot?: string): QuantEquityPoint {
  return {
    timestamp: at * minute,
    value: '10',
    ...(credit !== undefined && {
      liquidation: {
        heldDaiCodec: toCodec(inventory, 18),
        netXorCodec: toCodec(credit === '0' ? '0.1' : credit, 18),
        creditedXorCodec: toCodec(credit, 18),
        status: credit === '0' ? 'blocked' : 'quoted',
        ...(lot && { quotedDaiCodec: toCodec(lot, 18) }),
      },
    }),
  };
}

/** All fees and fill amounts above are natural decimals. */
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

describe('Smart inventory from acquisition to disposal', () => {
  it('separates idle, pending and paid zero-fill sessions, counting only actual fees', () => {
    const empty = replay([], [], []);
    expect(inventoryMetrics(empty, minute)).toMatchObject({ idle: 1, feeOnly: 0, positions: 0, pending: 0 });
    expect(inventoryMetrics({ ...empty, pendingSwap: true }, minute)).toMatchObject({
      pending: 1,
      idle: 0,
      feeOnly: 0,
    });
    const paid = replay(
      [],
      [failure(0, 'buy', '0'), failure(10, 'buy', dust), failure(20, 'buy')],
      [mark(0), mark(10), mark(20)]
    );
    expect(inventoryMetrics(paid, 5 * minute)).toMatchObject({ failedBuys: 0, idle: 1, feeOnly: 0 });
    expect(inventoryMetrics(paid, 30 * minute)).toMatchObject({
      failedBuys: 2,
      feeOnly: 1,
      pending: 0,
      idle: 0,
      holdingMs: 0,
      episodes: 0,
    });
  });

  it('counts blocked inventory from purchase even if no sale has ever failed', () => {
    const trace = replay([fill(0, 'buy')], [], [mark(0, '0'), mark(30, '0.2', '1', '0.5'), mark(75, '1.1')]);
    expect(inventoryMetrics(trace, 90 * minute)).toEqual({
      positions: 1,
      open: 1,
      holdingMs: 90 * minute,
      blockedMs: 30 * minute,
      partialMs: 45 * minute,
      underwaterMs: 75 * minute,
      longestMs: 90 * minute,
      recovered: 0,
      soldAtLoss: 0,
      recoveryMs: 0,
      failedBuys: 0,
      failedSells: 0,
      feeOnly: 0,
      idle: 0,
      pending: 0,
      episodes: 0,
      unresolved: 0,
      exposedMs: 0,
      postFailureBlockedMs: 0,
      postFailurePartialMs: 0,
      postFailureLongestMs: 0,
      postFailureRecovered: 0,
      postFailureSoldAtLoss: 0,
      postFailureRecoveryMs: 0,
    });
  });

  it('keeps a partially sold position exposed through the last base unit and recovers exactly all costs', () => {
    const trace = replay(
      [fill(0, 'buy', '1', whole), fill(90, 'sell', '1', '1.25', true), fill(150, 'sell', dust, '0.25')],
      [failure(15), failure(75)],
      [
        mark(0, '1.099999999999999999', whole),
        mark(15, '0', whole, '1'),
        mark(60, '0.2', whole, '1'),
        mark(75, '1.3', whole),
        mark(90, '0.15', dust),
        mark(150),
      ]
    );
    const result = inventoryMetrics(trace, 180 * minute);
    expect(result).toMatchObject({
      positions: 1,
      open: 0,
      holdingMs: 150 * minute,
      blockedMs: 45 * minute,
      partialMs: 15 * minute,
      underwaterMs: 75 * minute,
      longestMs: 150 * minute,
      recovered: 1,
      soldAtLoss: 0,
      recoveryMs: 150 * minute,
      failedSells: 2,
      episodes: 1,
      unresolved: 0,
      exposedMs: 135 * minute,
      postFailureRecovered: 1,
      postFailureSoldAtLoss: 0,
      postFailureRecoveryMs: 135 * minute,
    });
    expect(trappedMetrics(trace, 180 * minute)).toEqual({
      episodes: result.episodes,
      unresolved: result.unresolved,
      exposedMs: result.exposedMs,
      blockedMs: result.postFailureBlockedMs,
      partialMs: result.postFailurePartialMs,
      longestMs: result.postFailureLongestMs,
    });
    expect(inventoryMetrics(trace, 150 * minute)).toMatchObject({
      pending: 1,
      open: 1,
      unresolved: 1,
      recovered: 0,
      recoveryMs: 0,
      postFailureRecoveryMs: 0,
    });
  });

  it('includes paid attempts in cost once, distinguishes sale at a loss and resets before the next purchase', () => {
    const trace = replay(
      [
        fill(15, 'buy'),
        fill(60, 'sell', '1', '1.299999999999999999'),
        fill(90, 'buy'),
        fill(150, 'sell', '1', '1.299999999999999999'),
        fill(180, 'buy'),
        fill(240, 'sell', '1', '1.2'),
      ],
      [failure(0, 'buy'), failure(120), failure(210, 'sell', '0')],
      [
        mark(0),
        mark(15, '1.1'),
        mark(60),
        mark(90, '1.1'),
        mark(120, '1.1'),
        mark(150),
        mark(180, '1.1'),
        mark(210, '1.1'),
        mark(240),
      ]
    );
    expect(inventoryMetrics(trace, 300 * minute)).toMatchObject({
      positions: 3,
      open: 0,
      holdingMs: 165 * minute,
      longestMs: 60 * minute,
      underwaterMs: 75 * minute,
      recovered: 1,
      soldAtLoss: 2,
      recoveryMs: 60 * minute,
      failedBuys: 1,
      failedSells: 1,
      feeOnly: 0,
      idle: 0,
      episodes: 1,
      unresolved: 0,
      exposedMs: 30 * minute,
      postFailureSoldAtLoss: 1,
      postFailureRecovered: 0,
      postFailureRecoveryMs: 0,
    });
  });

  it('rejects malformed clocks, missing marks, stale holdings, unavailable credit and inconsistent quantities', () => {
    const points = [mark(0, '0'), mark(60, '1')];
    const buy = fill(0, 'buy');
    const bad =
      (fills: QuantFill[], equity = points) =>
      () =>
        inventoryMetrics(replay(fills, [], equity), 120 * minute);
    expect(() => inventoryMetrics(replay([], [], []), NaN)).toThrow();
    expect(bad([{ ...buy, quotedAt: minute }])).toThrow(/receipt clock/);
    expect(bad([buy], [mark(0, '0'), ...points])).toThrow(/equity clock/);
    expect(bad([buy], [points[0]])).toThrow(/Missing hourly/);
    expect(bad([fill(15, 'buy')], [mark(0), points[1]])).toThrow(/Missing receipt/);
    expect(bad([buy], [points[0], mark(60, '1', dust)])).toThrow(/inventory mark/);
    expect(bad([buy], [points[0], mark(60, '1', '1', whole)])).toThrow(/liquidation lot/);
    const blocked = mark(60, '0');
    blocked.liquidation!.creditedXorCodec = '1';
    expect(bad([buy], [points[0], blocked])).toThrow(/Invalid credit/);
    expect(bad([buy, fill(60, 'sell')])).toThrow(/Stale flat/);
    expect(bad([buy, fill(60, 'sell', dust)])).toThrow(/partial sale/);
    expect(bad([fill(0, 'sell')])).toThrow(/without inventory/);
    expect(bad([buy, fill(60, 'buy')])).toThrow(/Overlapping/);
  });
});
