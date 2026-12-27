import { createRequire } from 'node:module';

import { describe, expect, it, vi } from 'vitest';

const { canScheduleElectron } = createRequire(import.meta.url)(
  '../../../../packages/soramitsu-js-ui-library/packages/ui/scripts/run-cypress.cjs'
);

describe('Cypress macOS background scheduling', () => {
  it('checks normal and background startup without changing Electron priority', () => {
    const spawn = vi.fn(() => ({ status: 0 }));
    expect(canScheduleElectron(spawn)).toBe(true);
    expect(spawn).toHaveBeenCalledTimes(2);
    expect(spawn).toHaveBeenNthCalledWith(1, process.execPath, ['-e', 'void 0'], { stdio: 'ignore', timeout: 250 });
    expect(spawn).toHaveBeenNthCalledWith(2, '/usr/sbin/taskpolicy', ['-b', process.execPath, '-e', 'void 0'], {
      stdio: 'ignore',
      timeout: 1000,
      killSignal: 'SIGKILL',
    });
  });

  it('rejects a starved background worker even when normal startup is fast', () => {
    const spawn = vi
      .fn()
      .mockReturnValueOnce({ status: 0 })
      .mockReturnValueOnce({ error: { code: 'ETIMEDOUT' } });
    expect(canScheduleElectron(spawn)).toBe(false);
    expect(spawn).toHaveBeenCalledTimes(2);
  });

  it('avoids an extra process on a slow host and surfaces a missing taskpolicy', () => {
    const slow = vi.fn(() => ({ error: { code: 'ETIMEDOUT' } }));
    expect(canScheduleElectron(slow)).toBe(false);
    expect(slow).toHaveBeenCalledTimes(1);
    const missing = Object.assign(new Error('taskpolicy missing'), { code: 'ENOENT' });
    const failed = vi.fn().mockReturnValueOnce({ status: 0 }).mockReturnValueOnce({ error: missing });
    expect(() => canScheduleElectron(failed)).toThrow(missing);
  });
});
