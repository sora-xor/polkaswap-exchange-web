import { describe, expect, it, vi } from 'vitest';
import { encodeAddress } from '@polkadot/util-crypto';
import { bidOrders } from '@/features/bot-trading/latency/orders';
import type { BotDefinition, BotOrder } from '@/features/bot-trading/types';
import { smartExecutionBot } from './smart-execution-fixtures';

vi.unmock('@/lib/substrate/sdk/assets/consts');
vi.unmock('@polkadot/util-crypto');

const time = 1_800_000_000_000;
const key = new Uint8Array(32).fill(1);

/** Two independently finalized synthetic bids, including a failure with no stored inclusion time. */
function fixture() {
  const bot = smartExecutionBot(time);
  bot.strategy.quotePolicy = 'smart-v22';
  bot.account = encodeAddress(key, 69);
  const buy: BotOrder = {
    id: 'bid',
    intentId: 'buy',
    botId: bot.id,
    network: bot.network,
    account: bot.account,
    status: 'confirmed',
    inputAsset: bot.assetIn.address,
    inputCodec: '1000000000000000000',
    outputAsset: bot.assetOut.address,
    minOutputCodec: '2000000000000000001',
    outputCodec: '2000000000000000001',
    feeAsset: bot.policy.feeAsset.address,
    feeCodec: '100000000000000000',
    actualFeeCodec: '99999999999999999',
    createdAt: time,
    signedAtBlock: 14,
    signedEnvelopeDigest: 'a'.repeat(64),
    signedCallHex: '0x123456',
    txHash: '0x' + 'b'.repeat(64),
    finalized: { blockHash: '0x' + 'c'.repeat(64), blockNumber: 15, extrinsicIndex: 0, blockTimestamp: time + 6000 },
  };
  const failure: BotOrder = {
    ...buy,
    id: 'miss',
    intentId: 'first',
    status: 'failed',
    outputCodec: '0',
    signedAtBlock: 13,
    signedEnvelopeDigest: 'd'.repeat(64),
    txHash: '0x' + 'e'.repeat(64),
    finalized: { blockHash: '0x' + 'f'.repeat(64), blockNumber: 13, extrinsicIndex: 1 },
    actualFeeCodec: '100000000000000001',
  };
  bot.activity = [
    { id: buy.id, txHash: buy.txHash, kind: 'trade', message: 'bots.events.confirmed', timestamp: time + 15000 },
    {
      id: failure.id,
      txHash: failure.txHash,
      kind: 'error',
      message: 'bots.errors.transaction',
      timestamp: time + 12000,
    },
  ];
  return { bot, buy, failure };
}

describe('Smart execution latency orders', () => {
  it('includes paid failures even above the reserved fee and recognizes the same SS58 identity', () => {
    const { bot, buy, failure } = fixture();
    failure.account = encodeAddress(key, 42);
    bot.status = 'attention';
    const before = structuredClone([bot, buy, failure]);
    expect(bidOrders(bot, [failure, buy])).toEqual([failure, buy]);
    expect([bot, buy, failure]).toEqual(before);
  });

  it('restricts observations to the live Smart timing policy, reviewed network, assets and fee currency', () => {
    const { bot, buy } = fixture();
    for (const override of [
      { mode: 'paper' },
      { network: '0x' + '0'.repeat(64) },
      { account: 'other' },
      { strategy: { ...bot.strategy, quotePolicy: 'smart-v4' } },
      { strategy: { ...bot.strategy, kind: 'dca' } },
      { assetIn: bot.assetOut },
      { assetOut: bot.assetIn },
      { assetOut: { ...bot.assetOut, decimals: 6 } },
      { policy: { ...bot.policy, feeAsset: bot.assetOut } },
    ] satisfies Partial<BotDefinition>[])
      expect(bidOrders({ ...bot, ...override }, [buy])).toEqual([]);
    const other = '0x' + 'a'.repeat(64);
    expect(bidOrders({ ...bot, network: other }, [{ ...buy, network: other }])).toEqual([]);
  });

  it('excludes incomplete, unbroadcast, foreign and non-buy records', () => {
    const { bot, buy } = fixture();
    for (const override of [
      { status: 'submitted' },
      { status: 'signed' },
      { status: 'reserved' },
      { unbroadcast: true },
      { network: '0x' + '9'.repeat(64) },
      { botId: 'other' },
      { account: encodeAddress(new Uint8Array(32).fill(2), 69) },
      { inputAsset: buy.outputAsset },
      { outputAsset: buy.inputAsset },
      { feeAsset: buy.outputAsset },
      { createdAt: time - 1 },
      { createdAt: time + 16000 },
      { intentId: '' },
      { finalized: undefined },
      { txHash: undefined },
      { txHash: '0x1' },
      { signedEnvelopeDigest: undefined },
      { signedEnvelopeDigest: 'x'.repeat(64) },
      { signedCallHex: undefined },
      { signedCallHex: '0x123' },
      { signedCallHex: '0x' + 'ab'.repeat(4097) },
      { signedAtBlock: undefined },
      { signedAtBlock: 16 },
      { signedAtBlock: 1.5 },
      { signedAtBlock: -1 },
    ] satisfies Partial<BotOrder>[])
      expect(bidOrders(bot, [{ ...buy, ...override }])).toEqual([]);
    for (const override of [
      { blockHash: '0x123' },
      { extrinsicIndex: -1 },
      { extrinsicIndex: Infinity },
      { blockNumber: 15.5 },
      { blockNumber: 0 },
      { blockNumber: Number.MAX_SAFE_INTEGER + 1 },
      { blockTimestamp: time + 45001 },
      { blockTimestamp: time - 300001 },
    ])
      expect(bidOrders(bot, [{ ...buy, finalized: { ...buy.finalized!, ...override } }])).toEqual([]);
  });

  it('checks positive, bounded, canonical codecs and exact minimum down to one base unit', () => {
    const { bot, buy, failure } = fixture();
    for (const invalid of ['', '0', '01', '-1', '0.1', '1e5', (1n << 128n).toString(), '1'.repeat(121), undefined]) {
      for (const field of ['actualFeeCodec', 'feeCodec', 'inputCodec', 'outputCodec', 'minOutputCodec'])
        expect(bidOrders(bot, [{ ...buy, [field]: invalid }])).toEqual([]);
    }
    expect(bidOrders(bot, [{ ...buy, outputCodec: '2000000000000000000' }])).toEqual([]);
    expect(bidOrders(bot, [{ ...buy, inputCodec: '3000000000000000001' }])).toEqual([]);
    expect(bidOrders(bot, [{ ...failure, outputCodec: '1' }])).toEqual([]);
    expect(bidOrders(bot, [{ ...failure, actualFeeCodec: '0' }])).toEqual([]);
  });

  it('requires a unique matching activity, hash, outcome and timestamp', () => {
    const { bot, buy, failure } = fixture();
    const [trade, error] = bot.activity;
    for (const activity of [
      [],
      [trade, trade],
      [trade, { ...error, txHash: trade.txHash }],
      [trade, { ...error, id: trade.id }],
      [{ ...trade, txHash: error.txHash }],
      [{ ...trade, kind: error.kind }],
      [{ ...trade, message: error.message }],
      [{ ...trade, timestamp: time - 1 }],
      [{ ...error, message: trade.message }],
      [{ ...error, kind: trade.kind }],
    ]) {
      expect(bidOrders({ ...bot, activity }, [buy, failure])).toEqual([]);
    }
  });

  it('rejects both sides of conflicting order identities or proof slots even across bots', () => {
    const { bot, buy, failure } = fixture();
    for (const duplicate of [
      { ...failure, id: buy.id },
      { ...failure, intentId: buy.intentId },
      { ...failure, txHash: buy.txHash!.toUpperCase() },
      { ...failure, signedEnvelopeDigest: buy.signedEnvelopeDigest!.toUpperCase() },
      { ...failure, finalized: { ...failure.finalized!, blockNumber: 15 } },
      { ...failure, finalized: { ...failure.finalized!, blockHash: buy.finalized!.blockHash } },
      { ...failure, finalized: { ...buy.finalized! } },
      { ...failure, finalized: { ...failure.finalized!, blockNumber: 15, extrinsicIndex: 0 } },
    ]) {
      expect(bidOrders(bot, [buy, duplicate])).toEqual([]);
      expect(bidOrders(bot, [{ ...duplicate, botId: 'another' }, buy])).toEqual([]);
    }
    expect(bidOrders(bot, [buy, buy, failure])).toEqual([failure]);
    failure.finalized = { ...buy.finalized!, extrinsicIndex: 1 };
    expect(bidOrders(bot, [failure, buy])).toEqual([failure, buy]);
  });
});
