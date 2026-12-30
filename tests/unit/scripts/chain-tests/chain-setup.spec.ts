// @vitest-environment node
/**
 * Connection and common setup of the local-chain tests against a fake chain. The fake applies the calls it receives,
 * so a wrong argument shows up in the recorded call and in the resulting state.
 */
import type { ApiPromise } from '@polkadot/api';
import { beforeEach, expect, it, vi } from 'vitest';
import { DAI, ETH, UNIT, XOR } from '../../../../scripts/chain-tests/lib/amounts';
import { connectLocalChain, MAINNET_GENESIS } from '../../../../scripts/chain-tests/lib/connect';
import { DEFAULT_MULTIPLIER, MAINNET_MULTIPLIER, PLAN_MULTIPLIER } from '../../../../scripts/chain-tests/lib/fee';
import {
  asRoot,
  DEFAULT_POOL,
  developmentKeys,
  ensurePool,
  prepareChain,
  setBalances,
} from '../../../../scripts/chain-tests/lib/setup';

const node = vi.hoisted(() => ({
  identity: { chain_getBlockHash: '', system_chain: '', system_chainType: '' } as Record<string, string>,
  opened: [] as unknown[][],
  apis: 0,
  closed: 0,
}));

vi.mock('@polkadot/api', () => ({
  WsProvider: class {
    isReady = Promise.resolve(this);
    constructor(...args: unknown[]) {
      node.opened.push(args);
    }
    send = async (method: string) => node.identity[method];
    disconnect = async () => void node.closed++;
  },
  ApiPromise: class {
    isReadyOrError = Promise.resolve(this);
    constructor() {
      node.apis++;
    }
  },
}));

const LOCAL = {
  chain_getBlockHash: `0x${'ea'.repeat(32)}`,
  system_chain: 'SORA-local Testnet',
  system_chainType: 'Development',
};
const ENDPOINT = 'ws://127.0.0.1:20944';
beforeEach(() => Object.assign(node, { identity: LOCAL, opened: [], apis: 0, closed: 0 }));

it('opens no socket for an address outside this machine', async () => {
  for (const endpoint of ['wss://ws.mof.sora.org', 'ws://141.94.30.127:9944', 'ws://127.0.0.1.example.org:9944'])
    await expect(connectLocalChain(endpoint)).rejects.toThrow('Only a ws:// address of this machine');
  expect(node).toMatchObject({ opened: [], apis: 0 });
});

it('leaves a public chain behind a local port before it creates the API', async () => {
  for (const [change, reason] of [
    [{ chain_getBlockHash: MAINNET_GENESIS }, 'mainnet'],
    [{ system_chain: 'SORA' }, 'public chain'],
    [{ system_chain: 'SORA-test' }, 'public chain'],
    [{ system_chainType: 'Live' }, 'not a development chain'],
  ] as const) {
    node.identity = { ...LOCAL, ...change };
    await expect(connectLocalChain(ENDPOINT)).rejects.toThrow(reason);
  }
  expect(node).toMatchObject({ apis: 0, closed: 4 });
});

it('connects to a private chain with the cache setting of the app', async () => {
  await connectLocalChain(ENDPOINT);
  expect(node).toMatchObject({ apis: 1, closed: 0 });
  expect(node.opened).toEqual([[ENDPOINT, 1_000, {}, undefined, undefined, null]]);
});

interface FakeCall {
  section: string;
  method: string;
  args: unknown[];
}
const big = (value: bigint) => ({ toBigInt: () => value });

/** A chain that includes every order in a block of its own and executes the calls of the setup. */
async function fakeChain(
  options: { innerError?: boolean; outerError?: boolean; refuse?: boolean; rootKey?: string } = {}
) {
  const keys = await developmentKeys();
  const state = {
    multiplier: DEFAULT_MULTIPLIER,
    reserves: new Map<string, [bigint, bigint]>(),
    balances: new Map<string, bigint>([[`${keys.sudo.address}/${XOR}`, 1_000_000_000n * UNIT]]),
  };
  const sent: { signer: string; call: FakeCall; era: unknown }[] = [];
  const blocks: { extrinsics: string[]; events: unknown[] }[] = [{ extrinsics: [], events: [] }];
  const held = (address: string, asset: string) => state.balances.get(`${address}/${asset}`) ?? 0n;
  const change = (address: unknown, asset: unknown, amount: bigint) =>
    state.balances.set(`${address}/${asset}`, held(String(address), String(asset)) + amount);

  const run = ({ section, method, args }: FakeCall, signer: string): void => {
    const name = `${section}.${method}`;
    if (name === 'sudo.sudo') run((args[0] as { method: FakeCall }).method, signer);
    else if (name === 'utility.batchAll')
      (args[0] as { method: FakeCall }[]).forEach((call) => run(call.method, signer));
    else if (name === 'xorFee.updateMultiplier') state.multiplier = args[0] as bigint;
    else if (name === 'assets.updateBalance') change(args[0], args[1], args[2] as bigint);
    else if (name === 'poolXYK.initializePool') state.reserves.set(String(args[2]), [0n, 0n]);
    else if (name === 'poolXYK.depositLiquidity') {
      state.reserves.set(String(args[2]), [args[3] as bigint, args[4] as bigint]);
      change(signer, args[1], -(args[3] as bigint));
      change(signer, args[2], -(args[4] as bigint));
    } else throw new Error(`Unexpected call ${name}`);
  };

  const signed = new Map<string, { signer: string; call: FakeCall; era: unknown }>();
  const wrap = (call: FakeCall) => ({ method: call });
  const tx = new Proxy(
    (call: FakeCall) => ({
      sign: (pair: { address: string }, { era }: { era: unknown }) => {
        const hex = `0x${(signed.size + 1).toString(16).padStart(8, '0')}`;
        signed.set(hex, { signer: pair.address, call, era });
        return { toHex: () => hex, hash: { toHex: () => hex } };
      },
    }),
    {
      get: (_, section: string) =>
        new Proxy(
          {},
          {
            get:
              (__, method: string) =>
              (...args: unknown[]) =>
                wrap({ section, method, args }),
          }
        ),
    }
  );
  const error = { isModule: true, asModule: 0 };
  const include = (hex: string): string => {
    const order = signed.get(hex)!;
    sent.push(order);
    const phase = { isApplyExtrinsic: true, asApplyExtrinsic: { toNumber: () => 1 } };
    const event = options.outerError
      ? { section: 'system', method: 'ExtrinsicFailed', data: [error, {}] }
      : { section: 'sudo', method: 'Sudid', data: [options.innerError ? { isErr: true, asErr: error } : {}] };
    if (!options.outerError && !options.innerError) run(order.call, order.signer);
    blocks.push({ extrinsics: ['0x00', hex], events: [{ phase, event }] });
    return `0x${blocks.length - 1}`;
  };
  const at = (hash?: string) => Number(String(hash ?? `0x${blocks.length - 1}`).slice(2));
  const provider = {
    send: async (method: string, [value]: unknown[]) => {
      if (method === 'chain_getFinalizedHead' || method === 'chain_getBlockHash') return `0x${blocks.length - 1}`;
      if (method === 'chain_getHeader') return { number: at(value as string), parentHash: '0x0' };
      if (method === 'chain_getBlock') return { block: blocks[at(value as string)] };
      if (method === 'system_accountNextIndex') return sent.length;
      throw new Error(method);
    },
    subscribe: async (_type: string, _method: string, [hex]: string[], callback: (e: null, r: unknown) => void) => {
      if (options.refuse) throw Object.assign(new Error('1010: Invalid Transaction'), { code: 1010 });
      callback(null, { finalized: include(hex) });
      return 1;
    },
  };
  const funds = (address: string, asset: string) => ({ free: big(held(address, asset)), frozen: big(0n) });
  const query = {
    sudo: { key: async () => options.rootKey ?? keys.sudo.address },
    system: {
      account: async (address: string) => ({ data: funds(address, XOR), nonce: { toNumber: () => 0 } }),
      events: async () => blocks.at(-1)!.events,
    },
    tokens: { accounts: async (address: string, { code }: { code: string }) => funds(address, code) },
    xorFee: { multiplier: async () => big(state.multiplier) },
    poolXYK: {
      reserves: async (_xor: unknown, { code }: { code: string }) => (state.reserves.get(code) ?? [0n, 0n]).map(big),
    },
  };
  const api = {
    tx,
    query,
    at: async () => ({ query }),
    _rpcCore: { provider },
    genesisHash: { toHex: () => LOCAL.chain_getBlockHash },
    registry: {
      createType: (_: string, value: unknown) => value,
      findMetaError: () => ({ section: 'assets', name: 'AssetIdNotExists' }),
    },
  } as unknown as ApiPromise;
  /** Calls as `[signer, 'pallet.call', arguments]`, with root calls unwrapped. */
  const calls = () =>
    sent.flatMap(({ signer, call }) => {
      const root = call.section === 'sudo';
      const list = root
        ? (((call.args[0] as { method: FakeCall }).method.args[0] as { method: FakeCall }[]) ?? [])
        : [wrap(call)];
      return list.map(({ method }) => [
        `${root ? 'root of ' : ''}${signer === keys.sudo.address ? 'Alice' : signer}`,
        `${method.section}.${method.method}`,
        method.args,
      ]);
    });
  return { api, keys, state, sent, calls, held };
}

it('builds every extrinsic of the setup with the exact arguments', async () => {
  const { api, keys, state, sent, calls, held } = await fakeChain();
  const fixture = await prepareChain(api);
  const { xor, dai } = DEFAULT_POOL;
  expect(calls()).toEqual([
    ['root of Alice', 'xorFee.updateMultiplier', [PLAN_MULTIPLIER]],
    ['root of Alice', 'assets.updateBalance', [keys.sudo.address, DAI, dai]],
    ['Alice', 'poolXYK.initializePool', [0, XOR, DAI]],
    ['Alice', 'poolXYK.depositLiquidity', [0, XOR, DAI, xor, dai, xor, dai]],
    ['root of Alice', 'assets.updateBalance', [keys.trader.address, XOR, 10n * UNIT]],
    ['root of Alice', 'assets.updateBalance', [keys.seller.address, DAI, 100n * UNIT]],
    ['root of Alice', 'assets.updateBalance', [keys.peer.address, XOR, 100n * UNIT]],
    ['root of Alice', 'assets.updateBalance', [keys.peer.address, DAI, 1_000n * UNIT]],
  ]);
  expect(DEFAULT_POOL).toEqual({ xor: 128785148514143899489n, dai: 579923833657260544978n });
  expect(state.multiplier).toBe(142856875128153322858n);
  expect(state.reserves.get(DAI)).toEqual([xor, dai]);
  expect(held(keys.seller.address, XOR)).toBe(0n);
  // Every order of the setup expires, because all private chains share one genesis.
  expect(sent.every(({ era }) => (era as { period: number }).period === 64)).toBe(true);
  expect(fixture).toMatchObject({ api, xor: XOR, dai: DAI, dexId: 0 });
  expect(fixture.trader.address).toBe(keys.trader.address);
});

it('can be called again: it restores the balances and leaves the pool alone', async () => {
  const { api, keys, state, sent, calls } = await fakeChain();
  await prepareChain(api);
  sent.length = 0;
  await prepareChain(api);
  expect(sent).toEqual([]);
  state.reserves.set(DAI, [1n, 1n]);
  state.balances.set(`${keys.trader.address}/${XOR}`, 9n * UNIT);
  state.balances.set(`${keys.seller.address}/${XOR}`, 5n);
  await prepareChain(api, { keepBalances: true });
  expect(sent).toEqual([]);
  await prepareChain(api, { multiplier: MAINNET_MULTIPLIER });
  expect(calls()).toEqual([
    ['root of Alice', 'xorFee.updateMultiplier', [MAINNET_MULTIPLIER]],
    ['root of Alice', 'assets.updateBalance', [keys.trader.address, XOR, UNIT]],
    ['root of Alice', 'assets.updateBalance', [keys.seller.address, XOR, -5n]],
  ]);
});

it('creates a second pool with the wanted asset', async () => {
  const { api, keys, calls } = await fakeChain();
  await ensurePool(api, keys.sudo, ETH, { xor: 80n, other: 3n });
  expect(calls()).toEqual([
    ['root of Alice', 'assets.updateBalance', [keys.sudo.address, ETH, 3n]],
    ['Alice', 'poolXYK.initializePool', [0, XOR, ETH]],
    ['Alice', 'poolXYK.depositLiquidity', [0, XOR, ETH, 80n, 3n, 80n, 3n]],
  ]);
});

it('sends nothing to a chain without the expected root key', async () => {
  for (const rootKey of ['', 'cnSomeoneElse']) {
    const { api, sent } = await fakeChain({ rootKey });
    await expect(prepareChain(api)).rejects.toThrow('needs //Alice');
    expect(sent).toEqual([]);
  }
});

it('stops when a setup order is refused, fails, or fails only inside the root call', async () => {
  const targets = [{ address: 'T', asset: XOR, amount: 1n }];
  for (const [options, message] of [
    [{ refuse: true }, 'sudo.sudo was refused. 1010'],
    [{ outerError: true }, 'sudo.sudo failed with assets.AssetIdNotExists'],
    [{ innerError: true }, 'the root call failed with assets.AssetIdNotExists'],
  ] as const) {
    const { api, keys } = await fakeChain(options);
    await expect(setBalances(api, keys.sudo, targets)).rejects.toThrow(message);
  }
  const { api, keys, sent } = await fakeChain();
  await asRoot(api, keys.sudo, []);
  expect(sent).toEqual([]);
});
