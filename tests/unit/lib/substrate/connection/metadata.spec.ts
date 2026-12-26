// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Metadata, TypeRegistry } from '@polkadot/types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { initialMetadata, warmStudyMetadata } from '@/lib/substrate/connection/metadata';
import type { ApiOptions } from '@polkadot/api/types';

const HOST = 'wss://mof2.sora.org';
const KEY = '0x7e4e32d0feafd4f9c9414b0be86373f9a1efa904809b683453a9af6856d38ad5-142';
const CODE = '0xd601b781566850086b9341552bcde75b43902665a01fc94897da2adf3cac9a26';
const packed = readFileSync(join(process.cwd(), 'src/lib/substrate/connection/sora-v2-142.bin'));

/** Exercise the real SDK option with a controllable socket and the exact static asset. */
function setup(bytes: Uint8Array = packed, endpoint = HOST, hash = CODE, options: ApiOptions = {}) {
  const listeners = new Map<string, VoidFunction>();
  const send = vi.fn(async () => hash);
  const socket = {
    on: (type: string, fn: VoidFunction) => {
      listeners.set(type, fn);
      return () => listeners.delete(type);
    },
    send,
  };
  const fetch = vi.fn(async () => new Response(new Uint8Array(bytes)));
  vi.stubGlobal('fetch', fetch);
  const release = warmStudyMetadata();
  const clear = initialMetadata(endpoint, socket as unknown as Parameters<typeof initialMetadata>[1], options);
  listeners.get('connected')?.();
  return { options, release, clear, fetch, send, listeners };
}

afterEach(() => vi.unstubAllGlobals());

describe('SORA v2 initial metadata', () => {
  it('decodes all 83 pallets only at the reviewed key, then forgets the socket proof', async () => {
    const h = setup();
    try {
      await vi.waitFor(() => expect(h.options.metadata?.[KEY]).toBeDefined());
      expect(h.send).toHaveBeenCalledWith('state_getStorageHash', ['0x3a636f6465']);
      expect(Object.keys(h.options.metadata!)).toEqual([KEY]);
      const metadata = new Metadata(new TypeRegistry(), h.options.metadata![KEY]);
      expect(metadata.version).toBe(16);
      expect(metadata.asLatest.pallets).toHaveLength(83);
      h.listeners.get('disconnected')!();
      expect(h.options.metadata).toEqual({});
      expect(h.listeners.size).toBe(0);
    } finally {
      h.release();
      h.clear();
    }
  });
  it('leaves the SDK on live metadata if any pinned input differs', async () => {
    const wrong = Buffer.from(packed);
    wrong[100] ^= 1;
    for (const hArgs of [
      [wrong, HOST, CODE],
      [packed, HOST, 'different'],
      [packed.subarray(1), HOST, CODE],
    ] as const) {
      const h = setup(hArgs[0], hArgs[1], hArgs[2]);
      try {
        await new Promise((resolve) => setTimeout(resolve, 90));
        expect(h.options.metadata).toEqual({});
      } finally {
        h.release();
        h.clear();
      }
    }
  });
  it('does not override other providers, other metadata or an ordinary startup', () => {
    const elsewhere = setup(packed, 'wss://node.example');
    expect(elsewhere.send).not.toHaveBeenCalled();
    expect(elsewhere.options.metadata).toBeUndefined();
    elsewhere.release();
    const existing = setup(packed, HOST, CODE, { metadata: { other: '0x12' } });
    expect(existing.options.metadata).toEqual({ other: '0x12' });
    expect(existing.send).not.toHaveBeenCalled();
    existing.release();
    const options: ApiOptions = {};
    initialMetadata(HOST, {} as Parameters<typeof initialMetadata>[1], options)();
    expect(options.metadata).toBeUndefined();
  });
  it('cannot fill a cancelled socket from a late reply', async () => {
    const h = setup();
    h.clear();
    h.release();
    await new Promise((resolve) => setTimeout(resolve, 90));
    expect(h.options.metadata).toEqual({});
    expect(h.listeners.size).toBe(0);
  });
});
