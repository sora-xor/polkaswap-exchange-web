import { loadAsyncImportWithRetry } from '@/shared/asyncImport';

export { packageInfo } from '@polkadot/wasm-crypto-init/packageInfo';

/**
 * Load the upstream browser backend when Polkadot's Bridge first initializes.
 * Only the chunk fetch is retried. Bridge owns readiness and shares its
 * initialization promise across keyring and connection requests.
 */
export const createWasm: typeof import('@polkadot/wasm-crypto-init/wasm').createWasm = async (wbg) => {
  const backend = await loadAsyncImportWithRetry(() => import('@polkadot/wasm-crypto-init/wasm'));
  return backend.createWasm(wbg);
};
