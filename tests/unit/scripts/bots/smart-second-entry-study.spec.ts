// @vitest-environment node
/** Exercise the schedule design separately from the private replay process. */
import { AssertionError } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { createCalibrationSnapshot } from '../../../../scripts/bots/smart-calibrate-snapshot';
import { immediateCases } from '../../../../scripts/bots/smart-requote-immediate';
import { entryCases, entryParts, runSecondEntry } from '../../../../scripts/bots/smart-second-entry-study';

// Only the integration subprocess should load market inputs and archived ledgers.
vi.mock('../../../../scripts/bots/smart-cohort-ledger', () => ({}));
vi.mock('../../../../scripts/bots/smart-cohort-panels', () => ({}));
vi.mock('../../../../scripts/bots/smart-execution', () => ({}));
vi.mock('../../../../scripts/bots/smart-regime-odds-study', () => ({}));
vi.mock('../../../../scripts/bots/smart-requote-study', () => ({}));
vi.mock('../../../../scripts/bots/smart-sizing-validation', () => ({}));
vi.mock('../../../../scripts/bots/smart-validation-replay', () => ({}));

it('preserves the 48 primary references and adds four timing checks at each designated base', () => {
  const cases = entryCases();
  const references = immediateCases();
  expect(references).toHaveLength(48);
  expect(cases).toHaveLength(64);
  expect(cases.filter((c) => c.kind === 'primary')).toEqual(
    references.map((design, base) => ({ base, kind: 'primary', design }))
  );
  for (const [base, design] of references.entries()) {
    const { schedule } = design;
    const extra = cases.filter((c) => c.base === base && c.kind !== 'primary');
    const stress = schedule.depth === 50 && schedule.haircut === 50 && schedule.seed === 17;
    expect(extra.map((c) => c.kind)).toEqual(stress ? ['normal', 'slow', 'hour', 'rolling'] : []);
    for (const { kind, design: variant } of extra) {
      expect(variant).toEqual({
        ...design,
        schedule: {
          ...schedule,
          primary: false,
          name: kind + '-' + schedule.name,
          calendar: kind === 'rolling' ? 'daily' : 'primary',
          profile: kind === 'rolling' ? 'mixed' : kind,
        },
      });
    }
  }
});

it('assigns every case once and puts the longest rolling calendars in separate parts first', () => {
  const cases = entryCases();
  for (const count of [1, 4, 7, 64]) {
    const parts = entryParts(count);
    expect(parts).toHaveLength(count);
    expect(parts.every((p) => p.length > 0)).toBe(true);
    expect(parts.flat().sort((a, b) => a - b)).toEqual(cases.map((_, i) => i));
    expect(entryParts(count)).toEqual(parts);
    if (count >= 4) {
      const first = parts.slice(0, 4).map(([i]) => cases[i]);
      expect(first.every((c) => c.kind === 'rolling')).toBe(true);
      expect(first.map((c) => c.design.schedule.users)).toEqual([10, 10, 5, 5]);
    }
  }
});

it('rejects invalid partition counts and indices before reading references or writing output', () => {
  for (const count of [-1, 0, 1.5, 65]) expect(() => entryParts(count)).toThrow(AssertionError);
  for (const part of [-1, 0.5, 64, NaN]) expect(() => runSecondEntry('unused', part, 64)).toThrow(AssertionError);
});

it('reproduces a complete five-wallet primary case in a private calibration snapshot', () => {
  const cwd = createCalibrationSnapshot();
  try {
    execFileSync(
      process.execPath,
      ['--import', 'tsx', 'tests/unit/scripts/bots/fixtures/smart-second-entry-replay.ts'],
      {
        cwd,
      }
    );
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 240000);
