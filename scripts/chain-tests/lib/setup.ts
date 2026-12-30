/** Common setup of the local-chain tests: fee multiplier, XOR/DAI pool and the three accounts of the plan. */
import type { ApiPromise } from '@polkadot/api';
import { Keyring } from '@polkadot/keyring';
import type { KeyringPair } from '@polkadot/keyring/types';
import { cryptoWaitReady } from '@polkadot/util-crypto';

import { DAI, DEX_ID, formatAmount, parseAmount, UNIT, XOR } from './amounts';
import {
  accountAt,
  BLOCK_MS,
  dispatchErrorName,
  eventsAt,
  finalized,
  multiplierAt,
  poolReserves,
  tokenBalance,
} from './blocks';
import { PLAN_MULTIPLIER } from './fee';
import { positionOf, signOrder, submit, type Tx } from './orders';
import { rpcOf } from './rpc';

export interface ChainFixture {
  api: ApiPromise;
  /** `//Alice`, the root key of the private chain. */
  sudo: KeyringPair;
  /** T of the plan. */
  trader: KeyringPair;
  /** S of the plan, without XOR. */
  seller: KeyringPair;
  /** P of the plan, who moves the price. */
  peer: KeyringPair;
  xor: string;
  dai: string;
  dexId: number;
}

export interface PrepareOptions {
  /** `xorFee.multiplier` to set. The plan's value by default. */
  multiplier?: bigint;
  /** Reserves of a new XOR/DAI pool. Those of mainnet by default. */
  pool?: { xor: bigint; dai: bigint };
  /** Leaves the balances of T, S and P as they are. By default they are put back to the start values. */
  keepBalances?: boolean;
}

/** Reserves of mainnet's XOR/DAI pool at finalized block 28,834,564, read by the coordinator: 4.503 DAI per XOR. */
export const DEFAULT_POOL = { xor: 128_785_148_514_143_899_489n, dai: 579_923_833_657_260_544_978n } as const;
/** Start balances of the plan. P's amounts are not in the plan. */
export const START_BALANCES = {
  trader: { xor: 10n * UNIT, dai: 0n },
  seller: { xor: 0n, dai: 100n * UNIT },
  peer: { xor: 100n * UNIT, dai: 1_000n * UNIT },
} as const;

/** The development keys of the tests, from the public Substrate development phrase. They hold no real funds. */
export async function developmentKeys(): Promise<Pick<ChainFixture, 'sudo' | 'trader' | 'seller' | 'peer'>> {
  await cryptoWaitReady();
  const keyring = new Keyring({ type: 'sr25519', ss58Format: 69 });
  return {
    sudo: keyring.addFromUri('//Alice'),
    trader: keyring.addFromUri('//ChainTests//Trader'),
    seller: keyring.addFromUri('//ChainTests//Seller'),
    peer: keyring.addFromUri('//ChainTests//Peer'),
  };
}

/** One more development key, for tests that need separate nonces. */
export async function developmentKey(name: string): Promise<KeyringPair> {
  await cryptoWaitReady();
  return new Keyring({ type: 'sr25519', ss58Format: 69 }).addFromUri(`//ChainTests//${name}`);
}

export interface Target {
  address: string;
  asset: string;
  amount: bigint;
}

/** Signed changes that bring the balances to their targets. Balances that already match are left out. */
export function balanceChanges(targets: readonly Target[], current: readonly bigint[]) {
  if (targets.length !== current.length) throw new Error('Every target needs its current balance');
  return targets
    .map(({ amount, ...target }, index) => ({ ...target, change: amount - current[index] }))
    .filter(({ change }) => change !== 0n);
}

/** Submits an order of the setup, waits until it is final and fails unless it succeeded. */
async function execute(api: ApiPromise, tx: Tx, signer: KeyringPair): Promise<void> {
  const rpc = rpcOf(api);
  const name = `${tx.method.section}.${tx.method.method}`;
  const submission = await submit(rpc, await signOrder(api, tx, signer, { period: 64 }));
  if (submission.refusal) throw new Error(`Setup: ${name} was refused. ${submission.refusal.message}`);
  const position = await positionOf(rpc, submission, 20 * BLOCK_MS);
  if (!position) throw new Error(`Setup: ${name} was not included`);
  for (const { phase, event } of await eventsAt(api, position.hash)) {
    if (!phase.isApplyExtrinsic || phase.asApplyExtrinsic.toNumber() !== position.index) continue;
    const data = event.data as unknown as [never];
    if (event.section === 'system' && event.method === 'ExtrinsicFailed')
      throw new Error(`Setup: ${name} failed with ${dispatchErrorName(api, data[0])}`);
    // A failing root call does not fail the transaction around it.
    const result = data[0] as { isErr?: boolean; asErr: never };
    if (event.section === 'sudo' && event.method === 'Sudid' && result.isErr)
      throw new Error(`Setup: the root call failed with ${dispatchErrorName(api, result.asErr)}`);
  }
}

/** Runs calls as root, all or none. */
export async function asRoot(api: ApiPromise, sudo: KeyringPair, calls: Tx[]): Promise<void> {
  if (calls.length) await execute(api, api.tx.sudo.sudo(api.tx.utility.batchAll(calls)) as Tx, sudo);
}

/**
 * Sets balances to exact amounts as root, up or down, and checks the result. The accounts must have no waiting
 * transactions. Uses `assets.updateBalance`, which the runtime provides for tests.
 */
export async function setBalances(api: ApiPromise, sudo: KeyringPair, targets: readonly Target[]): Promise<void> {
  const read = async () => {
    const { hash } = await finalized(rpcOf(api));
    return Promise.all(
      targets.map(async ({ address, asset }) =>
        asset === XOR ? (await accountAt(api, address, hash)).xor : tokenBalance(api, address, asset, hash)
      )
    );
  };
  const changes = balanceChanges(targets, await read());
  await asRoot(
    api,
    sudo,
    changes.map(({ address, asset, change }) => api.tx.assets.updateBalance(address, asset, change) as Tx)
  );
  const [wrong] = balanceChanges(targets, await read());
  if (wrong) throw new Error(`Setup: ${wrong.address} is off by ${formatAmount(wrong.change)} of ${wrong.asset}`);
}

/** Creates the direct pool of XOR and another asset. The provider must hold the reserves. */
export async function createPool(
  api: ApiPromise,
  provider: KeyringPair,
  asset: string,
  xor: bigint,
  other: bigint
): Promise<void> {
  await execute(api, api.tx.poolXYK.initializePool(DEX_ID, XOR, asset) as Tx, provider);
  await execute(api, api.tx.poolXYK.depositLiquidity(DEX_ID, XOR, asset, xor, other, xor, other) as Tx, provider);
}

/** Creates the pool of XOR and `asset` unless it has reserves, and pays its reserves from new tokens. */
export async function ensurePool(
  api: ApiPromise,
  sudo: KeyringPair,
  asset: string,
  { xor, other }: { xor: bigint; other: bigint }
): Promise<void> {
  const { hash } = await finalized(rpcOf(api));
  const [reserve] = await poolReserves(api, asset, hash);
  if (reserve > 0n) return;
  const held = await tokenBalance(api, sudo.address, asset, hash);
  if (held < other) await setBalances(api, sudo, [{ address: sudo.address, asset, amount: other }]);
  await createPool(api, sudo, asset, xor, other);
}

/**
 * Prepares a fresh chain for the tests: fee multiplier, the XOR/DAI pool at realistic depth, and the funding of T, S
 * and P. Safe to call again: it leaves an existing pool alone and puts the balances back to their start values, or
 * keeps them with `keepBalances`.
 */
export async function prepareChain(api: ApiPromise, options: PrepareOptions = {}): Promise<ChainFixture> {
  const { multiplier = PLAN_MULTIPLIER, pool = DEFAULT_POOL, keepBalances = false } = options;
  const keys = await developmentKeys();
  const root = api.query.sudo ? (await api.query.sudo.key()).toString() : 'missing';
  if (root !== keys.sudo.address)
    throw new Error(`The chain needs //Alice (${keys.sudo.address}) as its root key, but it is ${root || 'not set'}`);
  const { hash } = await finalized(rpcOf(api));
  if ((await multiplierAt(api, hash)) !== multiplier)
    await asRoot(api, keys.sudo, [api.tx.xorFee.updateMultiplier(multiplier) as Tx]);
  await ensurePool(api, keys.sudo, DAI, { xor: pool.xor, other: pool.dai });
  if (!keepBalances)
    await setBalances(
      api,
      keys.sudo,
      (['trader', 'seller', 'peer'] as const).flatMap((role) => [
        { address: keys[role].address, asset: XOR, amount: START_BALANCES[role].xor },
        { address: keys[role].address, asset: DAI, amount: START_BALANCES[role].dai },
      ])
    );
  return { api, ...keys, xor: XOR, dai: DAI, dexId: DEX_ID };
}

/** A smallest output that every quote meets. */
export const ANY_OUTPUT = 1n;
/** Amount of an ordinary test purchase: 0.5 XOR. */
export const LOT = parseAmount('0.5');
