// @vitest-environment node
/** Safety checks, block reading, evidence and decisions of the local-chain tests. No network. */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ApiPromise } from '@polkadot/api';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DAI, XOR } from '../../../../scripts/chain-tests/lib/amounts';
import { BATCH_CASES, batchResult } from '../../../../scripts/chain-tests/lib/batches';
import {
  accountAt,
  blockExtrinsics,
  findInBlocks,
  hashOf,
  readInclusion,
  readOutcome,
  waitForBlock,
  type AccountState,
} from '../../../../scripts/chain-tests/lib/blocks';
import { parseCli } from '../../../../scripts/chain-tests/lib/cli';
import {
  assertLoopback,
  assertPrivateChain,
  connectLocalChain,
  MAINNET_GENESIS,
  within,
} from '../../../../scripts/chain-tests/lib/connect';
import { Evidence, toJson, type RunFacts } from '../../../../scripts/chain-tests/lib/evidence';
import { dialAddress, observerLink } from '../../../../scripts/chain-tests/lib/nodes';
import { poll, toRefusal, type Rpc } from '../../../../scripts/chain-tests/lib/rpc';
import { blockedByOld, classifyRace, unchanged } from '../../../../scripts/chain-tests/lib/sales';
import { runTest } from '../../../../scripts/chain-tests/lib/script';
import { balanceChanges, developmentKeys, prepareChain } from '../../../../scripts/chain-tests/lib/setup';
import { equal, holds, judge } from '../../../../scripts/chain-tests/lib/verdict';

let folder: string;
beforeEach(() => (folder = mkdtempSync(join(tmpdir(), 'chain-tests-'))));
afterEach(() => rmSync(folder, { recursive: true, force: true }));

it('accepts only a WebSocket of this machine', async () => {
  for (const endpoint of ['ws://127.0.0.1:19944', 'ws://localhost:9944/', 'ws://[::1]:9944'])
    expect(assertLoopback(endpoint)).toBe(endpoint);
  for (const endpoint of [
    'wss://ws.mof.sora.org',
    'ws://ws.mof.sora.org',
    'wss://127.0.0.1:9944',
    'http://127.0.0.1:9944',
    'ws://127.0.0.1.example.org:9944',
    'ws://localhost@example.org',
    'ws://user:word@127.0.0.1:9944',
    'ws://0.0.0.0:9944',
    '127.0.0.1:9944',
    '',
  ]) {
    expect(() => assertLoopback(endpoint), endpoint).toThrow();
    await expect(connectLocalChain(endpoint), endpoint).rejects.toThrow();
  }
});

it('refuses mainnet and public testnets behind a local port', () => {
  const local = { genesis: `0x${'ab'.repeat(32)}`, name: 'SORA-local Testnet', type: 'Development' };
  expect(() => assertPrivateChain(local)).not.toThrow();
  expect(() => assertPrivateChain({ ...local, genesis: MAINNET_GENESIS })).toThrow('mainnet');
  expect(() => assertPrivateChain({ ...local, genesis: MAINNET_GENESIS.toUpperCase().replace('0X', '0x') })).toThrow();
  for (const name of ['SORA', 'SORA-test', 'SORA-staging Testnet', 'SORA-bridge Testnet', ' SORA '])
    expect(() => assertPrivateChain({ ...local, name }), name).toThrow('public chain');
  expect(() => assertPrivateChain({ ...local, type: 'Live' })).toThrow('not a development chain');
});

it('gives up waiting after a time limit', async () => {
  await expect(within(new Promise(() => undefined), 5, 'too slow')).rejects.toThrow('too slow');
  await expect(within(Promise.resolve(3), 1_000, 'too slow')).resolves.toBe(3);
  await expect(within(Promise.reject(new Error('own')), 1_000, 'too slow')).rejects.toThrow('own');
});

it('reads the command line and refuses anything unclear', () => {
  const base = ['--endpoint', 'ws://127.0.0.1:1', '--run', '2', '--out', 'a.json'];
  expect(parseCli(base)).toEqual({ endpoint: 'ws://127.0.0.1:1', run: 2, instance: 2, out: 'a.json' });
  expect(parseCli([...base, '--instance', '7', '--observer', 'ws://127.0.0.1:2'])).toMatchObject({
    instance: 7,
    observer: 'ws://127.0.0.1:2',
  });
  expect(parseCli([...base, '--birth-phase', '0']).birthPhase).toBe(0);
  expect(parseCli(base)).not.toHaveProperty('birthPhase');
  expect(() => parseCli([...base, '--birth-phase', ''])).toThrow('--birth-phase');
  expect(() => parseCli(base.slice(2))).toThrow('--endpoint');
  expect(() => parseCli(base.slice(0, 4))).toThrow('--out');
  expect(() => parseCli([...base.slice(0, 2), ...base.slice(4)])).toThrow('--run');
  expect(() => parseCli([...base, '--instance', '-1'])).toThrow();
  expect(() => parseCli([...base, '--force'])).toThrow();
});

it('judges a step by all of its checks', () => {
  const good = equal('fee', 5n, 5n);
  expect(good).toEqual({ what: 'fee', expected: '5', observed: '5', ok: true });
  expect(equal('fee', 5n, 6n).ok).toBe(false);
  expect(equal('refusal', null, undefined)).toMatchObject({ observed: 'undefined', ok: false });
  expect(equal('list', [1n], ['1']).ok).toBe(true);
  expect(judge([good])).toBe('as expected');
  expect(judge([good, holds('reason', 'bad signature', 'other', false)])).toBe('deviates');
  expect(judge([])).toBe('not arranged');
});

const facts: RunFacts = {
  test: 'a',
  run: 1,
  instance: 1,
  endpoint: 'ws://127.0.0.1:1',
  node: 'n 1',
  chain: 'SORA-local Testnet',
  genesis: '0xab',
  runtime: { name: 'sora-substrate', version: 142, transactionVersion: 134 },
};

it('keeps the evidence of an aborted run and never overwrites a file', () => {
  const path = join(folder, 'deep', 'a-run1.json');
  const evidence = new Evidence(path, facts);
  const read = () => JSON.parse(readFileSync(path, 'utf8'));
  const text = { title: 't', expected: 'e', observed: 'o' };
  expect(evidence.step('1', { ...text, checks: [equal('x', 1, 1)], fee: 100_020_612_589_707_326n })).toBe(
    'as expected'
  );
  expect(evidence.step('2', { ...text, checks: [equal('x', 1, 2)] })).toBe('deviates');
  expect(evidence.step('3', { ...text, checks: [] })).toBe('not arranged');
  expect(read()).toMatchObject({ test: 'a', completed: false, finishedAt: null, falsified: false });
  expect(read().steps[0].fee).toBe('100020612589707326');
  evidence.falsification(equal('late inclusion', [], [80]));
  evidence.note('n');
  evidence.finish(new Error('node stopped'));
  expect(read()).toMatchObject({
    completed: false,
    falsified: true,
    notes: ['n'],
    summary: { 'as expected': 1, deviates: 1, 'not arranged': 1 },
  });
  expect(read().failure).toContain('node stopped');
  expect(() => new Evidence(path, facts)).toThrow('EEXIST');
  expect(read().steps).toHaveLength(3);
  expect(toJson({ a: 1n })).toBe('{\n "a": "1"\n}\n');
});

it('keeps the code of a refusal and rethrows other errors', () => {
  expect(toRefusal(Object.assign(new Error('1012: banned'), { code: 1012 }))).toEqual({
    code: 1012,
    message: '1012: banned',
    data: null,
  });
  expect(toRefusal(Object.assign(new Error('x'), { code: 1010, data: { a: 1 } })).data).toBe('{"a":1}');
  expect(() => toRefusal(new Error('socket closed'))).toThrow('socket closed');
  expect(() => toRefusal(Object.assign(new Error('unknown'), { code: -99999 }))).toThrow('unknown');
});

it('polls until there is an answer or the time is over', async () => {
  let count = 0;
  expect(await poll(async () => (++count === 3 ? count : undefined), 1_000, 1)).toBe(3);
  expect(await poll(async () => undefined, 5, 1)).toBeUndefined();
});

/** A chain with final blocks 0 to `final`, whose contents are given by number. */
const chain = (final: number, contents: Record<number, string[] | null> = {}): Rpc =>
  ({
    send: async (method: string, [value]: unknown[]) => {
      if (method === 'chain_getFinalizedHead') return `0x${final}`;
      if (method === 'chain_getBlockHash') return Number(value ?? final) <= final ? `0x${value ?? final}` : null;
      const number = Number(String(value).slice(2));
      if (method === 'chain_getHeader') return { number, parentHash: `0x${number - 1}` };
      const extrinsics = contents[number];
      return extrinsics === null ? null : { block: { extrinsics: extrinsics ?? [] } };
    },
  }) as unknown as Rpc;

it('finds orders by their exact bytes and only in final, readable blocks', async () => {
  const rpc = chain(5, { 0: ['0xdd'], 1: ['0xee'], 2: ['0x01', '0xaa'], 4: ['0xbb'], 5: ['0x01', '0xff'] });
  const found = await findInBlocks(rpc, ['0xaa', '0xbb', '0xcc', '0xdd', '0xee', '0xff'], 1, 5);
  // The first and the last block of the range count, the one before does not.
  expect(found.get('0xee')).toEqual([{ block: 1, hash: '0x1', index: 0 }]);
  expect(found.get('0xff')).toEqual([{ block: 5, hash: '0x5', index: 1 }]);
  expect(found.get('0xdd')).toEqual([]);
  expect(found.get('0xaa')).toEqual([{ block: 2, hash: '0x2', index: 1 }]);
  expect(found.get('0xbb')).toEqual([{ block: 4, hash: '0x4', index: 0 }]);
  expect(found.get('0xcc')).toEqual([]);
  await expect(findInBlocks(rpc, ['0xaa'], 1, 6)).rejects.toThrow('not final');
  await expect(findInBlocks(chain(5, { 3: null }), ['0xaa'], 1, 5)).rejects.toThrow('cannot read');
  await expect(blockExtrinsics(chain(5, { 3: null }), '0x3')).rejects.toThrow();
  await expect(hashOf(rpc, 9)).rejects.toThrow('no block 9');
  expect(await waitForBlock(rpc, 'finalized', 5)).toMatchObject({ number: 5, parentHash: '0x4' });
});

const big = (value: bigint) => ({ toBigInt: () => value, toString: () => `${value}` });

it('reads spendable balances and the nonce in the state of one block', async () => {
  const accounts = vi.fn(async () => ({ free: big(100n), frozen: big(30n) }));
  const state = {
    query: {
      system: {
        account: async () => ({ data: { free: big(5n), frozen: big(7n) }, nonce: { toNumber: () => 3 } }),
      },
      tokens: { accounts },
    },
  };
  const at = vi.fn(async () => state);
  const api = { at, _rpcCore: { provider: chain(9) } } as unknown as ApiPromise;
  expect(await accountAt(api, 'T', '0x9')).toEqual({ block: 9, hash: '0x9', xor: 0n, dai: 70n, nonce: 3 });
  expect(accounts).toHaveBeenCalledWith('T', { code: DAI });
  expect(at.mock.calls.flat()).toEqual(['0x9', '0x9']);
});

it('reads the outcome of one transaction from the events of its block', () => {
  const asset = (hex: string) => ({ code: { toHex: () => hex } });
  const weight = { weight: { refTime: big(9n) } };
  const record = (index: number, section: string, method: string, data: unknown[]) => ({
    phase: { isApplyExtrinsic: true, asApplyExtrinsic: { toNumber: () => index } },
    event: { section, method, data },
  });
  const source = { liquiditySourceIndex: { toString: () => 'XYKPool' } };
  const records = [
    { phase: { isApplyExtrinsic: false }, event: { section: 'system', method: 'Other', data: [] } },
    record(1, 'xorFee', 'FeeWithdrawn', ['T', big(8n)]),
    record(2, 'xorFee', 'FeeWithdrawn', ['T', big(100n)]),
    record(2, 'transactionPayment', 'TransactionFeePaid', ['T', big(100n), big(1n)]),
    record(2, 'liquidityProxy', 'Exchange', ['T', 0, asset(XOR), asset(DAI), big(5n), big(50n), {}, [source]]),
    record(2, 'system', 'ExtrinsicSuccess', [weight]),
    record(3, 'system', 'ExtrinsicFailed', [{ isModule: true, asModule: 1 }, weight]),
  ] as never[];
  const api = {
    registry: { findMetaError: () => ({ section: 'system', name: 'CallFiltered' }) },
  } as unknown as ApiPromise;
  expect(readOutcome(api, records, 2)).toEqual({
    success: true,
    error: null,
    feeWithdrawn: [100n],
    feePaid: { fee: 100n, tip: 1n },
    exchanges: [{ who: 'T', assetIn: XOR, assetOut: DAI, amountIn: 5n, amountOut: 50n, sources: ['XYKPool'] }],
    refTime: 9n,
    events: [
      'xorFee.FeeWithdrawn',
      'transactionPayment.TransactionFeePaid',
      'liquidityProxy.Exchange',
      'system.ExtrinsicSuccess',
    ],
  });
  expect(readOutcome(api, records, 3)).toMatchObject({ success: false, error: 'system.CallFiltered', refTime: 9n });
});

it('measures a fee against the parent block, with the multiplier that was in force', async () => {
  const states: Record<string, { xor: bigint; nonce: number; multiplier: bigint }> = {
    '0x4': { xor: 1_000n, nonce: 0, multiplier: 7n },
    '0x5': { xor: 400n, nonce: 1, multiplier: 8n },
  };
  const asset = (hex: string) => ({ code: { toHex: () => hex } });
  const phase = { isApplyExtrinsic: true, asApplyExtrinsic: { toNumber: () => 1 } };
  const exchange = ['T', 0, asset(XOR), asset(DAI), big(500n), big(9n), {}, []];
  const at = async (hash: string) => ({
    query: {
      system: {
        account: async () => ({
          data: { free: big(states[hash].xor), frozen: big(0n) },
          nonce: { toNumber: () => states[hash].nonce },
        }),
        events: async () => [{ phase, event: { section: 'liquidityProxy', method: 'Exchange', data: exchange } }],
      },
      tokens: { accounts: async () => ({ free: big(0n), frozen: big(0n) }) },
      xorFee: { multiplier: async () => big(states[hash].multiplier) },
    },
  });
  const api = { at, _rpcCore: { provider: chain(5) } } as unknown as ApiPromise;
  const position = { block: 5, hash: '0x5', index: 1 };
  expect(await readInclusion(api, 'T', '0xaabbcc', position)).toMatchObject({
    who: 'T',
    bytes: 3,
    multiplier: 7n,
    balanceFee: 100n,
    before: { block: 4, xor: 1_000n, nonce: 0 },
    after: { block: 5, xor: 400n, nonce: 1 },
  });
  await expect(readInclusion(api, 'T', '0xaa', { ...position, hash: '0xfork' })).rejects.toThrow('was replaced');
});

it('stops before the setup when //Alice is not the root key', async () => {
  const api = (sudo?: object) => ({ query: { sudo }, _rpcCore: { provider: chain(1) } }) as unknown as ApiPromise;
  await expect(prepareChain(api())).rejects.toThrow('needs //Alice');
  await expect(prepareChain(api({ key: async () => '' }))).rejects.toThrow('not set');
});

it('ends a script with exit code 1 instead of a rejection, and without evidence', async () => {
  const [argv, exitCode] = [process.argv, process.exitCode];
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const out = join(folder, 'x.json');
  const body = vi.fn();
  try {
    process.argv = ['node', 'test-a.ts', '--endpoint', 'wss://ws.mof.sora.org', '--run', '1', '--out', out];
    await runTest('a', body);
    expect(process.exitCode).toBe(1);
  } finally {
    process.argv = argv;
    process.exitCode = exitCode;
  }
  // Without the guard the script stops one step earlier.
  expect(String(log.mock.calls[0][0])).toMatch(/Only a ws:\/\/ address|Preload/);
  expect(body).not.toHaveBeenCalled();
  expect(() => readFileSync(out)).toThrow('ENOENT');
  log.mockRestore();
});

it('cuts the observer off and connects it again', async () => {
  let count = 1;
  const calls: unknown[][] = [];
  const address = '/ip4/127.0.0.1/tcp/31333/p2p/12D3KooWproducer';
  const producer = {
    send: async (method: string) =>
      method === 'system_localPeerId' ? '12D3KooWproducer' : ['/ip6/::1/tcp/1', address],
  } as unknown as Rpc;
  const observer = {
    send: async (method: string, params: unknown[]) => {
      if (method === 'system_localPeerId') return '12D3KooWobserver';
      if (method === 'system_health') return { peers: count };
      calls.push([method, ...params]);
      count = method === 'system_addReservedPeer' ? 1 : 0;
      return null;
    },
  } as unknown as Rpc;
  const link = await observerLink(producer, observer);
  await link.cut();
  expect(count).toBe(0);
  await link.join();
  expect(calls).toEqual([
    ['system_removeReservedPeer', '12D3KooWproducer'],
    ['system_addReservedPeer', address],
  ]);
  await expect(observerLink(producer, producer)).rejects.toThrow('the same node');
  expect(() => dialAddress(['/ip4/10.0.0.4/tcp/31333/p2p/12D3KooW'])).toThrow('no loopback address');
});

it('sets balances by the difference to their targets', () => {
  const targets = [
    { address: 'T', asset: XOR, amount: 10n },
    { address: 'S', asset: XOR, amount: 0n },
    { address: 'S', asset: DAI, amount: 100n },
  ];
  expect(balanceChanges(targets, [4n, 3n, 100n])).toEqual([
    { address: 'T', asset: XOR, change: 6n },
    { address: 'S', asset: XOR, change: -3n },
  ]);
  expect(() => balanceChanges(targets, [1n])).toThrow();
});

it('uses separate development keys', async () => {
  const { sudo, trader, seller, peer } = await developmentKeys();
  expect(sudo.address).toBe('cnWHXYTKQwMV96ZuTKbqTA23FuPcmWjrDyLNzCXYL92G9tmtm');
  expect(new Set([sudo, trader, seller, peer].map(({ address }) => address)).size).toBe(4);
});

it('recognizes when P and S met in one block', () => {
  const race = { saleRefused: false, saleSentAt: 10, saleBlock: null, peerBlock: 11 };
  expect(classifyRace(race)).toBe('met');
  expect(classifyRace({ ...race, saleBlock: 11 })).toBe('sale filled');
  expect(classifyRace({ ...race, saleRefused: true })).toBe('refused at once');
  expect(classifyRace({ ...race, peerBlock: null })).toBe('peer missed the block');
  expect(classifyRace({ ...race, peerBlock: 12 })).toBe('peer missed the block');
});

it('blames the old order only when it was already gone or its ban spread', () => {
  const refusal = (code: number) => ({ code, message: '', data: null });
  expect(blockedByOld({ block: 1, firstWaiting: true, refusal: refusal(1014) })).toBe(false);
  expect(blockedByOld({ block: 1, firstWaiting: false, refusal: refusal(1014) })).toBe(true);
  expect(blockedByOld({ block: 1, firstWaiting: true, refusal: refusal(1012) })).toBe(true);
  expect(blockedByOld({ block: 1, firstWaiting: false, refusal: refusal(1010) })).toBe(false);
  expect(blockedByOld({ block: 1, firstWaiting: false, refusal: null })).toBe(false);
});

it('notices any change of an account', () => {
  const state: AccountState = { block: 1, hash: '0x1', xor: 1n, dai: 2n, nonce: 3 };
  expect(judge(unchanged(state, { ...state, block: 9, hash: '0x9' }))).toBe('as expected');
  for (const change of [{ xor: 0n }, { dai: 3n }, { nonce: 4 }])
    expect(judge(unchanged(state, { ...state, ...change }))).toBe('deviates');
});

it('names the result of a batch', () => {
  const swap = { who: 'T', assetIn: XOR, assetOut: DAI, amountIn: 1n, amountOut: 1n, sources: [] };
  const done = { success: true, error: null, exchanges: [swap], events: [] };
  expect(batchResult(done, 1, [])).toBe('works');
  expect(batchResult(done, 2, [])).toBe('partly');
  expect(batchResult(done, 2, ['system.CallFiltered'])).toBe('partly');
  expect(batchResult({ ...done, exchanges: [] }, 1, ['system.CallFiltered'])).toBe('filtered');
  expect(batchResult({ ...done, success: false, error: 'system.CallFiltered', exchanges: [] }, 2, [])).toBe('filtered');
  expect(batchResult({ ...done, success: false, error: 'a.B', exchanges: [] }, 1, [])).toBe('a.B');
  expect(BATCH_CASES.filter(({ plan }) => plan).map(({ plan }) => plan)).toEqual([1, 2, 3, 4]);
});
