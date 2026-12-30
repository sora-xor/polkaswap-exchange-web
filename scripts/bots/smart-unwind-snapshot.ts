/** Make a temporary replay root without changing the checkout. Run from the repository root. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Restore the single archived app source in a private tree. The ledger still checks all 460 pins. */
export function createUnwindSnapshot() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smart-unwind-review-')));
  const bots = 'src/features/bot-trading';
  const scripts = 'scripts/bots';
  const tests = 'tests/unit/scripts/bots';
  const practice = join(bots, 'quant-practice.ts');
  const archive = 'docs/reports/smart-unwind/quant-practice.ts.txt';
  const link = (file: string) => symlinkSync(resolve(file), join(dir, file));
  try {
    const previous = JSON.parse(readFileSync('docs/reports/smart-recheck/recheck/summary.json', 'utf8'));
    const digest = createHash('sha256').update(readFileSync(archive)).digest('hex');
    assert.equal(digest, previous.files[practice], 'Changed archived practice engine');
    for (const folder of [bots, scripts, join(tests, 'fixtures')]) mkdirSync(join(dir, folder), { recursive: true });
    for (const name of [
      '.yarn',
      'node_modules',
      'docs',
      'tests/fixtures',
      'public',
      'scripts/build',
      'scripts/suppress-baseline-warning.js',
    ])
      link(name);
    for (const name of [
      '.yarnrc.yml',
      'yarn.lock',
      'package.json',
      'tsconfig.json',
      'vitest.config.mjs',
      'vite.config.mjs',
    ])
      copyFileSync(name, join(dir, name));
    for (const [base, skip] of [
      ['src', 'features'],
      ['src/features', 'bot-trading'],
    ]) {
      for (const name of readdirSync(base)) if (name !== skip) link(join(base, name));
    }
    for (const name of readdirSync(bots)) {
      const file = join(bots, name);
      if (file !== practice && name.endsWith('.ts')) copyFileSync(file, join(dir, file));
      else if (file !== practice) link(file);
    }
    copyFileSync(archive, join(dir, practice));
    for (const folder of [scripts, tests, join(tests, 'fixtures')]) {
      for (const name of readdirSync(folder)) {
        if (!/^(super-)?smart-.*\.(ts|patch)$/.test(name) || name.includes('holdout')) continue;
        copyFileSync(join(folder, name), join(dir, folder, name));
      }
    }
    return dir;
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.stdout.write(createUnwindSnapshot() + '\n');
}
