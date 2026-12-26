import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { mergeConfig, defineConfig, configDefaults } from 'vitest/config';

import viteConfig from './vite.config.mjs';

const require = createRequire(import.meta.url);

export default mergeConfig(
  viteConfig,
  defineConfig({
    root: fileURLToPath(new URL('./', import.meta.url)),
    test: {
      environment: 'jsdom',
      // Give each file its own child process so SDK and WASM cleanup cannot block a shared thread pool.
      pool: 'forks',
      isolate: true,
      retry: 0,
      teardownTimeout: 60_000,
      maxWorkers: 1,
      maxConcurrency: 1,
      fileParallelism: false,
      testTimeout: 15000,
      hookTimeout: 30000,
      exclude: [...configDefaults.exclude, 'e2e/**'],
      // Keep imports (including SDK subpaths) on the same entry points as the CommonJS runtime tools.
      alias: [
        {
          // Leave Vite's vendored UI components and WASM initializer in place.
          find: /^@polkadot\/(?!(?:ui-shared|vue-identicon)(?:\/|$)|wasm-crypto-init$)/,
          replacement: '@polkadot/',
          customResolver: (id) => require.resolve(id),
        },
      ],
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
