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
import type { TempoEvent, TempoReceipt } from './smart-tempo-rule';
import type { InventoryRow } from './smart-recovery-checks';
import { stressLifecycle } from './smart-recovery-lifecycle';
import { openingTransitions } from './smart-opening-switch';
import { stressClocks } from './smart-continuation-clocks';
import { arrivalSources } from './smart-arrival-ledger';
import { tempoComparison, openingTempo } from './smart-tempo-comparison';
import { tempoValidation } from './smart-tempo-validation';
import { slippageAudit } from './smart-anchor-slippage';

const root = 'src/features/bot-trading';
const archive = 'docs/reports/smart-arrival/';
const required = [
  'docs/reports/smart-tempo/protocol.md',
  'scripts/bots/smart-tempo-sensitivity.ts',
  'scripts/bots/smart-tempo-speed.ts',
  'scripts/bots/smart-tempo-scorecard.ts',
  'scripts/bots/smart-arrival-scorecard.ts',
  'scripts/bots/smart-tempo-renewals.ts',
  'scripts/bots/smart-patience-sensitivity.ts',
  archive + 'sensitivity.json',
  ...['grants.csv', 'fills.json', 'protocol.sha256', 'summary.json'].map((f) => archive + f),
  ...['rule.ts', 'ledger.patch', 'ledger.ts', 'comparison.ts', 'validation.patch', 'validation.ts'].map(
    (f) => 'scripts/bots/smart-tempo-' + f
  ),
];

/** Require every frozen input, including the previous ledger and the original Smart engine. */
export function tempoSources() {
  const files = arrivalSources();
  const manifest = readFileSync('docs/reports/smart-tempo/protocol.sha256', 'utf8').trimEnd().split('\n');
  assert.deepEqual(manifest.map((row) => row.slice(66)).sort(), [...required].sort());
  for (const line of manifest) {
    const path = line.slice(66);
    const digest = createHash('sha256').update(readFileSync(path)).digest('hex');
    assert.equal(line, digest + '  ' + path, 'Changed tempo input ' + path);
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
  fills: QuantReplay['fills'];
  failed: NonNullable<QuantReplay['failedFills']>;
  heldDai: string;
};
export type TempoReplay = (
  ...args: [
    market: Parameters<OpportunityReplay>[0],
    strategy: Parameters<OpportunityReplay>[1],
    from: number,
    to: number,
    costs: Parameters<OpportunityReplay>[4],
    prefix: Parameters<OpportunityReplay>[5],
    options: Parameters<OpportunityReplay>[6] & {
      tempoReceipts?: readonly TempoReceipt[];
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
export function withTempoLedger<T>(work: (run: TempoReplay, score: Study) => T) {
  const files = tempoSources();
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smart-tempo-')));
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
    const policy: TempoReplay = (market, strategy, from, to, costs, prefix, options) => {
      const flags = { ...options, patience: true };
      return run(market, strategy, from, to, costs, prefix, flags);
    };
    const value = work(policy, score);
    assert.deepEqual(tempoSources(), files);
    return value;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Keep the execution and receipt diagnostics separate from the primary comparisons. */
function replayEvidence(study: ReturnType<Study>, run: OpportunityReplay) {
  const arm = 'tempo';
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
export function tempoStudy(dir: string) {
  mkdirSync(dir);
  const files = tempoSources();
  const data = withTempoLedger((run, score) => {
    const current = score(run);
    const grants = current.csv.replaceAll(',opportunity,', ',tempo,');
    verifyOpportunityControls(grants);
    const inventory = current.durations.map((r) => (r.arm === 'opportunity' ? { ...r, arm: 'tempo' } : r));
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
    const prior: Trace[] = JSON.parse(readFileSync(archive + 'fills.json', 'utf8'));
    const older: Trace[] = JSON.parse(readFileSync('docs/reports/smart-resilience/fills.json', 'utf8'));
    return {
      grants,
      inventoryCsv,
      json: {
        summary: { files, tempo: current.summary },
        comparison: tempoComparison(grants),
        validation: tempoValidation(grants),
        openings: {
          arrival: openingTempo(prior, evidence.fills),
          resilience: openingTempo(older, evidence.fills),
        },
        ...evidence,
      },
    };
  });
  assert.deepEqual(tempoSources(), files);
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
  tempoStudy(process.argv[2]);
}
