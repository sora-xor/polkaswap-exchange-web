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
import { MODES as survival } from './smart-survival-validation';
import { MODES as passage, type passageValidation } from './smart-passage-validation';

type Prior = ReturnType<typeof passageValidation>;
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
  ...passage,
] as const satisfies Prior['trials'];
export const MODES = ['windowEntry', 'windowExit', 'window'] as const;
export type WindowMode = (typeof MODES)[number];
type Current = Readonly<Record<WindowMode, string>>;
type Ledgers = Readonly<Record<string, string>>;
type Extend<T> = T extends readonly unknown[]
  ? { [K in keyof T]: Extend<T[K]> }
  : T extends object
    ? { [K in keyof T as K extends 'passage' ? K | WindowMode : K]: Extend<T[K]> }
    : T extends 'passage'
      ? T | WindowMode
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
  const folders = { recheck: entries, unwind: exits, sizing: sizes, qualified, survival, passage };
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

/** Keep every ablation in the same 52-policy family, with one chronological selector and shared sign assignments. */
export function windowValidation(current: Current, supplied?: Ledgers): Report {
  assert.deepEqual(Object.keys(current).sort(), [...MODES].sort(), 'Expected all three window modes');
  const summary = verified(
    'docs/reports/smart-passage/passage/summary.json',
    '872e780fc0b4a3dac63e72696afee727ae214fa94e2be17b4f08922af5633121'
  );
  const pins: Record<string, string> = JSON.parse(summary.toString('utf8')).files;
  pins['docs/reports/smart-passage/passageTime/grants.csv'] =
    'a3403281fc4264b3140cde1fa8c0c7f972e92107dd5a0112dba8363598d67ff1';
  pins['docs/reports/smart-passage/passageCost/grants.csv'] =
    'c5fa1716b73a0cb68378ede0482fc5569a6224d40c20df77c038acbb91900478';
  pins['docs/reports/smart-passage/passage/grants.csv'] =
    '35892ff87c6a6cdc60ab47c50a75bf30a42d4ec7ae5911474f7b552756749ff0';
  pins['scripts/bots/smart-window-validation.patch'] =
    'a0823d032ea4495f983bda32cd17eb5f163aa755f81169f0eb02561fb23f4180';
  const archive = supplied ?? comparators(pins);
  assert.deepEqual(Object.keys(archive).sort(), [...previous].sort(), 'Expected all 49 previous comparators');

  const file = 'smart-recovery-validation.ts';
  const source = 'scripts/bots/' + file;
  const layers = [
    'timing-validation',
    'timing-family',
    ...[...extensions, 'recheck', 'unwind', 'sizing', 'qualified', 'survival', 'passage', 'window'].map(
      (arm) => arm + '-validation'
    ),
  ];
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smart-window-validation-')));
  try {
    const path = join(dir, file);
    writeFileSync(path, verified(source, pins[source]), { flag: 'wx' });
    for (const layer of layers) {
      if (layer === 'window-validation')
        verified(path, '8c537af1d5bdd86e1e7662a07d8a55348128c17e1fb2dfb200262f65cd1ec419');
      applyStudyPatch(dir, layer, pins);
    }
    verified(path, '890e67e22c8562c19a8cf0119cad5ac1a3beaf071fdfa8ede14984510db23786');
    const run: (rows: Ledgers) => Report = createRequire(import.meta.url)(path).timingFamily;
    const result = run({ ...archive, ...current });
    assert.deepEqual(result.trials, [...previous, ...MODES]);
    assert.equal(result.columns, 2080);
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
  process.stdout.write(JSON.stringify(windowValidation(current, supplied)));
}
