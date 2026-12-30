import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiPromise as Api } from '@polkadot/api';

vi.unmock('@polkadot/api');
vi.unmock('@polkadot/util-crypto');
const wallet = vi.hoisted(() => ({ api: null as unknown }));
// The order receipt reader takes its client from the wallet. Here it gets the real one below.
vi.mock('@/lib/soraneo-wallet/src/api', () => ({ api: wallet, connection: {} }));

/**
 * Reads pinned to a block hash through the real ApiPromise and WsProvider, over an in-memory socket. They must work
 * again after a failure once the node answers, on the same connection object.
 *
 * Two repository patches are needed for that. WsProvider kept failed calls (`ws-provider-failed-calls.spec.ts`), and
 * rpc-core kept failed registry lookups: `rpc.chain.getBlock(hash)` and `getHeader(hash)` first look up the registry of
 * the block (`chain_getHeader`, `state_getRuntimeVersion`), and rpc-core memoizes that for the life of the ApiPromise.
 */
type Fault = 'drop' | 'error';
const node = vi.hoisted(() => {
  const state = {
    answer: (_method: string, _params: unknown[]): unknown => null,
    /** Fails the next request of a method, once. */
    faults: new Map<string, 'drop' | 'error'>(),
    /** Methods that answer `null`, as a node does for a block it does not know yet. */
    missing: new Set<string>(),
    /** Blocks below this height ran an older runtime. */
    upgradedAt: 0,
    log: [] as string[],
    asked: [] as [string, unknown[]][],
  };
  class MemorySocket {
    onopen?: () => void;
    onmessage?: (event: { data: string }) => void;
    onclose?: (event: { code: number; reason: string }) => void;
    constructor() {
      setTimeout(() => this.onopen?.(), 0);
    }

    send(data: string) {
      const { id, method, params } = JSON.parse(data);
      state.log.push(method);
      state.asked.push([method, params]);
      setTimeout(() => {
        const fault = state.faults.get(method);
        state.faults.delete(method);
        if (fault === 'drop') return this.onclose?.({ code: 1006, reason: 'dropped' });
        const body = fault
          ? { error: { code: -32000, message: 'unavailable' } }
          : { result: state.missing.has(method) ? null : state.answer(method, params) };
        this.onmessage?.({ data: JSON.stringify({ jsonrpc: '2.0', id, ...body }) });
      }, 0);
    }

    close(code = 1000) {
      this.onclose?.({ code, reason: '' });
    }
  }
  (globalThis as { WebSocket?: unknown }).WebSocket = MemorySocket;
  return state;
});

const [{ ApiPromise, WsProvider }, { TypeRegistry }, { default: metadata }] = await Promise.all([
  import('@polkadot/api'),
  import('@polkadot/types/create'),
  import('@polkadot/types-support/metadata/static-substrate'),
]);

const { createBotLiveDependencies } = await import('@/features/bot-trading/live');

const ZERO = `0x${'0'.repeat(64)}`;
const VERSION = {
  specName: 'node',
  implName: 'node',
  authoringVersion: 1,
  specVersion: 1,
  implVersion: 1,
  apis: [],
  transactionVersion: 1,
};
const METHODS = [
  'chain_getBlock',
  'chain_getBlockHash',
  'chain_getFinalizedHead',
  'chain_getHeader',
  'state_getMetadata',
  'state_getRuntimeVersion',
  'state_getStorage',
];
/** Storage key of `system.number`. */
const NUMBER_KEY = '0x26aa394eea5630e07c48ae0c9558cef702a5c1b19ab7a04f536c519aca4983ac';

/** A short linked chain, answered the way a node answers it. */
function serve(length: number): string[] {
  const registry = new TypeRegistry();
  const hashes: string[] = [];
  const headers = Array.from({ length }, (_, height) => {
    const header = {
      parentHash: hashes[height - 1] ?? ZERO,
      number: `0x${height.toString(16)}`,
      stateRoot: ZERO,
      extrinsicsRoot: ZERO,
      digest: { logs: [] },
    };
    hashes.push(registry.createType('Header', header).hash.toHex());
    return header;
  });
  const at = (hash: unknown) => headers[hash ? hashes.indexOf(hash as string) : length - 1];
  const answers: Record<string, (params: unknown[]) => unknown> = {
    chain_getFinalizedHead: () => hashes[length - 1],
    chain_getBlockHash: ([height]) => hashes[Number(height ?? length - 1)],
    chain_getHeader: ([hash]) => at(hash),
    chain_getBlock: ([hash]) => ({ block: { header: at(hash), extrinsics: [] }, justifications: null }),
    state_getRuntimeVersion: ([hash]) =>
      hash && hashes.indexOf(hash as string) < node.upgradedAt ? { ...VERSION, specVersion: 0 } : VERSION,
    // The block number as a little-endian u32, and an empty list for every other key.
    state_getStorage: ([key, hash]) =>
      key === NUMBER_KEY
        ? `0x${hashes
            .indexOf(hash as string)
            .toString(16)
            .padStart(2, '0')}000000`
        : '0x00',
    state_getMetadata: () => metadata,
    state_subscribeRuntimeVersion: () => 'version',
    system_chain: () => 'Test',
    system_properties: () => ({}),
    rpc_methods: () => ({ methods: METHODS }),
  };
  node.answer = (method, params) => answers[method]?.(params) ?? null;
  return hashes;
}

describe('pinned reads of the real API after a failure', () => {
  let api: Api;
  let hashes: string[];
  beforeEach(async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    hashes = serve(180);
    // The arguments of the app, with a shorter delay before it connects again.
    const provider = new WsProvider('ws://memory', 5, {}, undefined, undefined, null);
    api = await ApiPromise.create({ provider, noInitWarn: true });
    node.log.length = 0;
  });
  afterEach(async () => {
    node.faults.clear();
    node.missing.clear();
    node.upgradedAt = 0;
    await api.disconnect();
    vi.restoreAllMocks();
  });

  const reads = {
    getBlock: async (hash: string) => (await api.rpc.chain.getBlock(hash)).block.header,
    getHeader: async (hash: string) => api.rpc.chain.getHeader(hash),
  };
  /** The state API of a block has to read that block, so its own number is asked for at its hash. */
  const expectStateAt = async (hash: string) => {
    const state = await api.at(hash);
    const number = await state.query.system.number();
    expect(number.toString()).toBe(String(hashes.indexOf(hash)));
    expect(node.asked.at(-1)).toEqual(['state_getStorage', [NUMBER_KEY, hash]]);
    return state;
  };
  const requests = ['chain_getHeader', 'state_getRuntimeVersion', 'chain_getBlock'] as const;

  it.each(
    (['getBlock', 'getHeader'] as const).flatMap((read) =>
      ['chain_getHeader', 'state_getRuntimeVersion', ...(read === 'getBlock' ? ['chain_getBlock'] : [])].flatMap(
        (method) => (['drop', 'error'] as Fault[]).map((fault) => [read, method, fault] as const)
      )
    )
  )('%s reads the block again after %s failed with %s', async (read, method, fault) => {
    node.faults.set(method, fault);
    await expect(reads[read](hashes[3])).rejects.toThrow(fault === 'drop' ? 'dropped' : 'unavailable');
    await vi.waitFor(() => expect(api.isConnected).toBe(true));
    node.log.length = 0;
    const header = await reads[read](hashes[3]);
    expect(header.number.toNumber()).toBe(3);
    expect(header.hash.toHex()).toBe(hashes[3]);
    expect(node.log).toContain(method);
  });

  it.each(
    requests.slice(0, 2).flatMap((method) => (['drop', 'error'] as Fault[]).map((fault) => [method, fault] as const))
  )('api.at opens the block again after %s failed with %s', async (method, fault) => {
    node.faults.set(method, fault);
    await expect(api.at(hashes[3])).rejects.toThrow(fault === 'drop' ? 'dropped' : 'unavailable');
    await vi.waitFor(() => expect(api.isConnected).toBe(true));
    await expectStateAt(hashes[3]);
  });

  it.each(requests)(
    'completes an order scan on the next attempt after the connection dropped at %s',
    async (method) => {
      wallet.api = api;
      const { receipt } = createBotLiveDependencies(
        {} as Parameters<typeof createBotLiveDependencies>[0],
        {} as Parameters<typeof createBotLiveDependencies>[1]
      );
      const order = {
        status: 'submitted',
        network: hashes[0],
        signedAtBlock: 98,
        expiresAtBlock: 170,
        txHash: ZERO,
        signedEnvelopeDigest: '0'.repeat(64),
        signedCallHex: '0x12',
      } as Parameters<typeof receipt>[0];
      // The finalized head is read first and stays readable, so the drop hits the sixteen blocks read together.
      await api.rpc.chain.getHeader(hashes.at(-1)!);
      node.faults.set(method, 'drop');
      // The scan reports a request that the node did not answer as a network failure, without the node's text.
      await expect(receipt(order)).rejects.toThrow('bots.errors.network');
      await vi.waitFor(() => expect(api.isConnected).toBe(true));
      await expect(receipt(order)).resolves.toMatchObject({
        expired: { finalizedBlock: 179, scannedFrom: 26, scannedThrough: 172 },
      });
    }
  );

  it.each(requests.slice(0, 2))(
    'fails the calls that wait for one registry lookup when %s fails, and looks it up again for the next call',
    async (method) => {
      const lookup = method === 'chain_getHeader' ? [method] : ['chain_getHeader', method];
      node.faults.set(method, 'error');
      const waiting = await Promise.allSettled([reads.getBlock(hashes[3]), reads.getHeader(hashes[3])]);
      expect(waiting.map(({ status }) => status)).toEqual(['rejected', 'rejected']);
      // One lookup for both, and neither went on to its own read.
      expect(node.log).toEqual(lookup);
      node.log.length = 0;
      await expect(reads.getBlock(hashes[3])).resolves.toMatchObject({ hash: expect.anything() });
      expect(node.log).toEqual([
        ...(method === 'chain_getHeader' ? [method] : []),
        'state_getRuntimeVersion',
        'chain_getBlock',
      ]);
    }
  );

  it('still reuses a registry lookup that succeeded', async () => {
    const send = vi.spyOn(
      (api as unknown as { _rpcCore: { provider: InstanceType<typeof WsProvider> } })._rpcCore.provider,
      'send'
    );
    await Promise.all([reads.getBlock(hashes[3]), reads.getHeader(hashes[3])]);
    // Past the short time in which rpc-core shares one call between its subscribers.
    await new Promise((resolve) => setTimeout(resolve, 2000));
    for (let call = 0; call < 3; call++) {
      await reads.getBlock(hashes[3]);
      await reads.getHeader(hashes[3]);
    }
    expect([...node.log].sort()).toEqual(['chain_getBlock', 'chain_getHeader', 'state_getRuntimeVersion']);
    // Counted before the provider's cache: the runtime version is asked for by the lookup only.
    expect(send.mock.calls.filter(([method]) => method === 'state_getRuntimeVersion')).toHaveLength(1);
  });

  it.each(['getHeader', 'getBlock', 'api.at'] as const)(
    '%s reads a block the node did not know at first',
    async (read) => {
      const ask = async () => {
        if (read === 'api.at') await expectStateAt(hashes[3]);
        else expect((await reads[read](hashes[3])).number.toNumber()).toBe(3);
      };
      node.missing = new Set(['chain_getHeader', 'chain_getBlock']);
      // Every attempt asks the node, however long the block stays unknown.
      for (let attempt = 1; attempt <= 2; attempt++) {
        await expect(ask()).rejects.toThrow('Unable to retrieve header and parent');
        expect(node.log).toEqual(Array(attempt).fill('chain_getHeader'));
      }
      node.missing.clear();
      await ask();
      expect(node.log.slice(2, 4)).toEqual(['chain_getHeader', 'state_getRuntimeVersion']);
    }
  );

  it('getBlock reads the block again when the node knew only its header at first', async () => {
    node.missing.add('chain_getBlock');
    // polkadot-js decodes a missing block as an empty one.
    expect((await reads.getBlock(hashes[3])).number.toNumber()).toBe(0);
    node.missing.clear();
    // Past the short time in which rpc-core shares one call between its subscribers.
    await new Promise((resolve) => setTimeout(resolve, 2000));
    expect((await reads.getBlock(hashes[3])).number.toNumber()).toBe(3);
    expect(node.log.filter((method) => method === 'chain_getBlock')).toHaveLength(2);
  });

  it.each<Fault>(['drop', 'error'])('a pinned storage read asks again after it failed with %s', async (fault) => {
    const state = await api.at(hashes[3]);
    node.faults.set('state_getStorage', fault);
    await expect(state.query.system.number()).rejects.toThrow(fault === 'drop' ? 'dropped' : 'unavailable');
    await vi.waitFor(() => expect(api.isConnected).toBe(true));
    node.asked.length = 0;
    expect((await state.query.system.number()).toString()).toBe('3');
    expect(node.asked).toContainEqual(['state_getStorage', [NUMBER_KEY, hashes[3]]]);
  });

  it.each(
    ['chain_getHeader', 'state_getStorage'].flatMap((method) =>
      (['drop', 'error'] as Fault[]).map((fault) => [method, fault] as const)
    )
  )('derive.chain.getHeader reads the block again after %s failed with %s', async (method, fault) => {
    node.faults.set(method, fault);
    await expect(api.derive.chain.getHeader(hashes[3])).rejects.toThrow(fault === 'drop' ? 'dropped' : 'unavailable');
    await vi.waitFor(() => expect(api.isConnected).toBe(true));
    node.log.length = 0;
    expect((await api.derive.chain.getHeader(hashes[3])).number.toNumber()).toBe(3);
    expect(node.log).toContain(method);
  });

  it.each(['getBlock', 'api.at'] as const)(
    '%s reads a block of an older runtime after its metadata failed',
    async (read) => {
      node.upgradedAt = 10;
      const ask = async () => (read === 'api.at' ? api.at(hashes[3]) : reads.getBlock(hashes[3]));
      node.faults.set('state_getMetadata', 'error');
      await expect(ask()).rejects.toThrow('unavailable');
      node.log.length = 0;
      await ask();
      expect(node.log).toContain('state_getMetadata');
      const state = await expectStateAt(hashes[3]);
      expect(state.runtimeVersion.specVersion.toNumber()).toBe(0);
    }
  );
});
