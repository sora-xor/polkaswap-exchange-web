/**
 * Development-only validation. Append tempo to the fixed arrival menu.
 * The CLI accepts synthetic {csv, supplied} inputs for isolated unit tests.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { arrivalValidation } from './smart-arrival-validation';

type Prior = ReturnType<typeof arrivalValidation>;
const experiments = [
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
] as const;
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
const previous = [
  ...experiments,
  ...components,
  'patience',
  'resilience',
  'arrival',
] as const satisfies Prior['trials'];
type Ledgers = Readonly<Record<string, string>>;
type Extend<T> = T extends readonly unknown[]
  ? { [K in keyof T]: Extend<T[K]> }
  : T extends object
    ? { [K in keyof T as K extends 'arrival' ? K | 'tempo' : K]: Extend<T[K]> }
    : T extends 'arrival'
      ? T | 'tempo'
      : T;
type Report = Extend<Omit<Prior, 'trials'>> & { trials: readonly [...typeof previous, 'tempo'] };

/** Verify each frozen source before applying the overlays in isolation. */
function verified(path: string, expected: string | undefined) {
  const bytes = readFileSync(path);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), expected, 'Changed validation input ' + path);
  return bytes;
}

/** Only the fixed report names above can be opened. No market fixtures are required. */
function comparators(): Ledgers {
  const root = 'docs/reports/smart-timing/';
  const pins = new Map<string, string>();
  for (const bytes of [
    verified(root + 'components.sha256', '041a11baff9a31b4a6dc1d5aaaab7128aa6d834fe1bd26a0f212c6f2c8e5d7a4'),
    verified(root + 'evidence.sha256', '87fa753480e735ade2261c4ffc9a529e58486233948cc708499ed0f0e1d2c692'),
  ])
    for (const line of bytes.toString('utf8').trimEnd().split('\n')) {
      const [digest, path] = line.split('  ');
      if (pins.has(path)) assert.equal(pins.get(path), digest);
      pins.set(path, digest);
    }
  pins.set(
    'docs/reports/smart-patience/grants.csv',
    '8d104fef5c45cfd610f0a1d3f87c08b678f15ef310063ce1264307ac2a9febfd'
  );
  pins.set(
    'docs/reports/smart-resilience/grants.csv',
    'e9f0e4c9cc3f4ff23c193def2f03641942a0846f0c4c2f766ab522e56624d625'
  );
  pins.set('docs/reports/smart-arrival/grants.csv', '02c6a86825b93b120e3e33faba43f628a502319de85b25c29bf4c3f307c345da');
  return Object.fromEntries(
    previous.map((arm) => {
      const file = components.some((c) => c === arm)
        ? root + 'components/' + arm + '.csv'
        : 'docs/reports/smart-' + arm + '/grants.csv';
      return [arm, verified(file, pins.get(file)).toString('utf8')];
    })
  );
}

/**
 * Apply one final trial-list change to the verified 22-trial code. All primary
 * controls, the strict earlier-wins tie rule, embargo and shared sign flips stay fixed.
 */
export function tempoValidation(csv: string, supplied?: Ledgers): Report {
  const archive = supplied ?? comparators();
  assert.deepEqual(Object.keys(archive).sort(), [...previous].sort(), 'Expected all 22 previous comparators');
  const file = 'smart-recovery-validation.ts';
  const source = verified('scripts/bots/' + file, 'c576217f084932e21cb1cd5c5212d5cb87557642cd928469900696797e650571');
  const layers = [
    ['timing-validation', '6f6082d29658bb8d5b4cd1df51c26f5dd700debf3c4a29441c95d5addfe2642f'],
    ['timing-family', '64451308c6af5640c40281adb3393811c70845c9c204fb65c8bfb875c3916cea'],
    ['patience-validation', 'e004202830c922e8caf4251fdbc0bcf70829722e279ebe0576471e2c322d1583'],
    ['resilience-validation', '57d67390e0f3725975ecac913de1f67c0a48c580eebec37ced07accbb7411650'],
    ['arrival-validation', '3a42804e21eaf1db35ce4c967a4d55e5c05550049f6fb09101cd31c3a1b23320'],
    ['tempo-validation', '9341a305489eeb766f7ef3179d9a449811f87d172246a271dc1a9fec71625538'],
  ] as const;
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smart-tempo-validation-')));
  try {
    const path = join(dir, file);
    writeFileSync(path, source, { flag: 'wx' });
    for (const [layer, digest] of layers) {
      const input = verified('scripts/bots/smart-' + layer + '.patch', digest);
      execFileSync('git', ['apply', '--whitespace=error', '-'], {
        cwd: dir,
        input,
        env: { PATH: process.env.PATH, GIT_CEILING_DIRECTORIES: dir },
      });
    }
    verified(path, '5c4eb26d741584bca02621f4b72dc9048e3393d1706b98ad3602ce7073602787');
    const run: (rows: Ledgers) => Report = createRequire(import.meta.url)(path).timingFamily;
    const result = run({ ...archive, tempo: csv });
    assert.deepEqual(result.trials, [...previous, 'tempo']);
    assert.equal(result.columns, 920);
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
  process.stdout.write(JSON.stringify(tempoValidation(csv, supplied)));
}
