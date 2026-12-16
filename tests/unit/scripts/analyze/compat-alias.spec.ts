import os from 'node:os';
import path from 'node:path';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';

import { describe, expect, test } from 'vitest';

import {
  CompatUsage,
  createAllowMatcher,
  findCompatUsage,
  partitionCompatUsage,
} from '../../../../scripts/analyze/compat-alias';

const createUsage = (overrides: Partial<CompatUsage> = {}): CompatUsage => ({
  file: 'src/example.ts',
  module: '@/compat/sample',
  line: 1,
  lineText: "import foo from '@/compat/sample';",
  ...overrides,
});

describe('compat alias analyzer', () => {
  test('findCompatUsage returns compat imports with normalized paths', async ({ onTestFinished }) => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'compat-usage-'));
    onTestFinished(() => rm(root, { recursive: true, force: true }));
    const compatFile = path.join(root, 'src', 'feature', 'uses-compat.ts');
    await mkdir(path.dirname(compatFile), { recursive: true });
    await writeFile(compatFile, "import { Status } from '@/compat/example';\nconsole.log(Status);\n", 'utf8');

    const usages = await findCompatUsage(root);

    expect(usages).toHaveLength(1);
    expect(usages[0]).toMatchObject({
      file: 'src/feature/uses-compat.ts',
      module: '@/compat/example',
      line: 1,
    });
  });

  test('partitionCompatUsage splits matches based on allow matcher', () => {
    const matcher = createAllowMatcher([
      { pattern: 'src/allowed.ts', modules: ['@/compat/allowed'] },
      { pattern: 'tests/unit/**', modules: ['@/compat/*'] },
    ]);

    const { allowed, violations } = partitionCompatUsage(
      [
        createUsage({ file: 'src/allowed.ts', module: '@/compat/allowed' }),
        createUsage({ file: 'tests/unit/sample.spec.ts', module: '@/compat/foo' }),
        createUsage({ file: 'src/blocked.ts', module: '@/compat/blocked' }),
      ],
      matcher
    );

    expect(allowed).toHaveLength(2);
    expect(violations).toHaveLength(1);
    expect(violations[0]).toMatchObject({ file: 'src/blocked.ts', module: '@/compat/blocked' });
  });

  test('createAllowMatcher supports wildcard module specifications', () => {
    const matcher = createAllowMatcher([{ pattern: 'src/**', modules: ['@/compat/*'] }]);

    expect(matcher(createUsage({ file: 'src/components/Widget.vue', module: '@/compat/something' }))).toBe(true);
    expect(matcher(createUsage({ file: 'scripts/tool.ts' }))).toBe(false);
  });

  test('skips generated outputs and analyzer fixtures but keeps nested source folders', async ({ onTestFinished }) => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'compat-ignore-'));
    onTestFinished(() => rm(root, { recursive: true, force: true }));
    for (const file of [
      'lint-report.json',
      'src/example.cts',
      'src/example.mts',
      'scripts/analyze/compat-alias.ts',
      'tests/unit/scripts/analyze/compat-alias.spec.ts',
      'packages/feature/node_modules/example/index.js',
      '.ipfs-workspace/entry.js',
      '.playwright-cli/report.js',
      'tmp-discover-dist/assets/entry.js',
      'dist-electron/entry.js',
      'test-results/log.js',
      'artifacts/recording.js',
      'output/report.js',
      'out/index.js',
      'src/output/feature.vue',
    ]) {
      const target = path.join(root, file);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, "\nimport foo from '@/compat/example';\n");
    }

    expect(await findCompatUsage(root)).toEqual([
      {
        file: 'src/output/feature.vue',
        module: '@/compat/example',
        line: 2,
        lineText: "import foo from '@/compat/example';",
      },
    ]);
  });

  test('default allow-list blocks runtime helper bootstrap imports', () => {
    const { allowed, violations } = partitionCompatUsage([
      createUsage({
        file: 'src/lib/soraneo-wallet/src/core.ts',
        module: '@/compat/runtime-helpers',
        lineText: "import '@/compat/runtime-helpers';",
      }),
    ]);

    expect(allowed).toHaveLength(0);
    expect(violations).toHaveLength(1);
  });
});
