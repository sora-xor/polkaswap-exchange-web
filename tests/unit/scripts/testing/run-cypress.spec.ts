import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { runCypress } = createRequire(import.meta.url)(
  '../../../../packages/soramitsu-js-ui-library/packages/ui/scripts/run-cypress.cjs'
);
const args = ['run', '--component', '--quiet', '--reporter', 'spec'];

describe('run-cypress', () => {
  let cwd: string;
  const env = { CYPRESS_CACHE_FOLDER: 'shared-cache' };
  const launch = vi.fn((_args: string[], _env: NodeJS.ProcessEnv): { status: number | null; signal?: string } => ({
    status: 0,
  }));

  beforeEach(() => {
    cwd = mkdtempSync(path.join(os.tmpdir(), 'run-cypress-'));
    launch.mockClear();
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(cwd, { recursive: true, force: true });
  });

  /** Create inert fixtures without loading Cypress or starting a real browser. */
  function addSpec(file: string): string {
    const name = path.join('cypress', 'component', file);
    mkdirSync(path.dirname(path.join(cwd, name)), { recursive: true });
    writeFileSync(path.join(cwd, name), '');
    return name;
  }

  it('launches each matching component file once in a fresh process', () => {
    const files = ['nested/D.spec.cy.tsx', 'C.spec.cy.jsx', 'B.spec.cy.js', 'A.spec.cy.ts'].map(addSpec).sort();
    addSpec('helper.ts');
    expect(runCypress(args, { cwd, env, launch })).toEqual({ status: 0 });
    expect(vi.mocked(console.info).mock.calls).toEqual(files.map((file) => [`[cypress] ${file}`]));
    expect(launch.mock.calls).toEqual(
      files.map((file) => [
        [...args, '--config', 'retries=0', '--spec', file],
        { ...env, CYPRESS_INTERNAL_BROWSER_CONNECT_TIMEOUT: '300000' },
      ])
    );
  });

  it('stops on a failed spec without retrying or substituting unit tests', () => {
    addSpec('A.spec.cy.ts');
    addSpec('B.spec.cy.ts');
    launch.mockReturnValueOnce({ status: 2 });
    expect(runCypress(args, { cwd, env, launch })).toEqual({ status: 2 });
    expect(launch).toHaveBeenCalledTimes(1);
  });

  it('propagates browser crashes without launching another file', () => {
    addSpec('A.spec.cy.ts');
    addSpec('B.spec.cy.ts');
    const crash = { status: null, signal: 'SIGABRT' };
    launch.mockReturnValueOnce(crash);
    expect(runCypress(args, { cwd, env, launch })).toEqual(crash);
    expect(launch).toHaveBeenCalledTimes(1);
  });

  it('preserves interactive and explicitly filtered invocations', () => {
    const options = { cwd, env: { ...env, CYPRESS_INTERNAL_BROWSER_CONNECT_TIMEOUT: '360000' }, launch };
    const commands = [
      ['open'],
      [...args, '--spec', 'A.spec.cy.ts'],
      [...args, '--spec=B.spec.cy.ts'],
      [...args, '-s', 'C.spec.cy.ts'],
    ];
    for (const command of commands) runCypress(command, options);
    expect(launch.mock.calls).toEqual(commands.map((command) => [command, options.env]));
  });

  it('rejects an empty component suite before launching Cypress', () => {
    expect(() => runCypress(args, { cwd, env, launch })).toThrow('No Cypress component specs found');
    expect(launch).not.toHaveBeenCalled();
  });
});
