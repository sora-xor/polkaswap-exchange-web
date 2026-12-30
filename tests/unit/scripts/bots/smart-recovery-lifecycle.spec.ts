// @vitest-environment node
/** Synthetic signing and finality boundary tests. No historical or wallet calls. */
import { describe, expect, it, vi } from 'vitest';
import { settleOrder } from '@/features/bot-trading/storage';
import type { BotOrder } from '@/features/bot-trading/types';
import type { QuantReplay, replayQuantCandidate } from '@/features/bot-trading/quant-loop';
import { lifecycleBoundary, stressLifecycle } from '../../../../scripts/bots/smart-recovery-lifecycle';
import { HOUR, HOURS, PRIOR, units, xor } from '../../../../scripts/bots/smart-validation-replay';
import { executionOrder } from '../../features/bot-trading/execution-fixtures';
import { smartExecutionBot } from '../../features/bot-trading/smart-execution-fixtures';

vi.mock('../../../../scripts/bots/super-smart-compare', () => ({
  comparisonPanels: () => ({ older: panel(13, Date.UTC(2026, 8, 20)), recent: panel(1, Date.UTC(2026, 11, 16, 6)) }),
  smartTenForwardObservation: () => ({ fees: {} }),
}));
vi.mock('../../../../scripts/bots/super-smart-forward', async (original) => ({
  ...(await original<typeof import('../../../../scripts/bots/super-smart-forward')>()),
  launchReview: (book: { timestamps: number[] }) => ({
    impactLimit: '4',
    rejection: book.timestamps.at(-1)! < Date.UTC(2026, 8, 1) ? 'refused' : undefined,
  }),
}));
vi.mock('@/features/bot-trading/quant-loop', async (original) => ({
  ...(await original<typeof import('@/features/bot-trading/quant-loop')>()),
  replayQuantCandidate: synthetic,
}));

/** Constant placeholder history for the real disjoint calendar selection. */
function panel(starts: number, end: number) {
  const length = PRIOR + HOURS * starts;
  const series = Array<bigint>(length).fill(10n ** 18n);
  return {
    timestamps: Array.from({ length }, (_, i) => end - (length - 1 - i) * HOUR),
    xorReserves: series,
    tokenReserves: series,
    closeUnits: series,
    closes: Array<number>(length).fill(1),
  };
}

/** A buy, a sale and a second chance at the sale. Charge each fee exactly once. */
const syntheticReplay: typeof replayQuantCandidate = (market, _strategy, from, to, _rates, _prefix, opts) => {
  const clock = opts!.production!;
  const fills: QuantReplay['fills'] = [];
  const failed: NonNullable<QuantReplay['failedFills']> = [];
  const times = market.timestamps.slice(from, to);
  const fee = '0.1';
  let pendingSwap = false;
  let held = false;
  let cash = units('10');
  for (const i of market.closes[0] === 2 ? [0, HOURS - 1] : [0, 2, 4]) {
    const at = times[i];
    const change = clock.byClose?.get(at);
    if (change?.skip || (i && !held)) continue;
    if (change?.inclusionMinutes && i === times.length - 1) {
      pendingSwap = true;
      break;
    }
    const event = {
      timestamp: at + (change?.inclusionMinutes ? HOUR : 0),
      quotedAt: at,
      decisionAt: at,
      side: held ? ('sell' as const) : ('buy' as const),
      fee,
    };
    cash -= units(fee);
    if (change?.failed) {
      failed.push({ ...event, reason: 'failed' });
      continue;
    }
    fills.push({
      ...event,
      input: held ? '2' : '1',
      output: held ? '1.5' : '2',
      price: '1',
      impactPercent: '1',
      pnlPercent: '0',
      swapFeeXor: '0',
    });
    cash += held ? units('1.5') : -units('1');
    held = !held;
  }
  return {
    fills,
    failedFills: failed,
    trades: fills.length,
    failedSwaps: failed.length,
    failedFeesXor: xor(BigInt(failed.length) * units(fee)),
    pendingSwap,
    ...(held && { xorBalance: xor(cash) }),
    equity: [
      {
        timestamp: times.at(-1)!,
        value: xor(cash),
        ...(held && {
          liquidation: {
            heldDaiCodec: units('2').toString(),
            status: 'blocked' as const,
            creditedXorCodec: '0',
            netXorCodec: '0',
          },
        }),
      },
    ],
    drawdownPercent: '0',
    returnPercent: '0',
    maxImpactPercent: '0',
  };
};
/** Hoisted reference for the mocked control replay. */
function synthetic(...args: Parameters<typeof replayQuantCandidate>) {
  return syntheticReplay(...args);
}

const order = { feeLimit: 11n, signedFee: 11n, minimum: 100n, refreshed: 100n, sendError: false, confirmedMs: 89999 };

describe('Smart first order lifecycle', () => {
  it('separates the timer-first boundary, invalid signing, send ambiguity and missing evidence', () => {
    expect(lifecycleBoundary(order)).toEqual({ timedOut: false, attention: false, pending: false, unbroadcast: false });
    for (const confirmedMs of [90000, 90001])
      expect(lifecycleBoundary({ ...order, confirmedMs })).toMatchObject({
        timedOut: true,
        pending: false,
        attention: true,
      });
    for (const field of [{ signedFee: 0n }, { signedFee: 12n }, { refreshed: 99n }]) {
      expect(lifecycleBoundary({ ...order, ...field, confirmedMs: null })).toEqual({
        unbroadcast: true,
        timedOut: false,
        pending: false,
        attention: true,
      });
    }
    expect(lifecycleBoundary({ ...order, sendError: true, confirmedMs: null })).toEqual({
      unbroadcast: false,
      timedOut: false,
      pending: true,
      attention: true,
    });
    expect(lifecycleBoundary({ ...order, confirmedMs: null })).toEqual({
      unbroadcast: false,
      timedOut: true,
      pending: true,
      attention: true,
    });
    expect(() => lifecycleBoundary({ ...order, confirmedMs: -1 })).toThrow();
  });

  it('keeps all starts paired, reconciles the first late order and never resubmits after attention', () => {
    const rows = stressLifecycle(synthetic);
    expect(rows).toHaveLength(14 * 2 * 2 * 9);
    const accepted = rows.filter((r) => r.review === 'accepted');
    expect(accepted).toHaveLength(2 * 2 * 2 * 9);
    expect(
      rows.filter((r) => r.review === 'refused').every((r) => !r.attention && r.targetMs === null && r.cashXor === '0')
    ).toBe(true);
    for (const r of accepted) {
      const sale = r.side === 'sell';
      expect(r.targetMs).toBe(Date.parse(r.startUtc) + (sale ? 2 : 0) * HOUR);
      if (r.scenario === 'normal')
        expect(r).toMatchObject({ attention: false, cashXor: '0.3', fills: 2, receipt: 'filled' });
      if (r.scenario === 'feeDrift' || r.scenario === 'quoteDrift')
        expect(r).toMatchObject({
          attention: true,
          receipt: 'cancelled',
          unbroadcast: true,
          chargedFeesXor: sale ? '0.1' : '0',
          cashXor: sale ? '-1.1' : '0',
          fills: Number(sale),
        });
      if (r.scenario === 'timeout' || r.scenario === 'sendError')
        expect(r).toMatchObject({
          attention: true,
          receipt: 'pending',
          pending: true,
          timedOut: r.scenario === 'timeout',
          cashXor: null,
          markedXor: null,
          open: null,
          drawdownBps: null,
          confirmedCashXor: sale ? '-1.1' : '0',
        });
      if (r.scenario === 'paidFailure')
        expect(r).toMatchObject({
          attention: false,
          receipt: 'failed',
          failed: 1,
          fills: sale ? 2 : 0,
          cashXor: sale ? '0.2' : '-0.1',
        });
      if (r.scenario === 'lateFailure')
        expect(r).toMatchObject({
          attention: true,
          timedOut: true,
          pending: false,
          receipt: 'failed',
          failed: 1,
          fills: Number(sale),
          cashXor: sale ? '-1.2' : '-0.1',
        });
      if (r.scenario === 'lateFill' || r.scenario === 'lateMarket')
        expect(r).toMatchObject({
          attention: true,
          timedOut: true,
          pending: false,
          receipt: 'filled',
          open: !sale,
          fills: sale ? 2 : 1,
          cashXor: sale ? '0.3' : '-1.1',
        });
    }
  });

  it('keeps a last-hour broadcast pending when inclusion lies beyond coverage', () => {
    const rows = stressLifecycle((market, ...args) =>
      synthetic({ ...market, closes: market.closes.map(() => 2) }, ...args)
    );
    const delayed = rows.filter(
      (r) =>
        r.arm === 'recovery' &&
        r.side === 'sell' &&
        r.review === 'accepted' &&
        (r.scenario === 'lateMarket' || r.scenario === 'lateFailure')
    );
    expect(delayed).toHaveLength(4);
    for (const r of delayed)
      expect(r).toMatchObject({
        targetMs: Date.parse(r.startUtc) + (HOURS - 1) * HOUR,
        attention: true,
        pending: true,
        timedOut: true,
        receipt: 'pending',
        fills: 1,
        failed: 0,
        chargedFeesXor: '0.1',
        cashXor: null,
        confirmedCashXor: '-1.1',
      });
  });

  it.each(['cancel', 'paid', 'late'] as const)('checks %s settlement against Smart durable accounting', (kind) => {
    const at = Date.now() - HOUR;
    const bot = smartExecutionBot(at);
    bot.strategy.quotePolicy = 'smart-v22';
    const txHash = '0x' + 'a'.repeat(64),
      signedEnvelopeDigest = 'c'.repeat(64);
    const buy: BotOrder = {
      ...executionOrder(),
      network: bot.network,
      inputAsset: bot.assetIn.address,
      outputAsset: bot.assetOut.address,
      createdAt: at,
      status: kind === 'cancel' ? 'signed' : 'submitted',
      txHash,
      signedEnvelopeDigest,
    };
    const ledger = { bots: [bot], orders: [buy] };
    if (kind !== 'paid') bot.status = 'attention';
    const receipt =
      kind === 'cancel'
        ? { success: false, outputCodec: '0', actualFeeCodec: '0', unbroadcast: true as const }
        : {
            success: kind === 'late',
            outputCodec: kind === 'late' ? units('2').toString() : '0',
            actualFeeCodec: buy.feeCodec,
            finalized: {
              txHash,
              signedEnvelopeDigest,
              blockHash: '0x' + 'b'.repeat(64),
              blockNumber: 4,
              extrinsicIndex: 1,
              blockTimestamp: at,
            },
          };
    settleOrder(ledger, buy.id, receipt);
    settleOrder(ledger, buy.id, receipt);
    expect(bot.status).toBe(kind === 'paid' ? 'running' : 'attention');
    expect(bot.portfolio.feesPaidCodec).toBe(receipt.actualFeeCodec);
    expect(bot.portfolio.trades).toBe(Number(kind === 'late'));
    expect(bot.portfolio.holdings[bot.assetIn.address]).toBe(
      units(kind === 'cancel' ? '10' : kind === 'paid' ? '9.9' : '8.9').toString()
    );
  });
});
