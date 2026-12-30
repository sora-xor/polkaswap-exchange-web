import { fileURLToPath } from 'node:url';

import { mergeConfig, defineConfig, configDefaults } from 'vitest/config';

import { BaseSequencer } from 'vitest/node';
import { suitePriority } from './scripts/testing/suite-order.mjs';
import viteConfig from './vite.config.mjs';

/** Only the full runner orders files by cost. Keep all project, isolation and test-level settings. */
class SuiteSequencer extends BaseSequencer {
  async sort(files) {
    const ordered = await super.sort(files);
    return ordered.sort((a, b) => suitePriority(b.moduleId) - suitePriority(a.moduleId));
  }
}

export default mergeConfig(
  viteConfig,
  defineConfig({
    root: fileURLToPath(new URL('./', import.meta.url)),
    test: {
      ...(process.env.POLKASWAP_SUITE_ORDER === '1' && { sequence: { sequencer: SuiteSequencer } }),
      environment: 'jsdom',
      pool: 'threads',
      maxWorkers: 1,
      maxConcurrency: 1,
      fileParallelism: false,
      testTimeout: 15000,
      hookTimeout: 30000,
      exclude: [...configDefaults.exclude, 'e2e/**'],
      projects: [
        {
          extends: true,
          test: {
            name: 'unit',
            include: ['tests/unit/**/*.spec.ts'],
            exclude: ['tests/unit/scripts/**/*.spec.ts'],
            setupFiles: ['tests/setup/vitest.setup.ts'],
          },
        },
        {
          extends: true,
          test: {
            name: 'unit-scripts',
            include: ['tests/unit/scripts/**/*.spec.ts'],
            environment: 'node',
            // Historical bot studies need a private cwd. Worker threads share the parent cwd.
            pool: 'forks',
            setupFiles: ['tests/unit/scripts/bots/fixtures/smart-study-setup.ts'],
          },
        },
        {
          extends: true,
          test: {
            name: 'translation',
            include: ['tests/translation/**/*.spec.ts'],
            environment: 'node',
          },
        },
      ],
    },
  })
);
