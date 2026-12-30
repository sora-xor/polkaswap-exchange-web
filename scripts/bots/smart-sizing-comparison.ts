/** Compare three completed development replays. No scoring occurs until every mode has all 3,064 controls. */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { verifyOpportunityControls } from './smart-opportunity-ledger';
import { sizingSources } from './smart-sizing-ledger';
import { MODES, sizingValidation, type SizingMode } from './smart-sizing-validation';
import { openingTempo, tempoComparison } from './smart-tempo-comparison';
import { tempoScorecard } from './smart-tempo-scorecard';

const roots = { wait: 'wait', screen: 'unwind/screen', recheck: 'recheck/recheck' } as const;
const references = Object.keys(roots) as (keyof typeof roots)[];
type Reference = (typeof references)[number];
type Trace = Parameters<typeof openingTempo>[0][number];
type Evidence = { grants: string; traces: readonly Trace[] };

/** Relabel only the treatment field for the frozen paired scorer. Never relabel a missing or different arm. */
function mapped({ grants, traces }: Evidence, expected: Reference | SizingMode, slot: string) {
  verifyOpportunityControls(grants);
  const rows = grants.trimEnd().split('\n');
  assert.equal(rows.length, 6129);
  for (let i = 2; i < rows.length; i += 2) {
    const fields = rows[i].split(',');
    assert.equal(fields[4], expected, 'Unexpected policy');
    fields[4] = slot;
    rows[i] = fields.join();
  }
  assert(traces.length > 0 && traces.every((t) => t.arm === expected), 'Unexpected trace arm');
  return rows.join('\n') + '\n';
}

/** Pair a single arm with Wait and Screen (bootstrap) and Recheck (supplementary). Include v22. */
export function sizingComparison(mode: SizingMode, current: Evidence, archive: Record<Reference, Evidence>) {
  assert(MODES.includes(mode));
  const paired = tempoComparison(mapped(current, mode, 'tempo'), {
    arrival: mapped(archive.wait, 'wait', 'arrival'),
    resilience: mapped(archive.screen, 'screen', 'resilience'),
    patience: mapped(archive.recheck, 'recheck', 'patience'),
  });
  const comparison = { wait: paired.arrival, screen: paired.resilience, recheck: paired.patience, v22: paired.v22 };
  const proposed = current.traces.map((t) => ({ ...t, arm: 'tempo' }));
  const first = (arm: Reference) =>
    openingTempo(
      archive[arm].traces.map((t) => ({ ...t, arm: arm === 'wait' ? 'arrival' : 'resilience' })),
      proposed
    );
  const openings = { wait: first('wait'), screen: first('screen'), recheck: first('recheck') };
  const scorecard = Object.fromEntries(references.map((arm) => [arm, tempoScorecard(comparison[arm], openings[arm])]));
  return { comparison, openings, scorecard };
}

/** Verify all runs against one manifest, then calculate the full family once and write each scorecard beside its run. */
export function compareReplays(dir: string) {
  const files = sizingSources();
  const read = (base: string, name: string) => readFileSync(join(base, name), 'utf8');
  const evidence = (base: string): Evidence => ({
    grants: read(base, 'grants.csv'),
    traces: JSON.parse(read(base, 'fills.json')),
  });
  const archive = Object.fromEntries(
    references.map((arm) => [arm, evidence('docs/reports/smart-' + roots[arm])])
  ) as Record<Reference, Evidence>;
  const current = MODES.map((mode) => {
    const base = join(dir, mode);
    const summary = JSON.parse(read(base, 'summary.json'));
    assert.deepEqual(summary.files, files, 'Replays must share the same frozen inputs');
    assert(summary[mode], 'Incorrect replay directory');
    const data = evidence(base);
    verifyOpportunityControls(data.grants);
    return { mode, data };
  });
  const grants = Object.fromEntries(current.map(({ mode, data }) => [mode, data.grants])) as Record<SizingMode, string>;
  const validation = sizingValidation(grants);
  const reports = current.map(({ mode, data }) => ({ mode, report: sizingComparison(mode, data, archive) }));
  assert.deepEqual(sizingSources(), files);
  const write = (path: string, data: unknown) =>
    writeFileSync(path, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
  for (const { mode, report } of reports) {
    for (const [name, data] of Object.entries(report)) write(join(dir, mode, name + '.json'), data);
  }
  write(join(dir, 'validation.json'), validation);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected directory with depthCap, reliable and sized replays');
  compareReplays(process.argv[2]);
}
