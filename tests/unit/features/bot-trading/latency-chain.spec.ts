/** Invented, fully offline finalized blocks for the read-only bid timing adapter. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hexToU8a, u8aToHex } from '@polkadot/util';
import { blake2AsHex, encodeAddress, sha256AsU8a } from '@polkadot/util-crypto';
import { readBidBlocks } from '@/features/bot-trading/latency/chain';
import type { BotChainEvent } from '@/features/bot-trading/live';
import type { BotOrder } from '@/features/bot-trading/types';
import { XOR } from '@/lib/substrate/sdk/assets/consts';

const wallet = vi.hoisted(() => ({ api: null as unknown, connection: { endpoint: '' } }));
vi.mock('@/lib/soraneo-wallet/src/api', () => ({ api: wallet, connection: {} }));
vi.unmock('@polkadot/util-crypto');

const headAt = 1_800_000_000_000;
const includedAt = headAt + 12_000;
const account = encodeAddress(new Uint8Array(32).fill(1), 69);
const hex = (s: string) => ({ toHex: () => s });
const hash = (n: number) => hex('0x' + n.toString(16).padStart(64, '0'));
const header = (height: number) => ({ hash: hash(height), number: { toNumber: () => height } });

/** The quote, reservation and wall clock are deliberately unrelated to either block timestamp. */
function harness(success = false) {
  const bytes = '0x0102030405';
  const txHash = blake2AsHex(hexToU8a(bytes), 256);
  const order: BotOrder = {
    id: 'local-order',
    botId: 'local-bot',
    intentId: 'swap',
    account,
    network: hash(90).toHex(),
    status: success ? 'confirmed' : 'failed',
    inputAsset: XOR.address,
    inputCodec: '1000000000000000000',
    outputAsset: hash(47).toHex(),
    minOutputCodec: '125000000000000000',
    outputCodec: success ? '130000000000000000' : '0',
    feeAsset: XOR.address,
    feeCodec: '100000000000000000',
    actualFeeCodec: '91000000000000000',
    createdAt: 1,
    signedAtBlock: 100,
    txHash,
    signedEnvelopeDigest: u8aToHex(sha256AsU8a(hexToU8a(bytes))).slice(2),
    signedCallHex: '0x123456',
    finalized: {
      blockHash: hash(102).toHex(),
      blockNumber: 102,
      extrinsicIndex: 1,
      ...(success ? { blockTimestamp: includedAt } : {}),
    },
  };
  const tx = {
    hash: hex(txHash),
    isSigned: true,
    method: hex(order.signedCallHex!),
    signer: { toString: () => account },
    toHex: () => bytes,
  };
  const block = { header: header(102), extrinsics: [{ ...tx, hash: hash(42) }, tx] };
  const event = (section: string, method: string, data: unknown[], index = 1): BotChainEvent => ({
    phase: { isApplyExtrinsic: true, asApplyExtrinsic: { toNumber: () => index } },
    event: { section, method, data },
  });
  const records = [
    event('system', 'ExtrinsicSuccess', [], 0),
    event('xorFee', 'FeeWithdrawn', [account, XOR.address, order.actualFeeCodec]),
    event('system', success ? 'ExtrinsicSuccess' : 'ExtrinsicFailed', []),
  ];
  if (success)
    records.push(
      event('liquidityProxy', 'Exchange', [
        account,
        '0',
        order.inputAsset,
        order.outputAsset,
        order.inputCodec,
        order.outputCodec,
      ])
    );
  const start = vi.fn(async () => String(headAt));
  const end = vi.fn(async () => String(includedAt));
  const events = vi.fn(async () => records);
  const chain = {
    getFinalizedHead: vi.fn(async () => hash(110)),
    getHeader: vi.fn(async (h: ReturnType<typeof hex>) => header(Number(h.toHex()))),
    getBlockHash: vi.fn(async (n: number) => hash(n)),
    getBlock: vi.fn(async () => ({ block })),
  };
  const client = {
    isConnected: true,
    genesisHash: hex(order.network),
    rpc: { chain },
    at: vi.fn(async (h: ReturnType<typeof hex>) => ({
      query: { timestamp: { now: h.toHex() === hash(100).toHex() ? start : end }, system: { events } },
    })),
  };
  wallet.api = client;
  wallet.connection = { endpoint: 'mock-a' };
  return { order, block, chain, client, tx, start, end, events, records, event };
}

afterEach(() => vi.useRealTimers());

describe('Smart signing head to inclusion', () => {
  it.each([false, true])('reads both chain times and cross-checks a settled receipt (success %s)', async (success) => {
    const { order, client, events, chain } = harness(success);
    const saved = structuredClone(order);
    await expect(readBidBlocks(order)).resolves.toEqual({ headAt, includedAt });
    expect(order).toEqual(saved);
    expect(client.at.mock.calls.map(([h]) => h.toHex())).toEqual([hash(100).toHex(), hash(102).toHex()]);
    expect(events).toHaveBeenCalledOnce();
    expect(chain.getBlock).toHaveBeenCalledOnce();
    expect(chain.getBlockHash.mock.calls).toEqual([[100], [102], [100], [102], [110]]);
  });

  it('does not read pending, cancelled, reverse-direction or incomplete proofs', async () => {
    const { order, chain } = harness();
    const malformed: Partial<BotOrder>[] = [
      { status: 'reserved' },
      { status: 'signed' },
      { status: 'submitted' },
      { unbroadcast: true },
      { inputAsset: order.outputAsset },
      { signedAtBlock: 0 },
      { signedAtBlock: 102 },
      { signedAtBlock: 103 },
      { signedAtBlock: 99.5 },
      { signedAtBlock: undefined },
      { finalized: undefined },
      { txHash: undefined },
      { signedCallHex: undefined },
      { signedEnvelopeDigest: 'invalid' },
      { finalized: { ...order.finalized!, extrinsicIndex: -1 } },
      { finalized: { ...order.finalized!, blockNumber: NaN } },
    ];
    for (const change of malformed) expect(await readBidBlocks({ ...order, ...change })).toBeUndefined();
    expect(chain.getFinalizedHead).not.toHaveBeenCalled();
  });

  it('requires canonical, finalized heights and the saved inclusion hash', async () => {
    const { chain, order, block } = harness();
    chain.getFinalizedHead.mockResolvedValueOnce(hash(101));
    expect(await readBidBlocks(order)).toBeUndefined();
    chain.getHeader.mockResolvedValueOnce(header(109));
    expect(await readBidBlocks(order)).toBeUndefined();
    chain.getHeader.mockResolvedValueOnce(header(110)).mockResolvedValueOnce(header(99));
    expect(await readBidBlocks(order)).toBeUndefined();
    block.header = header(103);
    expect(await readBidBlocks(order)).toBeUndefined();
    block.header = header(102);
    order.finalized!.blockHash = hash(103).toHex();
    expect(await readBidBlocks(order)).toBeUndefined();
  });

  it.each([100, 102, 110])('drops a changed canonical hash at height %i', async (replaced) => {
    const { chain, order, events, records } = harness();
    events.mockImplementationOnce(async () => {
      chain.getBlockHash.mockImplementation(async (n) => hash(n === replaced ? 119 : n));
      return records;
    });
    expect(await readBidBlocks(order)).toBeUndefined();
  });

  it('matches the unique signed bytes, signer, call and receipt index', async () => {
    const { order, tx, block } = harness();
    const bad: Partial<BotOrder>[] = [
      { account: encodeAddress(new Uint8Array(32).fill(2), 69) },
      { finalized: { ...order.finalized!, extrinsicIndex: 0 } },
      { signedCallHex: '0x0102' },
      { signedEnvelopeDigest: 'b'.repeat(64) },
    ];
    for (const change of bad) expect(await readBidBlocks({ ...order, ...change })).toBeUndefined();
    tx.isSigned = false;
    expect(await readBidBlocks(order)).toBeUndefined();
    tx.isSigned = true;
    block.extrinsics.push(tx);
    expect(await readBidBlocks(order)).toBeUndefined();
    block.extrinsics.pop();
    tx.hash = hash(109);
    expect(await readBidBlocks({ ...order, txHash: tx.hash.toHex() })).toBeUndefined();
  });

  it('never infers success, failure or a fee from just the saved status', async () => {
    const { order, records, event } = harness();
    expect(await readBidBlocks({ ...order, status: 'confirmed' })).toBeUndefined();
    expect(await readBidBlocks({ ...order, actualFeeCodec: '0' })).toBeUndefined();
    expect(await readBidBlocks({ ...order, outputCodec: '1' })).toBeUndefined();
    records.push(event('system', 'ExtrinsicSuccess', []));
    expect(await readBidBlocks(order)).toBeUndefined();
  });

  it('drops unsafe clocks, nonpositive intervals and an inconsistent saved timestamp', async () => {
    const { order, start, end } = harness(true);
    for (const invalid of ['', '0', '-1', '1.0', '1e9', '9007199254740992']) {
      start.mockResolvedValueOnce(invalid);
      expect(await readBidBlocks(order)).toBeUndefined();
    }
    order.finalized!.blockTimestamp = includedAt + 1;
    expect(await readBidBlocks(order)).toBeUndefined();
    delete order.finalized!.blockTimestamp;
    for (const invalid of [headAt, headAt - 1]) {
      end.mockResolvedValueOnce(String(invalid));
      expect(await readBidBlocks(order)).toBeUndefined();
    }
  });

  it('rejects a disconnected, replaced or changed endpoint or network before and during reads', async () => {
    const { order, client, chain } = harness();
    client.isConnected = false;
    expect(await readBidBlocks(order)).toBeUndefined();
    client.isConnected = true;
    client.genesisHash = hash(44);
    expect(await readBidBlocks(order)).toBeUndefined();
    expect(chain.getFinalizedHead).not.toHaveBeenCalled();
    const changes: ((active: typeof client) => void)[] = [
      () => {
        wallet.connection.endpoint = 'mock-b';
      },
      () => {
        wallet.api = {};
      },
      () => {
        wallet.connection = { ...wallet.connection };
      },
      (active) => {
        active.genesisHash = hash(55);
      },
      (active) => {
        active.isConnected = false;
      },
    ];
    for (const replace of changes) {
      const current = harness();
      current.end.mockImplementationOnce(async () => {
        replace(current.client);
        return String(includedAt);
      });
      expect(await readBidBlocks(current.order)).toBeUndefined();
    }
  });

  it('treats unavailable archive state as unknown, and fences later calls on timeout', async () => {
    vi.useFakeTimers();
    const { order, client, chain } = harness();
    client.at.mockRejectedValueOnce(new Error('pruned'));
    expect(await readBidBlocks(order)).toBeUndefined();
    let finish!: (value: ReturnType<typeof hex>) => void;
    chain.getFinalizedHead.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    chain.getHeader.mockClear();
    const pending = readBidBlocks(order);
    await vi.advanceTimersByTimeAsync(10_001);
    expect(await pending).toBeUndefined();
    finish(hash(110));
    await vi.advanceTimersByTimeAsync(1);
    expect(chain.getHeader).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
