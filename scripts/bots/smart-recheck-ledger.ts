/** Isolated paper replay. Run smart-recheck-ledger.ts NEW_DIRECTORY now|hour|recheck once per mode. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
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
import { openingTransitions } from './smart-opening-switch';
import { stressClocks } from './smart-continuation-clocks';
import { bidSources, type withBidLedger } from './smart-bid-ledger';
import { MODES, type EntryMode } from './smart-recheck-validation';
import { slippageAudit } from './smart-anchor-slippage';

const root = 'src/features/bot-trading';
const archive = 'docs/reports/smart-bid/';
const required = [
  'docs/reports/smart-recheck/protocol.md',
  ...['grants.csv', 'fills.json', 'protocol.sha256', 'summary.json'].map((f) => archive + f),
  ...['rule.ts', 'comparison.ts', 'ledger.patch', 'ledger.ts', 'validation.patch', 'validation.ts', 'switch.ts'].map(
    (f) => 'scripts/bots/smart-recheck-' + f
  ),
];

/** Require every frozen input, including the previous ledger and the original Smart engine. */
export function recheckSources() {
  const files = bidSources();
  const previous = JSON.parse(readFileSync(archive + 'summary.json', 'utf8'));
  assert.deepEqual(files, previous.files, 'Changed development inputs');
  const manifest = readFileSync('docs/reports/smart-recheck/protocol.sha256', 'utf8').trimEnd().split('\n');
  assert.deepEqual(manifest.map((row) => row.slice(66)).sort(), [...required].sort());
  for (const line of manifest) {
    const path = line.slice(66);
    const digest = createHash('sha256').update(readFileSync(path)).digest('hex');
    assert.equal(line, digest + '  ' + path, 'Changed Recheck input ' + path);
    files[path] = digest;
  }
  return files;
}

type Replay = Parameters<Parameters<typeof withBidLedger>[0]>[0];
type Study = Parameters<Parameters<typeof withBidLedger>[0]>[1];

/** Overlay the new decisions on the previous ledger in a private directory, preserving the prior studies. */
export function withRecheckLedger<T>(work: (run: Replay, score: Study) => T, mode: EntryMode = 'recheck') {
  assert(MODES.includes(mode), 'Unknown entry mode');
  const files = recheckSources();
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smart-recheck-')));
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
    ]) {
      const path = 'scripts/bots/smart-' + study + '.patch';
      const input = readFileSync(path);
      assert.equal(createHash('sha256').update(input).digest('hex'), files[path]);
      execFileSync('git', ['apply', '--whitespace=error', '-'], {
        cwd: dir,
        input,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { PATH: process.env.PATH, GIT_CEILING_DIRECTORIES: dir },
      });
    }
    const load = createRequire(import.meta.url);
    const run: OpportunityReplay = load(join(dir, 'quant-loop.ts')).replayQuantCandidate;
    assert.equal(typeof run, 'function');
    const score: Study = load(join(dir, studyFile)).runPatienceStudy;
    assert.equal(typeof score, 'function');
    const policy: Replay = (market, strategy, from, to, costs, prefix, options) => {
      const flags = { ...options, patience: true, entryMode: mode };
      return run(market, strategy, from, to, costs, prefix, flags);
    };
    const value = work(policy, score);
    assert.deepEqual(recheckSources(), files);
    return value;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Keep the execution and receipt diagnostics separate from the primary comparisons. */
function replayEvidence(study: ReturnType<Study>, run: OpportunityReplay, arm: EntryMode) {
  const fills = study.traces.filter((t) => t.arm === 'opportunity').map((t) => ({ ...t, arm }));
  const clocks = stressClocks(run);
  const transitions = openingTransitions(run).map(
    ({ firstFast, opening, fastExits, missed, afterSwitch, deferredAfterSwitch }) => ({
      firstFast,
      fastExits: fastExits.opening,
      missed: missed.opening,
      afterSwitch: afterSwitch.opening,
      deferredAfterSwitch: deferredAfterSwitch.opening,
      ...opening,
    })
  );
  const lifecycle = stressLifecycle(run)
    .filter((r) => r.arm === 'recovery')
    .map((r) => ({ ...r, arm }));
  const sustained = fills.filter((t) => !t.phase && (t.scenario === 'delay' || t.scenario === 'delayHalf'));
  const slippage = sustained.some((t) => t.fills.some((f) => f.partial))
    ? { excluded: 'Whole-lot size audit excludes staged sales' }
    : slippageAudit(sustained.map((t) => ({ ...t, arm: 'anchor' })));
  return { fills, clocks, transitions, lifecycle, slippage };
}

/** Run all panels, keep refusals and preserve post-failure inventory time for the full calendar. */
export function recheckStudy(dir: string, mode: EntryMode) {
  assert(MODES.includes(mode), 'Unknown entry mode');
  mkdirSync(dir);
  const files = recheckSources();
  const data = withRecheckLedger((run, score) => {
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
  assert.deepEqual(recheckSources(), files);
  for (const [path, content] of Object.entries({
    'grants.csv': data.grants,
    'inventory.csv': data.inventoryCsv,
  }))
    writeFileSync(join(dir, path), content, { flag: 'wx' });
  for (const [key, value] of Object.entries(data.json))
    writeFileSync(join(dir, key + '.json'), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mode = MODES.find((m) => m === process.argv[3]);
  assert(process.argv.length === 4 && process.argv[2] && mode, 'Expected NEW_DIRECTORY now|hour|recheck');
  recheckStudy(process.argv[2], mode);
}
