/**
 * Supplementary paired comparisons. Call timingFamily(supplied) with exactly nine
 * disjoint component CSVs. Synthetic CLI tests pass { supplied, previous } on stdin.
 * The diagnostic never supplies a decision to the frozen policy or selector.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { timingValidation } from './smart-timing-validation';

type Prior = ReturnType<typeof timingValidation>;
const archive = [
  'cadence',
  'opportunity',
  'continuation',
  'speed',
  'opening',
  'opening/loss',
  'trapped',
  'recovery',
  'anchor',
  'timing',
] as const satisfies Prior['trials'];
const components = [
  'nativeNow',
  'nativeBoth',
  'anchorNow',
  'anchorBoth',
  'costNone',
  'costNow',
  'costBoth',
  'ruleNone',
  'ruleNow',
] as const;
type Target = 'timing' | (typeof components)[number];
type Ledgers = Readonly<Record<string, string>>;

/** Preserve the timing summaries and add scores for all nine supplementary trials. */
type Extend<T> = T extends readonly unknown[]
  ? { [K in keyof T]: Extend<T[K]> }
  : T extends object
    ? { [K in keyof T as K extends 'timing' ? Target : K]: Extend<T[K]> }
    : T extends 'timing'
      ? Target
      : T;
type Report = Extend<Omit<Prior, 'trials'>> & { trials: readonly [...Prior['trials'], ...typeof components] };

/** Verify each source before copying or applying it to a private validator. */
function verified(file: string, digest: string) {
  const content = readFileSync(join('scripts/bots', file));
  assert.equal(createHash('sha256').update(content).digest('hex'), digest, 'Changed validator input ' + file);
  return content;
}

/**
 * All historical policies remain eligible in chronological order, including ties and identical profiles.
 * Accept a full replacement archive for synthetic tests. Never infer a file path from a caller's key.
 */
export function timingFamily(supplied: Ledgers, previous?: Ledgers): Report {
  assert.deepEqual(Object.keys(supplied).sort(), [...components].sort(), 'Expected exactly nine component CSVs');
  for (const arm of components)
    assert.equal(supplied[arm].trimEnd().split('\n').length, 281, 'Expected paired primary starts for ' + arm);
  if (previous !== undefined)
    assert.deepEqual(Object.keys(previous).sort(), [...archive].sort(), 'Expected the complete previous menu');
  const archived =
    previous ??
    Object.fromEntries(archive.map((arm) => [arm, readFileSync('docs/reports/smart-' + arm + '/grants.csv', 'utf8')]));
  const file = 'smart-recovery-validation.ts';
  const source = verified(file, 'c576217f084932e21cb1cd5c5212d5cb87557642cd928469900696797e650571');
  const patches = [
    verified('smart-timing-validation.patch', '6f6082d29658bb8d5b4cd1df51c26f5dd700debf3c4a29441c95d5addfe2642f'),
    verified('smart-timing-family.patch', '64451308c6af5640c40281adb3393811c70845c9c204fb65c8bfb875c3916cea'),
  ];
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smart-timing-family-')));
  try {
    const path = join(dir, file);
    writeFileSync(path, source, { flag: 'wx' });
    for (const input of patches)
      execFileSync('git', ['apply', '--whitespace=error', '-'], {
        cwd: dir,
        input,
        env: { PATH: process.env.PATH, GIT_CEILING_DIRECTORIES: dir },
      });
    const run: (rows: Ledgers) => Report = createRequire(import.meta.url)(path).timingFamily;
    const report = run({ ...archived, ...supplied });
    assert.deepEqual(report.trials, [...archive, ...components]);
    return report;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { supplied, previous } = JSON.parse(readFileSync(0, 'utf8'));
  assert(previous && typeof previous === 'object', 'Provide synthetic comparator CSVs');
  process.stdout.write(JSON.stringify(timingFamily(supplied, previous)));
}
