// @vitest-environment node
/** Tampering with the set of admissible quotes or their terms must invalidate the experiment. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { checkApproval, qualifiedAudit } from '../../../../scripts/bots/smart-qualified-audit';
const original = {
  action: 'opening',
  at: 7200000,
  input: '1500',
  minimum: '1400',
  fee: '100',
  admitted: true,
  timing: { action: 'confirmed', fast: false, from: 3600000 },
  unwind: { decision: 'retain' },
};
const reduced = {
  ...original,
  input: '1200',
  minimum: '1100',
  sizing: {
    mode: 'sized' as const,
    originalAdmitted: true,
    original: '1500',
    originalMinimum: '1400',
    originalDecision: 'retain',
    reason: 'resize',
    proposed: '1200',
  },
};
it('checks unsigned watches and original and reduced terms before accepting a change', () => {
  expect(checkApproval(original, reduced, 'qualified')).toBe(true);
  const declined = { ...original, admitted: false, unwind: { decision: 'veto' } };
  expect(checkApproval(declined, declined, 'qualified')).toBe(false);
  expect(() => checkApproval(declined, reduced, 'qualified')).toThrow(/outside approval/);
  expect(() => checkApproval(declined, { ...declined, input: '1200' }, 'qualified')).toThrow(/unsigned/);
  expect(() => checkApproval({ ...original, margin: {} }, reduced, 'qualified')).toThrow(/Protected/);
  for (const change of [
    { at: 7200001 },
    { fee: '99' },
    { input: '1199' },
    { minimum: '0' },
    { unwind: { decision: 'veto' } },
    { timing: { ...original.timing, from: 0 } },
    { sizing: { ...reduced.sizing, reason: 'release' } },
  ]) {
    expect(() => checkApproval(original, { ...reduced, ...change }, 'qualified')).toThrow();
  }
});
it('requires an exact fallback without hidden changes', () => {
  const kept = { ...original, sizing: { ...reduced.sizing, reason: 'preserve' } };
  expect(checkApproval(original, kept, 'qualified')).toBe(false);
  expect(() => checkApproval(original, { ...kept, minimum: '1399' }, 'qualified')).toThrow(/fallback/);
});
it('matches every signed and unsigned decision to Screen and reconstructs the historical sizing forecasts', () => {
  const dir = 'docs/reports/smart-qualified';
  const audit = qualifiedAudit(dir);
  for (const row of audit.admissions) {
    expect(row.differentHistory).toEqual([]);
    expect(row.matchedStarts).toBe(441);
    expect(row.checks.considered).toBeGreaterThan(0);
    expect(row.checks.veto).toBeGreaterThan(0);
  }
  expect(JSON.stringify(audit, null, 2) + '\n').toBe(readFileSync(dir + '/audit.json', 'utf8'));
}, 240000);
