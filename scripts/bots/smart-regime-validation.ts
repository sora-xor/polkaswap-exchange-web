/**
 * Development-only validation. Append regime to the fixed expiry menu.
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
import type { expiryValidation } from './smart-expiry-validation';

type Prior = ReturnType<typeof expiryValidation>;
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
  'tempo',
  'latency',
  'margin',
  'confirm',
  'wait',
  'retry',
  'expiry',
] as const satisfies Prior['trials'];
type Ledgers = Readonly<Record<string, string>>;
type Extend<T> = T extends readonly unknown[]
  ? { [K in keyof T]: Extend<T[K]> }
  : T extends object
    ? { [K in keyof T as K extends 'expiry' ? K | 'regime' : K]: Extend<T[K]> }
    : T extends 'expiry'
      ? T | 'regime'
      : T;
type Report = Extend<Omit<Prior, 'trials'>> & { trials: readonly [...typeof previous, 'regime'] };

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
  pins.set('docs/reports/smart-tempo/grants.csv', 'bb163fba784ffdf6b357857ce4969ad2cac56f5c9b535dda5c9481ed86fb7030');
  pins.set('docs/reports/smart-latency/grants.csv', '91c13baffdc9d909dfb7edfc253302a74bfa358064723eb9a6e5c9d769e5993d');
  pins.set('docs/reports/smart-margin/grants.csv', '9c4393a6ee4ee2c39407a320259c33f72cba348fcb8a817ac8e5145bf7a40691');
  pins.set('docs/reports/smart-confirm/grants.csv', 'e81342860a78859ca7a98e18a365d0dfd34c7bf68c2a37425fe97d9a2f8a8bb2');
  pins.set('docs/reports/smart-wait/grants.csv', '4665273feff1d6252970957cbc7a5c4dabbef76c57c1c289c666e6d4916bb40e');
  pins.set('docs/reports/smart-retry/grants.csv', '973ba49a43b7e13206e137ccfcf9ee8eb1dd543ebe4cfc9bd6bd9850d600a3fb');
  pins.set('docs/reports/smart-expiry/grants.csv', '5e6b8517640952f66f58757c679542d61434ab5d8c287bbfcc47fe95083d0873');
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
 * Apply one final trial-list change to the verified 29-trial code. All primary
 * controls, the strict earlier-wins tie rule, embargo and shared sign flips stay fixed.
 */
export function regimeValidation(csv: string, supplied?: Ledgers): Report {
  const archive = supplied ?? comparators();
  assert.deepEqual(Object.keys(archive).sort(), [...previous].sort(), 'Expected all 29 previous comparators');
  const file = 'smart-recovery-validation.ts';
  const source = verified('scripts/bots/' + file, 'c576217f084932e21cb1cd5c5212d5cb87557642cd928469900696797e650571');
  const layers = [
    ['timing-validation', '6f6082d29658bb8d5b4cd1df51c26f5dd700debf3c4a29441c95d5addfe2642f'],
    ['timing-family', '64451308c6af5640c40281adb3393811c70845c9c204fb65c8bfb875c3916cea'],
    ['patience-validation', 'e004202830c922e8caf4251fdbc0bcf70829722e279ebe0576471e2c322d1583'],
    ['resilience-validation', '57d67390e0f3725975ecac913de1f67c0a48c580eebec37ced07accbb7411650'],
    ['arrival-validation', '3a42804e21eaf1db35ce4c967a4d55e5c05550049f6fb09101cd31c3a1b23320'],
    ['tempo-validation', '9341a305489eeb766f7ef3179d9a449811f87d172246a271dc1a9fec71625538'],
    ['latency-validation', '946c9aac5fc246c6ee31885ea3b54518f9af9fee5c129ff4b399e11c80d88c40'],
    ['margin-validation', 'e07467ccd58b8f8016ae83d86bbe3e40df9620b649889cf439ee180fc8448473'],
    ['confirm-validation', '2562e618d49176b26afd2314e8eb75b87ef4367566fa4cab3e83075de744368f'],
    ['wait-validation', '7c9a6340ea4af04d5c38f07de9b8938986579f422ed0b8413342a8acbb3d3485'],
    ['retry-validation', '8bb57b7affb38cabb320f652990f1bece1e2a6dea2594474b238eb3b0fd77b04'],
    ['expiry-validation', 'dc472fee4a637fd103c56488a16d6737b837f316bd57fec661940ed996c1f00e'],
    ['regime-validation', '23ebd45d19568fbc619d28f5c561fd1946e5812b9ae95be19858ef5124d5857b'],
  ] as const;
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smart-regime-validation-')));
  try {
    const path = join(dir, file);
    writeFileSync(path, source, { flag: 'wx' });
    for (const [layer, digest] of layers) {
      if (layer === 'latency-validation')
        verified(path, '5c4eb26d741584bca02621f4b72dc9048e3393d1706b98ad3602ce7073602787');
      if (layer === 'margin-validation')
        verified(path, '9ce4852ea219f7440abaf18513c20c22a8cb24902caee14b384d7a5cba4d350c');
      if (layer === 'confirm-validation')
        verified(path, '5bcb8c52a621b4b2cb1e27fc27c450bc0d27e3c8ccb1f206e4c166c89fa47365');
      if (layer === 'wait-validation')
        verified(path, '369860fe7685ba678b5c6403610bf0aba63431cc0fd414bb0773b082fc514006');
      if (layer === 'retry-validation')
        verified(path, 'd5a02e98c1b488e4d234733b1999081adfdbd43ee6d30bc177bdb671b64cb372');
      if (layer === 'expiry-validation')
        verified(path, 'ad0f6661c8a22bc8545cd5d7f8a55637e3ecfd42bd8e47d9d16fca08393110c2');
      if (layer === 'regime-validation')
        verified(path, '9680341e14b7a22306a3d8f0627af874264d0188393f241dbbd760f195196be2');
      const input = verified('scripts/bots/smart-' + layer + '.patch', digest);
      execFileSync('git', ['apply', '--whitespace=error', '-'], {
        cwd: dir,
        input,
        env: { PATH: process.env.PATH, GIT_CEILING_DIRECTORIES: dir },
      });
    }
    verified(path, '127971d3da96df12d548dc7d82d84c09d318d913c675e348baca114c0b6c0a20');
    const run: (rows: Ledgers) => Report = createRequire(import.meta.url)(path).timingFamily;
    const result = run({ ...archive, regime: csv });
    assert.deepEqual(result.trials, [...previous, 'regime']);
    assert.equal(result.columns, 1200);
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
  process.stdout.write(JSON.stringify(regimeValidation(csv, supplied)));
}
