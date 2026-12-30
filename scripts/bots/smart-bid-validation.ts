/** Development-only chronology and sign flips. The CLI accepts synthetic paired ledgers on stdin. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { regimeValidation } from './smart-regime-validation';

type Prior = ReturnType<typeof regimeValidation>;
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
const extensions = [
  'patience',
  'resilience',
  'arrival',
  'tempo',
  'latency',
  'margin',
  'confirm',
  'wait',
  'retry',
  'expiry',
  'regime',
] as const;
const previous = [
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
  ...components,
  ...extensions,
] as const satisfies Prior['trials'];
type Ledgers = Readonly<Record<string, string>>;
type Extend<T> = T extends readonly unknown[]
  ? { [K in keyof T]: Extend<T[K]> }
  : T extends object
    ? { [K in keyof T as K extends 'regime' ? K | 'bid' : K]: Extend<T[K]> }
    : T extends 'regime'
      ? T | 'bid'
      : T;
type Report = Extend<Omit<Prior, 'trials'>> & { trials: readonly [...typeof previous, 'bid'] };

/** Read only fixed source or comparator paths and require the frozen digest. */
function verified(path: string, expected: string) {
  const bytes = readFileSync(path);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), expected, 'Changed validation input ' + path);
  return bytes;
}

/** The preceding source manifest covers all patch layers and previous grants except the component ledgers. */
function comparators(pins: Record<string, string>): Ledgers {
  const root = 'docs/reports/smart-timing/';
  const evidence = root + 'evidence.sha256';
  for (const line of verified(evidence, pins[evidence]).toString('utf8').trimEnd().split('\n')) {
    const [digest, path] = line.split('  ');
    if (!path.startsWith(root + 'components/')) continue;
    if (pins[path]) assert.equal(pins[path], digest);
    pins[path] = digest;
  }
  return Object.fromEntries(
    previous.map((arm) => {
      const file = components.some((c) => c === arm)
        ? root + 'components/' + arm + '.csv'
        : 'docs/reports/smart-' + arm + '/grants.csv';
      return [arm, verified(file, pins[file]).toString('utf8')];
    })
  );
}

/** Add Bid last so the same tie ordering, embargo and sign assignments apply to all 31 policies. */
export function bidValidation(csv: string, supplied?: Ledgers): Report {
  const summary = verified(
    'docs/reports/smart-regime/summary.json',
    '29ac9036e47f38ab015c1cac8e610ceb98e6d68dec441b2587eba36bd06385a0'
  );
  const pins: Record<string, string> = JSON.parse(summary.toString('utf8')).files;
  pins['docs/reports/smart-regime/grants.csv'] = '8553e4c4be81f689812079e5f179b1c77900d9f560e523c4489e0028179a60b6';
  pins['scripts/bots/smart-bid-validation.patch'] = '55f73911f4c9f1515d314c94b2438075a01dbbf92efe73fcb6cd93704ceeb925';
  const archive = supplied ?? comparators(pins);
  assert.deepEqual(Object.keys(archive).sort(), [...previous].sort(), 'Expected all 30 previous comparators');

  const file = 'smart-recovery-validation.ts';
  const source = 'scripts/bots/' + file;
  const layers = ['timing-validation', 'timing-family', ...[...extensions, 'bid'].map((arm) => arm + '-validation')];
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smart-bid-validation-')));
  try {
    const path = join(dir, file);
    writeFileSync(path, verified(source, pins[source]), { flag: 'wx' });
    for (const layer of layers) {
      if (layer === 'bid-validation')
        verified(path, '127971d3da96df12d548dc7d82d84c09d318d913c675e348baca114c0b6c0a20');
      const patch = 'scripts/bots/smart-' + layer + '.patch';
      execFileSync('git', ['apply', '--whitespace=error', '-'], {
        cwd: dir,
        input: verified(patch, pins[patch]),
        env: { PATH: process.env.PATH, GIT_CEILING_DIRECTORIES: dir },
      });
    }
    verified(path, '2ae9f1950b16a174fbbb1a1d995357d1914ce14d8b15ace110772307f440b4c4');
    const run: (rows: Ledgers) => Report = createRequire(import.meta.url)(path).timingFamily;
    const result = run({ ...archive, bid: csv });
    assert.deepEqual(result.trials, [...previous, 'bid']);
    assert.equal(result.columns, 1240);
    assert.equal(result.starts, 14);
    assert.equal(result.chronology.folds.length, 11);
    return result;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { csv, supplied } = JSON.parse(readFileSync(0, 'utf8'));
  assert(supplied && typeof supplied === 'object', 'Provide synthetic comparator CSVs');
  process.stdout.write(JSON.stringify(bidValidation(csv, supplied)));
}
