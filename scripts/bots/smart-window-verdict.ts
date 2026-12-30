/**
 * Retain both Passage verdicts and separately test activity against Screen.
 * node --import tsx scripts/bots/smart-window-verdict.ts STUDY > STUDY/verdict.json
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { passageVerdict } from './smart-passage-verdict';
import type { attributeWindow } from './smart-window-attribution';

type Audit = ReturnType<typeof attributeWindow>[number];
type Risk = ReturnType<typeof passageVerdict>['riskOnly'];
const delayedChecks: (keyof Risk['rows'][number]['candidate'])[] = [
  'cashXor',
  'markedXor',
  'completedCycles',
  'failures',
  'idle',
  'feeOnly',
  'unsold',
  'losingCycles',
  'worstDrawdownBps',
];

/** Use the reconciled exact cash and mark comparisons from Passage. Keep every immediate
 * check. Delayed activity also protects first purchases, without imposing the separate
 * risk diagnostic's requirements for fees, sale failures or holding time.
 */
function activityDiagnostic(risk: Risk, audit: Audit[]) {
  const rows = risk.rows.map((row) => {
    const { scenario, daily } = row;
    const cohort = audit.find((r) => r.scenario === scenario && r.daily === daily);
    assert(cohort, 'Missing activity cohort');
    const baseline = { ...row.baseline, failedFirst: cohort.summary.screen.failedFirst };
    const candidate = { ...row.candidate, failedFirst: cohort.summary.window.failedFirst };
    const delayed = scenario !== 'direct';
    const failed: (keyof typeof candidate)[] = row.failed.filter((key) => !delayed || delayedChecks.includes(key));
    if (delayed && candidate.failedFirst > baseline.failedFirst) failed.push('failedFirst');
    const strictGain =
      delayed && row.cashGain && candidate.completedCycles > baseline.completedCycles && candidate.idle < baseline.idle;
    return { scenario, daily, baseline, candidate, strictGain, failed, passed: !failed.length };
  });
  const disjointActivityGain = rows.some((r) => !r.daily && r.strictGain);
  return {
    reference: 'screen',
    diagnosticOnly: true,
    disjointActivityGain,
    rows,
    passed: disjointActivityGain && rows.every((r) => r.passed),
  };
}

/** The previous Passage arm and both Window components remain separate. Only Window may
 * occupy the candidate slot in the frozen verifier. Neither diagnostic changes full.passed.
 */
export function windowVerdict(root: string, read: (file: string, encoding: 'utf8') => string = readFileSync) {
  const audit: Audit[] = JSON.parse(read(join(root, 'attribution.json'), 'utf8'));
  const mapped = audit.map(({ scenario, daily, scheduled, accepted, summary }) => {
    const { window: candidate, screen, recheck } = summary;
    assert(candidate && screen && recheck, 'Expected Window, Screen and Recheck attribution');
    return { scenario, daily, scheduled, accepted, summary: { passage: candidate, screen, recheck } };
  });
  const full = passageVerdict(root, (path) => {
    if (path === join(root, 'attribution.json')) return JSON.stringify(mapped);
    if (path === join(root, 'passage/scorecard.json')) return read(join(root, 'window/scorecard.json'), 'utf8');
    assert.equal(path, join(root, 'passage/comparison.json'), 'Unexpected verdict input');
    return read(join(root, 'window/comparison.json'), 'utf8');
  });
  return { ...full, candidate: 'window', activityOnly: activityDiagnostic(full.riskOnly, audit) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored study directory');
  process.stdout.write(JSON.stringify(windowVerdict(process.argv[2]), null, 2) + '\n');
}
