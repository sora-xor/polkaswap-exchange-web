/** Select finalized Smart purchases for local timing diagnostics, without mutating the ledger. */
import { DAI, XOR } from '@/lib/substrate/sdk/assets/consts';
import { sameBotAccount } from '../account-identity';
import { codec } from '../amounts';
import { isLiveSmart } from '../engine';
import { usesTimingRules } from '../quote-target';
import type { BotDefinition, BotOrder } from '../types';

const MAINNET = '0x7e4e32d0feafd4f9c9414b0be86373f9a1efa904809b683453a9af6856d38ad5';
const HASH = /^0x[0-9a-f]{64}$/i;

/** Ignore malformed stored amounts and enforce the chain's unsigned 128-bit balance range. */
function positiveBalance(value: string | undefined): bigint {
  if (typeof value !== 'string' || !/^[1-9]\d{0,38}$/.test(value)) return 0n;
  const amount = codec(value);
  return amount < 1n << 128n ? amount : 0n;
}

/** Any repeated identity is ambiguous. Reject all copies, independently of input order. */
function uniqueKeys(keys: readonly (string | undefined)[]) {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const key of keys) {
    if (typeof key !== 'string' || !key.trim()) continue;
    if (seen.has(key)) duplicates.add(key);
    seen.add(key);
  }
  return (key: string) => seen.has(key) && !duplicates.has(key);
}

/** Within a network, each height must match one block hash and each extrinsic slot only one order. */
function uniqueInclusions(network: readonly BotOrder[]) {
  const hashes = new Map<number, string | null>();
  const heights = new Map<string, number | null>();
  const slots = uniqueKeys(
    network.map(({ finalized }) => {
      if (typeof finalized?.blockHash !== 'string' || !HASH.test(finalized.blockHash)) return;
      const { blockNumber: height, extrinsicIndex: index } = finalized;
      if (!Number.isSafeInteger(height) || height < 1 || !Number.isSafeInteger(index) || index < 0) return;
      const hash = finalized.blockHash.toLowerCase();
      hashes.set(height, hashes.has(height) && hashes.get(height) !== hash ? null : hash);
      heights.set(hash, heights.has(hash) && heights.get(hash) !== height ? null : height);
      return [height, index].join('/');
    })
  );
  return ({ blockHash, blockNumber, extrinsicIndex }: NonNullable<BotOrder['finalized']>) =>
    typeof blockHash === 'string' &&
    hashes.get(blockNumber) === blockHash.toLowerCase() &&
    heights.get(blockHash.toLowerCase()) === blockNumber &&
    Number.isSafeInteger(extrinsicIndex) &&
    slots([blockNumber, extrinsicIndex].join('/'));
}

/**
 * Join only settled, paid purchases to the exact visible activity. A failed receipt
 * can lack a timestamp in storage. The caller must still obtain canonical inclusion
 * evidence before reporting timing, never infer it from the activity's timestamp.
 */
export function bidOrders(bot: BotDefinition, orders: readonly BotOrder[]): BotOrder[] {
  if (
    !bot?.strategy ||
    !isLiveSmart(bot) ||
    !usesTimingRules(bot.strategy.quotePolicy) ||
    bot.strategy.kind !== 'rules' ||
    bot.strategy.positionMode !== 'round-trip' ||
    bot.strategy.exitFloor !== 'quote-target' ||
    !bot.id ||
    bot.network !== MAINNET ||
    typeof bot.account !== 'string' ||
    !bot.account.trim() ||
    bot.account === 'paper' ||
    bot.assetIn?.address !== XOR.address ||
    bot.assetIn.decimals !== XOR.decimals ||
    bot.assetOut?.address !== DAI.address ||
    bot.assetOut.decimals !== DAI.decimals ||
    bot.policy?.feeAsset?.address !== XOR.address ||
    bot.policy.feeAsset.decimals !== XOR.decimals ||
    !Number.isSafeInteger(bot.createdAt) ||
    bot.createdAt <= 0 ||
    !Array.isArray(bot.activity)
  )
    return [];

  const maximum = positiveBalance(bot.policy.maxTradeCodec?.[XOR.address]);
  const network = orders.filter((o) => o?.network === bot.network);
  const orderId = uniqueKeys(orders.map((o) => o?.id));
  const intent = uniqueKeys(orders.map((o) => o?.intentId));
  const hash = uniqueKeys(network.map((o) => (typeof o.txHash === 'string' ? o.txHash.toLowerCase() : undefined)));
  const digest = uniqueKeys(
    network.map((o) => (typeof o.signedEnvelopeDigest === 'string' ? o.signedEnvelopeDigest.toLowerCase() : undefined))
  );
  const inclusion = uniqueInclusions(network);
  const eventId = uniqueKeys(bot.activity.map((e) => e?.id));
  const eventHash = uniqueKeys(
    bot.activity.map((e) => (typeof e?.txHash === 'string' ? e.txHash.toLowerCase() : undefined))
  );

  return network.filter((order) => {
    const { id, txHash, signedEnvelopeDigest, signedCallHex, signedAtBlock, finalized } = order;
    if (
      order.botId !== bot.id ||
      typeof order.account !== 'string' ||
      !sameBotAccount(order.account, bot.account) ||
      !orderId(id) ||
      !intent(order.intentId) ||
      order.unbroadcast !== undefined ||
      !Number.isSafeInteger(order.createdAt) ||
      order.createdAt < bot.createdAt ||
      order.inputAsset !== XOR.address ||
      order.outputAsset !== DAI.address ||
      order.feeAsset !== XOR.address ||
      (order.status !== 'confirmed' && order.status !== 'failed') ||
      typeof txHash !== 'string' ||
      !HASH.test(txHash) ||
      !hash(txHash.toLowerCase()) ||
      typeof signedEnvelopeDigest !== 'string' ||
      !/^[0-9a-f]{64}$/i.test(signedEnvelopeDigest) ||
      !digest(signedEnvelopeDigest.toLowerCase()) ||
      typeof signedCallHex !== 'string' ||
      signedCallHex.length > 8194 ||
      !/^0x(?:[0-9a-f]{2})+$/i.test(signedCallHex) ||
      signedAtBlock === undefined ||
      !Number.isSafeInteger(signedAtBlock) ||
      signedAtBlock < 0 ||
      !finalized ||
      !inclusion(finalized) ||
      finalized.blockNumber < signedAtBlock ||
      !eventId(id) ||
      !eventHash(txHash.toLowerCase())
    )
      return false;
    const event = bot.activity.find((e) => e?.id === id);
    if (
      !event ||
      event.txHash !== txHash ||
      !Number.isSafeInteger(event.timestamp) ||
      event.timestamp < order.createdAt
    )
      return false;
    const time = finalized.blockTimestamp;
    if (
      time !== undefined &&
      (!Number.isSafeInteger(time) || time <= 0 || time < order.createdAt - 300_000 || time > event.timestamp + 30_000)
    )
      return false;
    const input = positiveBalance(order.inputCodec);
    const minimum = positiveBalance(order.minOutputCodec);
    if (
      !input ||
      input > maximum ||
      !minimum ||
      !positiveBalance(order.feeCodec) ||
      !positiveBalance(order.actualFeeCodec)
    )
      return false;
    return order.status === 'failed'
      ? order.outputCodec === '0' && event.kind === 'error' && event.message === 'bots.errors.transaction'
      : positiveBalance(order.outputCodec) >= minimum &&
          event.kind === 'trade' &&
          event.message === 'bots.events.confirmed';
  });
}
