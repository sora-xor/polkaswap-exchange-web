import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { canStartBrowser, runCypress, waitForBrowserCapacity } = createRequire(import.meta.url)(
  '../../../../packages/soramitsu-js-ui-library/packages/ui/scripts/run-cypress.cjs'
);

describe('Cypress browser readiness', () => {
  beforeEach(() => {
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('requires eight consecutive fast starts during one-minute or five-minute load spikes', () => {
    const spawn = vi.fn(() => ({ status: 0 }));
    expect(canStartBrowser(spawn)).toBe(true);
    expect(spawn).toHaveBeenCalledExactlyOnceWith(process.execPath, ['-e', 'void 0'], {
      stdio: 'ignore',
      timeout: 250,
    });
    for (const load of [
      [338, 95],
      [48, 110],
    ]) {
      const ready = vi.fn(() => true);
      waitForBrowserCapacity({ ready, cores: 16, load: () => load, sleep: () => undefined });
      expect(ready).toHaveBeenCalledTimes(8);
    }
  });

  it('distinguishes slow startup from fatal process errors', () => {
    const slow = { status: null, error: { code: 'ETIMEDOUT' } };
    expect(canStartBrowser(() => slow)).toBe(false);
    expect(canStartBrowser(() => ({ status: 1 }))).toBe(false);
    const error = Object.assign(new Error('Cannot execute Node'), { code: 'EACCES' });
    expect(() => canStartBrowser(() => ({ error }))).toThrow(error);
  });

  it('requires three fresh healthy samples after a load spike', () => {
    const samples = [true, true, false, true, true, true];
    const ready = vi.fn(() => samples.shift());
    const sleep = vi.fn();
    waitForBrowserCapacity({ ready, cores: 16, load: () => [80, 100], sleep, now: () => 0 });
    expect(ready).toHaveBeenCalledTimes(6);
    expect(sleep.mock.calls.flat()).toEqual([500, 500, 5000, 500, 500]);
  });

  it('checks each file before launch and leaves a blocked file unstarted', () => {
    const cwd = mkdtempSync(path.join(os.tmpdir(), 'cy-readiness-'));
    try {
      const dir = path.join(cwd, 'cypress', 'component');
      mkdirSync(dir, { recursive: true });
      for (const file of ['Configuration', 'SNavigationMenu']) writeFileSync(path.join(dir, file + '.spec.cy.ts'), '');
      const launch = vi.fn((_args: string[]) => ({ status: 0 }));
      let time = 0;
      const beforeBrowser = vi.fn(() =>
        waitForBrowserCapacity({
          ready: () => launch.mock.calls.length === 0,
          load: () => [0, 0],
          now: () => time,
          sleep: (ms: number) => {
            time += ms;
          },
        })
      );
      expect(() => runCypress(['run', '--component'], { cwd, env: {}, launch, beforeBrowser })).toThrow(
        'Browser startup remained blocked'
      );
      expect(beforeBrowser).toHaveBeenCalledTimes(2);
      expect(launch).toHaveBeenCalledTimes(1);
      expect(launch.mock.calls[0][0].at(-1)).toMatch(/Configuration\.spec\.cy\.ts$/);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('guards a filtered component launch and leaves interactive commands alone', () => {
    const beforeBrowser = vi.fn();
    const launch = vi.fn(() => ({ status: 0 }));
    const options = { cwd: '.', env: {}, beforeBrowser, launch };
    runCypress(['open', '--component'], options);
    expect(beforeBrowser).not.toHaveBeenCalled();
    runCypress(['run', '--component', '--spec', 'SNavigationMenu.spec.cy.ts'], options);
    expect(beforeBrowser).toHaveBeenCalledTimes(1);
    expect(launch).toHaveBeenCalledTimes(2);
    expect(beforeBrowser.mock.invocationCallOrder[0]).toBeLessThan(launch.mock.invocationCallOrder[1]);
  });
});
