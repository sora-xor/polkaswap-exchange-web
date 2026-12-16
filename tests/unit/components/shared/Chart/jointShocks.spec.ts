import BigNumber from 'bignumber.js';
import { describe, expect, it } from 'vitest';

import { jointShocks } from '@/components/shared/Chart/jointShocks';
import type { ClosedSeries } from '@/components/shared/Chart/relationshipSources';
import { FPNumber } from '@/lib/substrate/math';

const hour = 3_600_000;
const start = Date.UTC(2026, 0, 1);

/** Build independent closed grids. Null levels leave real holes in their calendars. */
function series(levels: (string | null)[], first = start, step = hour): ClosedSeries {
  return {
    first,
    step,
    slots: levels.length,
    unit: { token: 'XOR' },
    samples: levels.flatMap((level, i) =>
      level === null ? [] : [{ timestamp: first + i * step, value: FPNumber.fromNatural(level) }]
    ),
  };
}

describe('jointShocks', () => {
  it('counts both directions, distinguishes agreement and computes phi from the full eligible contingency table', () => {
    const config = BigNumber.config();
    const x = series(['50', '50', '50', '50', '51', '51', '47', '47', '47', '63', '63', '63']);
    const y = series(['0', '0', '0', '0', '1', '5', '21', '21', '21', '21', '85', '85']);
    const row = jointShocks(x, y, 3, 2)[3];
    expect(row).toMatchObject({ lag: 0, tests: 8, xCount: 3, yCount: 4, both: 2, aligned: 1 });
    expect(row.pairs.filter((p) => p.eligible).map((p) => p.same)).toEqual([
      true,
      null,
      false,
      null,
      null,
      null,
      null,
      null,
    ]);
    expect(row.pairs[4].left.prior?.isZero()).toBe(true);
    expect(row.pairs[4].right.prior?.isZero()).toBe(true);
    // Two joint flags, one x-only, two y-only and three neither give lift 4/3 and phi 1/√15.
    expect(row.expected?.toString()).toBe('1.5');
    expect(row.lift?.value.toFixed(24)).toBe('1.333333333333333333333333');
    expect(row.phi?.value.toFixed(40)).toBe('0.2581988897471611256786176933188266407222');
    expect(BigNumber.config()).toEqual(config);
  });

  it.each([hour, 24 * hour])('detects a one-slot delay for step %d and reverses lag when the axes swap', (step) => {
    const x = series(['0', '0', '0', '0', '1', '1', '1', '17', '17'], start, step);
    const y = series(['0', '0', '0', '0', '0', '1', '1', '1', '17'], start, step);
    const rows = jointShocks(x, y, 3, 3);
    expect(rows.map((row) => row.lag)).toEqual([-3, -2, -1, 0, 1, 2, 3]);
    const delayed = rows[4];
    expect(delayed).toMatchObject({ tests: 4, xCount: 2, yCount: 2, both: 2, aligned: 2 });
    expect(delayed.pairs.every((p) => p.otherTime === p.timestamp + step)).toBe(true);
    expect(delayed.expected?.toString()).toBe('1');
    expect(delayed.lift?.toString()).toBe('2');
    expect(delayed.phi?.toString()).toBe('1');
    expect(delayed.pairs[4].left).toBe(rows[3].pairs[4].left);
    expect(delayed.pairs[4].right).toBe(rows[3].pairs[5].right);
    const reverse = jointShocks(y, x, 3, 3)[2];
    expect(reverse.lag).toBe(-1);
    expect(reverse.pairs.map((p) => p.timestamp)).toEqual(delayed.pairs.map((p) => p.otherTime));
    expect(reverse.phi?.toString()).toBe('1');
  });

  it('keeps every lag in the original common range and uses earlier independent history for the baselines', () => {
    const x = series(['0', '0', '0', '0', '2', '2', '2', '2', '2', '2']);
    const y = series(['0', '0', '0', '0', '3', '3', '3', '3', '3', '3'], start + 2 * hour);
    y.unit = { currency: '$', rate: 1 };
    const rows = jointShocks(x, y, 3, 4);
    const first = start + 2 * hour;
    const end = start + 10 * hour;
    for (const row of rows) {
      expect(row.first).toBe(first);
      expect(row.slots).toBe(8);
      expect(row.xUnit).toBe(x.unit);
      expect(row.yUnit).toBe(y.unit);
      expect(row.pairs).toHaveLength(8 - Math.abs(row.lag));
      for (const { timestamp, otherTime } of row.pairs) {
        expect(timestamp >= first && timestamp < end && otherTime >= first && otherTime < end).toBe(true);
      }
    }
    // x was already seeded two hours before its fourth reading within the overlap.
    const firstTest = rows[5].pairs[2];
    expect(firstTest).toMatchObject({
      timestamp: start + 4 * hour,
      otherTime: start + 6 * hour,
      eligible: true,
      same: true,
    });
    expect(rows[5].both).toBe(1);
    expect(rows[3].pairs[2].left.side).toBe('high');
    expect(rows[3].pairs[2].eligible).toBe(false);
    expect(rows[3].xCount).toBe(0);
  });

  it('joins exact UTC timestamps across a gap and excludes one-sided warmup flags from every count', () => {
    const x = series(['0', '0', '0', '0', '1', '1', '1', '1', '1', '1']);
    const y = series(['0', '0', null, '0', '0', '0', '0', '2', '2', '2']);
    const rows = jointShocks(x, y, 3, 2);
    expect(rows[3].pairs).toHaveLength(9);
    expect(rows[3].pairs[2].timestamp).toBe(start + 3 * hour);
    expect(rows[4].pairs[1].timestamp).toBe(start + 2 * hour);
    expect(rows[4].pairs[1].otherTime).toBe(start + 3 * hour);
    expect(rows[3]).toMatchObject({ tests: 3, xCount: 0, yCount: 1, both: 0, aligned: 0 });
    expect(rows[3].expected?.isZero()).toBe(true);
    expect(rows[3].lift).toBeNull();
    expect(rows[3].phi).toBeNull();
  });

  it('reports zero lift and perfect negative association for mutually exclusive flags', () => {
    const x = series(['0', '0', '0', '0', '1', '1']);
    const y = series(['0', '0', '0', '0', '0', '1']);
    const row = jointShocks(x, y, 3, 2)[3];
    expect(row).toMatchObject({ tests: 2, xCount: 1, yCount: 1, both: 0, aligned: 0 });
    expect(row.expected?.toString()).toBe('0.5');
    expect(row.lift?.isZero()).toBe(true);
    expect(row.phi?.toString()).toBe('-1');
  });

  it('distinguishes no eligible pairs from an all-flagged sample with zero marginal variance', () => {
    const x = series(['0', '0', '0', '0', '1']);
    const rows = jointShocks(x, x, 3, 2);
    expect(rows[3].tests).toBe(1);
    expect(rows[3].expected?.toString()).toBe('1');
    expect(rows[3].lift?.toString()).toBe('1');
    expect(rows[3].phi).toBeNull();
    expect(rows[6].pairs).toHaveLength(2);
    expect(rows[6].pairs[0].x.isZero()).toBe(true);
    expect(rows[6]).toMatchObject({ tests: 0, both: 0, expected: null, lift: null, phi: null });
  });

  it('excludes both copies of duplicate slots and ignores invalid levels or times on either axis', () => {
    const x = series(['0', '1', '-1', '2', '3', '4', '5', '6']);
    const y = series(['0', '1', '2', 'NaN', 'Infinity', '5', '6', '7']);
    x.samples[5].timestamp++;
    y.samples.push({ timestamp: start + hour, value: FPNumber.ZERO });
    y.samples[6].timestamp = NaN;
    const pairs = jointShocks(x, y, 3, 2)[3].pairs;
    expect(pairs.map((p) => p.timestamp)).toEqual([start, start + 7 * hour]);
    expect(pairs[0].x).toBe(x.samples[0].value);
    expect(pairs[0].y).toBe(y.samples[0].value);
  });

  it('rejects incompatible or disjoint calendars, invalid sizes and unsupported thresholds', () => {
    const x = series(['1', '2', '3', '4', '5']);
    for (const overrides of [
      { step: 0 },
      { step: 24 * hour },
      { first: start + 1 },
      { first: start + x.slots * hour },
      { slots: 0 },
      { slots: 1.5 },
      { slots: Number.MAX_SAFE_INTEGER },
      { first: NaN },
    ]) {
      expect(jointShocks(x, { ...x, ...overrides }, 3, 2)).toEqual([]);
    }
    for (const size of [0, 2, 3.5, 91, NaN]) expect(jointShocks(x, x, size, 2)).toEqual([]);
    expect(jointShocks(x, x, 3, 5 as 2)).toEqual([]);
  });
});
