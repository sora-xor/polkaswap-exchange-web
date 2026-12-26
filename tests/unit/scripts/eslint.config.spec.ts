import { fileURLToPath } from 'node:url';

import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

describe('ESLint file selection', () => {
  const eslint = new ESLint({ cwd: fileURLToPath(new URL('../../../', import.meta.url)) });

  it.each([
    '.yarn/releases/yarn-4.18.1.cjs',
    'dist-electron/main/index.js',
    'tmp-discover-dist/assets/index.js',
    'docs/reports/tea-audit-work/mz-controller.js',
    'docs/reports/tea-audit-work/official-oct23-pacific/ck-laws-main.js',
    'playwright-report/assets/report.js',
  ])(
    'skips bundled and generated files in %s',
    async (file) => {
      expect(await eslint.isPathIgnored(file)).toBe(true);
    },
    300_000
  );

  it.each([
    'src/App.vue',
    'docs/examples/jev-provider-relay.mjs',
    'src/lib/soraneo-wallet/src/core.ts',
    'scripts/testing/run-vitest-unit.mjs',
    'tests/unit/scripts/eslint.config.spec.ts',
  ])(
    'keeps %s in the lint scope',
    async (file) => {
      expect(await eslint.isPathIgnored(file)).toBe(false);
    },
    120_000
  );
});
