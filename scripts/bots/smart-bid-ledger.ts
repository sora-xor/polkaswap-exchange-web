/** Replay one Smart opening and exit experiment in a private directory. */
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
import { regimeSources, type RegimeReplay as BidReplay, type withRegimeLedger } from './smart-regime-ledger';
import { bidComparison, openingBid } from './smart-bid-comparison';
import { tempoScorecard } from './smart-tempo-scorecard';
import { bidValidation } from './smart-bid-validation';
import { slippageAudit } from './smart-anchor-slippage';

const root = 'src/features/bot-trading';
const archive = 'docs/reports/smart-regime/';
const required = [
  'docs/reports/smart-bid/protocol.md',
  ...['grants.csv', 'fills.json', 'protocol.sha256', 'summary.json'].map((f) => archive + f),
  ...[
    'model.ts',
    'rule.ts',
    'comparison.ts',
    'ledger.patch',
    'ledger.ts',
    'validation.patch',
    'validation.ts',
    'switch.ts',
  ].map((f) => 'scripts/bots/smart-bid-' + f),
];

/** Require every frozen input, including the previous ledger and the original Smart engine. */
export function bidSources() {
  const files = regimeSources();
  const previous = JSON.parse(readFileSync(archive + 'summary.json', 'utf8'));
  assert.deepEqual(files, previous.files, 'Changed development inputs');
  const manifest = readFileSync('docs/reports/smart-bid/protocol.sha256', 'utf8').trimEnd().split('\n');
  assert.deepEqual(manifest.map((row) => row.slice(66)).sort(), [...required].sort());
  for (const line of manifest) {
    const path = line.slice(66);
    const digest = createHash('sha256').update(readFileSync(path)).digest('hex');
    assert.equal(line, digest + '  ' + path, 'Changed bid input ' + path);
    files[path] = digest;
  }
  return files;
}

// Keep the replay contract identical across the two studies.
type Study = Parameters<Parameters<typeof withRegimeLedger>[0]>[1];
type Trace = ReturnType<Study>['traces'][number];

/** Overlay the new decisions on the previous ledger in a private directory, preserving the prior studies. */
export function withBidLedger<T>(work: (run: BidReplay, score: Study) => T) {
  const files = bidSources();
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smart-bid-')));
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
      'bid-ledger',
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
    const policy: BidReplay = (market, strategy, from, to, costs, prefix, options) => {
      const flags = { ...options, patience: true };
      return run(market, strategy, from, to, costs, prefix, flags);
    };
    const value = work(policy, score);
    assert.deepEqual(bidSources(), files);
    return value;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Keep the execution and receipt diagnostics separate from the primary comparisons. */
function replayEvidence(study: ReturnType<Study>, run: OpportunityReplay) {
  const arm = 'bid';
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
export function bidStudy(dir: string) {
  mkdirSync(dir);
  const files = bidSources();
  const data = withBidLedger((run, score) => {
    const current = score(run);
    const grants = current.csv.replaceAll(',opportunity,', ',bid,');
    verifyOpportunityControls(grants);
    const inventory = current.durations.map((r) => (r.arm === 'opportunity' ? { ...r, arm: 'bid' } : r));
    const columns = Object.keys(inventory[0].metrics);
    const inventoryCsv =
      [
        ['startUtc', 'phase', 'scenario', 'arm', ...columns].join(),
        ...inventory.map((r) => {
          assert.deepEqual(Object.keys(r.metrics), columns);
          return [r.startUtc, r.phase, r.scenario, r.arm, ...Object.values(r.metrics)].join();
        }),
      ].join('\n') + '\n';
    const evidence = replayEvidence(current, run);
    const prior: Trace[] = JSON.parse(readFileSync('docs/reports/smart-margin/fills.json', 'utf8'));
    const previous: Trace[] = JSON.parse(readFileSync('docs/reports/smart-wait/fills.json', 'utf8'));
    const comparison = bidComparison(grants);
    const last: Trace[] = JSON.parse(readFileSync(archive + 'fills.json', 'utf8'));
    const openings = {
      margin: openingBid(prior, evidence.fills),
      wait: openingBid(previous, evidence.fills),
      regime: openingBid(last, evidence.fills),
    };
    const scorecard = {
      margin: tempoScorecard(comparison.margin, openings.margin),
      wait: tempoScorecard(comparison.wait, openings.wait),
      regime: tempoScorecard(comparison.regime, openings.regime),
    };
    return {
      grants,
      inventoryCsv,
      json: {
        summary: { files, bid: current.summary },
        comparison,
        openings,
        scorecard,
        validation: bidValidation(grants),
        ...evidence,
      },
    };
  });
  assert.deepEqual(bidSources(), files);
  for (const [path, content] of Object.entries({
    'grants.csv': data.grants,
    'inventory.csv': data.inventoryCsv,
  }))
    writeFileSync(join(dir, path), content, { flag: 'wx' });
  for (const [key, value] of Object.entries(data.json))
    writeFileSync(join(dir, key + '.json'), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected a new study directory');
  bidStudy(process.argv[2]);
}
