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
import { MODES as joint, type jointValidation } from './smart-joint-validation';

type Prior = ReturnType<typeof jointValidation>;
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
  ...windows,
  ...joint,
] as const satisfies Prior['trials'];
export const MODES = ['reboundEntry', 'reboundRetry', 'rebound'] as const;
export type ReboundMode = (typeof MODES)[number];
type Current = Readonly<Record<ReboundMode, string>>;
type Ledgers = Readonly<Record<string, string>>;
type Extend<T> = T extends readonly unknown[]
  ? { [K in keyof T]: Extend<T[K]> }
  : T extends object
    ? { [K in keyof T as K extends 'joint' ? K | ReboundMode : K]: Extend<T[K]> }
    : T extends 'joint'
      ? T | ReboundMode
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
  const folders = {
    recheck: entries,
    unwind: exits,
    sizing: sizes,
    qualified,
    survival,
    passage,
    window: windows,
    joint,
  };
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

/** Keep every ablation in the same 58-policy family, with one chronological selector and shared sign assignments. */
export function reboundValidation(current: Current, supplied?: Ledgers): Report {
  assert.deepEqual(Object.keys(current).sort(), [...MODES].sort(), 'Expected all three rebound modes');
  const summary = verified(
    'docs/reports/smart-joint/joint/summary.json',
    'f5234f63f140918e8ee329b41e84b9f88a83755a5401f6451552965c49d69e85'
  );
  const pins: Record<string, string> = JSON.parse(summary.toString('utf8')).files;
  pins['docs/reports/smart-joint/jointCash/grants.csv'] =
    '498a21b23262c6d287fd5eab4ade0eff9743a0b3645e8a8a77b2c27bede7ba5e';
  pins['docs/reports/smart-joint/jointRisk/grants.csv'] =
    '068bf77add4ec6bbf398d2909516e728db20251d43a9866acd342f760ccf8ff3';
  pins['docs/reports/smart-joint/joint/grants.csv'] =
    '34cd13e764ba9893a4fd6b3f1c0120a05b52d620f20a5728ad2ebc5dfc9ba3be';
  pins['scripts/bots/smart-rebound-validation.patch'] =
    'e5c91bc6c69572a30b8075d0c8241f6b6f96910d8b26a41f4cbe5083da59e6c5';
  const archive = supplied ?? comparators(pins);
  assert.deepEqual(Object.keys(archive).sort(), [...previous].sort(), 'Expected all 55 previous comparators');

  const file = 'smart-recovery-validation.ts';
  const source = 'scripts/bots/' + file;
  const layers = [
    'timing-validation',
    'timing-family',
    ...[
      ...extensions,
      'recheck',
      'unwind',
      'sizing',
      'qualified',
      'survival',
      'passage',
      'window',
      'joint',
      'rebound',
    ].map((arm) => arm + '-validation'),
  ];
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smart-rebound-validation-')));
  try {
    const path = join(dir, file);
    writeFileSync(path, verified(source, pins[source]), { flag: 'wx' });
    for (const layer of layers) {
      if (layer === 'rebound-validation')
        verified(path, 'ea180e6c0ef498608597af2d9bc8c23a2358f34db85dc547c506de361b0832c9');
      applyStudyPatch(dir, layer, pins);
    }
    verified(path, '48db67ced0845daf2d0be40946b817c6b2d538e2bcb275325859fefafbe1bf6b');
    const run: (rows: Ledgers) => Report = createRequire(import.meta.url)(path).timingFamily;
    const result = run({ ...archive, ...current });
    assert.deepEqual(result.trials, [...previous, ...MODES]);
    assert.equal(result.columns, 2320);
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
  process.stdout.write(JSON.stringify(reboundValidation(current, supplied)));
}
