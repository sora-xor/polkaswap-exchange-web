/**
 * Keep the full Survival gate. Extend only the separate Screen diagnostic for Passage.
 * node --import tsx scripts/bots/smart-passage-verdict.ts STUDY > STUDY/verdict.json
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { toCodec } from '@/features/bot-trading/amounts';
import type { attributePassage } from './smart-passage-attribution';
import { survivalVerdict } from './smart-survival-verdict';

type Audit = ReturnType<typeof attributePassage>[number];
type Summary = Audit['summary']['passage'];

/** Paid failures are already in network fees. Pool fees are already in executed outputs.
 * Compare the separate fee burden without debiting either component from cash again.
 */
function costs({ holdingHours, networkFeesXor, poolFeesXor, feesXor }: Summary) {
  const units = (amount: string) => {
    assert.match(amount, /^(?:0|[1-9]\d*)(?:\.\d{1,18})?$/, 'Invalid XOR fee');
    return BigInt(toCodec(amount, 18));
  };
  const total = units(feesXor);
  assert.equal(units(networkFeesXor) + units(poolFeesXor), total, 'Inconsistent network and pool fees');
  return { total, metrics: { holdingHours, networkFeesXor, poolFeesXor, feesXor } };
}

/** Read only Passage scorecards. Match all six attribution rows by clock and calendar.
 * A fee or holding increase at one delayed depth cannot be offset by a gain at another.
 */
export function passageVerdict(root: string, read: (file: string, encoding: 'utf8') => string = readFileSync) {
  const audit: Audit[] = JSON.parse(read(join(root, 'attribution.json'), 'utf8'));
  const mapped = audit.map(({ scenario, daily, scheduled, accepted, summary }) => {
    const { passage, screen, recheck } = summary;
    assert(passage && screen && recheck, 'Expected Passage, Screen and Recheck attribution');
    costs(recheck);
    return { scenario, daily, scheduled, accepted, summary: { survival: passage, screen, recheck } };
  });
  const full = survivalVerdict(root, (path) => {
    if (path === join(root, 'attribution.json')) return JSON.stringify(mapped);
    if (path === join(root, 'survival/scorecard.json')) return read(join(root, 'passage/scorecard.json'), 'utf8');
    assert.equal(path, join(root, 'survival/comparison.json'), 'Unexpected verdict input');
    return read(join(root, 'passage/comparison.json'), 'utf8');
  });
  const rows = full.riskOnly.rows.map((row) => {
    const cohort = audit.find((r) => r.scenario === row.scenario && r.daily === row.daily);
    assert(cohort, 'Missing fee cohort');
    const prior = costs(cohort.summary.screen),
      current = costs(cohort.summary.passage);
    const baseline = { ...row.baseline, ...prior.metrics };
    const candidate = { ...row.candidate, ...current.metrics };
    const failed: (keyof typeof candidate)[] = [...row.failed];
    if (row.scenario !== 'direct') {
      if (candidate.holdingHours > baseline.holdingHours) failed.push('holdingHours');
      if (current.total > prior.total) failed.push('feesXor');
    }
    return { ...row, baseline, candidate, failed, passed: !failed.length };
  });
  const riskOnly = { ...full.riskOnly, rows, passed: full.riskOnly.passed && rows.every((r) => r.passed) };
  return { ...full, candidate: 'passage', riskOnly };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored study directory');
  process.stdout.write(JSON.stringify(passageVerdict(process.argv[2]), null, 2) + '\n');
}
