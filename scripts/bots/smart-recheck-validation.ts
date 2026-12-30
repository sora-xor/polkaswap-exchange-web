/** Development-only chronology and sign flips. The CLI accepts synthetic paired ledgers on stdin. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { bidValidation } from './smart-bid-validation';

type Prior = ReturnType<typeof bidValidation>;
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
  'bid',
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
export const MODES = ['now', 'hour', 'recheck'] as const;
export type EntryMode = (typeof MODES)[number];
type Current = Readonly<Record<EntryMode, string>>;
type Ledgers = Readonly<Record<string, string>>;
type Extend<T> = T extends readonly unknown[]
  ? { [K in keyof T]: Extend<T[K]> }
  : T extends object
    ? { [K in keyof T as K extends 'bid' ? K | EntryMode : K]: Extend<T[K]> }
    : T extends 'bid'
      ? T | EntryMode
      : T;
type Report = Extend<Omit<Prior, 'trials'>> & { trials: readonly [...typeof previous, ...typeof MODES] };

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

/** Keep every ablation in the same 34-policy family, with one chronological selector and shared sign assignments. */
export function recheckValidation(current: Current, supplied?: Ledgers): Report {
  assert.deepEqual(Object.keys(current).sort(), [...MODES].sort(), 'Expected all three entry modes');
  const summary = verified(
    'docs/reports/smart-bid/summary.json',
    '1c706585a9be12d0e9ee842d348ee0c9fa7849ae0bbd15b891981ac8afee97f9'
  );
  const pins: Record<string, string> = JSON.parse(summary.toString('utf8')).files;
  pins['docs/reports/smart-bid/grants.csv'] = '7a7d7e55687739c70e8d5c65c442563e58369b16a922674f85ad76ee03b9dbd4';
  pins['scripts/bots/smart-recheck-validation.patch'] =
    '1d04f596502d1905e6574c4c9302721dab027fd2e77d51bddf5f52718f28b031';
  const archive = supplied ?? comparators(pins);
  assert.deepEqual(Object.keys(archive).sort(), [...previous].sort(), 'Expected all 31 previous comparators');

  const file = 'smart-recovery-validation.ts';
  const source = 'scripts/bots/' + file;
  const layers = [
    'timing-validation',
    'timing-family',
    ...[...extensions, 'recheck'].map((arm) => arm + '-validation'),
  ];
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smart-recheck-validation-')));
  try {
    const path = join(dir, file);
    writeFileSync(path, verified(source, pins[source]), { flag: 'wx' });
    for (const layer of layers) {
      if (layer === 'recheck-validation')
        verified(path, '2ae9f1950b16a174fbbb1a1d995357d1914ce14d8b15ace110772307f440b4c4');
      const patch = 'scripts/bots/smart-' + layer + '.patch';
      execFileSync('git', ['apply', '--whitespace=error', '-'], {
        cwd: dir,
        input: verified(patch, pins[patch]),
        env: { PATH: process.env.PATH, GIT_CEILING_DIRECTORIES: dir },
      });
    }
    verified(path, '1195443d5ffba4684b53b1e3353a457543ef881ac1365a3dd7563864a7edeb81');
    const run: (rows: Ledgers) => Report = createRequire(import.meta.url)(path).timingFamily;
    const result = run({ ...archive, ...current });
    assert.deepEqual(result.trials, [...previous, ...MODES]);
    assert.equal(result.columns, 1360);
    assert.equal(result.starts, 14);
    assert.equal(result.chronology.folds.length, 11);
    return result;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { current, supplied } = JSON.parse(readFileSync(0, 'utf8'));
  assert(supplied && typeof supplied === 'object', 'Provide synthetic comparator CSVs');
  process.stdout.write(JSON.stringify(recheckValidation(current, supplied)));
}
