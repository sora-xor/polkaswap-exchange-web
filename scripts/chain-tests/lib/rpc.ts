/** Raw JSON-RPC access. Raw calls keep the node's own error codes and skip every client-side cache. */
import type { ApiPromise } from '@polkadot/api';

export interface Rpc {
  send<T = unknown>(method: string, params: unknown[]): Promise<T>;
  subscribe(
    type: string,
    method: string,
    params: unknown[],
    callback: (error: Error | null, result: unknown) => void
  ): Promise<number | string>;
  unsubscribe(type: string, method: string, id: number | string): Promise<boolean>;
}

/** The provider behind an API object. */
export const rpcOf = (api: ApiPromise): Rpc => (api as unknown as { _rpcCore: { provider: Rpc } })._rpcCore.provider;

/** A request that the node answered with an error. */
export interface Refusal {
  code: number | null;
  message: string;
  data: string | null;
}

/** Error codes of `author_submitAndWatchExtrinsic` (`client/rpc-api/src/author/error.rs`). */
export const REFUSED = {
  invalid: 1010,
  unknownValidity: 1011,
  banned: 1012,
  alreadyImported: 1013,
  priorityTooLow: 1014,
} as const;

/** Keeps code, text and data of a node's error. Anything else, such as a lost connection, is thrown again. */
export function toRefusal(error: unknown): Refusal {
  const { code, message, data } = (error ?? {}) as { code?: unknown; message?: unknown; data?: unknown };
  if (typeof code !== 'number' || code === -99999) throw error;
  return {
    code,
    message: String(message),
    data: data === undefined || data === null ? null : typeof data === 'string' ? data : JSON.stringify(data),
  };
}

export const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Asks `read` again until it returns something other than `undefined`. Returns `undefined` after `ms`. */
export async function poll<T>(read: () => Promise<T | undefined>, ms: number, every = 200): Promise<T | undefined> {
  const end = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (value !== undefined || Date.now() >= end) return value;
    await pause(every);
  }
}
