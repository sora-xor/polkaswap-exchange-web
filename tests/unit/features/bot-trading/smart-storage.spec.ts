import { describe, it, expect, vi } from 'vitest';
vi.unmock('@/lib/substrate/sdk/assets/consts');
import { toCodec } from '@/features/bot-trading/amounts';
import { pausedByUser } from '@/features/bot-trading/run-continuity';
import { acceptsPaperQuote, validateStrategy } from '@/features/bot-trading/engine';
import { assertSmartAllocation, reserveOrder, saveBotRecord, settleOrder } from '@/features/bot-trading/storage';
import type { BotOrder } from '@/features/bot-trading/types';
import { smartBuyReceipt, smartExecutionBot } from './smart-execution-fixtures';
import { executionOrder } from './execution-fixtures';

const units = (amount: string) => toCodec(amount, 18);

describe('Smart durable execution', () => {
  it.each([
    ['super-smart-orbit', 'smart-v2'],
    ['smart-v2', 'super-smart-orbit'],
    ['smart-v3', 'smart-v2'],
    ['smart-v2', 'smart-v3'],
    ['smart-v4', 'smart-v3'],
    ['smart-v3', 'smart-v4'],
    ['smart-v4', 'smart-v5'],
    ['smart-v5', 'smart-v4'],
    ['smart-v6', 'smart-v5'],
    ['smart-v5', 'smart-v6'],
    ['smart-v6', 'smart-v7'],
    ['smart-v7', 'smart-v6'],
    ['smart-v7', 'smart-v8'],
    ['smart-v8', 'smart-v7'],
    ['smart-v8', 'smart-v9'],
    ['smart-v9', 'smart-v8'],
    ['smart-v9', 'smart-v10'],
    ['smart-v10', 'smart-v9'],
    ['smart-v10', 'smart-v11'],
    ['smart-v11', 'smart-v10'],
    ['smart-v11', 'smart-v12'],
    ['smart-v12', 'smart-v11'],
    ['smart-v12', 'smart-v13'],
    ['smart-v13', 'smart-v12'],
    ['smart-v13', 'smart-v14'],
    ['smart-v14', 'smart-v13'],
    ['smart-v14', 'smart-v15'],
    ['smart-v15', 'smart-v14'],
    ['smart-v15', 'smart-v16'],
    ['smart-v16', 'smart-v15'],
    ['smart-v16', 'smart-v17'],
    ['smart-v17', 'smart-v16'],
    ['smart-v17', 'smart-v18'],
    ['smart-v18', 'smart-v17'],
    ['smart-v18', 'smart-v19'],
    ['smart-v19', 'smart-v18'],
    ['smart-v19', 'smart-v20'],
    ['smart-v20', 'smart-v19'],
    ['smart-v20', 'smart-v21'],
    ['smart-v21', 'smart-v20'],
    ['smart-v22', 'smart-v21'],
    ['smart-v21', 'smart-v22'],
  ] as const)('accepts only chart and signal updates from the same %s review', (policy, other) => {
    const bot = smartExecutionBot(Date.now());
    bot.strategy.quotePolicy = policy;
    const altered = structuredClone(bot);
    altered.strategy.quotePolicy = other;
    expect(() => assertSmartAllocation(bot, altered, structuredClone(bot))).toThrow('session');
    for (const status of ['idle', 'running', 'paused', 'attention', 'stopped'] as const) {
      const saved = { ...structuredClone(bot), status };
      if (status === 'idle') saved.sessionExpiresAt = 0;
      const ledger = { bots: [saved], orders: [] };
      const update = structuredClone(saved);
      update.state.lastRuleObservationAt = 1_800_000_000_000;
      update.portfolio.guardPeakCodec = units('10');
      const changed = structuredClone(update);
      changed.strategy.quotePolicy = other;
      expect(() => saveBotRecord(ledger, changed)).toThrow('stale');
      expect(() => saveBotRecord(ledger, { ...update, smartDenominator: '1' })).toThrow('stale');
      expect(ledger.bots[0].state.lastRuleObservationAt).toBeUndefined();
      saveBotRecord(ledger, update);
      expect(ledger.bots[0]).toMatchObject({
        status,
        strategy: { quotePolicy: policy },
        state: { lastRuleObservationAt: update.state.lastRuleObservationAt },
        portfolio: { guardPeakCodec: units('10') },
      });
    }
  });

  it('binds the exact approved snapshot and cannot extend or reactivate a session', () => {
    const next = smartExecutionBot(Date.now());
    const idle = { ...structuredClone(next), status: 'idle' as const, sessionExpiresAt: 0 };
    const paused = { ...structuredClone(next), status: 'paused' as const };
    expect(() => assertSmartAllocation(idle, next, structuredClone(idle))).not.toThrow();
    expect(() => assertSmartAllocation(paused, next, structuredClone(paused))).not.toThrow();
    expect(() => assertSmartAllocation(paused, next, next)).toThrow('session');
    expect(() => assertSmartAllocation(undefined, next, idle)).toThrow('session');
    expect(() => assertSmartAllocation(paused, next)).toThrow('session');
    const stopped = { ...paused, status: 'stopped' as const };
    expect(() => assertSmartAllocation(stopped, next, stopped)).toThrow('session');
    for (const change of [
      { sessionExpiresAt: next.sessionExpiresAt + 10000 },
      { smartDenominator: '1' },
      { state: { ...next.state, lastTradeAt: 100 } },
      { portfolio: { ...next.portfolio, trades: 1 } },
    ]) {
      expect(() => assertSmartAllocation(paused, { ...next, ...change }, paused)).toThrow('session');
    }
  });

  it('retains a consumed close when a delayed pause arrives after the sale signal', () => {
    const bot = smartExecutionBot(Date.now());
    const pause = { ...structuredClone(bot), status: 'paused' as const };
    const ledger = { bots: [bot], orders: [] as BotOrder[] };
    bot.state.lastRuleObservationAt = 1_800_000_000_000;
    bot.state.lastEvaluatedAt = 1_800_000_000_001;
    saveBotRecord(ledger, pause);
    expect(ledger.bots[0].status).toBe('paused');
    expect(ledger.bots[0].state).toEqual(bot.state);
  });

  it('preserves a manual pause after releasing a Smart order that never reached broadcast', () => {
    const bot = smartExecutionBot(Date.now());
    bot.status = 'paused';
    bot.activity = [{ id: 'pause', kind: 'status', timestamp: 1, message: 'bots.events.paused' }];
    const order = { ...executionOrder(), network: bot.network, status: 'signed' as const };
    settleOrder({ bots: [bot], orders: [order] }, order.id, {
      success: false,
      outputCodec: '0',
      actualFeeCodec: '0',
      unbroadcast: true,
    });
    expect(pausedByUser(bot)).toBe(true);
  });

  it.each(['smart-v7', 'smart-v8', 'smart-v9', 'smart-v10'] as const)(
    'binds a restored %s proceeds order to the latest purchase before renewal and sale reservation',
    (policy) => {
      const at = Date.now();
      const bot = smartExecutionBot(at - 86_400_000);
      bot.strategy.quotePolicy = policy;
      const xor = bot.assetIn.address;
      const dai = bot.assetOut.address;
      bot.state.lastTradeAt = at - 3_600_000;
      Object.assign(bot.portfolio, {
        holdings: { [xor]: units('10.11'), [dai]: units('1.6') },
        guardPeakCodec: units('12.075'),
        trades: 3,
        feesPaidCodec: units('0.29'),
        openLotBlockTime: bot.state.lastTradeAt,
        openLotPrincipalCodec: units('1.875'),
        openLotFeeCodec: units('0.09'),
      });
      const buy = smartBuyReceipt(bot);
      const ledger = { bots: [bot], orders: [buy] };
      const sale = (id: string): BotOrder => ({
        ...executionOrder(),
        id,
        intentId: id,
        network: bot.network,
        createdAt: at,
        inputAsset: dai,
        inputCodec: units('1.6'),
        outputAsset: xor,
        minOutputCodec: units('3'),
        smartSaleImpactPercent: '1',
      });
      const balances = structuredClone(bot.portfolio.holdings);
      for (const id of ['failed', 'cancelled']) {
        reserveOrder(ledger, sale(id), balances);
        settleOrder(ledger, id, {
          success: false,
          actualFeeCodec: id === 'failed' ? units('0.02') : '0',
          outputCodec: '0',
          ...(id === 'cancelled' ? { unbroadcast: true } : {}),
        });
      }
      const restored = structuredClone(bot);
      const renew = (next: typeof bot, orders: BotOrder[]) => {
        const paused = { ...structuredClone(next), status: 'paused' as const };
        assertSmartAllocation(paused, next, structuredClone(paused), orders);
      };
      // Lowering the saved order also lowers the reconstructed pre-buy gain by exactly the same amount.
      const altered = structuredClone(restored);
      altered.portfolio.openLotPrincipalCodec = units('1.874999999999999999');
      expect(() => validateStrategy(altered)).not.toThrow();
      expect(() => renew(altered, ledger.orders)).toThrow('bots.errors.receipt');
      expect(() => reserveOrder({ ...ledger, bots: [altered] }, sale('altered'), balances)).toThrow(
        'bots.errors.receipt'
      );
      expect(() => renew(restored, [])).toThrow('bots.errors.receipt');
      for (const change of [
        { account: 'wrong' },
        { network: 'wrong' },
        { outputCodec: units('1.600000000000000001') },
        { actualFeeCodec: units('0.1') },
        { finalized: undefined },
        { finalized: { ...buy.finalized!, blockTimestamp: bot.state.lastTradeAt - 1 } },
        { signedEnvelopeDigest: undefined },
      ]) {
        // An older matching buy cannot substitute for a later inconsistent receipt.
        const orders = [...ledger.orders, { ...buy, id: 'newer', ...change }];
        expect(() => renew(restored, orders)).toThrow('bots.errors.receipt');
      }
      expect(ledger.orders).toHaveLength(3);
      expect(() => renew(restored, structuredClone(ledger.orders))).not.toThrow();
      reserveOrder(ledger, sale('retry'), balances);
      settleOrder(ledger, 'retry', { success: true, actualFeeCodec: units('0.1'), outputCodec: units('3') });
      expect(bot.portfolio).toMatchObject({ trades: 4, holdings: { [xor]: units('12.99'), [dai]: '0' } });
      expect(bot.portfolio.openLotPrincipalCodec).toBeUndefined();
      expect(() => renew(restored, ledger.orders)).toThrow('bots.errors.receipt');
    }
  );

  it.each([
    ['smart-v5', 120, 19, '2.25'],
    ['smart-v6', 120, 19, '2.25'],
    ['smart-v7', 120, 19, '2.25'],
    ['smart-v8', 120, 19, '2.25'],
    ['smart-v9', 120, 19, '2.25'],
    ['smart-v10', 120, 19, '2.25'],
    ['smart-v5', 96, 24, '2.26'],
    ['smart-v6', 96, 24, '2.21'],
    ['smart-v7', 96, 24, '2.21'],
    ['smart-v8', 96, 24, '2.21'],
    ['smart-v9', 96, 24, '2.2'],
    ['smart-v10', 96, 24, '2.2'],
  ] as const)(
    'ages %s repeats bought with %i hours left from the block after a %i hour delay, requiring %s XOR',
    (policy, remaining, delay, minimum) => {
      const hour = 3_600_000;
      const start = Date.UTC(2026, 11, 1, 14, 7);
      const boughtAt = start + (336 - remaining) * hour;
      const recoveredAt = boughtAt + delay * hour;
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(recoveredAt);
      try {
        const bot = smartExecutionBot(start);
        bot.strategy.quotePolicy = policy;
        const xor = bot.assetIn.address;
        const dai = bot.assetOut.address;
        Object.assign(bot.portfolio, {
          holdings: { [xor]: units('10.15'), [dai]: '0' },
          trades: 2,
          guardPeakCodec: units('10.15'),
          feesPaidCodec: units('0.2'),
        });
        const order: BotOrder = {
          ...executionOrder(),
          status: 'submitted',
          network: bot.network,
          inputAsset: xor,
          outputAsset: dai,
          inputCodec: units('2'),
          minOutputCodec: units('1.5'),
          createdAt: boughtAt - 6_000,
          txHash: '0x' + '1'.repeat(64),
          signedEnvelopeDigest: '2'.repeat(64),
        };
        const ledger = { bots: [bot], orders: [order] };
        const receipt = {
          success: true,
          actualFeeCodec: units('0.1'),
          outputCodec: units('1.6'),
          finalized: {
            txHash: order.txHash!,
            signedEnvelopeDigest: order.signedEnvelopeDigest!,
            blockHash: '0x' + '3'.repeat(64),
            blockNumber: 100,
            extrinsicIndex: 1,
            blockTimestamp: boughtAt,
          },
        };
        for (const blockTimestamp of [undefined, 0, boughtAt - hour, recoveredAt + 31_000, boughtAt + 0.5]) {
          const malformed = { ...receipt, finalized: { ...receipt.finalized, blockTimestamp } };
          const before = structuredClone(ledger);
          expect(() => settleOrder(ledger, order.id, malformed)).toThrow('bots.errors.receipt');
          expect(ledger).toEqual(before);
        }
        settleOrder(ledger, order.id, receipt);
        expect(bot.portfolio.openLotBlockTime).toBe(boughtAt);
        expect(order.finalized?.blockTimestamp).toBe(boughtAt);
        expect(bot.state.lastTradeAt).toBe(recoveredAt);
        const stale = structuredClone(bot);
        delete stale.portfolio.openLotBlockTime;
        expect(() => saveBotRecord(ledger, stale)).toThrow('bots.errors.stale');
        stale.portfolio.openLotBlockTime = recoveredAt;
        expect(() => saveBotRecord(ledger, stale)).toThrow('bots.errors.stale');
        stale.portfolio.openLotBlockTime = recoveredAt + hour;
        expect(() => validateStrategy(stale)).toThrow('bots.errors.strategy');

        const at = recoveredAt + 6_000;
        bot.state.lastEvaluatedAt = at;
        bot.state.lastRuleObservationAt = Math.floor(at / hour) * hour;
        const offer = {
          inputAsset: dai,
          outputAsset: xor,
          inputCodec: units('1.6'),
          outputCodec: units(minimum),
          feeAsset: xor,
          feeCodec: units('0.1'),
          priceImpactPercent: '1',
        };
        const clock = { at, expiresAt: bot.sessionExpiresAt };
        expect(acceptsPaperQuote(bot, offer, undefined, undefined, clock)).toBe(true);
        expect(
          acceptsPaperQuote(
            bot,
            { ...offer, outputCodec: (BigInt(offer.outputCodec) - 1n).toString() },
            undefined,
            undefined,
            clock
          )
        ).toBe(false);
        const younger = structuredClone(bot);
        younger.portfolio.openLotBlockTime = recoveredAt;
        expect(acceptsPaperQuote(younger, offer, undefined, undefined, clock)).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    }
  );

  it.each([
    ['smart-v6', '10.25', 25, 59, '2.36'],
    ['smart-v7', '10.25', 25, 59, '2.36'],
    ['smart-v8', '10.25', 25, 59, '2.36'],
    ['smart-v9', '10.25', 25, 59, '2.36'],
    ['smart-v10', '10.25', 25, 59, '2.36'],
    ['smart-v6', '10.10', 25, 59, '2.31'],
    ['smart-v7', '10.10', 25, 59, '2.31'],
    ['smart-v8', '10.10', 25, 59, '2.31'],
    // Existing net gains can cover only the 0.01 XOR margin. Never credit them against failed receipts.
    ['smart-v9', '10.10', 25, 59, '2.3'],
    ['smart-v10', '10.10', 25, 59, '2.3'],
    ['smart-v9', '10.004', 25, 59, '2.306'],
    ['smart-v10', '10.004', 25, 59, '2.306'],
    ['smart-v9', '10.10', 19, 21, '2.35'],
    ['smart-v10', '10.10', 19, 21, '2.35'],
    ['smart-v5', '10.25', 25, 59, '2.36'],
    ['smart-v5', '10.10', 25, 59, '2.36'],
    ['smart-v6', '10.25', 19, 101, '2.48'],
    ['smart-v7', '10.25', 19, 101, '2.48'],
    ['smart-v8', '10.25', 19, 101, '2.48'],
    ['smart-v9', '10.25', 19, 101, '2.48'],
    ['smart-v10', '10.25', 19, 101, '2.48'],
    ['smart-v5', '10.25', 19, 101, '2.35'],
  ] as const)(
    'prices %s after failed sales with %s XOR before purchase, %i hours held and %i left at %s XOR',
    (policy, cash, age, remaining, minimum) => {
      const hour = 3_600_000;
      const at = Date.now();
      const bot = smartExecutionBot(at - (336 - remaining) * hour);
      bot.strategy.quotePolicy = policy;
      const xor = bot.assetIn.address;
      const dai = bot.assetOut.address;
      const boughtAt = at - age * hour;
      bot.state.lastTradeAt = boughtAt;
      // An earlier failed order was already paid before this buy. Only subsequent fees are recoverable here.
      Object.assign(bot.portfolio, {
        holdings: { [xor]: (BigInt(units(cash)) - BigInt(units('2.1'))).toString(), [dai]: units('1.6') },
        guardPeakCodec: units(cash),
        trades: 3,
        openLotBlockTime: boughtAt,
        openLotPrincipalCodec: units('2'),
        openLotFeeCodec: units('0.1'),
        feesPaidCodec: units('0.4'),
        failedFeesCodec: units('0.1'),
      });
      const ledger = {
        bots: [bot],
        orders:
          policy === 'smart-v7' || policy === 'smart-v8' || policy === 'smart-v9' || policy === 'smart-v10'
            ? [smartBuyReceipt(bot)]
            : [],
      };
      for (const [index, fee] of ['0.07', '0.03'].entries()) {
        const id = 'failed-' + index;
        reserveOrder(
          ledger,
          {
            ...executionOrder(),
            id,
            intentId: id,
            network: bot.network,
            inputAsset: dai,
            inputCodec: units('1.6'),
            outputAsset: xor,
            minOutputCodec: units('3'),
            smartSaleImpactPercent: '1',
            createdAt: at - (2 - index) * hour,
          },
          bot.portfolio.holdings
        );
        settleOrder(ledger, id, { success: false, actualFeeCodec: units(fee), outputCodec: '0' });
      }
      expect(bot.portfolio.openLotFailedFeesCodec).toBe(units('0.1'));
      expect(bot.portfolio.failedFeesCodec).toBe(units('0.2'));
      expect(bot.state.lastTradeAt).toBe(boughtAt);
      bot.state.lastEvaluatedAt = at;
      bot.state.lastRuleObservationAt = Math.floor(at / hour) * hour;
      const restored = structuredClone(bot);
      const accepts = (outputCodec: string) =>
        acceptsPaperQuote(
          restored,
          {
            inputAsset: dai,
            inputCodec: units('1.6'),
            outputAsset: xor,
            outputCodec,
            feeAsset: xor,
            feeCodec: units('0.1'),
            priceImpactPercent: '1',
          },
          undefined,
          undefined,
          { at, expiresAt: bot.sessionExpiresAt }
        );
      expect(accepts(units(minimum))).toBe(true);
      expect(accepts((BigInt(units(minimum)) - 1n).toString())).toBe(false);
    }
  );

  it('reconciles one partial receipt, clears only paid failure debt and keeps the remainder locked', () => {
    const bot = smartExecutionBot(Date.now());
    bot.strategy.quotePolicy = 'smart-v3';
    const xor = bot.assetIn.address;
    const dai = bot.assetOut.address;
    const ledger = { bots: [bot], orders: [] as BotOrder[] };
    const reserve = (id: string, amount: string, impact?: string, full?: string, min = '1.6') =>
      reserveOrder(
        ledger,
        {
          ...executionOrder(),
          id,
          intentId: id,
          network: bot.network,
          inputAsset: impact ? dai : xor,
          outputAsset: impact ? xor : dai,
          inputCodec: units(amount),
          minOutputCodec: units(min),
          smartSaleImpactPercent: impact,
          fullSaleImpactPercent: full,
        },
        { [xor]: units('30'), [dai]: units('10') }
      );
    const settle = (id: string, output?: string) =>
      settleOrder(ledger, id, { success: !!output, actualFeeCodec: units('0.1'), outputCodec: units(output ?? '0') });
    reserve('buy', '2.35');
    settle('buy', '1.600000000000000001');
    reserve('failed-sale', '1.600000000000000001', '1');
    settle('failed-sale');
    expect(bot.portfolio.openLotFailedFeesCodec).toBe(units('0.1'));
    expect(() => reserve('partial', '0.8', '3')).toThrow('policy');
    expect(() => reserve('partial', '0.8', '3', '5')).toThrow('policy');
    expect(() => reserve('partial', '0.8', '3', '6', '1.13')).toThrow('policy');
    reserve('partial', '0.8', '3', '6');
    expect(() => reserve('double', '0.8', '3', '6')).toThrow('pending');
    settle('partial', '1.7');
    settle('partial', '1.7');
    expect(bot.portfolio).toMatchObject({
      holdings: { [dai]: units('0.800000000000000001') },
      failedFeesCodec: units('0.1'),
      stressedExit: true,
      trades: 2,
    });
    expect(bot.portfolio.openLotFailedFeesCodec).toBeUndefined();
    expect(() => validateStrategy(structuredClone(bot))).not.toThrow();
    expect(() => reserve('split-again', '0.4', '3', '6')).toThrow('policy');
    reserve('failed-remainder', '0.800000000000000001', '1');
    settle('failed-remainder');
    expect(bot.portfolio.openLotFailedFeesCodec).toBe(units('0.1'));
    expect(bot.portfolio.failedFeesCodec).toBe(units('0.2'));
    expect(() => validateStrategy(structuredClone(bot))).not.toThrow();
    expect(() => reserve('below-floor', '0.800000000000000001', '1', undefined, '1.13')).toThrow('policy');
    reserve('remaining', '0.800000000000000001', '1');
    settle('remaining', '1.7');
    expect(bot.status).toBe('stopped');
    expect(bot.portfolio.holdings).toEqual({ [xor]: units('10.55'), [dai]: '0' });
    expect(bot.portfolio.feesPaidCodec).toBe(units('0.5'));
    expect(() => validateStrategy(bot)).not.toThrow();
    bot.status = 'running';
    expect(() => reserve('rebuy', '2')).toThrow('policy');
  });

  it('accounts for every failed v4 attempt once across three receipts, pauses and stale writes', () => {
    const hour = 3_600_000;
    const start = Date.UTC(2026, 11, 15, 14, 7);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(start);
    try {
      const bot = smartExecutionBot(start);
      bot.strategy.quotePolicy = 'smart-v4';
      const xor = bot.assetIn.address;
      const dai = bot.assetOut.address;
      const ledger = { bots: [bot], orders: [] as BotOrder[] };
      const reserve = (id: string, input: string, impact?: string, full?: string, minimum = '1.4') =>
        reserveOrder(
          ledger,
          {
            ...executionOrder(),
            id,
            intentId: id,
            network: bot.network,
            createdAt: Date.now(),
            inputAsset: impact ? dai : xor,
            outputAsset: impact ? xor : dai,
            inputCodec: units(input),
            minOutputCodec: units(minimum),
            smartSaleImpactPercent: impact,
            fullSaleImpactPercent: full,
          },
          { [xor]: units('20'), [dai]: units('5') }
        );
      const settle = (id: string, output?: string, fee = '0.1') =>
        settleOrder(ledger, id, { success: !!output, outputCodec: units(output ?? '0'), actualFeeCodec: units(fee) });
      reserve('failed-buy', '2.35');
      settle('failed-buy', undefined, '0.01');
      reserve('buy', '2.35');
      settle('buy', '1.9');
      vi.setSystemTime(start + hour);
      reserve('failed-first', '0.7', '5', '12.5');
      settle('failed-first', undefined, '0.02');
      expect(bot.portfolio.stressedExit).toBeUndefined();
      expect(() => reserve('changed-size', '0.7', '5', '12.51')).toThrow('policy');
      reserve('first', '0.7', '5', '12.5');
      settle('first', '1.45');
      settle('first', '1.45');
      expect(bot.portfolio).toMatchObject({
        priorBuyFailedFeesCodec: units('0.01'),
        partialSaleFailedFeesCodec: units('0.02'),
        partialSaleOutputCodec: units('1.45'),
        openLotBoughtAt: start,
      });
      const stale = structuredClone(bot);
      const mutated = structuredClone(bot);
      mutated.portfolio.partialSaleFullImpactPercent = '12.51';
      expect(() => saveBotRecord(ledger, mutated)).toThrow('stale');
      expect(() => validateStrategy(mutated)).toThrow();
      expect(() => reserve('same-close', '0.6', '4', '8')).toThrow('policy');
      vi.setSystemTime(start + 2 * hour);
      reserve('failed-second', '0.6', '4', '8');
      settle('failed-second', undefined, '0.03');
      bot.state.lastRuleObservationAt = Math.floor(Date.now() / hour) * hour;
      bot.state.lastEvaluatedAt = Date.now();
      const accept = (output: bigint) =>
        acceptsPaperQuote(
          bot,
          {
            inputAsset: dai,
            inputCodec: units('0.6'),
            outputAsset: xor,
            outputCodec: String(output),
            feeAsset: xor,
            feeCodec: units('0.1'),
            priceImpactPercent: '4',
            fullSaleImpactPercent: '8',
          },
          undefined,
          undefined,
          { at: Date.now(), expiresAt: bot.sessionExpiresAt }
        );
      // Realized 1.45 less 0.10 fee and 0.02 failure, then add this fee plus 0.03 current debt.
      const threshold = (BigInt(units('3.0375')) * 13n + 18n) / 19n - BigInt(units('1.2'));
      expect(accept(threshold)).toBe(true);
      expect(accept(threshold - 1n)).toBe(false);
      reserve('second', '0.6', '4', '8');
      settle('second', '1.5');
      expect(bot.portfolio).toMatchObject({
        partialSaleFailedFeesCodec: units('0.05'),
        partialSaleOutputCodec: units('2.95'),
        partialSaleFeeCodec: units('0.2'),
        partialSaleInputCodec: units('0.7'),
        openLotBoughtAt: start,
        trades: 3,
      });
      expect(() => validateStrategy(structuredClone(bot))).not.toThrow();
      expect(() => saveBotRecord(ledger, stale)).toThrow('stale');
      for (const patch of [
        { partialSaleInputCodec: units('0.6') },
        { partialSaleFailedFeesCodec: units('0.06') },
        { partialSaleFeeCodec: units('0.1') },
        { partialSaleOutputCodec: units('3') },
        { secondSaleFullImpactPercent: undefined },
        { secondSaleFullImpactPercent: '5' },
      ]) {
        expect(() => validateStrategy({ ...bot, portfolio: { ...bot.portfolio, ...patch } })).toThrow();
      }
      vi.setSystemTime(start + 3 * hour);
      expect(() => reserve('extra-split', '0.3', '3', '7')).toThrow('policy');
      reserve('last', '0.6', '3');
      settle('last', '1.5');
      expect(bot.status).toBe('stopped');
      expect(bot.portfolio).toMatchObject({
        stressedExit: true,
        trades: 4,
        feesPaidCodec: units('0.46'),
        failedFeesCodec: units('0.06'),
        holdings: { [xor]: units('11.64'), [dai]: '0' },
      });
      expect(bot.portfolio.secondSaleFullImpactPercent).toBeUndefined();
      expect(() => validateStrategy(bot)).not.toThrow();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(['smart-v2', 'smart-v3'] as const)(
    'keeps %s failed fees and the full lot across delayed signal saves',
    (policy) => {
      const bot = smartExecutionBot(Date.now());
      bot.strategy.quotePolicy = policy;
      const { address: xor } = bot.assetIn;
      const { address: dai } = bot.assetOut;
      const ledger = { bots: [bot], orders: [] as BotOrder[] };
      const balances = { [xor]: units('20'), [dai]: units('5') };
      const reserve = (id: string, buy: boolean, amount: string) =>
        reserveOrder(
          ledger,
          {
            ...executionOrder(),
            id,
            intentId: id,
            network: bot.network,
            inputAsset: buy ? xor : dai,
            outputAsset: buy ? dai : xor,
            ...(!buy && policy === 'smart-v3' ? { smartSaleImpactPercent: '1' } : {}),
            minOutputCodec: '1',
            inputCodec: units(amount),
          },
          balances
        );
      const settle = (id: string, output?: string) =>
        settleOrder(ledger, id, {
          success: !!output,
          actualFeeCodec: units('0.01'),
          outputCodec: units(output ?? '0'),
        });
      reserve('failed-buy', true, '2.35');
      settle('failed-buy');
      expect(bot.portfolio.failedFeesCodec).toBe(units('0.01'));
      const before = structuredClone(bot);
      reserve('buy', true, '2.35');
      settle('buy', '1.21');
      expect(bot.portfolio.openLotFeeCodec).toBe(units('0.01'));
      expect(bot.portfolio.openLotPrincipalCodec).toBe(units('2.35'));
      expect(() => saveBotRecord(ledger, before)).toThrow('stale');
      expect(() => reserve('double', true, '2')).toThrow('policy');
      expect(() => reserve('partial', false, '1.2')).toThrow('policy');
      reserve('failed-sell', false, '1.21');
      settle('failed-sell');
      expect(bot.portfolio.openLotFailedFeesCodec).toBe(units('0.01'));
      reserve('sell', false, '1.21');
      settle('sell', '2.6');
      settle('sell', '2.6');
      expect(bot.portfolio).toMatchObject({
        feesPaidCodec: units('0.04'),
        failedFeesCodec: units('0.02'),
        trades: 2,
        guardPeakCodec: units('10.21'),
        holdings: { [xor]: units('10.21'), [dai]: '0' },
      });
      expect(bot.portfolio.openLotPrincipalCodec).toBeUndefined();
      expect(bot.portfolio.openLotFeeCodec).toBeUndefined();
      expect(bot.portfolio.openLotFailedFeesCodec).toBeUndefined();
      const chart = structuredClone(bot);
      chart.portfolio.guardPeakCodec = units('10.5');
      const forged = structuredClone(chart);
      forged.portfolio.holdings[xor] = units('30');
      expect(() => saveBotRecord(ledger, forged)).toThrow('stale');
      saveBotRecord(ledger, chart);
      expect(ledger.bots[0].portfolio.guardPeakCodec).toBe(units('10.5'));
      expect(() => saveBotRecord(ledger, bot)).toThrow('stale');
    }
  );
});
