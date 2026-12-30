/** Development-only chronology and sign flips. The CLI accepts synthetic paired ledgers on stdin. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { MODES as entries } from './smart-recheck-validation';
import { MODES as exits, type unwindValidation } from './smart-unwind-validation';

type Prior = ReturnType<typeof unwindValidation>;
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
] as const satisfies Prior['trials'];
export const MODES = ['depthCap', 'reliable', 'sized'] as const;
export type SizingMode = (typeof MODES)[number];
type Current = Readonly<Record<SizingMode, string>>;
type Ledgers = Readonly<Record<string, string>>;
type Extend<T> = T extends readonly unknown[]
  ? { [K in keyof T]: Extend<T[K]> }
  : T extends object
    ? { [K in keyof T as K extends 'unwind' ? K | SizingMode : K]: Extend<T[K]> }
    : T extends 'unwind'
      ? T | SizingMode
      : T;
type Report = Extend<Omit<Prior, 'trials'>> & { trials: readonly [...typeof previous, ...typeof MODES] };

/** Read only fixed source or comparator paths and require the frozen digest. */
function verified(path: string, expected: string) {
  const bytes = readFileSync(path);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), expected, 'Changed validation input ' + path);
  return bytes;
}

/** Apply only a digest-checked, local research patch in a private temporary work directory. */
export function applyStudyPatch(dir: string, layer: string, pins: Readonly<Record<string, string>>) {
  assert(/^[a-z]+-(study|family|ledger|validation)$/.test(layer), 'Unexpected patch name');
  const patch = 'scripts/bots/smart-' + layer + '.patch';
  execFileSync('patch', ['-s', '-p1', '-f', '-F0'], {
    cwd: dir,
    input: verified(patch, pins[patch]),
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { PATH: process.env.PATH },
  });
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
          : exits.some((e) => e === arm)
            ? 'docs/reports/smart-unwind/' + arm + '/grants.csv'
            : 'docs/reports/smart-' + arm + '/grants.csv';
      return [arm, verified(file, pins[file]).toString('utf8')];
    })
  );
}

/** Keep every ablation in the same 40-policy family, with one chronological selector and shared sign assignments. */
export function sizingValidation(current: Current, supplied?: Ledgers): Report {
  assert.deepEqual(Object.keys(current).sort(), [...MODES].sort(), 'Expected all three sizing modes');
  const summary = verified(
    'docs/reports/smart-unwind/screen/summary.json',
    'd27b6af006c69fc41d476e73e44fb059dace070b1e86834ce60a064e000d6ab3'
  );
  const pins: Record<string, string> = JSON.parse(summary.toString('utf8')).files;
  pins['docs/reports/smart-unwind/screen/grants.csv'] =
    'c770709ea4a54b68cdf198f247f4f7ea21e0d36cdbe1fffffec280756e2ec774';
  pins['docs/reports/smart-unwind/split/grants.csv'] =
    '892c6f417611b9a20ba810e6f684b0a8411c8ab09c59a78bc5e8fb7248d669af';
  pins['docs/reports/smart-unwind/unwind/grants.csv'] =
    '5d3490853b001388bebea75ab4cac47edcaa4508f61db3e5e9fc7caf63b9c183';
  pins['scripts/bots/smart-sizing-validation.patch'] =
    '4653f1b1c3aa8c5c7a5d9233ddfd9c901bb44cb52654f8be88a7d9ef2cf6d5ce';
  const archive = supplied ?? comparators(pins);
  assert.deepEqual(Object.keys(archive).sort(), [...previous].sort(), 'Expected all 37 previous comparators');

  const file = 'smart-recovery-validation.ts';
  const source = 'scripts/bots/' + file;
  const layers = [
    'timing-validation',
    'timing-family',
    ...[...extensions, 'recheck', 'unwind', 'sizing'].map((arm) => arm + '-validation'),
  ];
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smart-sizing-validation-')));
  try {
    const path = join(dir, file);
    writeFileSync(path, verified(source, pins[source]), { flag: 'wx' });
    for (const layer of layers) {
      if (layer === 'sizing-validation')
        verified(path, 'b912407626173e6ae4d7a9ff99afdc240cfbd87028522394adcc62013e525580');
      applyStudyPatch(dir, layer, pins);
    }
    verified(path, 'e009226fd25458935328ebd77867aac6f25232254474f4b807179447011bf240');
    const run: (rows: Ledgers) => Report = createRequire(import.meta.url)(path).timingFamily;
    const result = run({ ...archive, ...current });
    assert.deepEqual(result.trials, [...previous, ...MODES]);
    assert.equal(result.columns, 1600);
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
  process.stdout.write(JSON.stringify(sizingValidation(current, supplied)));
}
