/**
 * Extend the frozen development sensitivity analysis in isolation. The ledger
 * calls timingValidation(csv) with the matched controls already verified.
 * For synthetic checks, pipe {csv, supplied} as JSON to node --import tsx
 * scripts/bots/smart-timing-validation.ts from the repository root.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { anchorValidation } from './smart-anchor-validation';

type Prior = ReturnType<typeof anchorValidation>;
type Archive = Readonly<Record<Prior['trials'][number], string>>;

/** Keep anchor in the selector while reporting timing as the new fixed candidate. */
type Extend<T> = T extends readonly unknown[]
  ? { [K in keyof T]: Extend<T[K]> }
  : T extends object
    ? { [K in keyof T as K extends 'anchor' ? 'timing' : K]: Extend<T[K]> }
    : T extends 'anchor'
      ? 'anchor' | 'timing'
      : T;
type Report = Extend<Omit<Prior, 'trials'>> & { trials: readonly [...Prior['trials'], 'timing'] };

/** Verify both inputs before applying the small policy extension to the private copy. */
export function timingValidation(csv: string, supplied?: Archive): Report {
  const file = 'smart-recovery-validation.ts';
  const source = readFileSync(join('scripts/bots', file));
  const input = readFileSync('scripts/bots/smart-timing-validation.patch');
  assert.equal(
    createHash('sha256').update(source).digest('hex'),
    'c576217f084932e21cb1cd5c5212d5cb87557642cd928469900696797e650571'
  );
  assert.equal(
    createHash('sha256').update(input).digest('hex'),
    '6f6082d29658bb8d5b4cd1df51c26f5dd700debf3c4a29441c95d5addfe2642f'
  );
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smart-timing-validation-')));
  try {
    const path = join(dir, file);
    writeFileSync(path, source, { flag: 'wx' });
    execFileSync('git', ['apply', '--whitespace=error', '-'], {
      cwd: dir,
      input,
      env: { PATH: process.env.PATH, GIT_CEILING_DIRECTORIES: dir },
    });
    const run: typeof timingValidation = createRequire(import.meta.url)(path).timingValidation;
    return run(csv, supplied);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { csv, supplied } = JSON.parse(readFileSync(0, 'utf8'));
  assert(supplied && typeof supplied === 'object', 'Provide synthetic comparator CSVs');
  process.stdout.write(JSON.stringify(timingValidation(csv, supplied)));
}
