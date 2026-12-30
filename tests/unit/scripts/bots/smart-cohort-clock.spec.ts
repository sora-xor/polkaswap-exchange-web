// @vitest-environment node
/** Absolute synthetic UTC hours only. */
import { expect, it } from 'vitest';
import { type Arm, cohortRegime, cohortTime, type Profile } from '../../../../scripts/bots/smart-cohort-clock';

const hour = 3_600_000;
const fixed = [
  ['prompt', 0],
  ['hour', 60],
  ['q15', 15],
  ['q30', 30],
  ['q45', 45],
] as const;

it('pairs the priority and inclusion clock, changing only the signing offset', () => {
  for (const [profile, minutes] of fixed) {
    const sync = cohortTime(profile, 'sync', 0, 0, hour);
    expect(sync).toEqual({ offsetMs: 0, delayMs: minutes * 60_000, priority: 2934369408 });
    expect(cohortTime(profile, 'spread', 0, 0, hour)).toEqual({ ...sync, offsetMs: 782000 });
  }
  expect(cohortTime('normal', 'spread', 65535, 9, 100 * hour)).toEqual({
    offsetMs: 287000,
    delayMs: 90000,
    priority: 131895732,
  });
});

it('shares each six-hour regime while drawing the delay separately for each wallet and hour', () => {
  const schedules = {
    normal: [12, 30, 60, 90],
    slow: [180, 300, 600, 900],
    stress: [900, 1800, 2700, 3600],
  };
  for (const [start, regime] of [
    [6, 'normal'],
    [12, 'stress'],
    [18, 'slow'],
  ] as const) {
    const choices = new Set<number>();
    for (let i = start; i < start + 6; i++) {
      const close = i * hour;
      expect(cohortRegime(0, close)).toBe(regime);
      for (let wallet = 0; wallet < 10; wallet++) {
        const spread = cohortTime('mixed', 'spread', 0, wallet, close);
        const sync = cohortTime('mixed', 'sync', 0, wallet, close);
        expect(sync).toEqual({ ...spread, offsetMs: 0 });
        expect(spread.offsetMs % 1000).toBe(0);
        expect(spread.offsetMs).toBeGreaterThanOrEqual(0);
        expect(spread.offsetMs).toBeLessThan(900000);
        expect(spread.priority >>> 0).toBe(spread.priority);
        choices.add(spread.delayMs / 1000);
        if (regime !== 'stress') expect(cohortTime(regime, 'spread', 0, wallet, close)).toEqual(spread);
      }
    }
    expect(choices).toEqual(new Set(schedules[regime]));
  }
});

it('reproduces the same clock when wallet iteration order, skipped quotes or unrelated seeds change', () => {
  const sample = (wallet: number) => cohortTime('slow', 'spread', 5, wallet, 15 * hour);
  const first = [0, 1, 2].map(sample);
  expect(new Set(first.map((r) => r.priority)).size).toBe(3);
  expect(cohortTime('slow', 'spread', 6, 0, 15 * hour)).not.toEqual(first[0]);
  expect(cohortTime('slow', 'spread', 5, 0, 16 * hour)).not.toEqual(first[0]);
  expect([2, 0].map(sample)).toEqual([first[2], first[0]]);
});

it('rejects invalid ranges, fractional values, unaligned times and unknown modes', () => {
  for (const bad of [-1, 0.5, 65536, NaN, Infinity]) {
    expect(() => cohortRegime(bad, hour)).toThrow(/seed/);
    expect(() => cohortTime('hour', 'sync', bad, 0, hour)).toThrow(/seed/);
  }
  for (const bad of [0, -hour, hour + 1, hour + 0.5, NaN, Infinity, hour * 1e10]) {
    expect(() => cohortRegime(0, bad)).toThrow(/hourly/);
    expect(() => cohortTime('mixed', 'sync', 0, 0, bad)).toThrow(/hourly/);
  }
  for (const bad of [-1, 0.5, 10, NaN, Infinity]) {
    expect(() => cohortTime('prompt', 'sync', 0, bad, hour)).toThrow(/wallet/);
  }
  expect(() => cohortTime('stress' as Profile, 'sync', 0, 0, hour)).toThrow(/profile/);
  expect(() => cohortTime('toString' as Profile, 'sync', 0, 0, hour)).toThrow(/profile/);
  expect(() => cohortTime('q15', 'other' as Arm, 0, 0, hour)).toThrow(/arm/);
});
