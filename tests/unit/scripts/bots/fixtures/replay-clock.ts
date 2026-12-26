import { performance } from 'node:perf_hooks';
import { vi } from 'vitest';

/**
 * Keep the real Node worker, WASM, transport and retention code on a synthetic replay clock.
 * Each monotonic observation costs one millisecond, so deadline consumption remains measurable
 * even across a synchronous phase. Advance timers explicitly to model a stalled request.
 * Vitest still enforces its own wall time limit for a stalled test. Return the hook cleanup.
 */
export function useReplayClock() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  const start = Date.now();
  let observations = 0;
  const now = vi.spyOn(performance, 'now').mockImplementation(() => Date.now() - start + ++observations);
  return () => {
    now.mockRestore();
    vi.useRealTimers();
  };
}
