import { describe, expect, it } from 'vitest';

import {
  checkAccount,
  checkCalls,
  checkFormula,
  checkHourly,
  checkLedger,
  checkOutcomes,
  checkPrices,
  checkRoundTrip,
  checkSize,
  checkStatuses,
  type ChainOrder,
  type PairBot,
  type PairFill,
  type PairOrder,
} from '../../../../scripts/chain-tests/app/pair-checks';

const XOR = '0x02';
const DAI = '0x06';
const POOL = ['XYKPool'];

const buy: ChainOrder = {
  hash: '0xb1',
  height: 10,
  success: true,
  fee: 1n,
  dexId: 0,
  input: XOR,
  output: DAI,
  amountIn: 99n,
  minimumOut: 390n,
  sources: [],
  filter: 'Disabled',
  filled: { amountIn: 99n, amountOut: 400n, sources: POOL },
};
const sell: ChainOrder = {
  ...buy,
  hash: '0x51',
  height: 20,
  input: DAI,
  output: XOR,
  amountIn: 400n,
  minimumOut: 104n,
  filled: { amountIn: 400n, amountOut: 105n, sources: POOL },
};
const { filled: _filled, ...unfilled } = sell;
const failedSale: ChainOrder = { ...unfilled, hash: '0xf1', height: 15, success: false, error: 'x', minimumOut: 104n };

const record = (order: ChainOrder, rest: Partial<PairOrder> = {}): PairOrder => ({
  id: order.hash,
  botId: 'bot',
  status: order.success ? 'confirmed' : 'failed',
  txHash: order.hash,
  inputAsset: order.input,
  outputAsset: order.output,
  inputCodec: `${order.amountIn}`,
  outputCodec: order.filled && `${order.filled.amountOut}`,
  actualFeeCodec: `${order.fee}`,
  ...rest,
});

describe('checks of the Smart pair runs', () => {
  it('accepts only direct swaps by the best route, with a minimum', () => {
    expect(checkCalls([buy, sell], XOR, [DAI]).ok).toBe(true);
    expect(checkCalls([], XOR, [DAI]).ok).toBe(false);
    for (const wrong of [
      { dexId: 1 },
      { sources: POOL },
      { filter: 'AllowSelected' },
      { minimumOut: 0n },
      { output: '0x07' },
      { filled: { ...buy.filled!, sources: ['OrderBook'] } },
    ])
      expect(checkCalls([{ ...buy, ...wrong }, sell], XOR, [DAI]).ok, JSON.stringify(Object.keys(wrong))).toBe(false);
  });

  it('compares every order with the ledger, in both directions', () => {
    const orders = [buy, failedSale, sell];
    expect(
      checkLedger(
        orders,
        orders.map((order) => record(order))
      ).ok
    ).toBe(true);
    expect(checkLedger(orders, [record(buy), record(sell)]).ok).toBe(false);
    expect(checkLedger([buy], [record(buy), record(sell)]).ok).toBe(false);
    for (const wrong of [
      { status: 'failed' },
      { inputAsset: DAI },
      { outputAsset: XOR },
      { inputCodec: '98' },
      { outputCodec: '401' },
      { actualFeeCodec: '2' },
    ])
      expect(checkLedger([buy], [record(buy, wrong)]).ok, JSON.stringify(wrong)).toBe(false);
  });

  it('names what happened in order', () => {
    expect(checkOutcomes([buy, failedSale, sell], XOR, ['buy', 'sell failed', 'sell']).ok).toBe(true);
    expect(checkOutcomes([buy, sell], XOR, ['buy']).ok).toBe(false);
    expect(checkOutcomes([buy], XOR, ['buy', 'sell'])).toMatchObject({ ok: false, observed: 'buy' });
  });

  it('checks the size against the rule', () => {
    expect(checkSize('DAI', buy, 99n).ok).toBe(true);
    expect(checkSize('DAI', buy, 98n).ok).toBe(false);
    expect(checkSize('DAI', undefined, undefined).ok).toBe(false);
  });

  it('wants the whole position sold for 3% more than everything paid, failed sales included', () => {
    // Paid 99 + 1. The sale promises 104 - 1.
    expect(checkRoundTrip('DAI', [buy, sell], XOR).ok).toBe(true);
    expect(checkRoundTrip('DAI', [buy, { ...sell, minimumOut: 103n }], XOR).ok).toBe(false);
    expect(checkRoundTrip('DAI', [buy, { ...sell, amountIn: 399n }], XOR).ok).toBe(false);
    expect(checkRoundTrip('DAI', [buy, failedSale, sell], XOR).ok).toBe(false);
    expect(checkRoundTrip('DAI', [buy], XOR).ok).toBe(false);
  });

  it('compares fills with the formula of the rule, and prices with the average', () => {
    const one = 10n ** 18n;
    const bought: PairFill = { symbol: 'DAI', side: 'buy', predicted: one, actual: one, price: 9n, average: 10n };
    const sold: PairFill = { ...bought, side: 'sell', price: 10n };
    expect(checkFormula([bought, sold]).ok).toBe(true);
    expect(checkFormula([{ ...bought, actual: one - 10n ** 9n - 1n }]).ok).toBe(false);
    expect(checkFormula([bought, { ...bought, actual: one * 2n }, { ...sold, actual: one - 10n ** 8n }])).toMatchObject(
      {
        ok: true,
        observed: '0 worse and 1 equal of 3',
      }
    );
    expect(checkFormula([]).ok).toBe(false);
    expect(checkPrices([bought, sold]).ok).toBe(true);
    expect(checkPrices([{ ...bought, price: 10n }]).ok).toBe(false);
    expect(checkPrices([{ ...sold, price: 9n }]).ok).toBe(false);
  });

  it('explains the account to the last unit', () => {
    const bot = (holdings: Record<string, string>): PairBot => ({
      id: 'bot',
      name: 'Smart',
      status: 'running',
      assetOut: { address: DAI, symbol: 'DAI' },
      portfolio: { initial: { [XOR]: '1000', [DAI]: '0' }, holdings, feesPaidCodec: '2', trades: 2 },
    });
    const account = { xorBefore: 5_000n, xorAfter: 5_004n, tokensAfter: { [DAI]: 0n } };
    expect(checkAccount([bot({ [XOR]: '1004', [DAI]: '0' })], XOR, account).ok).toBe(true);
    expect(checkAccount([bot({ [XOR]: '1005', [DAI]: '0' })], XOR, account).ok).toBe(false);
    expect(checkAccount([bot({ [XOR]: '1004', [DAI]: '1' })], XOR, account).ok).toBe(false);
  });

  it('allows one order per bot and hour, and no pause', () => {
    const at = (botId: string, minutes: number) => ({ botId, sentAt: minutes * 60_000 });
    expect(checkHourly([at('a', 50), at('b', 51), at('a', 61)]).ok).toBe(true);
    expect(checkHourly([at('a', 50), at('a', 59)]).ok).toBe(false);
    expect(checkStatuses(['DAI'], [['running']]).ok).toBe(true);
    expect(checkStatuses(['DAI'], [['running', 'paused', 'running']]).ok).toBe(false);
    expect(checkStatuses([], []).ok).toBe(false);
  });
});
