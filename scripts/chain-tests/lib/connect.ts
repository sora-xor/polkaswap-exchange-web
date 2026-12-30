/** Connection to the private development chain. Every other network is refused before anything is sent to it. */
import { ApiPromise, WsProvider } from '@polkadot/api';

/** Genesis hash of SORA mainnet. */
export const MAINNET_GENESIS = '0x7e4e32d0feafd4f9c9414b0be86373f9a1efa904809b683453a9af6856d38ad5';
/** Names in the published chain specifications (`node/chain_spec/src/bytes`). */
const PUBLIC_CHAINS = ['SORA', 'SORA-test', 'SORA-staging Testnet', 'SORA-bridge Testnet'];
const LOOPBACK = ['127.0.0.1', 'localhost', '[::1]'];
const CONNECT_TIMEOUT_MS = 30_000;

/** What a node says about its chain. */
export interface ChainIdentity {
  genesis: string;
  name: string;
  /** Chain type of the specification: `Development`, `Local`, `Live` or a custom name. */
  type: string;
}

/** Accepts only an unencrypted WebSocket address of this machine and returns it unchanged. */
export function assertLoopback(endpoint: string): string {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new Error(`Not an endpoint: ${endpoint}`);
  }
  if (url.protocol !== 'ws:' || !LOOPBACK.includes(url.hostname) || url.username || url.password)
    throw new Error(`Only a ws:// address of this machine is allowed, not ${endpoint}`);
  return endpoint;
}

/**
 * Accepts only a development chain. A public chain served through a local port is refused by its genesis hash,
 * by its name or because its specification has the type `Live`.
 */
export function assertPrivateChain({ genesis, name, type }: ChainIdentity): void {
  if (genesis.toLowerCase() === MAINNET_GENESIS) throw new Error('Refused: this node serves SORA mainnet');
  if (PUBLIC_CHAINS.includes(name.trim())) throw new Error(`Refused: ${name} is a public chain`);
  if (type !== 'Development') throw new Error(`Refused: ${name} is of type ${type}, not a development chain`);
}

/** Settles like `promise`, or fails with `message` after `ms`. */
export async function within<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  try {
    return await Promise.race([promise, limit]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Connects to a local chain. Refuses any endpoint that is not loopback, and any chain whose genesis hash or name
 * is SORA mainnet or a public testnet. The identity is checked before the API object exists.
 */
export async function connectLocalChain(endpoint: string): Promise<ApiPromise> {
  // The last argument is the cache lifetime. `null` is the value the app uses.
  const provider = new WsProvider(assertLoopback(endpoint), 1_000, {}, undefined, undefined, null);
  try {
    await within(provider.isReady, CONNECT_TIMEOUT_MS, `No answer from ${endpoint}`);
    const [genesis, name, type] = await Promise.all([
      provider.send<string>('chain_getBlockHash', [0]),
      provider.send<string>('system_chain', []),
      provider.send<string>('system_chainType', []),
    ]);
    assertPrivateChain({ genesis, name, type });
    const api = new ApiPromise({ provider, noInitWarn: true });
    await within(api.isReadyOrError, CONNECT_TIMEOUT_MS, `The API of ${endpoint} did not start`);
    return api;
  } catch (error) {
    await provider.disconnect().catch(() => undefined);
    throw error;
  }
}
