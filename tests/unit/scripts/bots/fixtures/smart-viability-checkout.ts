/** Give the snapshot builders the live app sources without copying unrelated studies for every test. */
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { isChronologicalValidator } from '../../../../../scripts/testing/suite-order.mjs';

/** Enter a private checkout in this test fork. The caller must register the returned cleanup. */
export function enterViabilityCheckout(
  scope: 'snapshot' | 'inputs' | 'validation' | { study: string; siblings?: boolean } = 'snapshot'
): () => void {
  const checkout = process.cwd();
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'smart-viability-checkout-')));
  try {
    const tests = 'tests/unit/scripts/bots';
    mkdirSync(join(root, 'scripts'));
    mkdirSync(join(root, tests), { recursive: true });
    for (const path of [
      'src',
      'docs',
      'public',
      '.yarn',
      'node_modules',
      '.yarnrc.yml',
      'yarn.lock',
      'package.json',
      'tsconfig.json',
      'vitest.config.mjs',
      'vite.config.mjs',
      'scripts/build',
      'scripts/suppress-baseline-warning.js',
      'tests/fixtures',
    ]) {
      symlinkSync(join(checkout, path), join(root, path));
    }
    if (scope === 'validation') {
      // The validators patch recovery-validation in a new private module per CLI.
      // Keep all validation sources, patches, and the original unmodified test drivers.
      mkdirSync(join(root, 'scripts/bots'));
      mkdirSync(join(root, tests, 'fixtures'));
      for (const name of readdirSync('scripts/bots')) {
        if (!/^smart-.*(?:validation.*\.ts|\.patch)$/.test(name) || name.includes('holdout')) continue;
        const path = join('scripts/bots', name);
        symlinkSync(join(checkout, path), join(root, path));
      }
      for (const name of readdirSync(tests)) {
        if (!name.endsWith('.spec.ts') || !isChronologicalValidator(basename(name, '.spec.ts'))) continue;
        const path = join(tests, name);
        symlinkSync(join(checkout, path), join(root, path));
      }
    } else if (scope === 'inputs' || typeof scope === 'object') {
      // Preserve the entire script and driver inventories, plus both retained and rejected specs.
      // The builders copy regular files from this view before applying any filters.
      for (const path of ['scripts/bots', join(tests, 'fixtures')]) {
        symlinkSync(join(checkout, path), join(root, path));
      }
      // Keep the input filter's positive and negative controls. Nested replays only need their own spec.
      let specs: string[];
      if (scope === 'inputs') {
        specs = [
          'smart-backlog-replay.spec.ts',
          'smart-first-group-study.spec.ts',
          'smart-arrival-causality.spec.ts',
          'smart-feecover-causality.spec.ts',
          'smart-unwind-ledger.spec.ts',
          'smart-prospect-report.spec.ts',
        ];
      } else {
        if (!/^[a-z]+(?:-[a-z]+)*$/.test(scope.study)) throw new Error('Invalid study name');
        specs = [`smart-${scope.study}.spec.ts`];
        if (scope.siblings) {
          const family = 'smart-' + scope.study.split('-')[0];
          for (const name of readdirSync(tests)) {
            if (name === specs[0] || !name.endsWith('.spec.ts') || name.includes('holdout')) continue;
            if (name === family + '.spec.ts' || name.startsWith(family + '-')) specs.push(name);
          }
        }
      }
      for (const name of specs) {
        const path = join(tests, name);
        symlinkSync(join(checkout, path), join(root, path));
      }
    } else {
      mkdirSync(join(root, 'scripts/bots'));
      mkdirSync(join(root, tests, 'fixtures'));
      for (const path of [
        'scripts/bots/smart-unwind-snapshot.ts',
        'scripts/bots/smart-viability-snapshot.ts',
        join(tests, 'smart-viability-snapshot.spec.ts'),
      ]) {
        symlinkSync(join(checkout, path), join(root, path));
      }
    }
    process.chdir(root);
  } catch (error) {
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
  return () => {
    process.chdir(checkout);
    rmSync(root, { recursive: true, force: true });
  };
}
