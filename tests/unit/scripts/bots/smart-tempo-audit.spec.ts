// @vitest-environment node
/** Check logged timing assumptions independently and reconcile the completed arrival and tempo studies. */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { auditTempoTerms } from '../../../../scripts/bots/smart-tempo-audit';

const offer = {
  input: '101',
  fee: '1',
  minimum: '100',
  target: '96',
  floor: '95',
  surprise: '6',
  credit: '4',
  samples: 0,
  estimateMs: 1_800_000,
  admitted: true,
};

it('checks the timing decision at equality and one millisecond beyond it', () => {
  expect(auditTempoTerms(offer)).toMatchObject({ dependsOnCredit: true, estimateMs: 1_800_000, credit: '4' });
  const later = { ...offer, samples: 1, estimateMs: 1_800_001 };
  expect(() => auditTempoTerms(later)).toThrow(/admission/);
  expect(auditTempoTerms({ ...later, admitted: false }).dependsOnCredit).toBe(false);
  expect(() => auditTempoTerms({ ...later, samples: 0 })).toThrow(/prior delay/);
});

it('enforces both the integer quote surplus and the surprise cap', () => {
  expect(() => auditTempoTerms({ ...offer, credit: '5' })).toThrow(/Excess/);
  expect(() => auditTempoTerms({ ...offer, credit: '3' })).toThrow(/Understated/);
  expect(() => auditTempoTerms({ ...offer, surprise: '2' })).toThrow(/Excess/);
  expect(auditTempoTerms({ ...offer, surprise: '2', credit: '2' }).dependsOnCredit).toBe(false);
  expect(() => auditTempoTerms({ ...offer, target: undefined })).toThrow();
});

it('requires the price floor even on a declined quote and grants no credit below target', () => {
  const weak = { ...offer, minimum: '95', credit: '0', admitted: false };
  expect(auditTempoTerms(weak)).toMatchObject({ belowPriorFloor: false, floor: '95', credit: '0' });
  expect(() => auditTempoTerms({ ...weak, minimum: '94' })).toThrow(/floor/);
  expect(() => auditTempoTerms({ ...weak, credit: '1' })).toThrow(/Excess/);
});

it('matches all approved hourly opening traces and the committed hindsight diagnostic', () => {
  const result = execFileSync(process.execPath, ['--import', 'tsx', 'scripts/bots/smart-tempo-audit.ts'], {
    encoding: 'utf8',
  });
  expect(result).toBe(readFileSync('docs/reports/smart-tempo/audit.json', 'utf8'));
}, 30000);
