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
import type { OpportunityEvent } from './smart-opportunity-rule';
import type { QuantReplay } from '@/features/bot-trading/quant-loop';
import type { TempoEvent } from './smart-tempo-rule';
import type { BidObservation } from '@/features/bot-trading/latency/observation';
import type { InventoryRow } from './smart-recovery-checks';
import { stressLifecycle } from './smart-recovery-lifecycle';
import { openingTransitions } from './smart-opening-switch';
import { stressClocks } from './smart-continuation-clocks';
import { tempoSources } from './smart-tempo-ledger';
import { tempoComparison, openingTempo } from './smart-tempo-comparison';
import { tempoScorecard } from './smart-tempo-scorecard';
import { latencyValidation } from './smart-latency-validation';
import { slippageAudit } from './smart-anchor-slippage';

const root = 'src/features/bot-trading';
const archive = 'docs/reports/smart-tempo/';
const required = [
  'docs/reports/smart-latency/protocol.md',
  root + '/latency/observation.ts',
  ...['grants.csv', 'fills.json', 'protocol.sha256', 'summary.json'].map((f) => archive + f),
  ...['rule.ts', 'history.ts', 'ledger.patch', 'ledger.ts', 'validation.patch', 'validation.ts', 'switch.ts'].map(
    (f) => 'scripts/bots/smart-latency-' + f
  ),
];

/** Require every frozen input, including the previous ledger and the original Smart engine. */
export function latencySources() {
  const files = tempoSources();
  const manifest = readFileSync('docs/reports/smart-latency/protocol.sha256', 'utf8').trimEnd().split('\n');
  assert.deepEqual(manifest.map((row) => row.slice(66)).sort(), [...required].sort());
  for (const line of manifest) {
    const path = line.slice(66);
    const digest = createHash('sha256').update(readFileSync(path)).digest('hex');
    assert.equal(line, digest + '  ' + path, 'Changed latency input ' + path);
    files[path] = digest;
  }
  return files;
}

type Trace = {
  startMs: number;
  phase: number;
  panel: string;
  scenario: string;
  arm: string;
  events?: OpportunityEvent[];
  decisions: TempoEvent[];
  history: BidObservation[];
  fills: QuantReplay['fills'];
  failed: NonNullable<QuantReplay['failedFills']>;
  heldDai: string;
};
export type LatencyReplay = (
  ...args: [
    market: Parameters<OpportunityReplay>[0],
    strategy: Parameters<OpportunityReplay>[1],
    from: number,
    to: number,
    costs: Parameters<OpportunityReplay>[4],
    prefix: Parameters<OpportunityReplay>[5],
    options: Parameters<OpportunityReplay>[6] & {
      bidObservations?: readonly BidObservation[];
      observePatience?: (e: TempoEvent) => void;
    },
  ]
) => ReturnType<OpportunityReplay>;
type Study = (run: OpportunityReplay) => {
  csv: string;
  traces: Trace[];
  durations: InventoryRow[];
  summary: Record<string, unknown>;
};
/** Overlay the new decisions on the previous ledger in a private directory, preserving the prior studies. */
export function withLatencyLedger<T>(work: (run: LatencyReplay, score: Study) => T) {
  const files = latencySources();
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smart-latency-')));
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
    const policy: LatencyReplay = (market, strategy, from, to, costs, prefix, options) => {
      const flags = { ...options, patience: true };
      return run(market, strategy, from, to, costs, prefix, flags);
    };
    const value = work(policy, score);
    assert.deepEqual(latencySources(), files);
    return value;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Keep the execution and receipt diagnostics separate from the primary comparisons. */
function replayEvidence(study: ReturnType<Study>, run: OpportunityReplay) {
  const arm = 'latency';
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
export function latencyStudy(dir: string) {
  mkdirSync(dir);
  const files = latencySources();
  const data = withLatencyLedger((run, score) => {
    const current = score(run);
    const grants = current.csv.replaceAll(',opportunity,', ',latency,');
    verifyOpportunityControls(grants);
    const inventory = current.durations.map((r) => (r.arm === 'opportunity' ? { ...r, arm: 'latency' } : r));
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
    const prior: Trace[] = JSON.parse(readFileSync('docs/reports/smart-arrival/fills.json', 'utf8'));
    const previous: Trace[] = JSON.parse(readFileSync(archive + 'fills.json', 'utf8'));
    // Reuse the frozen paired scorer and preserve all v22 controls and admission checks.
    const paired = tempoComparison(grants.replaceAll(',latency,', ',tempo,'), {
      arrival: readFileSync('docs/reports/smart-arrival/grants.csv', 'utf8'),
      resilience: readFileSync(archive + 'grants.csv', 'utf8').replaceAll(',tempo,', ',resilience,'),
      patience: readFileSync('docs/reports/smart-resilience/grants.csv', 'utf8').replaceAll(
        ',resilience,',
        ',patience,'
      ),
    });
    const comparison = {
      arrival: paired.arrival,
      tempo: paired.resilience,
      resilience: paired.patience,
      v22: paired.v22,
    };
    const traced = evidence.fills.map((t) => ({ ...t, arm: 'tempo' }));
    const openings = {
      arrival: openingTempo(prior, traced),
      tempo: openingTempo(
        previous.map((t) => ({ ...t, arm: 'resilience' })),
        traced
      ),
    };
    const scorecard = {
      arrival: tempoScorecard(comparison.arrival, openings.arrival),
      tempo: tempoScorecard(comparison.tempo, openings.tempo),
    };
    return {
      grants,
      inventoryCsv,
      json: {
        summary: { files, latency: current.summary },
        comparison,
        openings,
        scorecard,
        validation: latencyValidation(grants),
        ...evidence,
      },
    };
  });
  assert.deepEqual(latencySources(), files);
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
  latencyStudy(process.argv[2]);
}
