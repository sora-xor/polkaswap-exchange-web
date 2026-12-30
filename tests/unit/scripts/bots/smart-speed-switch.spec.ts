/** Test the switch clock and reconcile all transition reports with the fixed calendar. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { stressClocks } from '../../../../scripts/bots/smart-continuation-clocks';
import type { executionMetrics } from '../../../../scripts/bots/smart-execution-metrics';
import { transitionClock } from '../../../../scripts/bots/smart-speed-switch';

const hour = 3_600_000;
const closes = Array.from({ length: 336 }, (_, i) => (25 + i) * hour);
const arms = ['speed', 'continuation'] as const;
type Arm = (typeof arms)[number];
type Metrics = ReturnType<typeof executionMetrics>;
type Transition = Record<Arm, Metrics> & {
  firstFast: number;
  fastExits: Record<Arm, number>;
  missed: Record<Arm, number>;
  afterSwitch: Record<Arm, number>;
  deferredAfterSwitch: Record<Arm, number>;
};

describe('Smart execution speedups', () => {
  it('switches at the requested close relative to the grant, including both constant clocks', () => {
    for (let firstFast = 0; firstFast <= closes.length; firstFast++) {
      const clock = transitionClock(closes, firstFast);
      assert.equal(clock.size, closes.length);
      for (const [i, close] of closes.entries())
        assert.equal(clock.get(close)?.inclusionMinutes, i < firstFast ? 60 : 0);
    }
  });

  it('rejects invalid switch indices, non-hourly clocks and incomplete sessions', () => {
    for (const i of [-1, 0.5, 337, NaN, Infinity]) expect(() => transitionClock(closes, i)).toThrow();
    const gap = closes.map((t, i) => (i >= 86 ? t + hour : t));
    for (const times of [closes.slice(1), gap, closes.map((t) => t + 1), closes.map((t) => t - closes[0])])
      expect(() => transitionClock(times, 168)).toThrow();
  });

  it('pairs every change point and reproduces the direct, delayed and midpoint comparisons', () => {
    const rows: Transition[] = JSON.parse(readFileSync('docs/reports/smart-speed/transitions.json', 'utf8'));
    expect(rows).toHaveLength(337);
    for (const [i, row] of rows.entries()) {
      assert.equal(row.firstFast, i);
      assert.deepEqual(row.speed.baseline, row.continuation.baseline);
      assert.equal(row.missed.speed, 0);
      assert.equal(row.deferredAfterSwitch.speed, 0);
      for (const arm of arms) {
        const { grants, accepted, refused } = row[arm].candidate;
        assert.deepEqual([grants, accepted, refused], [14, 10, 4]);
        const exits = row.fastExits[arm];
        const missed = row.missed[arm];
        assert(Number.isInteger(exits) && exits >= 0 && exits <= accepted);
        assert(Number.isInteger(missed) && missed >= 0 && missed <= exits);
        const later = row.afterSwitch[arm] - exits;
        const laterWaits = row.deferredAfterSwitch[arm] - missed;
        assert(Number.isInteger(later) && later >= 0);
        assert(Number.isInteger(laterWaits) && laterWaits >= 0 && laterWaits <= later);
        if (i === 0 || i === 336) assert.equal(row.afterSwitch[arm], 0);
      }
    }
    for (const arm of arms) {
      const folder = 'docs/reports/smart-' + arm + '/';
      const { scenarios } = JSON.parse(readFileSync(folder + 'summary.json', 'utf8'));
      const clocks: ReturnType<typeof stressClocks> = JSON.parse(readFileSync(folder + 'clocks.json', 'utf8'));
      const midpoint = clocks.find((c) => c.period === 168 && !c.invert);
      assert(midpoint);
      const { baseline, candidate, delta } = midpoint;
      assert.deepEqual(rows[168][arm], { baseline, candidate, delta });
      assert.deepEqual(rows[0][arm], scenarios.direct.primary);
      assert.deepEqual(rows[336][arm], scenarios.delay.primary);
      const totals = (['fastExits', 'missed', 'afterSwitch', 'deferredAfterSwitch'] as const).map((key) =>
        rows.reduce((sum, r) => sum + r[key][arm], 0)
      );
      expect(totals).toEqual(arm === 'speed' ? [11, 0, 360, 0] : [11, 1, 360, 53]);
    }
  });
});
