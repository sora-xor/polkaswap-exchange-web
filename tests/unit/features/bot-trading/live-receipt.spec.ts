import { afterEach, describe, expect, it, vi } from 'vitest';
import { hexToU8a, u8aToHex } from '@polkadot/util';
import { blake2AsHex, encodeAddress, sha256AsU8a } from '@polkadot/util-crypto';
import { createBotLiveDependencies, type BotChainEvent } from '@/features/bot-trading/live';
import type { BotOrder } from '@/features/bot-trading/types';
import type { BotStorage } from '@/features/bot-trading/storage';
import type { PolkaswapAgentApi } from '@/features/agent-trading/types';
import { XOR } from '@/lib/substrate/sdk/assets/consts';

const wallet = vi.hoisted(() => ({ api: null as unknown }));
// Override the concrete wallet module as allowed by tests/README.md; no wallet is constructed.
vi.mock('@/lib/soraneo-wallet/src/api', () => ({ api: wallet, connection: {} }));
vi.unmock('@polkadot/util-crypto');

const account = encodeAddress(new Uint8Array(32).fill(1), 69);
const otherAccount = encodeAddress(new Uint8Array(32).fill(2), 69);
const kusd = `0x02000c${'0'.repeat(58)}`;
const network = `0x${'d'.repeat(64)}`;
const hex = (value: string) => ({ toHex: () => value });
const blockHash = (height: number) => `0x${height.toString(16).padStart(64, '0')}`;
const valueHex = (value: string | ReturnType<typeof hex>) => (typeof value === 'string' ? value : value.toHex());
const envelopeDigest = (bytes: string) => u8aToHex(sha256AsU8a(hexToU8a(bytes))).slice(2);

afterEach(() => vi.useRealTimers());

/** Invented SDK-decoded block data: no keys, real signatures, network, market history or submission. */
function harness(buy = false) {
  const bytes = '0x010203040506';
  const txHash = blake2AsHex(hexToU8a(bytes), 256);
  const inclusion = blockHash(100);
  let head = blockHash(105);
  /** Every finalized head that the node has named so far, with its height. */
  const heads = new Map([[head, 105]]);
  const order: BotOrder = {
    id: 'receipt-order',
    botId: 'receipt-bot',
    account,
    network,
    intentId: 'reviewed-swap',
    status: 'submitted',
    inputAsset: buy ? XOR.address : kusd,
    inputCodec: '2000000000000000000',
    outputAsset: buy ? kusd : XOR.address,
    minOutputCodec: '210000000000000000',
    feeAsset: XOR.address,
    feeCodec: '100000000000000000',
    createdAt: 1,
    signedAtBlock: 98,
    txHash,
    signedEnvelopeDigest: envelopeDigest(bytes),
    signedCallHex: '0x123456',
  };
  const transaction = {
    hash: hex(txHash),
    isSigned: true,
    signer: { toString: () => account },
    method: hex(order.signedCallHex!),
    toHex: () => bytes,
  };
  const unrelated = { ...transaction, hash: hex(`0x${'f'.repeat(64)}`) };
  const header = { hash: hex(inclusion), number: { toNumber: () => 100 }, parentHash: hex(blockHash(99)) };
  const block = { header, extrinsics: [unrelated, transaction] };
  const event = (section: string, method: string, data: unknown[], index = 1): BotChainEvent => ({
    phase: { isApplyExtrinsic: true, asApplyExtrinsic: { toNumber: () => index } },
    event: { section, method, data },
  });
  const records: BotChainEvent[] = [
    event('xorFee', 'FeeWithdrawn', [otherAccount, XOR.address, '999'], 0),
    event('liquidityProxy', 'Exchange', [otherAccount, '0', XOR.address, kusd, '999', '999'], 0),
    event('system', 'ExtrinsicSuccess', [], 0),
    event('xorFee', 'FeeWithdrawn', [account, XOR.address, '91000000000000000']),
    event('liquidityProxy', 'Exchange', [
      account,
      '0',
      order.inputAsset,
      order.outputAsset,
      order.inputCodec,
      '230000000000000000',
    ]),
    event('system', 'ExtrinsicSuccess', []),
  ];
  const events = vi.fn(async () => records);
  const timestamp = vi.fn(async () => '1797343620000');
  const client = {
    isConnected: true,
    genesisHash: hex(network),
    rpc: {
      chain: {
        getFinalizedHead: vi.fn(async () => hex(head)),
        getHeader: vi.fn(async (hash: string | ReturnType<typeof hex>) =>
          heads.has(valueHex(hash))
            ? {
                hash: hex(valueHex(hash)),
                number: { toNumber: () => heads.get(valueHex(hash))! },
                parentHash: hex(blockHash(heads.get(valueHex(hash))! - 1)),
              }
            : header
        ),
        getBlockHash: vi.fn(async (height: number) => hex(blockHash(height))),
        getBlock: vi.fn(async (hash: ReturnType<typeof hex>) => ({
          block:
            hash.toHex() === inclusion
              ? block
              : {
                  header: {
                    hash,
                    number: { toNumber: () => Number.parseInt(hash.toHex().slice(2), 16) },
                    parentHash: hex(blockHash(Number.parseInt(hash.toHex().slice(2), 16) - 1)),
                  },
                  extrinsics: [],
                },
        })),
      },
    },
    at: vi.fn(async (_hash: ReturnType<typeof hex>) => ({
      query: { system: { events }, timestamp: { now: timestamp } },
    })),
  };
  wallet.api = client;
  const receipt = createBotLiveDependencies({} as BotStorage, {} as PolkaswapAgentApi).receipt;
  return {
    order,
    transaction,
    block,
    header,
    records,
    event,
    events,
    timestamp,
    client,
    inclusion,
    txHash,
    /** Move the finalized head. An honest node also names it when it is asked for the block at that height. */
    setFinalizedHeight: (height: number, hash = blockHash(height)) => {
      head = hash;
      heads.set(hash, height);
    },
    read: (candidate: string | undefined = inclusion) => receipt(order, candidate),
    scan: () => receipt(order),
    timed: (policy: Parameters<typeof receipt>[2], candidate?: string) => receipt(order, candidate, policy),
  };
}

describe('simple GO canonical finalized receipt adapter', () => {
  it.each([
    ['smart-v5', true],
    ['smart-v5', false],
    ['smart-v6', true],
    ['smart-v6', false],
    ['smart-v7', true],
    ['smart-v7', false],
    ['smart-v8', true],
    ['smart-v9', true],
    ['smart-v10', true],
    ['smart-v8', false],
    ['smart-v9', false],
    ['smart-v10', false],
    ['pair-v16', false],
    ['pair-v17', true],
    ['pair-v18', true],
    ['pair-v19', true],
    ['pair-v20', true],
    ['pair-v21', true],
    ['pair-v22', true],
    ['pair-v23', true],
    ['pair-v24', true],
    ['pair-v25', true],
    ['pair-v26', true],
    ['pair-v27', true],
    ['pair-v28', true],
  ] as const)('reads the %s buy timestamp on the matched inclusion block (rescan %s)', async (policy, rescan) => {
    const h = harness(true);
    await expect(h.timed(policy, rescan ? undefined : h.inclusion)).resolves.toMatchObject({
      success: true,
      finalized: { blockHash: h.inclusion, blockTimestamp: 1797343620000 },
    });
    expect(h.client.at).toHaveBeenCalledTimes(1);
    expect(h.client.at.mock.calls[0][0].toHex()).toBe(h.inclusion);
    expect(h.events).toHaveBeenCalledOnce();
    expect(h.timestamp).toHaveBeenCalledOnce();
  });

  it.each([false, true])('reads the verified v17 sale inclusion time for reentry (rescan %s)', async (rescan) => {
    const h = harness();
    await expect(h.timed('pair-v17', rescan ? undefined : h.inclusion)).resolves.toMatchObject({
      success: true,
      finalized: { blockHash: h.inclusion, blockTimestamp: 1797343620000 },
    });
    expect(h.client.at.mock.calls[0][0].toHex()).toBe(h.inclusion);
    expect(h.timestamp).toHaveBeenCalledOnce();
  });

  it('does not read sale time for v16 or for a failed v17 sale', async () => {
    const h = harness();
    await expect(h.timed('pair-v16')).resolves.toMatchObject({ success: true });
    h.records.splice(4, 2, h.event('system', 'ExtrinsicFailed', []));
    await expect(h.timed('pair-v17')).resolves.toMatchObject({ success: false });
    expect(h.timestamp).not.toHaveBeenCalled();
  });

  it('rejects a missing or malformed v17 sale time without substituting the reconciliation clock', async () => {
    const h = harness();
    h.timestamp.mockRejectedValueOnce(new Error('unavailable')).mockResolvedValueOnce('0');
    await expect(h.timed('pair-v17', h.inclusion)).rejects.toThrow('bots.errors.network');
    await expect(h.timed('pair-v17', h.inclusion)).rejects.toThrow('bots.errors.receipt');
  });

  it.each(['smart-v5', 'smart-v6', 'smart-v7', 'smart-v8', 'smart-v9', 'smart-v10'] as const)(
    'skips the block timestamp on older approvals, %s sales and failed purchases',
    async (policy) => {
      const h = harness(true);
      await expect(h.timed('smart-v4')).resolves.toMatchObject({ success: true });
      h.records.splice(4, 2, h.event('system', 'ExtrinsicFailed', []));
      await expect(h.timed(policy)).resolves.toMatchObject({ success: false });
      expect(h.timestamp).not.toHaveBeenCalled();
      const sale = harness();
      await expect(sale.timed(policy)).resolves.toMatchObject({ success: true });
      expect(sale.timestamp).not.toHaveBeenCalled();
    }
  );

  it.each(['', '0', '-1', '9007199254740992', '1.2', '1e12'])('rejects malformed block time %s', async (time) => {
    for (const policy of ['smart-v5', 'smart-v6', 'smart-v7', 'smart-v8', 'smart-v9', 'smart-v10'] as const) {
      const h = harness(true);
      h.timestamp.mockResolvedValueOnce(time);
      await expect(h.timed(policy)).rejects.toThrow('bots.errors.receipt');
    }
  });

  it('rejects a node change during the same-state purchase timestamp read', async () => {
    const h = harness(true);
    h.timestamp.mockImplementationOnce(async () => {
      wallet.api = null;
      return '1797343620000';
    });
    await expect(h.timed('smart-v5')).rejects.toThrow('bots.errors.session');
  });

  it('credits only the matched finalized extrinsic and its actual output and paid fee', async () => {
    const h = harness();
    const before = structuredClone(h.order);
    await expect(h.read()).resolves.toEqual({
      success: true,
      outputCodec: '230000000000000000',
      actualFeeCodec: '91000000000000000',
      finalized: {
        blockHash: h.inclusion,
        blockNumber: 100,
        extrinsicIndex: 1,
        txHash: h.txHash,
        signedEnvelopeDigest: h.order.signedEnvelopeDigest,
      },
    });
    expect(h.client.rpc.chain.getBlockHash).toHaveBeenCalledWith(100);
    expect(h.client.at.mock.calls[0][0].toHex()).toBe(h.inclusion);
    expect(h.events).toHaveBeenCalledOnce();
    expect(h.order).toEqual(before);
  });

  it('finds a retained submitted signature by scanning only canonical finalized blocks', async () => {
    const h = harness();
    await expect(h.scan()).resolves.toMatchObject({
      success: true,
      finalized: { blockNumber: 100, extrinsicIndex: 1 },
    });
    // From eight blocks before signing, in groups of eight. Nothing above the finalized height is read. The block
    // of the order is asked for once more, because it has to be canonical at the end as well,
    // and the finalized head after it.
    expect(h.client.rpc.chain.getBlockHash.mock.calls.map(([height]) => height)).toEqual([
      90, 91, 92, 93, 94, 95, 96, 97, 98, 99, 100, 101, 102, 103, 104, 105, 100, 105,
    ]);
    expect(h.events).toHaveBeenCalledOnce();
  });

  it('retains a failed swap fee without crediting unrelated successful output', async () => {
    const h = harness();
    h.records.splice(4, 2, h.event('system', 'ExtrinsicFailed', []));
    await expect(h.read()).resolves.toMatchObject({
      success: false,
      outputCodec: '0',
      actualFeeCodec: '91000000000000000',
      finalized: { blockNumber: 100, extrinsicIndex: 1 },
    });
  });

  it('reads actual sell-side proceeds and the separately reported XOR network fee', async () => {
    const h = harness();
    h.order.inputAsset = XOR.address;
    h.order.outputAsset = kusd;
    h.order.inputCodec = '120000000000000000';
    h.order.minOutputCodec = '900000000000000000';
    h.records[4] = h.event('liquidityProxy', 'Exchange', [
      account,
      '0',
      XOR.address,
      kusd,
      h.order.inputCodec,
      '950000000000000000',
    ]);
    await expect(h.read()).resolves.toMatchObject({
      success: true,
      outputCodec: '950000000000000000',
      actualFeeCodec: '91000000000000000',
    });
  });

  it('does not accept a callback block above the independently read finalized height', async () => {
    const h = harness();
    h.setFinalizedHeight(99);
    await expect(h.read()).resolves.toBeNull();
    expect(h.client.rpc.chain.getBlock).not.toHaveBeenCalled();
    expect(h.client.at).not.toHaveBeenCalled();
  });

  it('gives no result for an orphaned callback hash even when its header has an eligible height', async () => {
    const h = harness();
    await expect(h.read(`0x${'a'.repeat(64)}`)).resolves.toBeNull();
    // Another block than the hinted one is neither read nor booked. The next check looks without the hint.
    expect(h.client.rpc.chain.getBlock).not.toHaveBeenCalled();
    expect(h.client.at).not.toHaveBeenCalled();
    await expect(h.scan()).resolves.toMatchObject({ success: true, finalized: { blockNumber: 100 } });
  });

  it('gives no result for a hint when the node does not know its height yet', async () => {
    const h = harness();
    // The client decodes the node's null as a hash of zeros.
    h.client.rpc.chain.getBlockHash.mockResolvedValueOnce(hex(`0x${'0'.repeat(64)}`));
    await expect(h.read()).resolves.toBeNull();
    expect(h.client.rpc.chain.getBlock).not.toHaveBeenCalled();
  });

  it('does not substitute another extrinsic or its events when the recorded hash is absent', async () => {
    const h = harness();
    h.block.extrinsics.splice(1, 1);
    await expect(h.read()).resolves.toBeNull();
    expect(h.client.at).not.toHaveBeenCalled();
  });

  it('rejects events belonging only to the neighboring extrinsic', async () => {
    const h = harness();
    h.records.splice(3);
    await expect(h.read()).rejects.toThrow('bots.errors.receipt');
  });

  it.each(['unsigned', 'signer', 'call', 'digest', 'bytes'] as const)(
    'rejects %s envelope evidence before reading settlement events',
    async (fault) => {
      const h = harness();
      if (fault === 'unsigned') h.transaction.isSigned = false;
      if (fault === 'signer') h.transaction.signer = { toString: () => otherAccount };
      if (fault === 'call') h.transaction.method = hex('0xabcd');
      if (fault === 'digest') h.order.signedEnvelopeDigest = '0'.repeat(64);
      if (fault === 'bytes') {
        h.transaction.toHex = () => '0x070809';
        h.order.signedEnvelopeDigest = envelopeDigest(h.transaction.toHex());
      }
      await expect(h.read()).rejects.toThrow('bots.errors.receipt');
      expect(h.client.at).not.toHaveBeenCalled();
    }
  );

  it.each(['caller', 'pair', 'input', 'fee-asset', 'duplicate-swap', 'duplicate-fee', 'conflicting-outcome'] as const)(
    'rejects mismatched %s in the included extrinsic events',
    async (fault) => {
      const h = harness();
      const swapData = Array.from(h.records[4].event.data);
      if (fault === 'caller') swapData[0] = otherAccount;
      if (fault === 'pair') swapData[3] = kusd;
      if (fault === 'input') swapData[4] = '1';
      h.records[4].event.data = swapData;
      if (fault === 'fee-asset') h.records[3] = h.event('xorFee', 'FeeWithdrawn', [account, kusd, '1']);
      if (fault === 'duplicate-swap') h.records.push(h.records[4]);
      if (fault === 'duplicate-fee') h.records.push(h.records[3]);
      if (fault === 'conflicting-outcome') h.records.push(h.event('system', 'ExtrinsicFailed', []));
      await expect(h.read()).rejects.toThrow('bots.errors.receipt');
    }
  );

  it.each(['height', 'hash', 'duplicate-transaction'] as const)(
    'rejects inconsistent included block %s',
    async (fault) => {
      const h = harness();
      // The header that the hint names is right. Only the block that comes with it says another height.
      if (fault === 'height') h.block.header = { ...h.header, number: { toNumber: () => 101 } };
      if (fault === 'hash') h.header.hash = hex(blockHash(101));
      if (fault === 'duplicate-transaction') h.block.extrinsics.push(h.transaction);
      await expect(h.read()).rejects.toThrow('bots.errors.receipt');
      expect(h.client.at).not.toHaveBeenCalled();
    }
  );

  it.each(['txHash', 'signedAtBlock', 'signedEnvelopeDigest', 'signedCallHex'] as const)(
    'leaves an order without retained %s unresolved without making RPC requests',
    async (field) => {
      const h = harness();
      delete h.order[field];
      await expect(h.read()).resolves.toBeNull();
      expect(h.client.rpc.chain.getFinalizedHead).not.toHaveBeenCalled();
    }
  );

  it('rejects a wallet RPC replacement while finalized events are being read', async () => {
    const h = harness();
    h.events.mockImplementationOnce(async () => {
      wallet.api = { ...h.client };
      return h.records;
    });
    await expect(h.read()).rejects.toThrow('bots.errors.session');
  });

  it('stops scanning after timeout when an outstanding block RPC eventually returns', async () => {
    vi.useFakeTimers();
    const h = harness();
    type BlockReply = Awaited<ReturnType<typeof h.client.rpc.chain.getBlock>>;
    let release!: (block: BlockReply) => void;
    h.client.rpc.chain.getBlock.mockImplementationOnce(
      () =>
        new Promise<BlockReply>((resolve) => {
          release = resolve;
        })
    );
    const observed = h.scan().catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.client.rpc.chain.getBlock).toHaveBeenCalledTimes(16);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await observed).toEqual(new Error('bots.errors.pending'));
    const requestsAtTimeout = h.client.rpc.chain.getBlockHash.mock.calls.length;
    release({
      block: {
        header: { hash: hex(blockHash(90)), number: { toNumber: () => 90 }, parentHash: hex(blockHash(89)) },
        extrinsics: [],
      },
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(h.client.rpc.chain.getBlockHash).toHaveBeenCalledTimes(requestsAtTimeout);
    expect(h.client.at).not.toHaveBeenCalled();
    await expect(h.read()).resolves.toMatchObject({ success: true, finalized: { blockNumber: 100 } });
  });

  it('stops after a late finalized-head reply and allows a subsequent fresh receipt read', async () => {
    vi.useFakeTimers();
    const h = harness();
    let release!: (head: ReturnType<typeof hex>) => void;
    h.client.rpc.chain.getFinalizedHead.mockImplementationOnce(
      () =>
        new Promise<ReturnType<typeof hex>>((resolve) => {
          release = resolve;
        })
    );
    const observed = h.read().catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await observed).toEqual(new Error('bots.errors.pending'));
    release(hex(blockHash(105)));
    await vi.advanceTimersByTimeAsync(0);
    expect(h.client.rpc.chain.getHeader).not.toHaveBeenCalled();
    expect(h.client.at).not.toHaveBeenCalled();
    await expect(h.read()).resolves.toMatchObject({ success: true, actualFeeCodec: '91000000000000000' });
  });

  it('discards late event records after timeout and permits fresh canonical accounting', async () => {
    vi.useFakeTimers();
    const h = harness();
    let release!: (events: BotChainEvent[]) => void;
    h.events.mockImplementationOnce(
      () =>
        new Promise<BotChainEvent[]>((resolve) => {
          release = resolve;
        })
    );
    const observed = h.read().catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.events).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await observed).toEqual(new Error('bots.errors.pending'));
    const phaseRead = vi.fn(() => h.records[0].phase);
    release([
      {
        event: h.records[0].event,
        get phase() {
          return phaseRead();
        },
      },
      ...h.records.slice(1),
    ]);
    await vi.advanceTimersByTimeAsync(0);
    expect(phaseRead).not.toHaveBeenCalled();
    await expect(h.read()).resolves.toMatchObject({
      success: true,
      outputCodec: '230000000000000000',
      actualFeeCodec: '91000000000000000',
    });
  });
});

describe('finalized scan of an order that is not found', () => {
  type Block = Awaited<ReturnType<ReturnType<typeof harness>['client']['rpc']['chain']['getBlock']>>;
  type Reader = (hash: ReturnType<typeof hex>) => Promise<Block>;
  const heightOf = (hash: ReturnType<typeof hex>) => Number.parseInt(hash.toHex().slice(2), 16);
  const headerAt = (height: number, parent = height - 1) => ({
    hash: hex(blockHash(height)),
    number: { toNumber: () => height },
    parentHash: hex(blockHash(parent)),
  });

  /**
   * The order was read at block 98 and its era ends at block 170, so blocks 26 to 172 decide.
   * `at` places the signed order in one block. Without it, no block contains the order.
   */
  function scan(finalizedHeight: number, at?: number) {
    const h = harness();
    h.order.expiresAtBlock = 170;
    h.setFinalizedHeight(finalizedHeight);
    let reading = 0;
    let concurrent = 0;
    const chain: Reader = async (hash) => {
      concurrent = Math.max(concurrent, ++reading);
      await Promise.resolve();
      reading--;
      const height = heightOf(hash);
      const [unrelated] = h.block.extrinsics;
      return { block: { header: headerAt(height), extrinsics: height === at ? [unrelated, h.transaction] : [] } };
    };
    h.client.rpc.chain.getBlock.mockImplementation(chain);
    return {
      ...h,
      chain,
      concurrent: () => concurrent,
      heights: () => h.client.rpc.chain.getBlockHash.mock.calls.map(([height]) => height),
      /** Answer the question which block is at the finalized head's height, 500, in another way. */
      nameHead: (reply: () => Promise<ReturnType<typeof hex>>) =>
        h.client.rpc.chain.getBlockHash.mockImplementation(async (height) =>
          height === 500 ? reply() : hex(blockHash(height))
        ),
      /** Answer one height differently and leave every other block as it is. */
      answer: (height: number, reply: () => Promise<Block>) =>
        h.client.rpc.chain.getBlock.mockImplementation((hash) => (heightOf(hash) === height ? reply() : chain(hash))),
    };
  }
  const expiry = (finalizedBlock: number, scannedFrom: number, scannedThrough: number) => ({
    success: false,
    outputCodec: '0',
    actualFeeCodec: '0',
    expired: { finalizedBlock, scannedFrom, scannedThrough },
  });

  it('proves expiry only after reading every block of the window once, at most sixteen at a time', async () => {
    const h = scan(500);
    await expect(h.scan()).resolves.toEqual(expiry(500, 26, 172));
    // Every block once, then the last height again to confirm that it is still canonical, and the finalized head's.
    expect(h.heights()).toEqual([...Array.from({ length: 147 }, (_, i) => 26 + i), 172, 500]);
    expect(h.client.rpc.chain.getBlock).toHaveBeenCalledTimes(147);
    expect(h.concurrent()).toBe(16);
    expect(h.client.at).not.toHaveBeenCalled();
    // A second call reads everything again and never reuses the first scan.
    await h.scan();
    expect(h.client.rpc.chain.getBlock).toHaveBeenCalledTimes(294);
  });

  it('gives no result one finalized block before the window ends', async () => {
    const short = scan(171);
    await expect(short.scan()).resolves.toBeNull();
    // Nothing could be proved yet, so only the blocks near the signing height are read.
    expect(short.heights()).toEqual(Array.from({ length: 82 }, (_, i) => 90 + i));
    expect(short.client.rpc.chain.getFinalizedHead).toHaveBeenCalledOnce();
    await expect(scan(172).scan()).resolves.toEqual(expiry(172, 26, 172));
    const early = scan(89);
    await expect(early.scan()).resolves.toBeNull();
    expect(early.client.rpc.chain.getBlock).not.toHaveBeenCalled();
  });

  it('keeps the old outer limit for an order signed before the era was stored', async () => {
    const before = scan(227);
    delete before.order.expiresAtBlock;
    await expect(before.scan()).resolves.toBeNull();
    expect(before.heights()[0]).toBe(90);
    const after = scan(228);
    delete after.order.expiresAtBlock;
    await expect(after.scan()).resolves.toEqual(expiry(228, 26, 228));
  });

  it.each([26, 27, 89, 90, 99, 169, 172])('settles an order found in block %i of the window', async (height) => {
    const h = scan(500, height);
    await expect(h.scan()).resolves.toMatchObject({
      success: true,
      outputCodec: '230000000000000000',
      actualFeeCodec: '91000000000000000',
      finalized: { blockNumber: height, extrinsicIndex: 1 },
    });
    // Beyond the blocks that were scanned, only the finalized head is named, at the end.
    expect(Math.max(...h.heights().slice(0, -1))).toBeLessThan(height + 16);
    expect(h.heights().at(-1)).toBe(500);
  });

  it.each([-1, 98, 106])(
    'still finds an order whose era end was damaged to %i, but never lets it expire',
    async (end) => {
      const found = scan(500, 150);
      found.order.expiresAtBlock = end;
      await expect(found.scan()).resolves.toMatchObject({ success: true, finalized: { blockNumber: 150 } });
      const absent = scan(500);
      absent.order.expiresAtBlock = end;
      await expect(absent.scan()).resolves.toBeNull();
      expect(absent.heights()[0]).toBe(90);
    }
  );

  it('gives no result when finality is behind the last scanned block at the end', async () => {
    for (const [height, result] of [
      [171, null],
      [Number.NaN, null],
      [172, expiry(500, 26, 172)],
    ] as const) {
      const h = scan(500);
      // A reconnect in mid-scan reached a node that is behind.
      h.answer(172, async () => {
        h.setFinalizedHeight(height);
        return { block: { header: headerAt(172), extrinsics: [] } };
      });
      await expect(h.scan()).resolves.toEqual(result);
    }
  });

  it('gives no result when the last scanned block is no longer the canonical one', async () => {
    const h = scan(500);
    const reads: number[] = [];
    h.client.rpc.chain.getBlockHash.mockImplementation(async (height) => {
      reads.push(height);
      const again = reads.filter((item) => item === height).length > 1;
      return hex(again ? `0x${'a'.repeat(64)}` : blockHash(height));
    });
    await expect(h.scan()).resolves.toBeNull();
    expect(reads.slice(-3)).toEqual([172, 172, 500]);
  });

  const fork = `0x${'a'.repeat(64)}`;
  /** What a node answers for a height that it has not reached. */
  const unknown = `0x${'0'.repeat(64)}`;

  it.each([
    ['another block', fork],
    ['no block', unknown],
  ])("proves nothing while the node names %s at its finalized head's height", async (_name, named) => {
    const h = scan(500);
    h.nameHead(async () => hex(named));
    await expect(h.scan()).resolves.toBeNull();
    h.nameHead(async () => hex(blockHash(500)));
    await expect(h.scan()).resolves.toEqual(expiry(500, 26, 172));
  });

  it('proves nothing when the finalized head is another block at the last scanned height', async () => {
    const h = scan(172);
    h.setFinalizedHeight(172, fork);
    // The node named its own chain during the scan, and the fork's block when it was asked about the head.
    const named = [blockHash(172), blockHash(172), fork];
    h.client.rpc.chain.getBlockHash.mockImplementation(async (height) =>
      hex(height === 172 ? named.shift()! : blockHash(height))
    );
    await expect(h.scan()).resolves.toBeNull();
    expect(named).toEqual([]);
    const honest = scan(172);
    await expect(honest.scan()).resolves.toEqual(expiry(172, 26, 172));
  });

  it.each(['head', 'header', 'hash', 'name'] as const)(
    'still proves expiry when finality moves on after the final %s read',
    async (step) => {
      const h = scan(500);
      const { chain } = h.client.rpc;
      h.answer(172, async () => {
        const read =
          step === 'head' ? chain.getFinalizedHead : step === 'header' ? chain.getHeader : chain.getBlockHash;
        const answer = read.getMockImplementation()! as (...args: unknown[]) => Promise<unknown>;
        (read as ReturnType<typeof vi.fn>).mockImplementation(async (...args: unknown[]) => {
          const result = await answer(...args);
          if (step !== 'name' || args[0] === 500) h.setFinalizedHeight(502);
          return result;
        });
        return { block: { header: headerAt(172), extrinsics: [] } };
      });
      await expect(h.scan()).resolves.toEqual(expiry(500, 26, 172));
      expect(h.heights().at(-1)).toBe(500);
    }
  );

  it.each(['head', 'header', 'hash', 'name'] as const)('gives no result when the final %s read fails', async (step) => {
    const h = scan(500);
    const { chain } = h.client.rpc;
    h.answer(172, async () => {
      const failure = new Error('unavailable');
      if (step === 'head') chain.getFinalizedHead.mockRejectedValueOnce(failure);
      if (step === 'header') chain.getHeader.mockRejectedValueOnce(failure);
      if (step === 'hash') chain.getBlockHash.mockRejectedValueOnce(failure);
      if (step === 'name') h.nameHead(() => Promise.reject(failure));
      return { block: { header: headerAt(172), extrinsics: [] } };
    });
    await expect(h.scan()).rejects.toThrow('bots.errors.network');
  });

  it.each([
    ['a new order', 170, 47, expiry(500, 26, 172)],
    ['a legacy order', undefined, 59, expiry(500, 26, 228)],
  ] as const)(
    'proves expiry of %s within the limit when every request takes 500 ms',
    async (_case, end, rounds, result) => {
      vi.useFakeTimers();
      const slow = (latency: number) => {
        const h = scan(500);
        h.order.expiresAtBlock = end;
        const { chain } = h.client.rpc;
        // As measured with the real API: decoding a header or a block first reads its header and runtime version.
        const requests = { getFinalizedHead: 1, getHeader: 2, getBlockHash: 1, getBlock: 3 };
        for (const name of ['getFinalizedHead', 'getHeader', 'getBlockHash', 'getBlock'] as const) {
          const read = chain[name].getMockImplementation() as (...args: unknown[]) => Promise<unknown>;
          (chain[name] as ReturnType<typeof vi.fn>).mockImplementation(async (...args: unknown[]) => {
            await new Promise((resolve) => setTimeout(resolve, latency * requests[name]));
            return read(...args);
          });
        }
        const seen = vi.fn();
        void h.scan().then(seen, seen);
        return seen;
      };
      const seen = slow(500);
      await vi.advanceTimersByTimeAsync(rounds * 500 - 1);
      expect(seen).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(seen).toHaveBeenCalledWith(result);
      // A slower connection proves nothing and leaves the order pending.
      const late = slow(1000);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(late).toHaveBeenCalledWith(new Error('bots.errors.pending'));
    }
  );

  it('does not let a failed read of a later block hide the order', async () => {
    const h = scan(500, 99);
    h.answer(101, () => Promise.reject(new Error('unavailable')));
    await expect(h.scan()).resolves.toMatchObject({ success: true, finalized: { blockNumber: 99 } });
  });

  it.each([26, 90, 131, 172])(
    'gives no result when block %i cannot be read, and a later scan with working reads succeeds',
    async (height) => {
      const h = scan(500);
      h.answer(height, () => Promise.reject(new Error('unavailable')));
      await expect(h.scan()).rejects.toThrow('bots.errors.network');
      h.client.rpc.chain.getBlock.mockImplementation(h.chain);
      h.client.rpc.chain.getBlock.mockClear();
      await expect(h.scan()).resolves.toEqual(expiry(500, 26, 172));
      expect(h.client.rpc.chain.getBlock).toHaveBeenCalledTimes(147);
    }
  );

  it('gives no result when a canonical hash cannot be read', async () => {
    const h = scan(500);
    h.client.rpc.chain.getBlockHash.mockImplementation(async (height) => {
      if (height === 140) throw new Error('unavailable');
      return hex(blockHash(height));
    });
    await expect(h.scan()).rejects.toThrow('bots.errors.network');
  });

  /** What the client makes of a node that knows a block's header and answers null for the block. */
  const withoutBody = async (): Promise<Block> => ({
    block: {
      header: {
        hash: hex(`0x${'0'.repeat(64)}`),
        number: { toNumber: () => 0 },
        parentHash: hex(`0x${'0'.repeat(64)}`),
      },
      extrinsics: [],
    },
  });

  it.each([26, 100, 131, 172])(
    'proves nothing while the node has no body of block %i, and proves expiry once it has',
    async (height) => {
      const h = scan(500);
      h.answer(height, withoutBody);
      await expect(h.scan()).rejects.toThrow('bots.errors.network');
      h.client.rpc.chain.getBlock.mockImplementation(h.chain);
      await expect(h.scan()).resolves.toEqual(expiry(500, 26, 172));
    }
  );

  it('waits for the body of the hinted block and settles the order once the node has it', async () => {
    const h = scan(500, 100);
    h.answer(100, withoutBody);
    await expect(h.read(blockHash(100))).rejects.toThrow('bots.errors.network');
    await expect(h.scan()).rejects.toThrow('bots.errors.network');
    expect(h.client.at).not.toHaveBeenCalled();
    h.client.rpc.chain.getBlock.mockImplementation(h.chain);
    await expect(h.read(blockHash(100))).resolves.toMatchObject({ success: true, finalized: { blockNumber: 100 } });
  });

  it('does not let a missing body of a later block hide the order', async () => {
    const h = scan(500, 99);
    h.answer(101, withoutBody);
    await expect(h.scan()).resolves.toMatchObject({ success: true, finalized: { blockNumber: 99 } });
  });

  it.each([27, 91, 98, 172])('gives no result when block %i does not follow the block before it', async (height) => {
    const h = scan(500);
    h.answer(height, async () => ({ block: { header: headerAt(height, height + 1000), extrinsics: [] } }));
    await expect(h.scan()).resolves.toBeNull();
  });

  it('settles an order found after a broken link, because a verified receipt needs no expiry proof', async () => {
    const h = scan(500, 120);
    h.answer(100, async () => ({ block: { header: headerAt(100, 7), extrinsics: [] } }));
    await expect(h.scan()).resolves.toMatchObject({ success: true, finalized: { blockNumber: 120 } });
  });

  describe('the second look at a block that holds the order', () => {
    const read = (h: ReturnType<typeof scan>, hint: boolean) => (hint ? h.read(blockHash(100)) : h.scan());
    const hints = [
      ['found by the scan', false],
      ['found through a finality hint', true],
    ] as const;
    /** Something happens after everything was read from the block, right before the second look. */
    const beforeSecondLook = (h: ReturnType<typeof scan>, act: () => void) =>
      h.events.mockImplementationOnce(async () => {
        act();
        return h.records;
      });

    it.each(hints)('settles an order %s once the block is final and canonical both times', async (_name, hint) => {
      const h = scan(500, 100);
      await expect(read(h, hint)).resolves.toMatchObject({ success: true, finalized: { blockNumber: 100 } });
      // Final head and its height, twice, and the canonical hash of this block, twice. The head's own hash is last.
      expect(h.client.rpc.chain.getFinalizedHead).toHaveBeenCalledTimes(2);
      expect(h.heights().filter((height) => height === 100)).toHaveLength(2);
      expect(h.heights().slice(-2)).toEqual([100, 500]);
    });

    it.each(
      hints.flatMap(([name, hint]) =>
        (
          [
            [99, null],
            [Number.NaN, null],
            [100, { success: true, finalized: { blockNumber: 100 } }],
          ] as const
        ).map(([height, result]) => [name, height, hint, result] as const)
      )
    )('judges an order %s when the node says that block %d is the final one', async (_name, height, hint, result) => {
      const h = scan(500, 100);
      // A reconnect reached a node that is behind.
      beforeSecondLook(h, () => h.setFinalizedHeight(height));
      if (result) await expect(read(h, hint)).resolves.toMatchObject(result);
      else await expect(read(h, hint)).resolves.toBeNull();
      expect(h.events).toHaveBeenCalledOnce();
    });

    it.each(hints)('leaves an order %s open when its block is not canonical any more', async (_name, hint) => {
      const h = scan(500, 100);
      beforeSecondLook(h, () =>
        h.client.rpc.chain.getBlockHash.mockImplementation(async (height) =>
          hex(height === 100 ? `0x${'a'.repeat(64)}` : blockHash(height))
        )
      );
      await expect(read(h, hint)).resolves.toBeNull();
      expect(h.events).toHaveBeenCalledOnce();
      // It is looked for again, and settled when the node agrees with itself.
      h.client.rpc.chain.getBlockHash.mockImplementation(async (height) => hex(blockHash(height)));
      await expect(h.scan()).resolves.toMatchObject({ success: true, finalized: { blockNumber: 100 } });
    });

    it.each(
      hints.flatMap(([name, hint]) =>
        [
          ['another block', fork],
          ['no block', unknown],
        ].map(([what, named]) => [name, what, hint, named] as const)
      )
    )("leaves an order %s open while the node names %s at its finalized head's height", async (_n, _w, hint, named) => {
      const h = scan(500, 100);
      beforeSecondLook(h, () => h.nameHead(async () => hex(named)));
      await expect(read(h, hint)).resolves.toBeNull();
      expect(h.events).toHaveBeenCalledOnce();
      h.nameHead(async () => hex(blockHash(500)));
      await expect(read(h, hint)).resolves.toMatchObject({ success: true, finalized: { blockNumber: 100 } });
    });

    it.each(
      hints.flatMap(([name, hint]) =>
        (
          [
            ['another block at its height', 100, fork],
            ['its own hash one block lower', 99, blockHash(100)],
            ['its own hash without a height', Number.NaN, blockHash(100)],
          ] as const
        ).map(([what, height, hash]) => [name, what, hint, height, hash] as const)
      )
    )('leaves an order %s open when the finalized head is %s', async (_name, _what, hint, height, hash) => {
      const h = scan(500, 100);
      // Every other answer fits: the block is named as canonical once more, and the head by its own height.
      beforeSecondLook(h, () => {
        h.setFinalizedHeight(height, hash);
        h.client.rpc.chain.getBlockHash.mockResolvedValueOnce(hex(blockHash(100))).mockResolvedValueOnce(hex(hash));
      });
      await expect(read(h, hint)).resolves.toBeNull();
      expect(h.events).toHaveBeenCalledOnce();
    });

    it('leaves an order open that was found after a broken link when the node is behind at the end', async () => {
      const h = scan(500, 120);
      h.answer(100, async () => ({ block: { header: headerAt(100, 7), extrinsics: [] } }));
      beforeSecondLook(h, () => h.setFinalizedHeight(119));
      await expect(h.scan()).resolves.toBeNull();
    });

    it.each(
      hints.flatMap(([name, hint]) =>
        (['head', 'header', 'hash', 'name'] as const).map((step) => [name, step, hint] as const)
      )
    )('gives no result for an order %s when the %s read fails', async (_name, step, hint) => {
      const h = scan(500, 100);
      const { chain } = h.client.rpc;
      beforeSecondLook(h, () => {
        const failure = new Error('unavailable');
        if (step === 'head') chain.getFinalizedHead.mockRejectedValueOnce(failure);
        if (step === 'header') chain.getHeader.mockRejectedValueOnce(failure);
        if (step === 'hash') chain.getBlockHash.mockRejectedValueOnce(failure);
        if (step === 'name') h.nameHead(() => Promise.reject(failure));
      });
      await expect(read(h, hint)).rejects.toThrow('bots.errors.network');
    });

    it.each(['client', 'connection', 'genesis'] as const)(
      'gives no result when the %s changes during it',
      async (change) => {
        const h = scan(500, 100);
        beforeSecondLook(h, () =>
          h.client.rpc.chain.getBlockHash.mockImplementationOnce(async (height) => {
            if (change === 'client') wallet.api = { ...h.client };
            if (change === 'connection') h.client.isConnected = false;
            if (change === 'genesis') h.client.genesisHash = hex(`0x${'e'.repeat(64)}`);
            return hex(blockHash(height));
          })
        );
        await expect(h.scan()).rejects.toThrow('bots.errors.session');
      }
    );
  });

  it.each([
    ['the finalized head', (h: ReturnType<typeof scan>) => h.client.rpc.chain.getFinalizedHead],
    ['the finalized header', (h: ReturnType<typeof scan>) => h.client.rpc.chain.getHeader],
    ['a canonical hash', (h: ReturnType<typeof scan>) => h.client.rpc.chain.getBlockHash],
    ['a block', (h: ReturnType<typeof scan>) => h.client.rpc.chain.getBlock],
    ['the state of the block', (h: ReturnType<typeof scan>) => h.client.at],
    ['the events', (h: ReturnType<typeof scan>) => h.events],
  ] as const)('says that the node did not answer when %s cannot be read', async (_name, request) => {
    const h = scan(500, 100);
    const read = request(h) as unknown as ReturnType<typeof vi.fn>;
    read.mockRejectedValueOnce(new Error('1006: Abnormal Closure'));
    await expect(h.read(blockHash(100))).rejects.toThrow('bots.errors.network');
  });

  it('keeps the reason of a check that fails on what the node answered', async () => {
    const h = scan(500, 100);
    h.records.pop();
    await expect(h.read(blockHash(100))).rejects.toThrow('bots.errors.receipt');
  });

  it.each(['height', 'hash'] as const)('rejects a block that answers with another %s', async (fault) => {
    const h = scan(500);
    h.answer(130, async () => ({
      block: {
        header: {
          ...headerAt(130),
          ...(fault === 'height' ? { number: { toNumber: () => 131 } } : { hash: hex(blockHash(131)) }),
        },
        extrinsics: [],
      },
    }));
    await expect(h.scan()).rejects.toThrow('bots.errors.receipt');
  });

  it.each([
    ['another client in the middle', 130, 'client'],
    ['another client at the last block', 172, 'client'],
    ['a lost connection at the last block', 172, 'connection'],
    ['another chain at the last block', 172, 'genesis'],
  ] as const)('gives no result after %s', async (_case, height, change) => {
    const h = scan(500);
    h.answer(height, async () => {
      // Answer after the rest of the chunk was judged, so at the last block only the final check is left.
      await new Promise((resolve) => setTimeout(resolve, 5));
      if (change === 'client') wallet.api = { ...h.client };
      if (change === 'connection') h.client.isConnected = false;
      if (change === 'genesis') h.client.genesisHash = hex(`0x${'e'.repeat(64)}`);
      return { block: { header: headerAt(height), extrinsics: [] } };
    });
    await expect(h.scan()).rejects.toThrow('bots.errors.session');
  });

  it('never treats a single candidate block as proof of expiry', async () => {
    const h = scan(500);
    await expect(h.read()).resolves.toBeNull();
    expect(h.heights()).toEqual([100]);
  });

  it('gives no result when the scan runs out of time at its last block', async () => {
    vi.useFakeTimers();
    const h = scan(500);
    let release!: () => void;
    h.answer(172, async () => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return { block: { header: headerAt(172), extrinsics: [] } };
    });
    const observed = h.scan().catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await observed).toEqual(new Error('bots.errors.pending'));
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(await observed).toEqual(new Error('bots.errors.pending'));
  });
});
