/**
 * Compare the fixed patience rule with the 19 policies already evaluated on these panels.
 * The ledger calls patienceValidation(csv). For synthetic tests pass {csv, supplied} on
 * stdin to node --import tsx scripts/bots/smart-patience-validation.ts.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { timingFamily } from './smart-timing-family';

type Prior = ReturnType<typeof timingFamily>;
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
  'nativeNow',
  'nativeBoth',
  'anchorNow',
  'anchorBoth',
  'costNone',
  'costNow',
  'costBoth',
  'ruleNone',
  'ruleNow',
] as const satisfies Prior['trials'];
type Ledgers = Readonly<Record<string, string>>;

/** Append patience to the trial order, chronological choices and sign-reversal comparisons. */
type Extend<T> = T extends readonly unknown[]
  ? { [K in keyof T]: Extend<T[K]> }
  : T extends object
    ? { [K in keyof T as K extends 'timing' ? K | 'patience' : K]: Extend<T[K]> }
    : T extends 'timing'
      ? T | 'patience'
      : T;
type Report = Extend<Omit<Prior, 'trials'>> & { trials: readonly [...typeof previous, 'patience'] };

/** Verify frozen code, manifests and comparator ledgers before parsing. */
function verified(path: string, digest: string) {
  const bytes = readFileSync(path);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), digest, 'Changed validation input ' + path);
  return bytes;
}

/** Restrict the archive to fixed development report paths. No market fixtures enter the diagnostic. */
function comparators(): Ledgers {
  const root = 'docs/reports/smart-timing/';
  const manifests = [
    verified(root + 'components.sha256', '041a11baff9a31b4a6dc1d5aaaab7128aa6d834fe1bd26a0f212c6f2c8e5d7a4'),
    verified(root + 'evidence.sha256', '87fa753480e735ade2261c4ffc9a529e58486233948cc708499ed0f0e1d2c692'),
  ];
  const pins = new Map<string, string>();
  for (const manifest of manifests)
    for (const row of manifest.toString('utf8').trimEnd().split('\n')) {
      const [digest, path] = row.split('  ');
      if (pins.has(path)) assert.equal(pins.get(path), digest);
      pins.set(path, digest);
    }
  const ledgers: Record<string, string> = {};
  for (const [index, arm] of previous.entries()) {
    const path =
      index <= previous.indexOf('timing')
        ? 'docs/reports/smart-' + arm + '/grants.csv'
        : root + 'components/' + arm + '.csv';
    const digest = pins.get(path);
    assert(digest, 'Missing archived comparator ' + arm);
    ledgers[arm] = verified(path, digest).toString('utf8');
  }
  return ledgers;
}

/**
 * The original engine filters out intrahour, depth and overlapping rows. It checks every
 * retained control before fitting the purged selector and applying the joint sign flips.
 * The added policy is last in the menu and can never win a tie with a previous policy.
 */
export function patienceValidation(csv: string, supplied?: Ledgers): Report {
  const archive = supplied ?? comparators();
  assert.deepEqual(Object.keys(archive).sort(), [...previous].sort(), 'Expected all 19 previous comparators');
  const file = 'smart-recovery-validation.ts';
  const source = verified('scripts/bots/' + file, 'c576217f084932e21cb1cd5c5212d5cb87557642cd928469900696797e650571');
  const patches = [
    verified(
      'scripts/bots/smart-timing-validation.patch',
      '6f6082d29658bb8d5b4cd1df51c26f5dd700debf3c4a29441c95d5addfe2642f'
    ),
    verified(
      'scripts/bots/smart-timing-family.patch',
      '64451308c6af5640c40281adb3393811c70845c9c204fb65c8bfb875c3916cea'
    ),
    verified(
      'scripts/bots/smart-patience-validation.patch',
      'e004202830c922e8caf4251fdbc0bcf70829722e279ebe0576471e2c322d1583'
    ),
  ];
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smart-patience-validation-')));
  try {
    const path = join(dir, file);
    writeFileSync(path, source, { flag: 'wx' });
    for (const input of patches)
      execFileSync('git', ['apply', '--whitespace=error', '-'], {
        cwd: dir,
        input,
        env: { PATH: process.env.PATH, GIT_CEILING_DIRECTORIES: dir },
      });
    verified(path, '11381591004b047ae10a3fd78814f324303f14cc91437cc3c3b22331caa6a4e3');
    const run: (rows: Ledgers) => Report = createRequire(import.meta.url)(path).timingFamily;
    const report = run({ ...archive, patience: csv });
    assert.deepEqual(report.trials, [...previous, 'patience']);
    assert.equal(report.columns, 800);
    return report;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { csv, supplied } = JSON.parse(readFileSync(0, 'utf8'));
  assert(supplied && typeof supplied === 'object', 'Provide synthetic comparator CSVs');
  process.stdout.write(JSON.stringify(patienceValidation(csv, supplied)));
}
