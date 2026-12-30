// @vitest-environment node
/**
 * Encoded orders of the local-chain tests, built offline from the metadata of runtime 142. No network: the lengths and
 * the bytes of the call must match those of the app.
 */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import type { ApiPromise } from '@polkadot/api';
import { Keyring } from '@polkadot/keyring';
import { Metadata, TypeRegistry } from '@polkadot/types';
import { expandMetadata } from '@polkadot/types/metadata';
import type { GenericExtrinsic } from '@polkadot/types';
import { cryptoWaitReady } from '@polkadot/util-crypto';
import { beforeAll, expect, it, vi } from 'vitest';
import { buildSwapCall, type SwapCallFactory } from '@/features/agent-trading/swap-call';
import type { AgentSwapQuote } from '@/features/agent-trading/types';
import { DAI, parseAmount, XOR } from '../../../../scripts/chain-tests/lib/amounts';
import { compactBytes, swapBytes } from '../../../../scripts/chain-tests/lib/encoding';
import { birthAt } from '../../../../scripts/chain-tests/lib/era';
import {
  caseBytes,
  fillers,
  LENGTH_CASES,
  lengthParts,
  NORMAL_BLOCK_BYTES,
} from '../../../../scripts/chain-tests/lib/lengths';
import {
  nextBlock,
  parseStatus,
  positionOf,
  quote,
  signOrder,
  submit,
  swapArguments,
  type SignedOrder,
  type SwapOrder,
} from '../../../../scripts/chain-tests/lib/orders';
import type { Rpc } from '../../../../scripts/chain-tests/lib/rpc';

type Call = { toHex(): string };
let swapCall: (...values: unknown[]) => Call;
let signedBytes: (call: Call, shape: { nonce: number; period: number; tip: bigint }) => number;
let offlineApi: (rpc: Rpc) => ApiPromise;
const trader = () => new Keyring({ type: 'sr25519', ss58Format: 69 }).addFromUri('//ChainTests//Trader');

beforeAll(async () => {
  await cryptoWaitReady();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const registry = new TypeRegistry();
  const metadata = new Metadata(
    registry,
    `0x${gunzipSync(readFileSync('src/lib/substrate/connection/sora-v2-142.bin')).toString('hex')}`
  );
  registry.setMetadata(metadata);
  swapCall = expandMetadata(registry, metadata).tx.liquidityProxy.swap as unknown as typeof swapCall;
  const pair = trader();
  const hash = `0x${'11'.repeat(32)}`;
  signedBytes = (call, { nonce, period, tip }) => {
    const extrinsic = registry.createType('Extrinsic', call, { version: 4 }) as unknown as GenericExtrinsic;
    extrinsic.sign(pair, {
      blockHash: hash,
      genesisHash: hash,
      era: registry.createType('ExtrinsicEra', period ? { current: 100, period } : '0x00'),
      nonce,
      tip,
      runtimeVersion: { specVersion: 142, transactionVersion: 134 } as never,
    });
    return extrinsic.toU8a().length;
  };
  offlineApi = (rpc) =>
    ({
      _rpcCore: { provider: rpc },
      registry,
      genesisHash: registry.createType('Hash', hash),
      runtimeVersion: { specVersion: 142, transactionVersion: 134 },
      tx: (call: Call) => registry.createType('Extrinsic', call, { version: 4 }),
    }) as unknown as ApiPromise;
});

const purchase: SwapOrder = { assetIn: XOR, assetOut: DAI, amount: { exactIn: 1n, minOut: 1n } };

it('builds the same call bytes as the app', () => {
  const asset = (address: string) => ({ address, decimals: 18, symbol: '', name: '' });
  const meta = (address: string, codec: string) => ({ asset: asset(address), decimals: 18, codec });
  const app = (side: 'input' | 'output', input: string, output: string, limit: string, liquiditySource?: string) =>
    buildSwapCall(
      swapCall as unknown as SwapCallFactory<Call>,
      {
        request: { side, liquiditySource },
        dexId: 0,
        assetIn: asset(XOR),
        assetOut: asset(DAI),
        amountInMeta: meta(XOR, input),
        amountOutMeta: meta(DAI, output),
        minMaxCodec: limit,
      } as unknown as AgentSwapQuote
    );
  const own = (order: Partial<SwapOrder>) => swapCall(...swapArguments({ ...purchase, ...order })).toHex();
  const [large, small] = [10n ** 22n + 7n, 3n];
  expect(own({ amount: { exactIn: large, minOut: small } })).toBe(app('input', `${large}`, '1', `${small}`).toHex());
  expect(own({ amount: { exactOut: large, maxIn: small } })).toBe(app('output', '1', `${large}`, `${small}`).toHex());
  expect(own({ sources: ['XYKPool'], filter: 'AllowSelected' })).toBe(app('input', '1', '1', '1', 'XYKPool').toHex());
});

it('predicts the encoded length of a signed swap', () => {
  const lengthOf = (nonce: number, period: number, tip = 0n) =>
    signedBytes(swapCall(...swapArguments(purchase)), { nonce, period, tip });
  // The calibration of the plan is a swap without an expiry. A live bot signs one byte more.
  expect(lengthOf(0, 0)).toBe(208);
  expect(lengthOf(0, 64)).toBe(209);
  for (const nonce of [0, 63, 64, 16_383, 16_384])
    for (const period of [0, 64])
      for (const tip of [0n, 63n, 64n, 16_383n, 16_384n, 2n ** 30n - 1n, 2n ** 30n, 10n ** 15n, 10n ** 18n])
        expect(swapBytes({ nonce, mortal: period > 0, tip })).toBe(lengthOf(nonce, period, tip));
});

it('covers eight or more encoded lengths in test c, and each prediction is exact', () => {
  const lengths = LENGTH_CASES.map((entry) => {
    const bytes = signedBytes(swapCall(...swapArguments(entry.order)), { nonce: 1, ...entry });
    expect(caseBytes(entry, 1), entry.id).toBe(bytes);
    return bytes;
  });
  const distinct = (values: number[]) => [...new Set(values)].sort((a, b) => a - b);
  expect(distinct(lengths)).toEqual([208, 209, 210, 211, 212, 213, 214, 215, 216, 249, 272, 410]);
  // The plan's formula has no tip, so the orders without one must reach the wanted number of lengths on their own.
  expect(distinct(lengths.filter((_, index) => !LENGTH_CASES[index].tip))).toEqual([
    208, 209, 210, 211, 212, 213, 214, 215, 216, 249, 272, 410,
  ]);
  expect(new Set(LENGTH_CASES.map(({ id }) => id)).size).toBe(LENGTH_CASES.length);
});

it('says where every byte of an order comes from', () => {
  for (const entry of LENGTH_CASES)
    for (const nonce of [0, 63, 64, 20_000]) {
      const parts = lengthParts(entry, nonce);
      expect(parts.reduce((sum, { bytes }) => sum + bytes, 0)).toBe(caseBytes(entry, nonce));
      expect(parts.every(({ bytes }) => bytes > 0)).toBe(true);
    }
  const long = LENGTH_CASES.find(({ id }) => id === '200-forbidden')!;
  expect(lengthParts(long, 1)).toEqual([
    { bytes: 208, from: 'swap without expiry, tip and source list' },
    { bytes: 1, from: 'expiry after 64 blocks' },
    { bytes: 200, from: '200 entries in the source list' },
    { bytes: 1, from: 'longer count of the source list' },
  ]);
});

it('measures compact integers like SCALE', () => {
  expect([0n, 63n, 64n, 16_383n, 16_384n, 2n ** 30n - 1n].map(compactBytes)).toEqual([1, 1, 2, 2, 4, 4]);
  expect([2n ** 30n, 2n ** 32n - 1n, 2n ** 32n, 2n ** 64n].map(compactBytes)).toEqual([5, 5, 6, 10]);
  expect(() => compactBytes(-1n)).toThrow();
});

it('fills a block almost completely and never more', () => {
  const { before, after } = fillers();
  const total = [...before, ...after].reduce((sum, size) => sum + size, 0);
  expect(before).toEqual([1_000_000, 1_000_000, 1_000_000, 1_000_000, 1_000_000]);
  expect(total).toBeGreaterThan(NORMAL_BLOCK_BYTES * 0.99);
  expect(total + (before.length + after.length) * 150 + 216).toBeLessThan(NORMAL_BLOCK_BYTES);
});

it('splits status events into name and hash', () => {
  expect(parseStatus('ready')).toEqual({ status: 'ready', detail: null });
  expect(parseStatus({ inBlock: '0xab' })).toEqual({ status: 'inBlock', detail: '0xab' });
  expect(parseStatus({ broadcast: ['peer'] })).toEqual({ status: 'broadcast', detail: null });
  expect(parseStatus(null)).toEqual({ status: 'unknown', detail: null });
});

const order: SignedOrder = {
  hex: '0xaabb',
  hash: '0x01',
  bytes: 2,
  nonce: 0,
  tip: 0n,
  era: null,
  birthHash: '0x00',
};
/** A node whose best block is `height()`, with one block content. */
const node = (height: () => number, extra: Partial<Rpc> = {}, extrinsics: string[] = []): Rpc => ({
  send: (async (method: string, [value]: unknown[]) => {
    if (method === 'chain_getBlockHash' || method === 'chain_getFinalizedHead') return `0x${value ?? height()}`;
    if (method === 'chain_getHeader') return { number: Number(String(value).slice(2)), parentHash: '0x' };
    if (method === 'chain_getBlock') return { block: { extrinsics } };
    throw new Error(method);
  }) as Rpc['send'],
  subscribe: async () => 1,
  unsubscribe: async () => true,
  ...extra,
});

it('records every status event and finds the order in its final block', async () => {
  const rpc = node(
    () => 12,
    {
      subscribe: async (type, method, params, callback) => {
        expect([type, method, params]).toEqual([
          'author_extrinsicUpdate',
          'author_submitAndWatchExtrinsic',
          ['0xaabb'],
        ]);
        ['ready', { inBlock: '0x12' }, { finalized: '0x12' }].forEach((status) => callback(null, status));
        return 'id';
      },
    },
    ['0x00', '0xaabb']
  );
  const submission = await submit(rpc, order);
  expect(submission).toMatchObject({ sentAt: 12, refusal: null });
  expect(submission.statuses.map(({ status }) => status)).toEqual(['ready', 'inBlock', 'finalized']);
  expect(await positionOf(rpc, submission, 1_000)).toEqual({ block: 12, hash: '0x12', index: 1 });
  const without = node(() => 12);
  await expect(positionOf(without, submission, 1_000)).rejects.toThrow('does not contain the order');
});

it('keeps a refusal as an answer and throws when the connection is lost', async () => {
  const failing = (answer: Error & { code?: number; data?: string }) => {
    const subscribe = async () => {
      throw answer;
    };
    return submit(
      node(() => 5, { subscribe }),
      order
    );
  };
  const refused = await failing(Object.assign(new Error('1010: Invalid'), { code: 1010, data: 'bad signature' }));
  expect(refused.refusal).toEqual({ code: 1010, message: '1010: Invalid', data: 'bad signature' });
  expect(
    await positionOf(
      node(() => 5),
      refused,
      1_000
    )
  ).toBeUndefined();
  await expect(failing(new Error('WebSocket is not connected'))).rejects.toThrow('not connected');
});

it('reports a dropped order as not included, and an order without news as well', async () => {
  const silent = await submit(
    node(() => 5),
    order
  );
  expect(
    await positionOf(
      node(() => 5),
      silent,
      0
    )
  ).toBeUndefined();
  const dropped = await submit(
    node(() => 5, {
      subscribe: async (_type, _method, _params, callback) => {
        callback(null, 'invalid');
        return 1;
      },
    }),
    order
  );
  expect((await dropped.untilOver(1_000))?.status).toBe('invalid');
  expect(
    await positionOf(
      node(() => 5),
      dropped,
      1_000
    )
  ).toBeUndefined();
});

it('asks for the automatic route in base units', async () => {
  const send = vi.fn(async () => ({ amount: '123', route: [DAI, XOR] }));
  const rpc = { ...node(() => 1), send: send as unknown as Rpc['send'] };
  expect(await quote(rpc, DAI, XOR, parseAmount('10'))).toEqual({ amountOut: 123n, route: [DAI, XOR] });
  expect(send).toHaveBeenCalledWith('liquidityProxy_quote', [
    0,
    DAI,
    XOR,
    '10000000000000000000',
    'WithDesiredInput',
    [],
    'Disabled',
  ]);
  await quote(rpc, DAI, XOR, 1n, '0xab');
  expect(send).toHaveBeenLastCalledWith('liquidityProxy_quote', expect.arrayContaining(['1', 'Disabled', '0xab']));
  send.mockResolvedValueOnce(null as never);
  expect(await quote(rpc, DAI, XOR, 1n)).toBeNull();
});

it('signs with the wanted birth block, nonce and tip', async () => {
  const rpc = node(() => 700);
  const api = offlineApi(rpc);
  const tx = { method: swapCall(...swapArguments(purchase)) } as never;
  const birth = { number: 690, hash: `0x${'22'.repeat(32)}` };
  const signed = await signOrder(api, tx, trader(), { nonce: 70, period: 64, birth, tip: 5n });
  expect(signed).toMatchObject({ bytes: 210, nonce: 70, tip: 5n, birthHash: birth.hash });
  expect(signed.era).toEqual({ period: 64, phase: 50, birth: 690, lastBlock: 753 });
  const decoded = api.registry.createType('Extrinsic', signed.hex) as unknown as GenericExtrinsic;
  expect(decoded.era.asMortalEra.birth(700)).toBe(690);
  expect([decoded.nonce.toNumber(), decoded.tip.toString()]).toEqual([70, '5']);
  expect(decoded.signer.toString()).toBe(trader().address);
  expect(decoded.hash.toHex()).toBe(signed.hash);
  // Without an expiry the signature covers the genesis block, as in the calibration.
  const plain = await signOrder(api, tx, trader(), { nonce: 0, period: 0 });
  expect(plain).toMatchObject({ bytes: 208, era: null, birthHash: `0x${'11'.repeat(32)}` });
  // A long era cannot start at every block, and the test must not sign another one silently.
  const long = { nonce: 0, period: 8_192, birth: { ...birth, number: 10_001 } };
  await expect(signOrder(api, tx, trader(), long)).rejects.toThrow('cannot start at block 10001');
});

it('agrees with the library about the birth block in every phase of an era', async () => {
  const api = offlineApi(node(() => 1));
  const tx = { method: swapCall(...swapArguments(purchase)) } as never;
  const pair = trader();
  for (let number = 64; number < 128; number++) {
    const birth = { number, hash: `0x${'22'.repeat(32)}` };
    const { hex, era } = await signOrder(api, tx, pair, { nonce: 0, period: 64, birth });
    const library = (api.registry.createType('Extrinsic', hex) as unknown as GenericExtrinsic).era.asMortalEra;
    expect(era).toEqual({ period: 64, phase: number % 64, birth: number, lastBlock: number + 63 });
    expect(library.death(number + 1)).toBe(number + 64);
    for (const at of [number, number + 1, number + 63, number + 64, number + 65, number + 80])
      expect(library.birth(at), `block ${at} of the era from ${number}`).toBe(birthAt(era!, at));
  }
});

it('waits for the start of the next block', async () => {
  let reads = 0;
  expect(await nextBlock(node(() => (++reads > 2 ? 8 : 7)))).toBe(8);
});
