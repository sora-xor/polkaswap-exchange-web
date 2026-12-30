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
import { applyStudyPatch, MODES as sizes } from './smart-sizing-validation';
import { MODES as qualified } from './smart-qualified-validation';
import { MODES as survival, type survivalValidation } from './smart-survival-validation';

type Prior = ReturnType<typeof survivalValidation>;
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
  ...qualified,
  ...survival,
] as const satisfies Prior['trials'];
export const MODES = ['passageTime', 'passageCost', 'passage'] as const;
export type PassageMode = (typeof MODES)[number];
type Current = Readonly<Record<PassageMode, string>>;
type Ledgers = Readonly<Record<string, string>>;
type Extend<T> = T extends readonly unknown[]
  ? { [K in keyof T]: Extend<T[K]> }
  : T extends object
    ? { [K in keyof T as K extends 'survival' ? K | PassageMode : K]: Extend<T[K]> }
    : T extends 'survival'
      ? T | PassageMode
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
  const folders = { recheck: entries, unwind: exits, sizing: sizes, qualified, survival };
  return Object.fromEntries(
    previous.map((arm) => {
      const group = Object.entries(folders).find(([, modes]) => modes.some((mode) => mode === arm));
      const folder = group ? group[0] + '/' : '';
      const file = components.some((c) => c === arm)
        ? root + 'components/' + arm + '.csv'
        : 'docs/reports/smart-' + folder + arm + '/grants.csv';
      return [arm, verified(file, pins[file]).toString('utf8')];
    })
  );
}

/** Keep every ablation in the same 49-policy family, with one chronological selector and shared sign assignments. */
export function passageValidation(current: Current, supplied?: Ledgers): Report {
  assert.deepEqual(Object.keys(current).sort(), [...MODES].sort(), 'Expected all three passage modes');
  const summary = verified(
    'docs/reports/smart-survival/survival/summary.json',
    'a92fe6d83e85aa9dfe4f97892d00e018a483de0bb3bf38544ce91e36d6bcce1c'
  );
  const pins: Record<string, string> = JSON.parse(summary.toString('utf8')).files;
  pins['docs/reports/smart-survival/survivalRate/grants.csv'] =
    '3b7a58d57719bcccb79f8bf9615db44172b106968579e679213a733dd5fabd54';
  pins['docs/reports/smart-survival/survivalCost/grants.csv'] =
    '4db3efdc3660bffa3d0ec486f262ba30d724361af1bf783cac7a3eb9a3a6f3b2';
  pins['docs/reports/smart-survival/survival/grants.csv'] =
    'a7c17d11bc1e0591dee3ceeeb78989180699ecbab801ec60f9c5b2039401ebac';
  pins['scripts/bots/smart-passage-validation.patch'] =
    'fba3d2efc675fa52becd0c7411c750c949bc3bd1e7b820fc268ceae0093fb244';
  const archive = supplied ?? comparators(pins);
  assert.deepEqual(Object.keys(archive).sort(), [...previous].sort(), 'Expected all 46 previous comparators');

  const file = 'smart-recovery-validation.ts';
  const source = 'scripts/bots/' + file;
  const layers = [
    'timing-validation',
    'timing-family',
    ...[...extensions, 'recheck', 'unwind', 'sizing', 'qualified', 'survival', 'passage'].map(
      (arm) => arm + '-validation'
    ),
  ];
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smart-passage-validation-')));
  try {
    const path = join(dir, file);
    writeFileSync(path, verified(source, pins[source]), { flag: 'wx' });
    for (const layer of layers) {
      if (layer === 'passage-validation')
        verified(path, 'c392ed1a2adbb008ec14dcda2ef62251b112c7769590cb68e9c75222903a9b20');
      applyStudyPatch(dir, layer, pins);
    }
    verified(path, '8c537af1d5bdd86e1e7662a07d8a55348128c17e1fb2dfb200262f65cd1ec419');
    const run: (rows: Ledgers) => Report = createRequire(import.meta.url)(path).timingFamily;
    const result = run({ ...archive, ...current });
    assert.deepEqual(result.trials, [...previous, ...MODES]);
    assert.equal(result.columns, 1960);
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
  process.stdout.write(JSON.stringify(passageValidation(current, supplied)));
}
