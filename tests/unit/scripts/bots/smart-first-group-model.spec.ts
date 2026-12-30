// @vitest-environment node
/** Synthetic idle-group histories and codec amounts. No market inputs. */
import { expect, it, vi } from 'vitest';
import { firstForecast, groupChance, type FirstHistory } from '../../../../scripts/bots/smart-first-group-model';

vi.mock('../../../../scripts/bots/smart-validation-replay', () => ({ HOUR: 3_600_000, HOURS: 336 }));

const hour = 3_600_000,
  duration = 336 * hour;
const grant = { startMs: 10 * duration, panel: 'older', phase: 2 };
const empty = { groups: 0, signed: 0, probability: 0.5 };

/** Each eligible start represents one entire wallet group. */
function earlier(offset: number, delay?: number): FirstHistory {
  const startMs = grant.startMs - offset * duration;
  return { ...grant, startMs, ...(delay === undefined ? {} : { firstMs: startMs + delay }) };
}

it('uses only expired groups in the same panel and phase, frozen at the start of the new grant', () => {
  const ignored = [
    { ...earlier(2, hour), panel: 'recent' },
    { ...earlier(3, hour), phase: 3 },
    { ...earlier(1, hour), startMs: grant.startMs - duration + 1 },
    earlier(0, hour),
    earlier(-1, hour),
  ];
  const at = grant.startMs + hour;
  expect(groupChance(ignored, grant, at)).toEqual(empty);
  expect(groupChance([...ignored, earlier(1, hour)], grant, at)).toEqual({ groups: 1, signed: 1, probability: 2 / 3 });
});

it('conditions on still being idle immediately before this quote and retains unsigned groups', () => {
  const rows = [earlier(1, hour - 1), earlier(2, hour), earlier(3, duration - 1), earlier(4)];
  expect(groupChance(rows, grant, grant.startMs)).toEqual({ groups: 4, signed: 3, probability: 4 / 6 });
  expect(groupChance(rows, grant, grant.startMs + hour)).toEqual({ groups: 3, signed: 2, probability: 3 / 5 });
  expect(groupChance(rows, grant, grant.startMs + hour + 1)).toEqual({ groups: 2, signed: 1, probability: 0.5 });
  expect(groupChance(rows, grant, grant.startMs + duration - 1)).toEqual({ groups: 2, signed: 1, probability: 0.5 });
  expect(groupChance([earlier(1), earlier(2)], grant, grant.startMs)).toEqual({
    groups: 2,
    signed: 0,
    probability: 0.25,
  });
});

it('rejects out-of-grant decisions, invalid first signatures and duplicate votes', () => {
  for (const elapsed of [-1, 0.5, duration]) expect(() => groupChance([], grant, grant.startMs + elapsed)).toThrow();
  for (const delay of [-1, duration]) expect(() => groupChance([earlier(1, delay)], grant, grant.startMs)).toThrow();
  expect(() => groupChance([earlier(1), earlier(1, hour)], grant, grant.startMs)).toThrow();
});

type Input = Parameters<typeof firstForecast>[0];

/** A first order with a narrow advantage at both full and half sale depth. */
function evidence(): Input {
  const now = {
    cash: '101',
    trimmed: '1',
    signedBps: 10000,
    meanWaitMs: 0,
    winBps: 5001,
    openBps: 300,
    debit: '10',
    missBps: 25,
    failuresPer10000: 20,
    failedSaleFees: '2',
  };
  const later = { ...now, cash: '50', signedBps: 2500, winBps: 2400, meanWaitMs: hour };
  const depth = {
    now,
    later,
    delta: '51',
    beforeFailedSaleFees: '51',
    robustNow: '1',
    robustLater: '-51',
    enter: false,
    wait: false,
  };
  return { paths: 9, full: depth, half: structuredClone(depth) };
}

it('prices the later payoff conditional on signing and preserves all fee and fill evidence', () => {
  const forecast = firstForecast(evidence(), empty, 10n);
  expect(forecast.enter).toBe(true);
  expect(forecast.full).toEqual(forecast.half);
  expect(forecast.full).toMatchObject({
    wait: '100',
    cash: '101',
    debit: '10',
    reason: 'enter',
    winBps: 5001,
    missBps: 25,
    openBps: 300,
    failedSaleFees: '2',
    failuresPer10000: 20,
  });
  const moreLikely = groupChance([earlier(1, hour)], grant, grant.startMs);
  expect(firstForecast(evidence(), moreLikely, 10n)).toMatchObject({
    enter: false,
    half: { wait: '134', reason: 'wait' },
  });
});

it('rounds the wait payoff upward by codec unit and prefers waiting on an exact tie', () => {
  const input = evidence();
  input.half.later.signedBps = 10000;
  input.half.later.cash = '2000000000000000001';
  input.half.now.cash = '1000000000000000001';
  expect(firstForecast(input, empty, 10n)).toMatchObject({
    enter: false,
    half: { wait: '1000000000000000001', reason: 'wait' },
  });
  input.half.now.cash = '1000000000000000002';
  expect(firstForecast(input, empty, 10n).enter).toBe(true);
});

it('assigns zero value to no later signature or a negative later payoff', () => {
  const input = evidence();
  Object.assign(input.full.later, { signedBps: 0, cash: '0' });
  input.half.later.cash = '-100';
  expect(firstForecast(input, empty, 10n)).toMatchObject({ enter: true, full: { wait: '0' }, half: { wait: '0' } });
  input.full.now.cash = '-1';
  expect(firstForecast(input, empty, 10n)).toMatchObject({ enter: false, full: { reason: 'wait' } });
});

for (const depth of ['full', 'half'] as const) {
  it('requires a robust majority, bounded inventory and an advantage over waiting at ' + depth + ' depth', () => {
    for (const [change, reason] of [
      [{ winBps: 5000 }, 'profit'],
      [{ trimmed: '0' }, 'concentration'],
      [{ trimmed: '-1' }, 'concentration'],
      [{ debit: '11' }, 'inventory'],
      [{ cash: '100' }, 'wait'],
    ] as const) {
      const input = evidence();
      Object.assign(input[depth].now, change);
      const forecast = firstForecast(input, empty, 10n);
      expect(forecast[depth].reason).toBe(reason);
      expect(forecast[depth === 'half' ? 'full' : 'half'].reason).toBe('enter');
      expect(forecast.enter).toBe(false);
    }
  });
}

it('rejects missing paths, invalid sale fees and inconsistent historical counts', () => {
  expect(() => firstForecast({ ...evidence(), paths: 0 }, empty, 10n)).toThrow();
  expect(() => firstForecast(evidence(), empty, 0n)).toThrow();
  for (const signed of [-1, 1]) expect(() => firstForecast(evidence(), { ...empty, signed }, 10n)).toThrow();
});
