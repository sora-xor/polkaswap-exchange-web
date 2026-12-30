import { afterEach, describe, expect, it, vi } from 'vitest';

import { fetchBoundedJson } from '@/services/fetchBoundedJson';

const endpoint = 'https://feed.example.test/prices';
const options = { source: 'Test', maxBytes: 4, timeoutMs: 100 };

describe('bounded public JSON requests', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it.each([{ maxBytes: Infinity }, { maxBytes: 0 }, { timeoutMs: NaN }, { timeoutMs: -1 }])(
    'rejects invalid limits before starting a request %j',
    async (limits) => {
      const fetch = vi.fn();
      vi.stubGlobal('fetch', fetch);
      await expect(fetchBoundedJson(endpoint, { ...options, ...limits })).rejects.toThrow(RangeError);
      expect(fetch).not.toHaveBeenCalled();
    }
  );

  it('accepts the exact byte limit, rejects missing bodies and refuses invalid UTF-8', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response('"é"', { headers: { 'Content-Length': '4' } }))
      .mockResolvedValueOnce(new Response(null))
      .mockResolvedValueOnce(new Response(new Uint8Array([34, 255, 34])));
    vi.stubGlobal('fetch', fetch);
    await expect(fetchBoundedJson(endpoint, options)).resolves.toBe('é');
    await expect(fetchBoundedJson(endpoint, options)).rejects.toThrow('Missing Test response body');
    await expect(fetchBoundedJson(endpoint, options)).rejects.toThrow();
  });

  it('does not read a response that arrives after cancellation', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const fetch = Promise.withResolvers<Response>();
    const cancel = vi.fn();
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(fetch.promise));
    const result = fetchBoundedJson(endpoint, { ...options, signal: controller.signal });
    controller.abort('stop');
    await expect(result).rejects.toMatchObject({ name: 'AbortError' });
    const body = new ReadableStream({ cancel });
    fetch.resolve(new Response(body));
    await vi.advanceTimersByTimeAsync(0);
    expect(cancel).toHaveBeenCalledOnce();
    expect(body.locked).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('cancels non-success responses without reading the error body', async () => {
    const cancel = vi.fn();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new ReadableStream({ cancel }), { status: 503 })));
    await expect(fetchBoundedJson(endpoint, options)).rejects.toThrow('HTTP 503');
    expect(cancel).toHaveBeenCalledOnce();
  });
});
