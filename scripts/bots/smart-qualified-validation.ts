/** Development-only chronology and sign flips. The CLI accepts synthetic paired ledgers on stdin. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { MODES as entries } from './smart-recheck-validation';
import { MODES as exits } from './smart-unwind-validation';
import { applyStudyPatch, MODES as sizes, type sizingValidation } from './smart-sizing-validation';

type Prior = ReturnType<typeof sizingValidation>;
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
  ...exits,
  ...sizes,
] as const satisfies Prior['trials'];
export const MODES = ['qualifiedDepth', 'qualifiedReliability', 'qualified'] as const;
export type QualifiedMode = (typeof MODES)[number];
type Current = Readonly<Record<QualifiedMode, string>>;
type Ledgers = Readonly<Record<string, string>>;
type Extend<T> = T extends readonly unknown[]
  ? { [K in keyof T]: Extend<T[K]> }
  : T extends object
    ? { [K in keyof T as K extends 'sized' ? K | QualifiedMode : K]: Extend<T[K]> }
    : T extends 'sized'
      ? T | QualifiedMode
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
      const folder = entries.some((e) => e === arm)
        ? 'recheck/'
        : exits.some((e) => e === arm)
          ? 'unwind/'
          : sizes.some((e) => e === arm)
            ? 'sizing/'
            : '';
      const file = components.some((c) => c === arm)
        ? root + 'components/' + arm + '.csv'
        : 'docs/reports/smart-' + folder + arm + '/grants.csv';
      return [arm, verified(file, pins[file]).toString('utf8')];
    })
  );
}

/** Keep every ablation in the same 43-policy family, with one chronological selector and shared sign assignments. */
export function qualifiedValidation(current: Current, supplied?: Ledgers): Report {
  assert.deepEqual(Object.keys(current).sort(), [...MODES].sort(), 'Expected all three qualified modes');
  const summary = verified(
    'docs/reports/smart-sizing/sized/summary.json',
    '1813affb630271aa58d8e0c9e315efbe2849494cc8bc3cc45ad237c9dbbf2475'
  );
  const pins: Record<string, string> = JSON.parse(summary.toString('utf8')).files;
  pins['docs/reports/smart-sizing/depthCap/grants.csv'] =
    '78c85ce7d0cc19180fd13f0ff92635681fd5122d96d9d8dc450c9860cea5f76c';
  pins['docs/reports/smart-sizing/reliable/grants.csv'] =
    '26f3527b89d7ae86a94c5d0933a0f612451541a1cc8b9d1f9f742a447622bfc9';
  pins['docs/reports/smart-sizing/sized/grants.csv'] =
    '68dfcd143745e639e547c836f84aea0778f8c3573043fbffd83b0be6f6f7b497';
  pins['scripts/bots/smart-qualified-validation.patch'] =
    'bfcca01c6d4e3494b6cf33e518e6dcfbad4f57243d2f38e81b116b29780112be';
  const archive = supplied ?? comparators(pins);
  assert.deepEqual(Object.keys(archive).sort(), [...previous].sort(), 'Expected all 40 previous comparators');

  const file = 'smart-recovery-validation.ts';
  const source = 'scripts/bots/' + file;
  const layers = [
    'timing-validation',
    'timing-family',
    ...[...extensions, 'recheck', 'unwind', 'sizing', 'qualified'].map((arm) => arm + '-validation'),
  ];
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smart-qualified-validation-')));
  try {
    const path = join(dir, file);
    writeFileSync(path, verified(source, pins[source]), { flag: 'wx' });
    for (const layer of layers) {
      if (layer === 'qualified-validation')
        verified(path, 'e009226fd25458935328ebd77867aac6f25232254474f4b807179447011bf240');
      applyStudyPatch(dir, layer, pins);
    }
    verified(path, 'b66a4e2e31b6312a19f8f3139aa7b311869ea60ca9290d950b1c4537a76c6eea');
    const run: (rows: Ledgers) => Report = createRequire(import.meta.url)(path).timingFamily;
    const result = run({ ...archive, ...current });
    assert.deepEqual(result.trials, [...previous, ...MODES]);
    assert.equal(result.columns, 1720);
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
  process.stdout.write(JSON.stringify(qualifiedValidation(current, supplied)));
}
