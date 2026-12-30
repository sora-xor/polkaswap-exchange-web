import { describe, expect, it, vi } from 'vitest';

import { createCachedImport, loadAsyncImportWithRetry } from '@/shared/asyncImport';

describe('createCachedImport', () => {
  it('starts on demand and shares both pending and resolved imports', async () => {
    const module = { value: 42 };
    const load = vi.fn(async () => module);
    const getModule = createCachedImport(load);
    expect(load).not.toHaveBeenCalled();

    const first = getModule();
    expect(getModule()).toBe(first);
    await expect(first).resolves.toBe(module);
    expect(getModule()).toBe(first);
    expect(load).toHaveBeenCalledOnce();
  });

  it('leaves retry limits to the loader and shares the final failure', async () => {
    const error = new Error('Loading chunk 42 failed.');
    const load = vi.fn().mockRejectedValue(error);
    const getModule = createCachedImport(() => loadAsyncImportWithRetry(load, { maxAttempts: 2 }));

    await expect(getModule()).rejects.toBe(error);
    await expect(getModule()).rejects.toBe(error);
    expect(load).toHaveBeenCalledTimes(2);
  });
});
