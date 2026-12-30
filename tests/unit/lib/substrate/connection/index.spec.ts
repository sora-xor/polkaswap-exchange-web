// @vitest-environment node
import { RpcCore } from '@polkadot/rpc-core';
import { WsProvider as RealWsProvider } from '@polkadot/rpc-provider';
import { TypeRegistry } from '@polkadot/types';
import { u8aToHex } from '@polkadot/util';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Connection } from '@/lib/substrate/connection';

type ProviderArgs = ConstructorParameters<typeof RealWsProvider>;

/** A local provider and API with controllable readiness for first-open tests. */
function mockRuntime(ready: Promise<void> = Promise.resolve()) {
  const disconnect = vi.fn(async () => undefined);
  const ApiPromise = vi.fn(function ApiMock() {
    return { connect: vi.fn(), disconnect, isReady: ready, isReadyOrError: ready };
  });
  const WsProvider = vi.fn(function ProviderMock() {});
  const runtime = {
    ApiPromise: ApiPromise as unknown as typeof import('@polkadot/api').ApiPromise,
    WsProvider: WsProvider as unknown as typeof RealWsProvider,
    apiOptions: { types: { Balance: 'u128' } },
  };
  return { ApiPromise, WsProvider, disconnect, runtime };
}

/** Opens a cancelled one-shot connection and returns the arguments it gave to WsProvider. */
const captureProviderArgs = async (): Promise<ProviderArgs> => {
  const readiness = new Promise<never>(() => undefined);
  const api = {
    connect: vi.fn(),
    disconnect: vi.fn(async () => undefined),
    isReady: readiness,
    isReadyOrError: readiness,
    off: vi.fn(),
    on: vi.fn(),
  };
  const ApiPromise = vi.fn(function ApiPromiseMock() {
    return api;
  });
  const WsProvider = vi.fn(function WsProviderMock() {
    return {};
  });
  const connection = new Connection(ApiPromise as never, WsProvider as never, {});
  const openResult = connection.open('wss://node.example', { once: true }).catch(() => undefined);

  await vi.waitFor(() => expect(WsProvider).toHaveBeenCalledTimes(1));
  await connection.close();
  await openResult;

  return WsProvider.mock.calls[0] as unknown as ProviderArgs;
};

/**
 * Decodes two batched subscription notifications the way rpc-core does: the first carries both keys,
 * the second, 31 s later, carries only the key that changed. Returns the idle key's decoded value
 * (`''` when rpc-core decodes it as an empty Option, as it does for a missing storage value).
 */
const decodeIdleKeyAfter31s = (provider: RealWsProvider): string => {
  const registry = new TypeRegistry();
  const rpc = new RpcCore('connection-spec', registry, { provider, ttl: provider.ttl });
  const formatStorageSet = (
    rpc as unknown as {
      _formatStorageSet: (...args: unknown[]) => Array<{ toString: () => string }>;
    }
  )._formatStorageSet.bind(rpc);
  const key = (hex: string) => ({ toHex: () => hex, outputType: 'u128' });
  // Storage values are SCALE (little-endian) bytes; `u128.toHex()` would be big-endian.
  const encoded = (value: number) => u8aToHex(registry.createType('u128', value).toU8a());
  const lpKeys = [key('0x01'), key('0x02')];
  const otherKeys = [key('0x03'), key('0x04')];

  formatStorageSet(registry, undefined, lpKeys, [
    ['0x01', encoded(5)],
    ['0x02', encoded(7)],
  ]);
  vi.setSystemTime(Date.now() + 31_000);
  // Any other live subscription touches the shared cache every block, which evicts expired entries.
  formatStorageSet(registry, undefined, otherKeys, [
    ['0x03', encoded(1)],
    ['0x04', encoded(1)],
  ]);

  return formatStorageSet(registry, undefined, lpKeys, [['0x01', encoded(6)]])[1].toString();
};

describe('Connection', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('shares a speculative runtime import with open without starting a socket during selection', async () => {
    const { WsProvider, runtime } = mockRuntime();
    let finish!: (value: typeof runtime) => void;
    const load = vi.fn(() => new Promise<typeof runtime>((resolve) => (finish = resolve)));
    const connection = new Connection(load);
    connection.preloadRuntime();
    connection.preloadRuntime();
    await Promise.resolve();
    expect(load).toHaveBeenCalledTimes(1);
    expect(connection.loading).toBe(false);
    expect(WsProvider).not.toHaveBeenCalled();
    const opening = connection.open('wss://chosen.example');
    finish(runtime);
    await opening;
    expect(load).toHaveBeenCalledTimes(1);
    expect(WsProvider).toHaveBeenCalledTimes(1);
    await connection.close();
  });

  it('recovers when the optional runtime import failed during selection', async () => {
    const { runtime, WsProvider } = mockRuntime();
    const load = vi.fn(async () => runtime).mockRejectedValueOnce(new Error('offline'));
    const connection = new Connection(load);
    connection.preloadRuntime();
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1));
    await connection.open('wss://chosen.example');
    expect(load).toHaveBeenCalledTimes(2);
    expect(WsProvider).toHaveBeenCalledTimes(1);
    await connection.close();
  });

  it('loads the runtime on first open and reuses it across node switches', async () => {
    const { ApiPromise, WsProvider, runtime } = mockRuntime();
    const load = vi.fn(async () => runtime);
    const connection = new Connection(load);
    expect(load).not.toHaveBeenCalled();

    await connection.open('wss://first.example', { once: true });
    expect(ApiPromise).toHaveBeenCalledWith({ ...runtime.apiOptions, provider: expect.anything(), noInitWarn: true });
    expect(WsProvider).toHaveBeenCalledWith('wss://first.example', false, {}, undefined, undefined, null);
    await connection.close();
    await connection.open('wss://second.example', { autoConnectMs: 100 });
    expect(WsProvider).toHaveBeenLastCalledWith('wss://second.example', 100, {}, undefined, undefined, null);
    expect(load).toHaveBeenCalledTimes(1);
    await connection.close();
  });

  it('ignores an import completing during close and keeps the replacement attempt active', async () => {
    const { WsProvider, runtime } = mockRuntime();
    let finish!: (value: typeof runtime) => void;
    const pending = new Promise<typeof runtime>((resolve) => {
      finish = resolve;
    });
    const connection = new Connection(() => pending);
    const stale = connection.open('wss://old.example').catch((error: Error) => error);
    expect(connection.loading).toBe(true);
    expect(connection.api).toBeNull();
    await connection.close();
    const next = connection.open('wss://new.example');
    expect(await stale).toEqual(new Error('Connection cancelled'));
    expect(connection.loading).toBe(true);

    finish(runtime);
    await next;
    expect(WsProvider).toHaveBeenCalledTimes(1);
    expect(connection.endpoint).toBe('wss://new.example');
    expect(connection.loading).toBe(false);
    await connection.close();
  });

  it('disconnects a replaced handshake without letting the old attempt close the new provider', async () => {
    const { runtime, ApiPromise, disconnect } = mockRuntime();
    const pending = new Promise<never>(() => undefined);
    ApiPromise.mockImplementationOnce(function PendingApi() {
      return { connect: vi.fn(), disconnect, isReady: pending, isReadyOrError: pending };
    });
    const connection = new Connection(runtime.ApiPromise, runtime.WsProvider, runtime.apiOptions);
    const old = connection.open('wss://previous.example').catch((error: Error) => error);
    await connection.open('wss://replacement.example');
    expect(await old).toEqual(new Error('Connection cancelled'));
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(connection.endpoint).toBe('wss://replacement.example');
    expect(connection.opened).toBe(true);
    await connection.close();
  });

  it('fails closed if the provider exposes no readiness promise', async () => {
    const { runtime, ApiPromise, disconnect } = mockRuntime();
    ApiPromise.mockImplementationOnce(function MissingReady() {
      return { connect: vi.fn(), disconnect, isReady: undefined as never, isReadyOrError: undefined as never };
    });
    const connection = new Connection(async () => runtime);
    await expect(connection.open('wss://node.example')).rejects.toThrow('Connection readiness unavailable');
    expect(disconnect).toHaveBeenCalledOnce();
    expect(connection.opened).toBe(false);
  });

  it('does not open a provider when close races with a fulfilled import', async () => {
    const { WsProvider, runtime } = mockRuntime();
    const connection = new Connection(async () => runtime);
    const opening = connection.open('wss://old.example');
    await connection.close();
    await expect(opening).rejects.toThrow('Connection cancelled');
    expect(WsProvider).not.toHaveBeenCalled();
  });

  it('allows another attempt after an import failure or timeout', async () => {
    vi.useFakeTimers();
    const { runtime, WsProvider } = mockRuntime();
    const load = vi
      .fn(async () => runtime)
      .mockRejectedValueOnce(new Error('unavailable'))
      .mockReturnValueOnce(new Promise(() => undefined));
    const connection = new Connection(load);
    const open = () => connection.open('wss://node.example', { timeout: 500 });
    await expect(open()).rejects.toThrow('unavailable');
    const timeout = expect(open()).rejects.toThrow('Connection Timeout');
    await vi.advanceTimersByTimeAsync(500);
    await timeout;
    expect(connection.loading).toBe(false);
    expect(WsProvider).not.toHaveBeenCalled();
    await open();
    expect(WsProvider).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    await connection.close();
  });

  it('counts the download against the handshake timeout and disconnects the pending API', async () => {
    vi.useFakeTimers();
    const { runtime, disconnect } = mockRuntime(new Promise(() => undefined));
    const connection = new Connection(() => new Promise((resolve) => setTimeout(() => resolve(runtime), 300)));
    const opening = expect(connection.open('wss://node.example', { timeout: 500 })).rejects.toThrow(
      'Connection Timeout'
    );
    await vi.advanceTimersByTimeAsync(300);
    expect(connection.opened).toBe(true);
    await vi.advanceTimersByTimeAsync(200);
    await opening;
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(connection.opened).toBe(false);
  });

  it('disables the storage cache expiry so idle keys in batched subscriptions keep their values', async () => {
    const [, autoConnectMs, headers, timeout, cacheCapacity, cacheTtl] = await captureProviderArgs();

    expect(cacheTtl).toBeNull();

    vi.useFakeTimers({ toFake: ['Date'] });
    // `once` connections never auto-connect, so this real provider stays offline.
    const provider = new RealWsProvider('wss://node.example', autoConnectMs, headers, timeout, cacheCapacity, cacheTtl);

    expect(decodeIdleKeyAfter31s(provider)).toBe('7');
  });

  it('documents the polkadot.js default: an idle batched key decodes as empty after 30 s', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const provider = new RealWsProvider('wss://node.example', false);

    expect(decodeIdleKeyAfter31s(provider)).toBe('');
  });

  it('cancels an API while its initial readiness promise is still pending', async () => {
    const readiness = new Promise<never>(() => undefined);
    const disconnect = vi.fn(async () => undefined);
    const api = {
      connect: vi.fn(),
      disconnect,
      isReady: readiness,
      isReadyOrError: readiness,
      off: vi.fn(),
      on: vi.fn(),
    };
    const ApiPromise = vi.fn(function ApiPromiseMock() {
      return api;
    });
    const WsProvider = vi.fn(function WsProviderMock() {
      return {};
    });
    const connection = new Connection(ApiPromise as never, WsProvider as never, {});

    const openResult = connection
      .open('wss://pending.example', { once: true })
      .then(() => null)
      .catch((error: Error) => error);

    await vi.waitFor(() => expect(connection.api).toBe(api));
    await expect(connection.close()).resolves.toBeUndefined();

    expect(await openResult).toEqual(new Error('Connection cancelled'));
    expect(disconnect).toHaveBeenCalled();
    expect(connection.api).toBeNull();
    expect(connection.endpoint).toBe('');
  });
});
