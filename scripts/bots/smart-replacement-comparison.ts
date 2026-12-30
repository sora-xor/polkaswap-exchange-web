/** Compare three completed development replays. No scoring occurs until every mode has all 3,064 controls. */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { verifyOpportunityControls } from './smart-opportunity-ledger';
import { replacementSources } from './smart-replacement-ledger';
import { MODES, replacementValidation, type ReplacementMode } from './smart-replacement-validation';
import { sizingComparison } from './smart-sizing-comparison';

type Evidence = Parameters<typeof sizingComparison>[1];
type Archive = Parameters<typeof sizingComparison>[2];

/** Check labels before mapping the treatment to the previous paired scorer. Never mutate the full family inputs. */
export function replacementComparison(mode: ReplacementMode, { grants, traces }: Evidence, archive: Archive) {
  assert(MODES.includes(mode));
  const rows = grants.trimEnd().split('\n');
  for (let i = 2; i < rows.length; i += 2) {
    const fields = rows[i].split(',');
    assert.equal(fields[4], mode, 'Unexpected policy');
    fields[4] = 'sized';
    rows[i] = fields.join();
  }
  const mapped = traces.map((trace) => {
    assert.equal(trace.arm, mode, 'Unexpected trace arm');
    return { ...trace, arm: 'sized' };
  });
  return sizingComparison('sized', { grants: rows.join('\n') + '\n', traces: mapped }, archive);
}

/** Verify all runs against one manifest, then calculate the full family once and write each scorecard beside its run. */
export function compareReplays(dir: string) {
  const files = replacementSources();
  const read = (base: string, name: string) => readFileSync(join(base, name), 'utf8');
  const evidence = (base: string): Evidence => ({
    grants: read(base, 'grants.csv'),
    traces: JSON.parse(read(base, 'fills.json')),
  });
  const archive: Archive = {
    wait: evidence('docs/reports/smart-wait'),
    screen: evidence('docs/reports/smart-unwind/screen'),
    recheck: evidence('docs/reports/smart-recheck/recheck'),
  };
  const current = MODES.map((mode) => {
    const base = join(dir, mode);
    const summary = JSON.parse(read(base, 'summary.json'));
    assert.deepEqual(summary.files, files, 'Replays must share the same frozen inputs');
    assert(summary[mode], 'Incorrect replay directory');
    const data = evidence(base);
    verifyOpportunityControls(data.grants);
    return { mode, data };
  });
  const grants = Object.fromEntries(current.map(({ mode, data }) => [mode, data.grants])) as Record<
    ReplacementMode,
    string
  >;
  const validation = replacementValidation(grants);
  const reports = current.map(({ mode, data }) => ({ mode, report: replacementComparison(mode, data, archive) }));
  assert.deepEqual(replacementSources(), files);
  const write = (path: string, data: unknown) =>
    writeFileSync(path, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
  for (const { mode, report } of reports) {
    for (const [name, data] of Object.entries(report)) write(join(dir, mode, name + '.json'), data);
  }
  write(join(dir, 'validation.json'), validation);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(
    process.argv.length === 3 && process.argv[2],
    'Expected directory with replacementScreen, replacementRisk and replacement replays'
  );
  compareReplays(process.argv[2]);
}
