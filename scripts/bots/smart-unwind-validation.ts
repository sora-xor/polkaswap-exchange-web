/** Development-only chronology and sign flips. The CLI accepts synthetic paired ledgers on stdin. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { MODES as entries, type recheckValidation } from './smart-recheck-validation';

type Prior = ReturnType<typeof recheckValidation>;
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
  ...entries,
] as const satisfies Prior['trials'];
export const MODES = ['screen', 'split', 'unwind'] as const;
export type UnwindMode = (typeof MODES)[number];
type Current = Readonly<Record<UnwindMode, string>>;
type Ledgers = Readonly<Record<string, string>>;
type Extend<T> = T extends readonly unknown[]
  ? { [K in keyof T]: Extend<T[K]> }
  : T extends object
    ? { [K in keyof T as K extends 'recheck' ? K | UnwindMode : K]: Extend<T[K]> }
    : T extends 'recheck'
      ? T | UnwindMode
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
        : entries.some((e) => e === arm)
          ? 'docs/reports/smart-recheck/' + arm + '/grants.csv'
          : 'docs/reports/smart-' + arm + '/grants.csv';
      return [arm, verified(file, pins[file]).toString('utf8')];
    })
  );
}

/** Keep every ablation in the same 37-policy family, with one chronological selector and shared sign assignments. */
export function unwindValidation(current: Current, supplied?: Ledgers): Report {
  assert.deepEqual(Object.keys(current).sort(), [...MODES].sort(), 'Expected all three unwind modes');
  const summary = verified(
    'docs/reports/smart-recheck/recheck/summary.json',
    '0a3add8bc0ff182cec6134c54e02697ffd73e891ea4de5faf4dde52a45b75abe'
  );
  const pins: Record<string, string> = JSON.parse(summary.toString('utf8')).files;
  pins['docs/reports/smart-recheck/now/grants.csv'] =
    '21cdc00b82172b3f6bacf073b503e31e956b28d6261fc4d811505ee0e4d2b23f';
  pins['docs/reports/smart-recheck/hour/grants.csv'] =
    '55979762e1aeb16622c098a45222fc1e5df67186cd1b71eff05b7b5141f17702';
  pins['docs/reports/smart-recheck/recheck/grants.csv'] =
    'd7999ceed31825f8e3d72f1dd9380a62c85249ef3af3c724c3c839b222a41e5c';
  pins['scripts/bots/smart-unwind-validation.patch'] =
    '8d5c71204ba57b89e70edb5244d316bc402f26bc57bcf3a96c7d0e20c0845675';
  const archive = supplied ?? comparators(pins);
  assert.deepEqual(Object.keys(archive).sort(), [...previous].sort(), 'Expected all 34 previous comparators');

  const file = 'smart-recovery-validation.ts';
  const source = 'scripts/bots/' + file;
  const layers = [
    'timing-validation',
    'timing-family',
    ...[...extensions, 'recheck', 'unwind'].map((arm) => arm + '-validation'),
  ];
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smart-unwind-validation-')));
  try {
    const path = join(dir, file);
    writeFileSync(path, verified(source, pins[source]), { flag: 'wx' });
    for (const layer of layers) {
      if (layer === 'unwind-validation')
        verified(path, '1195443d5ffba4684b53b1e3353a457543ef881ac1365a3dd7563864a7edeb81');
      const patch = 'scripts/bots/smart-' + layer + '.patch';
      execFileSync('git', ['apply', '--whitespace=error', '-'], {
        cwd: dir,
        input: verified(patch, pins[patch]),
        env: { PATH: process.env.PATH, GIT_CEILING_DIRECTORIES: dir },
      });
    }
    verified(path, 'b912407626173e6ae4d7a9ff99afdc240cfbd87028522394adcc62013e525580');
    const run: (rows: Ledgers) => Report = createRequire(import.meta.url)(path).timingFamily;
    const result = run({ ...archive, ...current });
    assert.deepEqual(result.trials, [...previous, ...MODES]);
    assert.equal(result.columns, 1480);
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
  process.stdout.write(JSON.stringify(unwindValidation(current, supplied)));
}
