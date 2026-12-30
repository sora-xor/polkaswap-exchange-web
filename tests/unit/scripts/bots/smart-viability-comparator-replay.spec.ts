// @vitest-environment node
import { expect, it } from 'vitest';
import {
  archivedControls,
  compareControls,
  replayReference,
} from '../../../../scripts/bots/smart-viability-comparator-replay';

it('separates matches, any changed byte and missing schedules', () => {
  const expected = ['{"a":1}\n', '{"a":2}\n', '{"a":3}\n', '{"a":4}\n'];
  const actual = ['{"a":1}\n', '{"a":2}', undefined, '{"a": 4}\n'];
  expect(compareControls(expected, (i) => actual[i])).toEqual({
    schedules: 4,
    matched: 1,
    changed: [1, 3],
    missing: [2],
  });
  expect(compareControls(expected, (i) => expected[i])).toEqual({
    schedules: 4,
    matched: 4,
    changed: [],
    missing: [],
  });
});

it('reads one reference trial per schedule from the pinned archive', () => {
  const lines = archivedControls();
  expect(lines).toHaveLength(64);
  const runs = lines.map((line) => JSON.parse(line));
  expect(lines.every((line) => line.endsWith('}\n') && !line.slice(0, -1).includes('\n'))).toBe(true);
  expect(runs.every((r) => r.arm === 'regime' && r.mode === 'active' && r.policy === 'guard')).toBe(true);
  expect(runs.filter((r) => r.replay.carry)).toHaveLength(32);
  expect(runs.filter((r) => r.replay.schedule.primary)).toHaveLength(48);
}, 60000);

it('refuses an unknown partition before touching the output', () => {
  for (const [part, count] of [
    [7, 7],
    [-1, 7],
    [0.5, 7],
    [0, 65],
  ])
    expect(() => replayReference('/nonexistent/never-created', part, count)).toThrow();
});
