/**
 * Evaluate Qualified against the frozen sizing requirements. The separate Screen diagnostic
 * cannot promote a policy. Run after comparison and attribution on the development study.
 * node --import tsx scripts/bots/smart-qualified-verdict.ts STUDY > STUDY/verdict.json
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { toCodec } from '@/features/bot-trading/amounts';
import type { attributeQualified } from './smart-qualified-attribution';
import { sizingVerdict } from './smart-sizing-verdict';

type Audit = ReturnType<typeof attributeQualified>[number];
type Summary = Audit['summary']['qualified'];

/** Compare signed aggregates in exact XOR base units. Means can hide a one-unit gain. */
function units(s: string) {
  assert.match(s, /^-?(?:0|[1-9]\d*)(?:\.\d{1,18})?$/, 'Invalid XOR total');
  return s.startsWith('-') ? -BigInt(toCodec(s.slice(1), 18)) : BigInt(toCodec(s, 18));
}

/** Retain the two matched accounts' totals so each diagnostic failure can be traced to both values. */
function metrics(outcome: Summary) {
  return {
    cashXor: outcome.cashXor,
    markedXor: outcome.markedXor,
    completedCycles: outcome.completedCycles,
    fills: outcome.fills,
    idle: outcome.idle,
    losingCycles: outcome.losingCycles,
    failures: outcome.failures,
    feeOnly: outcome.feeOnly,
    unsold: outcome.unsold,
    postFailureHours: outcome.postFailureHours,
    worstDrawdownBps: outcome.worstDrawdownBps,
  };
}

/** Check each calendar separately. Neither an overlapping daily gain nor an immediate gain
 * establishes the required strict improvement on a delayed disjoint calendar.
 */
function screenDiagnostic(audit: Audit[]) {
  const rows = audit.map(({ scenario, daily, summary }) => {
    const baseline = metrics(summary.screen),
      candidate = metrics(summary.qualified);
    const cash = units(candidate.cashXor) - units(baseline.cashXor);
    const failed: (keyof typeof candidate)[] = [];
    if (cash < 0n) failed.push('cashXor');
    if (candidate.completedCycles < baseline.completedCycles) failed.push('completedCycles');
    for (const key of ['idle', 'losingCycles', 'worstDrawdownBps'] as const)
      if (candidate[key] > baseline[key]) failed.push(key);
    if (scenario === 'direct') {
      if (candidate.fills < baseline.fills) failed.push('fills');
    } else {
      if (units(candidate.markedXor) < units(baseline.markedXor)) failed.push('markedXor');
      for (const key of ['failures', 'feeOnly', 'unsold', 'postFailureHours'] as const)
        if (candidate[key] > baseline[key]) failed.push(key);
    }
    return { scenario, daily, baseline, candidate, cashGain: cash > 0n, failed, passed: !failed.length };
  });
  const disjointCashGain = rows.some((r) => r.scenario !== 'direct' && !r.daily && r.cashGain);
  return {
    reference: 'screen',
    diagnosticOnly: true,
    disjointCashGain,
    rows,
    passed: disjointCashGain && rows.every((r) => r.passed),
  };
}

/** Map only Qualified into the candidate slot. The earlier Sized arm also exists in the audit
 * and cannot be used as a fallback. The frozen verifier reconciles both scorecards and totals
 * with the selected summaries before the diagnostic reads them.
 */
export function qualifiedVerdict(root: string, read: (file: string, encoding: 'utf8') => string = readFileSync) {
  const audit: Audit[] = JSON.parse(read(join(root, 'attribution.json'), 'utf8'));
  const mapped = audit.map(({ scenario, daily, scheduled, accepted, summary }) => {
    assert.equal(scheduled, daily ? 177 : 14, 'Unexpected development schedule');
    const { qualified, screen, recheck } = summary;
    assert(qualified && screen && recheck, 'Expected Qualified, Screen and Recheck attribution');
    return { scenario, daily, scheduled, accepted, summary: { sized: qualified, screen, recheck } };
  });
  const full = sizingVerdict(root, (path) => {
    if (path === join(root, 'attribution.json')) return JSON.stringify(mapped);
    if (path === join(root, 'sized/scorecard.json')) return read(join(root, 'qualified/scorecard.json'), 'utf8');
    assert.equal(path, join(root, 'sized/comparison.json'), 'Unexpected verdict input');
    return read(join(root, 'qualified/comparison.json'), 'utf8');
  });
  return { ...full, candidate: 'qualified', riskOnly: screenDiagnostic(audit) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored study directory');
  process.stdout.write(JSON.stringify(qualifiedVerdict(process.argv[2]), null, 2) + '\n');
}
