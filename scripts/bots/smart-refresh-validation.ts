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
import { MODES as passage } from './smart-passage-validation';
import { MODES as windows } from './smart-window-validation';
import { MODES as joint } from './smart-joint-validation';
import { MODES as rebound } from './smart-rebound-validation';
import { MODES as horizon } from './smart-horizon-validation';
import { MODES as surge, type surgeValidation } from './smart-surge-validation';

type Prior = ReturnType<typeof surgeValidation>;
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
const folders = {
  recheck: entries,
  unwind: exits,
  sizing: sizes,
  qualified,
  survival,
  passage,
  window: windows,
  joint,
  rebound,
  horizon,
  surge,
};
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
  ...windows,
  ...joint,
  ...rebound,
  ...horizon,
  ...surge,
] as const satisfies Prior['trials'];
export const MODES = ['refreshEntry', 'refreshRisk', 'refresh'] as const;
export type RefreshMode = (typeof MODES)[number];
type Current = Readonly<Record<RefreshMode, string>>;
type Ledgers = Readonly<Record<string, string>>;
type Extend<T> = T extends readonly unknown[]
  ? { [K in keyof T]: Extend<T[K]> }
  : T extends object
    ? { [K in keyof T as K extends 'surge' ? K | RefreshMode : K]: Extend<T[K]> }
    : T extends 'surge'
      ? T | RefreshMode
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
      const group = Object.entries(folders).find(([, modes]) => modes.some((mode) => mode === arm));
      const folder = group ? group[0] + '/' : '';
      const file = components.some((c) => c === arm)
        ? root + 'components/' + arm + '.csv'
        : 'docs/reports/smart-' + folder + arm + '/grants.csv';
      return [arm, verified(file, pins[file]).toString('utf8')];
    })
  );
}

/** Keep every ablation in the same 67-policy family, with one chronological selector and shared sign assignments. */
export function refreshValidation(current: Current, supplied?: Ledgers): Report {
  assert.deepEqual(Object.keys(current).sort(), [...MODES].sort(), 'Expected all three refresh modes');
  const file = 'smart-recovery-validation.ts';
  const source = 'scripts/bots/' + file;
  const layers = [
    'timing-validation',
    'timing-family',
    ...[...extensions, ...Object.keys(folders), 'refresh'].map((arm) => arm + '-validation'),
  ];
  // The ledger verifies the complete chain, including every Surge grant. Synthetic
  // inputs need only the pinned code, with no dataset or market imports.
  const pins: Record<string, string> = supplied
    ? Object.fromEntries(
        [source, ...layers.map((layer) => 'scripts/bots/smart-' + layer + '.patch')].map((path) => [
          path,
          createHash('sha256').update(readFileSync(path)).digest('hex'),
        ])
      )
    : createRequire(import.meta.url)('./smart-refresh-ledger.ts').refreshSources();
  const archive = supplied ?? comparators(pins);
  assert.deepEqual(Object.keys(archive).sort(), [...previous].sort(), 'Expected all 64 previous comparators');
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smart-refresh-validation-')));
  try {
    const path = join(dir, file);
    writeFileSync(path, verified(source, pins[source]), { flag: 'wx' });
    for (const layer of layers) {
      if (layer === 'refresh-validation')
        verified(path, '2e16520f4569da6cfeb8c6d03b892d388a2b5acdde4a9096071e8afb38bb013f');
      applyStudyPatch(dir, layer, pins);
    }
    verified(path, '90df64cb686bbe89bd58ccbc8084fc3dc6c03b857f6eb752ddc79ce1652aa61a');
    const run: (rows: Ledgers) => Report = createRequire(import.meta.url)(path).timingFamily;
    const result = run({ ...archive, ...current });
    assert.deepEqual(result.trials, [...previous, ...MODES]);
    assert.equal(result.columns, 2680);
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
  process.stdout.write(JSON.stringify(refreshValidation(current, supplied)));
}
