import { api } from '@/lib/soraneo-wallet/src/api';

import { delay } from './timing';

/** Wait for a chain account pair before running an optional wallet operation. */
export async function waitForAccountPair<T = void>(operation?: () => T | Promise<T>): Promise<T | undefined> {
  while (!api.accountPair) await delay();
  return operation?.();
}
