/** Read-only Smart bid timing. No order, wallet or settlement state is modified. */
import { hexToU8a } from '@polkadot/util';
import { blake2AsHex } from '@polkadot/util-crypto';
import { api as walletApi } from '@/lib/soraneo-wallet/src/api';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { sameBotAccount } from '../account-identity';
import { botSignedEnvelopeDigest, parseBotReceipt } from '../live';
import type { BotOrder } from '../types';

const HASH = /^0x[0-9a-f]{64}$/i;
const TIMEOUT_MS = 10_000;

/** A malformed or unsafe chain time cannot be used to infer a fast inclusion. */
function blockTime(raw: string): number {
  const ms = Number(raw);
  if (!/^[1-9]\d{0,15}$/.test(raw) || !Number.isSafeInteger(ms)) throw new Error('bots.errors.receipt');
  return ms;
}

/**
 * Resolve the elapsed chain time from the last head sampled before signing to
 * inclusion. The ledger saves that head's height only, so its time refers to
 * today's canonical block at that height. It includes time spent signing.
 * Incomplete or inconsistent evidence yields no estimate, even after a reload.
 */
export async function readBidBlocks(order: BotOrder): Promise<{ headAt: number; includedAt: number } | undefined> {
  let active = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const bid = { ...order };
    const { network, txHash, signedAtBlock, signedCallHex, signedEnvelopeDigest } = bid;
    if (
      (bid.status !== 'confirmed' && bid.status !== 'failed') ||
      bid.unbroadcast ||
      bid.inputAsset !== XOR.address ||
      !bid.finalized ||
      !HASH.test(network) ||
      !txHash ||
      !HASH.test(txHash) ||
      !signedCallHex ||
      !/^0x(?:[0-9a-f]{2})+$/i.test(signedCallHex) ||
      !signedEnvelopeDigest ||
      !/^[0-9a-f]{64}$/i.test(signedEnvelopeDigest) ||
      signedAtBlock === undefined ||
      !Number.isSafeInteger(signedAtBlock) ||
      signedAtBlock <= 0
    )
      return;
    const { blockHash, blockNumber, blockTimestamp, extrinsicIndex } = bid.finalized;
    if (
      !HASH.test(blockHash) ||
      !Number.isSafeInteger(blockNumber) ||
      blockNumber <= signedAtBlock ||
      !Number.isSafeInteger(extrinsicIndex) ||
      extrinsicIndex < 0
    )
      return;

    const connection = walletApi.connection;
    const client = walletApi.api;
    const endpoint = connection.endpoint;
    const deadline = performance.now() + TIMEOUT_MS;
    /** Fence every RPC, including late replies from an abandoned read. */
    const check = () => {
      if (
        !active ||
        performance.now() >= deadline ||
        !endpoint ||
        walletApi.connection !== connection ||
        connection.endpoint !== endpoint ||
        walletApi.api !== client ||
        !client.isConnected ||
        client.genesisHash.toHex() !== network
      )
        throw new Error('bots.errors.stale');
    };
    const read = async <T>(query: () => Promise<T>): Promise<T> => {
      check();
      const result = await query();
      check();
      return result;
    };
    const inspect = async () => {
      const { chain } = client.rpc;
      const tip = await read(() => chain.getFinalizedHead());
      const header = await read(() => chain.getHeader(tip));
      const height = header.number.toNumber();
      if (
        !HASH.test(tip.toHex()) ||
        header.hash.toHex() !== tip.toHex() ||
        !Number.isSafeInteger(height) ||
        height < blockNumber
      )
        return;
      const [head, inclusion] = await Promise.all([
        read(() => chain.getBlockHash(signedAtBlock)),
        read(() => chain.getBlockHash(blockNumber)),
      ]);
      if (!HASH.test(head.toHex()) || head.toHex() === blockHash || inclusion.toHex() !== blockHash) return;
      const [before, { block }] = await Promise.all([
        read(() => chain.getHeader(head)),
        read(() => chain.getBlock(inclusion)),
      ]);
      if (
        before.hash.toHex() !== head.toHex() ||
        before.number.toNumber() !== signedAtBlock ||
        block.header.hash.toHex() !== blockHash ||
        block.header.number.toNumber() !== blockNumber
      )
        return;
      const tx = block.extrinsics[extrinsicIndex];
      if (
        !tx?.isSigned ||
        tx.hash.toHex() !== txHash ||
        block.extrinsics.filter((item) => item.hash.toHex() === txHash).length !== 1 ||
        !sameBotAccount(tx.signer.toString(), bid.account) ||
        tx.method.toHex() !== signedCallHex
      )
        return;
      const bytes = tx.toHex();
      if (botSignedEnvelopeDigest(bytes) !== signedEnvelopeDigest || blake2AsHex(hexToU8a(bytes), 256) !== txHash)
        return;
      const [prior, settled] = await Promise.all([read(() => client.at(head)), read(() => client.at(inclusion))]);
      const [start, end, events] = await Promise.all([
        read(() => prior.query.timestamp.now()),
        read(() => settled.query.timestamp.now()),
        read(() => settled.query.system.events()),
      ]);
      const effects = parseBotReceipt(bid, Array.from(events), extrinsicIndex);
      if (
        effects.success !== (bid.status === 'confirmed') ||
        effects.outputCodec !== bid.outputCodec ||
        effects.actualFeeCodec !== bid.actualFeeCodec
      )
        return;
      const headAt = blockTime(start.toString());
      const includedAt = blockTime(end.toString());
      if (headAt >= includedAt || (blockTimestamp !== undefined && blockTimestamp !== includedAt)) return;
      // The finalized tip may advance, but all three height-to-hash bindings must remain canonical.
      const [first, last, anchor] = await Promise.all(
        [signedAtBlock, blockNumber, height].map((n) => read(() => chain.getBlockHash(n)))
      );
      check();
      if (first.toHex() !== head.toHex() || last.toHex() !== blockHash || anchor.toHex() !== tip.toHex()) return;
      return { headAt, includedAt };
    };
    return await Promise.race([
      inspect(),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), TIMEOUT_MS);
      }),
    ]);
  } catch {
    return;
  } finally {
    active = false;
    if (timer !== undefined) clearTimeout(timer);
  }
}
