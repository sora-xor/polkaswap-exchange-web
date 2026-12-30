import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * Regression tests for the Polkaswap patch to `@polkadot/rpc-provider` (`.yarn/patches/@polkadot-rpc-provider-*`).
 * Unpatched, WsProvider stores the promise of a cacheable call (one pinned to a block hash) before it settles and
 * keeps it when it fails. The app disables that cache's expiry, so one failed read is repeated from the cache, without
 * a new request, until the app opens a new connection.
 */
interface FakeSocket {
  sent: { id: number; method: string; params: unknown[] }[];
  onopen: (() => void) | null;
  onmessage: ((event: { data: string }) => void) | null;
  onclose: ((event: { code: number; reason: string }) => void) | null;
}

const sockets = vi.hoisted(() => {
  const created: FakeSocket[] = [];
  /** In-memory socket; the provider drives it only through its `on*` handlers. */
  class FakeWebSocket {
    sent: FakeSocket['sent'] = [];
    onopen: FakeSocket['onopen'] = null;
    onmessage: FakeSocket['onmessage'] = null;
    onclose: FakeSocket['onclose'] = null;
    onerror: ((event: unknown) => void) | null = null;
    constructor() {
      created.push(this);
    }

    send(data: string) {
      this.sent.push(JSON.parse(data));
    }

    close(code = 1000) {
      this.onclose?.({ code, reason: '' });
    }
  }
  (globalThis as { WebSocket?: unknown }).WebSocket = FakeWebSocket;
  return created;
});

const { WsProvider } = await import('@polkadot/rpc-provider');

type Provider = InstanceType<typeof WsProvider>;

const ENDPOINT = 'ws://127.0.0.1:9944';
const TIMEOUT_MS = 10_000;
const BLOCK = `0x${'1'.repeat(64)}`;
const OTHER_BLOCK = `0x${'2'.repeat(64)}`;
const providers: Provider[] = [];

/** Open the newest socket. A provider without automatic reconnection has to be connected first. */
async function open(provider: Provider): Promise<FakeSocket> {
  await provider.connect();
  const socket = sockets.at(-1)!;
  socket.onopen!();
  return socket;
}

/** By default with the cache settings of the app: default capacity and no expiry. */
async function connect({ capacity, ttl = null }: { capacity?: number; ttl?: number | null | 'default' } = {}): Promise<{
  provider: Provider;
  socket: FakeSocket;
}> {
  const provider = new WsProvider(ENDPOINT, false, {}, TIMEOUT_MS, capacity, ttl === 'default' ? undefined : ttl);
  providers.push(provider);
  return { provider, socket: await open(provider) };
}

/** A read pinned to a block hash, which rpc-core sends as cacheable. */
const read = (provider: Provider, hash = BLOCK) => provider.send<unknown>('chain_getBlock', [hash], true);

function reply(socket: FakeSocket, result: unknown, frame = socket.sent.at(-1)!): void {
  socket.onmessage!({ data: JSON.stringify({ jsonrpc: '2.0', id: frame.id, result }) });
}

function refuse(socket: FakeSocket, message = 'unavailable', frame = socket.sent.at(-1)!): void {
  socket.onmessage!({ data: JSON.stringify({ jsonrpc: '2.0', id: frame.id, error: { code: -32000, message } }) });
}

afterEach(async () => {
  await Promise.all(providers.splice(0).map((provider) => provider.disconnect()));
  vi.useRealTimers();
});

/** Each case fails one read and returns the socket that is open afterwards, with the error the caller must see. */
const failures: Record<string, (provider: Provider, socket: FakeSocket) => Promise<[FakeSocket, string]>> = {
  'the node answers with an error': async (provider, socket) => {
    const pending = read(provider);
    refuse(socket);
    await expect(pending).rejects.toThrow('-32000: unavailable');
    return [socket, 'unavailable'];
  },
  'the connection drops during the call': async (provider, socket) => {
    const pending = read(provider);
    socket.onclose!({ code: 1006, reason: 'dropped' });
    await expect(pending).rejects.toThrow(`disconnected from ${ENDPOINT}: 1006:: dropped`);
    return [await open(provider), 'dropped'];
  },
  'the provider is not connected': async (provider, socket) => {
    socket.onclose!({ code: 1006, reason: 'dropped' });
    await expect(read(provider)).rejects.toThrow('WebSocket is not connected');
    return [await open(provider), 'not connected'];
  },
  'the node does not answer in time': async (provider, socket) => {
    const pending = read(provider);
    const failed = expect(pending).rejects.toThrow('No response received from RPC endpoint');
    await vi.advanceTimersByTimeAsync(TIMEOUT_MS + 5000);
    await failed;
    return [socket, 'No response'];
  },
};

describe('patched WsProvider call cache', () => {
  it('still answers a successful pinned read from the cache', async () => {
    const { provider, socket } = await connect();
    const first = read(provider);
    reply(socket, { block: 1 });
    await expect(first).resolves.toEqual({ block: 1 });
    await expect(read(provider)).resolves.toEqual({ block: 1 });
    expect(socket.sent).toHaveLength(1);
    expect(provider.endpointStats).toMatchObject({ requests: 2, cached: 1, errors: 0 });
    // Another block is another entry.
    const other = read(provider, OTHER_BLOCK);
    expect(socket.sent).toHaveLength(2);
    reply(socket, { block: 2 });
    await expect(other).resolves.toEqual({ block: 2 });
  });

  describe.each([
    ['the settings of the app', null],
    ['the default expiry', 'default'],
  ] as const)('with %s', (_settings, ttl) => {
    it.each(Object.keys(failures))('asks again after %s', async (failure) => {
      vi.useFakeTimers();
      const { provider, socket: before } = await connect({ ttl });
      const [socket] = await failures[failure](provider, before);
      const frames = socket.sent.length;
      const again = read(provider);
      expect(socket.sent).toHaveLength(frames + 1);
      expect(socket.sent.at(-1)).toMatchObject({ method: 'chain_getBlock', params: [BLOCK] });
      reply(socket, { block: 1 });
      await expect(again).resolves.toEqual({ block: 1 });
      // The answer replaces the failure, so from now on the cache is used as before.
      const cached = provider.endpointStats.cached;
      await expect(read(provider)).resolves.toEqual({ block: 1 });
      expect(socket.sent).toHaveLength(frames + 1);
      expect(provider.endpointStats.cached).toBe(cached + 1);
    });
  });

  it('asks again after every failure, also from the handler of the failed call', async () => {
    const { provider, socket } = await connect();
    const retried = read(provider).catch(() => read(provider));
    refuse(socket, 'first');
    await vi.waitFor(() => expect(socket.sent).toHaveLength(2));
    refuse(socket, 'second');
    await expect(retried).rejects.toThrow('second');
    const third = read(provider);
    expect(socket.sent).toHaveLength(3);
    expect(provider.endpointStats.cached).toBe(0);
    reply(socket, { block: 1 });
    await expect(third).resolves.toEqual({ block: 1 });
  });

  it('shares one request and one failure between the callers that wait for it', async () => {
    const { provider, socket } = await connect();
    const waiting = [read(provider), read(provider), read(provider)];
    expect(socket.sent).toHaveLength(1);
    refuse(socket);
    const errors = await Promise.all(waiting.map((call) => call.catch((error: unknown) => error)));
    expect(errors[0]).toBeInstanceOf(Error);
    expect(new Set(errors).size).toBe(1);
    expect(provider.endpointStats.cached).toBe(2);
    const later = [read(provider), read(provider)];
    expect(socket.sent).toHaveLength(2);
    reply(socket, { block: 1 });
    await expect(Promise.all(later)).resolves.toEqual([{ block: 1 }, { block: 1 }]);
  });

  it('keeps every other answer when one read fails', async () => {
    const { provider, socket } = await connect();
    const kept = read(provider);
    reply(socket, { block: 1 });
    await kept;
    const failed = read(provider, OTHER_BLOCK);
    refuse(socket);
    await expect(failed).rejects.toThrow('unavailable');
    await expect(read(provider)).resolves.toEqual({ block: 1 });
    expect(socket.sent).toHaveLength(2);
  });

  it('never caches a call that is not pinned to a block', async () => {
    const { provider, socket } = await connect();
    for (const answer of [reply, refuse, reply]) {
      const call = provider.send('chain_getFinalizedHead', [], false);
      answer(socket, BLOCK as never);
      await call.catch(() => undefined);
    }
    expect(socket.sent).toHaveLength(3);
    expect(provider.endpointStats.cached).toBe(0);
  });

  it('raises no unhandled rejection of its own and hands the original error to the caller', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const { provider, socket } = await connect();
      const pending = read(provider);
      refuse(socket);
      const error = await pending.catch((reason: unknown) => reason);
      expect(error).toMatchObject({ name: 'RpcError', code: -32000, message: '-32000: unavailable' });
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  it('leaves capacity 0 as it is, which the provider replaces by its default', async () => {
    const { provider, socket } = await connect({ capacity: 0 });
    const first = read(provider);
    reply(socket, { block: 1 });
    await first;
    await expect(read(provider)).resolves.toEqual({ block: 1 });
    expect(socket.sent).toHaveLength(1);
    expect(provider.endpointStats.cached).toBe(1);
  });

  it.each(['chain_getHeader', 'chain_getBlock'])('asks again for a block the node did not know: %s', async (method) => {
    const { provider, socket } = await connect();
    const ask = () => provider.send<unknown>(method, [BLOCK], true);
    const early = [ask(), ask()];
    reply(socket, null);
    // `null` is an answer, not an error, and the callers that waited for it share it.
    await expect(Promise.all(early)).resolves.toEqual([null, null]);
    expect(socket.sent).toHaveLength(1);
    const later = ask();
    expect(socket.sent).toHaveLength(2);
    reply(socket, { number: 1 });
    await expect(later).resolves.toEqual({ number: 1 });
    // A known block does not change any more, so this answer stays.
    await expect(ask()).resolves.toEqual({ number: 1 });
    expect(socket.sent).toHaveLength(2);
    expect(provider.endpointStats.cached).toBe(2);
  });

  it('keeps null for a storage value, which is absent at that block for good', async () => {
    const { provider, socket } = await connect();
    const ask = () => provider.send<unknown>('state_getStorage', ['0x01', BLOCK], true);
    const first = ask();
    reply(socket, null);
    await expect(first).resolves.toBeNull();
    await expect(ask()).resolves.toBeNull();
    expect(socket.sent).toHaveLength(1);
    expect(provider.endpointStats.cached).toBe(1);
  });
});
