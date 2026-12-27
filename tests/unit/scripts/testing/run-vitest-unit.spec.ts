import os from 'node:os';
import path from 'node:path';
import { isMainThread } from 'node:worker_threads';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

import { buildVitestArgs, buildVitestRuns, resolveYarnEntry } from '../../../../scripts/testing/run-vitest-unit.mjs';

describe('run-vitest-unit', () => {
  it('runs in a forked process with a live parent channel', () => {
    expect(isMainThread).toBe(true);
    expect(process.connected).toBe(true);
  });

  it('builds a deterministic app-unit Vitest command by default', () => {
    expect(buildVitestArgs([])).toEqual([
      'vitest',
      'run',
      '--config',
      'vitest.config.mjs',
      '--project',
      'unit',
      '--reporter=dot',
      '--max-workers=1',
    ]);
  });

  it('runs app and script unit projects in isolated Vitest processes', () => {
    const runs = buildVitestRuns([]);

    expect(runs).toHaveLength(2);
    expect(runs[0]).toContain('unit');
    expect(runs[1]).toContain('unit-scripts');
    expect(runs[0]).not.toContain('unit-scripts');
  });

  it('allows the other isolated project to be empty when a test filter is forwarded', () => {
    const runs = buildVitestRuns(['tests/unit/composables/useLoading.spec.ts']);

    expect(runs[0]).toContain('--pass-with-no-tests');
    expect(runs[1]).toContain('--pass-with-no-tests');
  });

  it('preserves explicit reporter and project arguments', () => {
    expect(buildVitestArgs(['--project', 'unit-scripts', '--reporter=basic'])).toEqual([
      'vitest',
      'run',
      '--config',
      'vitest.config.mjs',
      '--max-workers=1',
      '--project',
      'unit-scripts',
      '--reporter=basic',
    ]);
  });

  it('resolves the pinned Yarn release from .yarnrc.yml', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'run-vitest-unit-'));
    await mkdir(path.join(root, '.yarn', 'releases'), { recursive: true });
    await writeFile(path.join(root, '.yarnrc.yml'), 'yarnPath: .yarn/releases/yarn-4.18.1.cjs\n', 'utf8');

    expect(resolveYarnEntry(root)).toBe(path.join(root, '.yarn', 'releases', 'yarn-4.18.1.cjs'));
  });
});
