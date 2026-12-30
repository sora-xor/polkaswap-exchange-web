/** Isolated paper replay. Run smart-feecover-ledger.ts NEW_DIRECTORY feecoverScreen|feecoverValue|feecover once per mode. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { type OpportunityReplay, verifyOpportunityControls } from './smart-opportunity-ledger';
import { stressLifecycle } from './smart-recovery-lifecycle';
import { calibrateTransitions } from './smart-calibrate-transitions';
import { stressClocks } from './smart-continuation-clocks';
import { stagedSale } from './smart-unwind-ledger';
import { lastchanceSources, type withLastchanceLedger } from './smart-lastchance-ledger';
import { applyStudyPatch } from './smart-sizing-validation';
import { MODES as priorModes } from './smart-lastchance-validation';
import { MODES, type FeecoverMode } from './smart-feecover-validation';
import { slippageAudit } from './smart-anchor-slippage';

const root = 'src/features/bot-trading';
const archive = 'docs/reports/smart-lastchance/';
export const FEECOVER_INPUTS = Object.freeze([
  'docs/reports/smart-feecover/protocol.md',
  archive + 'protocol.sha256',
  ...['depth.json', 'forks.json', 'sweep.json'].map((name) => archive + name),
  ...priorModes.flatMap((entry) => ['grants.csv', 'fills.json', 'summary.json'].map((f) => archive + entry + '/' + f)),
  ...[
    'rule.ts',
    'model.ts',
    'comparison.ts',
    'ledger.patch',
    'ledger.ts',
    'validation.patch',
    'validation.ts',
    'switch.ts',
  ].map((f) => 'scripts/bots/smart-feecover-' + f),
]);

/** Print only the fixed protocol inputs. The caller writes and retains the manifest before any replay. */
export function feecoverManifest() {
  return FEECOVER_INPUTS.map(
    (file) => createHash('sha256').update(readFileSync(file)).digest('hex') + '  ' + file + '\n'
  ).join('');
}

/** Require every frozen input, including the previous ledger and the original Smart engine. */
export function feecoverSources() {
  const files = lastchanceSources();
  for (const entry of priorModes) {
    const previous = JSON.parse(readFileSync(archive + entry + '/summary.json', 'utf8'));
    assert(previous[entry], 'Mislabeled Last Chance study');
    assert.deepEqual(files, previous.files, 'Changed development inputs');
  }
  const manifest = readFileSync('docs/reports/smart-feecover/protocol.sha256', 'utf8').trimEnd().split('\n');
  assert.deepEqual(manifest.map((row) => row.slice(66)).sort(), [...FEECOVER_INPUTS].sort());
  for (const line of manifest) {
    const path = line.slice(66);
    const digest = createHash('sha256').update(readFileSync(path)).digest('hex');
    assert.equal(line, digest + '  ' + path, 'Changed feecover input ' + path);
    files[path] = digest;
  }
  return files;
}

type Replay = Parameters<Parameters<typeof withLastchanceLedger>[0]>[0];
type Study = Parameters<Parameters<typeof withLastchanceLedger>[0]>[1];

/** Overlay the new decisions on the previous ledger in a private directory, preserving the prior studies. */
export function withFeecoverLedger<T>(work: (run: Replay, score: Study) => T, mode: FeecoverMode = 'feecover') {
  assert(MODES.includes(mode), 'Unknown feecover mode');
  const files = feecoverSources();
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smart-feecover-')));
  try {
    for (const file of readdirSync(root)) if (file.endsWith('.ts')) copyFileSync(join(root, file), join(dir, file));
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
    ]) {
      applyStudyPatch(dir, study, files);
    }
    const load = createRequire(import.meta.url);
    const run: OpportunityReplay = load(join(dir, 'quant-loop.ts')).replayQuantCandidate;
    assert.equal(typeof run, 'function');
    const score: Study = load(join(dir, studyFile)).runPatienceStudy;
    assert.equal(typeof score, 'function');
    const policy: Replay = (market, strategy, from, to, costs, prefix, options) => {
      const flags = {
        ...options,
        patience: true,
        entryMode: 'recheck' as const,
        unwindMode: 'screen' as const,
        replacementMode: mode === 'feecoverScreen' ? ('replacementScreen' as const) : ('replacement' as const),
        feecoverMode: mode,
      };
      return run(market, strategy, from, to, costs, prefix, flags);
    };
    const value = work(policy, score);
    assert.deepEqual(feecoverSources(), files);
    return value;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Keep the execution and receipt diagnostics separate from the primary comparisons. */
function replayEvidence(study: ReturnType<Study>, run: OpportunityReplay, arm: FeecoverMode) {
  const fills = study.traces.filter((t) => t.arm === 'opportunity').map((t) => ({ ...t, arm }));
  const clocks = stressClocks(run);
  const transitions = calibrateTransitions(run);
  const lifecycle = stressLifecycle(run)
    .filter((r) => r.arm === 'recovery')
    .map((r) => ({ ...r, arm }));
  const sustained = fills.filter((t) => !t.phase && (t.scenario === 'delay' || t.scenario === 'delayHalf'));
  const staged = sustained.filter(stagedSale);
  const slippage = staged.length
    ? {
        excluded: 'Whole-lot size audit excludes staged sales, including unsuccessful partial orders',
        affected: staged.map(({ scenario, startMs }) => ({ scenario, startMs })),
      }
    : slippageAudit(sustained.map((t) => ({ ...t, arm: 'anchor' })));
  return { fills, clocks, transitions, lifecycle, slippage };
}

/** Run all panels, keep refusals and preserve post-failure inventory time for the full calendar. */
export function feecoverStudy(dir: string, mode: FeecoverMode) {
  assert(MODES.includes(mode), 'Unknown feecover mode');
  mkdirSync(dir);
  const files = feecoverSources();
  const data = withFeecoverLedger((run, score) => {
    const current = score(run);
    const grants = current.csv.replaceAll(',opportunity,', ',' + mode + ',');
    verifyOpportunityControls(grants);
    const inventory = current.durations.map((r) => (r.arm === 'opportunity' ? { ...r, arm: mode } : r));
    const columns = Object.keys(inventory[0].metrics);
    const inventoryCsv =
      [
        ['startUtc', 'phase', 'scenario', 'arm', ...columns].join(),
        ...inventory.map((r) => {
          assert.deepEqual(Object.keys(r.metrics), columns);
          return [r.startUtc, r.phase, r.scenario, r.arm, ...Object.values(r.metrics)].join();
        }),
      ].join('\n') + '\n';
    return {
      grants,
      inventoryCsv,
      json: { summary: { files, [mode]: current.summary }, ...replayEvidence(current, run, mode) },
    };
  }, mode);
  assert.deepEqual(feecoverSources(), files);
  for (const [path, content] of Object.entries({
    'grants.csv': data.grants,
    'inventory.csv': data.inventoryCsv,
  }))
    writeFileSync(join(dir, path), content, { flag: 'wx' });
  for (const [key, value] of Object.entries(data.json))
    writeFileSync(join(dir, key + '.json'), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length === 3 && process.argv[2] === '--manifest') {
    process.stdout.write(feecoverManifest());
  } else {
    const mode = MODES.find((m) => m === process.argv[3]);
    assert(
      process.argv.length === 4 && process.argv[2] && mode,
      'Expected NEW_DIRECTORY feecoverScreen|feecoverValue|feecover'
    );
    feecoverStudy(process.argv[2], mode);
  }
}
