/** Frozen overlay for an offline multi-wallet paper ledger. Run with
 * --manifest to write the protocol pins before starting the simulation. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { feecoverSources } from './smart-feecover-ledger';
import { applyStudyPatch } from './smart-sizing-validation';
import type { withFeecoverLedger } from './smart-feecover-ledger';
import type { Participant } from './smart-cohort-book';

const root = 'src/features/bot-trading',
  folder = 'docs/reports/smart-cohort/',
  prior = 'docs/reports/smart-feecover/';
const inputs = [
  folder + 'protocol.md',
  prior + 'protocol.sha256',
  prior + 'feecover/summary.json',
  prior + 'feecover/grants.csv',
  ...['book.ts', 'clock.ts', 'panels.ts', 'metrics.ts', 'ledger.ts', 'ledger.patch', 'study.ts'].map(
    (n) => 'scripts/bots/smart-cohort-' + n
  ),
];

/** Hash only the declared experiment and its pinned comparison. */
export function cohortManifest() {
  return inputs.map((f) => createHash('sha256').update(readFileSync(f)).digest('hex') + '  ' + f + '\n').join('');
}

/** Anchor the expanded chain to the development report, including the original ledger. */
export function cohortSources() {
  const files = feecoverSources();
  const manifest = cohortManifest();
  assert.equal(readFileSync(folder + 'protocol.sha256', 'utf8'), manifest, 'Changed cohort protocol');
  assert.deepEqual(JSON.parse(readFileSync(prior + 'feecover/summary.json', 'utf8')).files, files);
  for (const line of manifest.trimEnd().split('\n')) files[line.slice(66)] = line.slice(0, 64);
  return files;
}

type Run = Parameters<Parameters<typeof withFeecoverLedger>[0]>[0];
type Args = Parameters<Run>;
export type WalletLedger = (
  market: Args[0],
  strategy: Args[1],
  from: number,
  to: number,
  costs: Args[4],
  prefix: undefined,
  preview: undefined,
  options: Args[6] & {
    cohortOffset: (close: number) => number;
    patience: true;
    entryMode: 'recheck';
    unwindMode: 'screen';
    replacementMode: 'replacement';
  }
) => Participant<ReturnType<Run>>;

/** Apply the verified replay layers only to private files. The queue
 * changes execution, while the existing policy still admits each signature. */
export function withCohortLedger<T>(work: (run: WalletLedger) => T) {
  const files = cohortSources();
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smart-cohort-')));
  try {
    for (const f of readdirSync(root)) if (f.endsWith('.ts')) copyFileSync(join(root, f), join(dir, f));
    const studyFile = 'smart-cadence-study.ts';
    copyFileSync(join('scripts/bots', studyFile), join(dir, studyFile));
    for (const study of [
      'opportunity-study',
      'opportunity-ledger',
      'continuation-ledger',
      'speed-ledger',
      'opening-ledger',
      'trapped-ledger',
      'trapped-study',
      'recovery-ledger',
      'recovery-study',
      'anchor-ledger',
      'timing-ledger',
      'patience-ledger',
      'resilience-ledger',
      'arrival-ledger',
      'tempo-ledger',
      'latency-ledger',
      'margin-ledger',
      'confirm-ledger',
      'wait-ledger',
      'recheck-ledger',
      'unwind-ledger',
      'sizing-ledger',
      'qualified-ledger',
      'survival-ledger',
      'passage-ledger',
      'window-ledger',
      'joint-ledger',
      'rebound-ledger',
      'horizon-ledger',
      'surge-ledger',
      'refresh-ledger',
      'shock-ledger',
      'defer-ledger',
      'next-ledger',
      'split-ledger',
      'calibrate-ledger',
      'relapse-ledger',
      'revisit-ledger',
      'retarget-ledger',
      'replacement-ledger',
      'remainder-ledger',
      'balance-ledger',
      'resubmit-ledger',
      'lastchance-ledger',
      'feecover-ledger',
      'cohort-ledger',
    ]) {
      applyStudyPatch(dir, study, files);
    }
    const run: WalletLedger = createRequire(import.meta.url)(join(dir, 'quant-loop.ts')).cohortWallet;
    assert.equal(typeof run, 'function');
    const results = work(run);
    assert.deepEqual(cohortSources(), files);
    return results;
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.deepEqual(process.argv.slice(2), ['--manifest']);
  process.stdout.write(cohortManifest());
}
