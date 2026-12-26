import { basename, resolve } from 'node:path';
import { build } from 'vite';

const outDir = process.argv[2];
if (!outDir || basename(outDir) !== 'bot-fixture') throw new Error('Expected a dedicated bot fixture output path.');

/** Build the actual app with just the finalized pool query replaced. The production dist remains untouched. */
await build({
  logLevel: 'error',
  plugins: [
    {
      name: 'offline-bot-pools',
      enforce: 'pre',
      resolveId(source, importer) {
        if (source === './eligible-assets' && importer?.endsWith('/features/bot-trading/controller.ts')) {
          return resolve('tests/e2e/ui/support/bot-eligible-assets.ts');
        }
      },
    },
  ],
  build: { outDir, emptyOutDir: false, copyPublicDir: false },
});
