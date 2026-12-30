// @vitest-environment node
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { depthSweep, depthSweepCommand, sweepCohorts } from '../../../../scripts/bots/smart-depth-sweep';
import { useGrantReplays } from './fixtures/smart-grant-replays';

vi.unmock('@/lib/substrate/sdk/assets/consts');

const replayDepths = useGrantReplays('depth', 5, sweepCohorts);

it.each([14, 49])(
  'keeps every archived pair and the current comparison identical at %i percent sale depth',
  async (depth) => {
    const bounds = [String(depth), String(depth)];
    let previous: string | undefined;
    const cohorts = [
      [18, ['--eighteen']],
      [19, ['--nineteen']],
      [20, ['--twenty']],
      [21, ['--twenty-one']],
      [22, []],
    ] as const;
    const results = await replayDepths(cohorts.map(([, options]) => [...options, ...bounds]));
    for (const [i, [version]] of cohorts.entries()) {
      const actual = results[i];
      const [header, ...rows] = readFileSync(`docs/reports/bots-smart-v${version}-sweep.csv`, 'utf8')
        .trimEnd()
        .split('\n');
      const expected = rows.filter((row) => row.startsWith(depth + ','));
      expect(expected).toHaveLength(2);
      expect(actual).toBe([header, ...expected, ''].join('\n'));
      const [, control, candidate] = actual.split('\n');
      expect(control.startsWith(`${depth},smart-v${version - 1},117,`)).toBe(true);
      expect(candidate.startsWith(`${depth},smart-v${version},117,`)).toBe(true);
      if (previous) expect(control).toBe(previous);
      previous = candidate;
    }
  },
  30000
);

it('rejects invalid depths and ambiguous cohort flags before opening a replay', () => {
  for (const [first, last] of [
    [9, 10],
    [10, 101],
    [75, 50],
    [15.5, 16],
    [NaN, 25],
  ])
    expect(() => depthSweep(first, last)).toThrow(/depths/);
  for (const args of [
    ['--seventeen'],
    ['--nineteen', '14'],
    ['--eighteen', '--nineteen'],
    ['--twenty', '--nineteen'],
    ['--twenty-one', '--twenty'],
    ['--twenty-two', '--twenty-one'],
    ['--eighteen', '10', '14.5'],
    ['14', '--eighteen'],
    ['14', '15', '16'],
  ])
    expect(() => depthSweepCommand(args)).toThrow(/endpoints/);
});
