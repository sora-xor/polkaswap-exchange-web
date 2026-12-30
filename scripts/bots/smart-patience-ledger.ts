/** Replay one frozen Smart policy and an independently checked liquidity-only benchmark in a private directory. */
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
import type { PatienceEvent } from './smart-patience-rule';
import type { InventoryRow } from './smart-recovery-checks';
import { stressLifecycle } from './smart-recovery-lifecycle';
import { openingTransitions } from './smart-opening-switch';
import { stressClocks } from './smart-continuation-clocks';
import { timingSources } from './smart-timing-ledger';
import { patienceComparison } from './smart-patience-comparison';
import { patienceValidation } from './smart-patience-validation';
import { slippageAudit } from './smart-anchor-slippage';

const root = 'src/features/bot-trading';
const archive = 'docs/reports/smart-timing/';
const required = [
  'docs/reports/smart-patience/protocol.md',
  ...['grants.csv', 'components/nativeNow.csv', 'components/anchorNow.csv', 'components.sha256', 'evidence.sha256'].map(
    (f) => archive + f
  ),
  'scripts/bots/smart-timing-switches.ts',
  'scripts/bots/smart-timing-family.patch',
  ...['rule.ts', 'ledger.patch', 'ledger.ts', 'comparison.ts', 'validation.patch', 'validation.ts'].map(
    (f) => 'scripts/bots/smart-patience-' + f
  ),
];

/** Require every frozen input, including the previous ledger and the original Smart engine. */
export function patienceSources() {
  const files = timingSources();
  const manifest = readFileSync('docs/reports/smart-patience/protocol.sha256', 'utf8').trimEnd().split('\n');
  assert.deepEqual(manifest.map((row) => row.slice(66)).sort(), [...required].sort());
  for (const line of manifest) {
    const path = line.slice(66);
    const digest = createHash('sha256').update(readFileSync(path)).digest('hex');
    assert.equal(line, digest + '  ' + path, 'Changed patience input ' + path);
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
  decisions: PatienceEvent[];
  fills: QuantReplay['fills'];
  failed: NonNullable<QuantReplay['failedFills']>;
  heldDai: string;
};
type Study = (run: OpportunityReplay) => {
  csv: string;
  traces: Trace[];
  durations: InventoryRow[];
  summary: Record<string, unknown>;
};
/** Overlay the new decisions on the previous ledger in a private directory, preserving the prior studies. */
export function withPatienceLedger<T>(work: (run: OpportunityReplay, native: OpportunityReplay, score: Study) => T) {
  const files = patienceSources();
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smart-patience-')));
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
    const policy =
      (patience: boolean): OpportunityReplay =>
      (market, strategy, from, to, costs, prefix, options) => {
        const flags = { ...options, patience };
        return run(market, strategy, from, to, costs, prefix, flags);
      };
    const value = work(policy(true), policy(false), score);
    assert.deepEqual(patienceSources(), files);
    return value;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Retain all v22 controls and reproduce the 629 paired comparisons from the previous cap-only experiment. */
export function verifyPatienceControls(csv: string, native: string) {
  verifyOpportunityControls(csv);
  verifyOpportunityControls(native);
  const extract = native
    .trimEnd()
    .split('\n')
    .filter((line, i) => {
      const [, , phase, scenario] = line.split(',');
      return (
        !i ||
        ['direct', 'delay', 'delayHalf'].includes(scenario) ||
        (phase === '0' && ['half', 'quarter', 'fees', 'thin', 'failure', 'delayHeadroom', 'mixed'].includes(scenario))
      );
    });
  assert.equal(extract.length, 1259);
  assert.equal(extract.join('\n') + '\n', readFileSync(archive + 'components/nativeNow.csv', 'utf8'));
}

/** Include traces and execution stresses for both policies, separately from the joint statistical comparisons. */
function replayEvidence(study: ReturnType<Study>, run: OpportunityReplay, arm: 'nativeNow' | 'patience') {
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
  const slippage = slippageAudit(fills.filter((t) => !t.phase).map((t) => ({ ...t, arm: 'anchor' })));
  return { fills, clocks, transitions, lifecycle, slippage };
}

/** Run all panels, keep refusals and preserve post-failure inventory time for the full calendar. */
export function patienceStudy(dir: string) {
  mkdirSync(dir);
  const files = patienceSources();
  const data = withPatienceLedger((run, native, score) => {
    const base = score(native);
    const current = score(run);
    const grants = current.csv.replaceAll(',opportunity,', ',patience,');
    const prior = base.csv.replaceAll(',opportunity,', ',nativeNow,');
    verifyPatienceControls(grants, prior);
    const controls = (data: ReturnType<Study>) => data.durations.filter((r) => r.arm === 'control');
    assert.deepEqual(controls(base), controls(current));
    const entries = (data: ReturnType<Study>, arm: string) =>
      data.durations.filter((r) => r.arm === 'opportunity').map((r) => ({ ...r, arm }));
    const inventory = [...controls(current), ...entries(base, 'nativeNow'), ...entries(current, 'patience')];
    const columns = Object.keys(inventory[0].metrics);
    const inventoryCsv =
      [
        ['startUtc', 'phase', 'scenario', 'arm', ...columns].join(),
        ...inventory.map((r) => {
          assert.deepEqual(Object.keys(r.metrics), columns);
          return [r.startUtc, r.phase, r.scenario, r.arm, ...Object.values(r.metrics)].join();
        }),
      ].join('\n') + '\n';
    const evidence = {
      nativeNow: replayEvidence(base, native, 'nativeNow'),
      patience: replayEvidence(current, run, 'patience'),
    };
    return {
      grants,
      prior,
      inventoryCsv,
      json: {
        summary: { files, nativeNow: base.summary, patience: current.summary },
        comparison: patienceComparison(grants),
        validation: patienceValidation(grants),
        ...Object.fromEntries(
          Object.keys(evidence.patience).map((k) => [
            k,
            Object.fromEntries(Object.entries(evidence).map(([name, item]) => [name, item[k as keyof typeof item]])),
          ])
        ),
      },
    };
  });
  assert.deepEqual(patienceSources(), files);
  for (const [path, content] of Object.entries({
    'grants.csv': data.grants,
    'nativeNow.csv': data.prior,
    'inventory.csv': data.inventoryCsv,
  }))
    writeFileSync(join(dir, path), content, { flag: 'wx' });
  for (const [key, value] of Object.entries(data.json))
    writeFileSync(join(dir, key + '.json'), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected a new study directory');
  patienceStudy(process.argv[2]);
}
