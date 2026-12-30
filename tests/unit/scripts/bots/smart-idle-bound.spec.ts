// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  constrainedStarts,
  feeUpper,
  idleBounds,
  tangentUpper,
  winningBounds,
} from '../../../../scripts/bots/smart-idle-bound';

vi.unmock('@/lib/substrate/sdk/assets/consts');

it('bounds every integer principal on increasing, flat-at-cap and interior-optimum curves', () => {
  for (const a of [64n, 36n, 16n, 1n]) {
    // For B=4, C=1, cap=8 the tangent to the net return is horizontal at A=36.
    const upper = tangentUpper(a, 4n, 1n, 1n, 8n);
    for (let q = 1n; q <= 8n; q++) expect((a * q) / (4n + q) - q).toBeLessThanOrEqual(upper);
    if (a >= 36n) expect(upper).toBe((a * 8n) / 12n - 8n);
  }
  expect(tangentUpper(16n, 4n, 1n, 4n, 4n)).toBe(4n);
  expect(() => tangentUpper(16n, 4n, 1n, 5n, 4n)).toThrow();
});

it('rules out a profitable first trip at either cash cap even without the three-sale constraint', () => {
  const [header, ...rows] = idleBounds().trimEnd().split('\n');
  expect(header).toBe('start,cashCapBps,buyImpactCapBps,hourPairs,blockedAtCap,wholeUpperXor,splitUpperXor');
  const expected: string[] = [];
  for (const [hour, original, relaxed] of [
    [13, 3630, 38066],
    [16, 2652, 37493],
  ]) {
    const start = new Date(Date.UTC(2026, 2, 31, hour)).toISOString();
    for (const cap of [1290, 1280]) {
      const [whole, split] =
        cap === 1290
          ? ['-0.009580264715857749', '-0.067530591897597983']
          : ['-0.010599502776430303', '-0.069228862976837602'];
      expected.push(
        [start, cap, 197, original, 0, '-0.02081500457310908', '-0.085674576052832131'].join(','),
        [start, cap, 256, relaxed, 0, whole, split].join(',')
      );
    }
  }
  expect(rows).toEqual(expected);
});

it('bounds the pinned seven days at both cash caps even without the buy impact limit', () => {
  const rows = idleBounds('--week').trimEnd().split('\n').slice(1);
  const start = '2026-12-09T12:00:00.000Z';
  expect(rows).toEqual([
    ...[197, 'unrestricted'].map((cap) =>
      [start, 1290, cap, 14028, 0, '-0.009850275627427545', '-0.093455514836538626'].join(',')
    ),
    ...[197, 'unrestricted'].map((cap) =>
      [start, 1280, cap, 14028, 0, '-0.011189960997702424', '-0.095065412113905353'].join(',')
    ),
  ]);
  expect(() => idleBounds('--unknown')).toThrow(/Expected/);
});

it('admits every feasible fee after resizing on both sides of the observed cash cap', () => {
  const unit = 10n ** 18n;
  const cash = (129n * unit) / 100n;
  const b = 11n * unit;
  for (const a of [12n * unit, 13n * unit, 14n * unit, 15n * unit])
    for (const impact of [(108n * unit) / 100n, cash])
      for (const legs of [2n, 3n] as const) {
        const bound = feeUpper(a, b, 1n, cash, impact, legs);
        for (let q = unit; q <= impact; q += unit / 100n) {
          const income = (a * q) / (b + q) - q;
          const affordable = [income / legs, cash - q, q / 10n].reduce((x, y) => (x < y ? x : y));
          expect(affordable).toBeLessThanOrEqual(bound);
        }
      }
});

it('reports per-leg break-even ceilings for all three windows, separately for whole and split sales', () => {
  const [header, ...rows] = idleBounds('--fees').trimEnd().split('\n');
  expect(header).toBe('start,cashCapBps,buyImpactCapBps,hours,wholeFeeUpperXor,splitFeeUpperXor');
  expect(rows).toHaveLength(12);
  const current = rows.filter((row) => row.split(',')[1] === '1280');
  const expected: string[] = [];
  for (const hour of [13, 16]) {
    const start = new Date(Date.UTC(2026, 2, 31, hour)).toISOString();
    expected.push(
      [start, 1280, 197, 336, '0.089613110303152786', '0.071462420572096615'].join(','),
      [start, 1280, 256, 336, '0.094978972401067684', '0.078182125006170587'].join(',')
    );
  }
  for (const impact of [197, 'unrestricted'])
    expected.push(
      ['2026-12-09T12:00:00.000Z', 1280, impact, 168, '0.094777406139812097', '0.069947048457157554'].join(',')
    );
  expect(current).toEqual(expected);
});

it('compounds optimistic balances only on disjoint profitable cycles with a new close for each leg', () => {
  const unit = 10n ** 18n;
  const path = (rates: bigint[]) => ({
    timestamps: rates.map((_, i) => i * 3600000),
    xorReserves: rates.map((v) => v * unit),
    tokenReserves: rates.map(() => 100n * unit),
  });
  expect(winningBounds(path([100n, 100n, 100n, 100n]), 1280n)).toEqual([0n]);
  const market = path([100n, 150n, 100n, 150n]);
  const one = winningBounds(path([100n, 150n]), 1280n)[1];
  const bounds = winningBounds(market, 1280n);
  expect(bounds).toHaveLength(3);
  expect(bounds[1]).toBe(one);
  expect(bounds[2]).toBeGreaterThan(2n * one);
  expect(winningBounds(path([100n, 150n, 200n]), 1280n)).toHaveLength(2);
  expect(winningBounds(market, 1000n)).toEqual([0n]);
  expect(() => winningBounds(market, 10001n)).toThrow();
  expect(() => winningBounds({ ...market, timestamps: [0, 1, 2, 3] }, 1280n)).toThrow();
  expect(() => winningBounds(path([100n, 0n]), 1280n)).toThrow();
});

it('bounds the best combined net return by profitable cycle count even without the grid and impact vetoes', () => {
  const rows = idleBounds('--capacity').trim().split('\n');
  expect(rows[0]).toBe('end,hours,cashCapBps,winningCycles,netUpperXor');
  const prefix = '2026-12-16T11:00:00.000Z,';
  expect(rows.filter((r) => r.includes(',1280,'))).toEqual([
    prefix + '168,1280,0,0',
    prefix + '336,1280,0,0',
    prefix + '336,1280,1,0.308047622995198505',
    prefix + '336,1280,2,0.289767039798221268',
    prefix + '336,1280,3,0.066703742413404514',
  ]);
});

it('respects each start and its last eligible sale even with sparse overlapping windows', () => {
  const unit = 10n ** 18n;
  const market = {
    timestamps: [0, 1, 2, 3, 4].map((hour) => hour * 3600000),
    xorReserves: [100n, 100n, 200n, 100n, 300n].map((x) => x * unit),
    tokenReserves: Array<bigint>(5).fill(100n * unit),
  };
  expect(constrainedStarts(market, [0, 1, 2, 3], 2, 1280n)).toBe(2);
  expect(constrainedStarts(market, [0, 2], 2, 1280n)).toBe(2);
  expect(constrainedStarts(market, [0, 1, 2], 3, 1280n)).toBe(0);
  expect(constrainedStarts(market, [0, 1, 2], 3, 1100n)).toBe(3);
  expect(constrainedStarts(market, [], 3, 1280n)).toBe(0);
  for (const starts of [[-1], [1, 1], [2, 0], [3], [0.5]]) {
    expect(() => constrainedStarts(market, starts, 3, 1280n)).toThrow();
  }
  expect(() => constrainedStarts({ ...market, timestamps: [0, 1, 2, 3, 4] }, [0], 3, 1280n)).toThrow();
});

it('reconciles the exposure limits against every admitted hourly opening', () => {
  const csv = idleBounds('--exposure');
  expect(csv).toBe(readFileSync('docs/reports/bots-smart-v22-exposure.csv', 'utf8'));
  expect(csv).toContain('1200,2784,29\n');
  expect(csv).toContain('1278,2784,9\n1279,2784,2\n1280,2784,2\n');
}, 120000);
