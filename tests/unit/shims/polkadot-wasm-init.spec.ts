import { Bridge } from '@polkadot/wasm-bridge';
import { afterEach, describe, expect, it, vi } from 'vitest';

import * as asyncImports from '@/shared/asyncImport';
import { createWasm } from '@/shims/polkadot-wasm-init';

describe('deferred Polkadot WASM initialization', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.doUnmock('@polkadot/wasm-crypto-init/wasm');
  });

  it('loads the real backend only on demand and shares one instance between concurrent requests', async () => {
    const load = vi.fn(() => vi.importActual('@polkadot/wasm-crypto-init/wasm'));
    vi.doMock('@polkadot/wasm-crypto-init/wasm', load);
    const bridge = new Bridge(createWasm);
    expect(load).not.toHaveBeenCalled();

    const [first, second] = await Promise.all([bridge.init(), bridge.init()]);
    expect(load).toHaveBeenCalledTimes(1);
    expect(bridge.type).toBe('wasm');
    expect(first).toBe(second);
    expect(first?.ext_blake2b).toBeTypeOf('function');
  });

  it('retries a transient chunk failure before initializing the backend', async () => {
    const retry = asyncImports.loadAsyncImportWithRetry;
    const failure = new TypeError('Failed to fetch dynamically imported module');
    const attempt = vi.fn().mockRejectedValueOnce(failure);
    vi.spyOn(asyncImports, 'loadAsyncImportWithRetry').mockImplementationOnce((load) =>
      retry(attempt.mockImplementation(load))
    );

    const bridge = new Bridge(createWasm);
    await bridge.init();
    expect(attempt).toHaveBeenCalledTimes(2);
    expect(bridge.type).toBe('wasm');
  });

  it('preserves a backend failure and never retries initialization as a chunk fetch', async () => {
    const failure = new Error('Loading chunk failed inside the backend');
    const initialize = vi.fn().mockRejectedValue(failure);
    vi.doMock('@polkadot/wasm-crypto-init/wasm', () => ({ createWasm: initialize }));
    const bridge = new Bridge(createWasm);

    await expect(bridge.init()).rejects.toBe(failure);
    expect(initialize).toHaveBeenCalledTimes(1);
    expect(bridge.wasm).toBeNull();
  });

  it('keeps the bridge unavailable when the browser rejects WASM', async () => {
    const result = { type: 'none', wasm: null, error: 'WebAssembly unavailable' };
    vi.doMock('@polkadot/wasm-crypto-init/wasm', () => ({ createWasm: () => result }));
    const bridge = new Bridge(createWasm);

    await expect(bridge.init()).resolves.toBeNull();
    expect(bridge.error).toBe(result.error);
    expect(bridge.type).toBe('none');
  });
});
