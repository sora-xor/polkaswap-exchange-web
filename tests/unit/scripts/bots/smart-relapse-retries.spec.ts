// @vitest-environment node
/** Synthetic ledgers only. */
import { expect, it, vi } from 'vitest';
import * as files from '../../../../scripts/bots/smart-relapse-attribution';
import { nextFirstLot } from '../../../../scripts/bots/smart-next-retries';
import { retryAccount } from '../../../../scripts/bots/smart-defer-retries';
import { relapseDifferences, relapseRetries } from '../../../../scripts/bots/smart-relapse-retries';

type Trace = Parameters<typeof nextFirstLot>[0];
const hour = 3600000;
/** An approved but idle account on the hourly clock. */
function start(arm = 'relapse'): Trace {
  return {
    arm,
    scenario: 'delay',
    startMs: 0,
    panel: 'older',
    phase: 0,
    events: [],
    decisions: [],
    history: [],
    fills: [],
    failed: [],
    heldDai: '0',
  };
}

it('checks all cohorts against synthetic grants including refusals and rejects missing receipts', () => {
  let omit = false;
  const read = vi.spyOn(files, 'relapseFiles').mockImplementation((_, arm) => {
    const rows = ['header'],
      traces: Trace[] = [];
    for (const scenario of ['direct', 'delay', 'delayHalf'])
      for (let i = 0; i < 177; i++) {
        const accepted = i < 117,
          startMs = i * 24 * hour,
          phase = i < 10 || (i >= 117 && i < 121) ? 0 : 1;
        const prefix = [new Date(startMs).toISOString(), 'older', phase, scenario];
        for (const name of ['control', arm])
          rows.push([...prefix, name, accepted ? 'accepted' : 'refused', 0, 0, 0, 0, 0, 0, false, 0, false].join());
        if (accepted && (!omit || i)) traces.push({ ...start(arm), phase, startMs, scenario });
      }
    return { csv: rows.join('\n'), fills: JSON.stringify(traces) };
  });
  try {
    const result = relapseRetries('mock');
    expect(result.summary).toHaveLength(30);
    expect(result.waits).toEqual([]);
    expect(result.summary.every((r) => r.saleWaits === 0 && r.saleRetryWaits === 0 && r.saleFirstWaits === 0)).toBe(
      true
    );
    expect(new Set(result.summary.map((r) => r.arm))).toEqual(
      new Set(['screen', 'next', 'relapseRisk', 'relapseScreen', 'relapse'])
    );
    expect(result.firstLots).toHaveLength(117 * 2 * 5);
    expect(
      result.summary.every((r) =>
        r.scenario === 'direct'
          ? r.timing === null
          : r.timing?.noOrder === r.accepted &&
            r.timing.meanHoursToFillOrExpiry === 336 &&
            r.timing.meanHoursToFill === null
      )
    ).toBe(true);
    expect(result.comparisons).toHaveLength(36);
    expect(result.summary.every((r) => r.idle === (r.daily ? 117 : 10) && r.scheduled === (r.daily ? 177 : 14))).toBe(
      true
    );
    expect(result.comparisons.every((r) => r.byChange.unchanged.starts === (r.daily ? 117 : 10))).toBe(true);
    omit = true;
    expect(() => relapseRetries('mock')).toThrow(/Missing trace/);
  } finally {
    read.mockRestore();
  }
});

it('counts a matched sale change once when the same opening is retained and omits its hour', () => {
  const t = start();
  const base = { ...retryAccount(t, '0'), startMs: 0, history: t.history };
  const bid = { side: 'buy' as const, action: 'submit' as const, input: '1', minimum: '10', fee: '1', at: 0 };
  const sale = { ...bid, side: 'sell' as const, input: '10', minimum: '2', at: 2 * hour };
  const failed = { ...sale, at: 4 * hour };
  const before = { ...base, events: [bid, sale, failed], orders: ['bid', 'sale', 'failure'] };
  const after = {
    ...base,
    events: [bid, sale, { ...failed, action: 'wait' as const }],
    orders: ['bid', 'sale'],
    grant: { ...base.grant, cashXor: '0.1', feesXor: '-0.1' },
  };
  const result = relapseDifferences([{ before, after }]);
  expect(result.changes[0]).toMatchObject({
    sameOpening: true,
    matchedWait: true,
    baselineSide: 'sell',
    candidateSide: null,
    cashDeltaXor: '0.1',
  });
  expect(result.byHour).toEqual([
    { hourUtc: new Date(4 * hour).toISOString(), starts: 1, matchedWaits: 1, cashDeltaXor: '0.1', withoutHourXor: '0' },
  ]);
  expect(relapseDifferences([{ before, after: before }]).changes).toEqual([]);
  expect(relapseDifferences([{ before, after: { ...after, history: [{}] } }]).changes[0].matchedWait).toBe(false);
  expect(() => relapseDifferences([{ before, after: { ...after, startMs: 1 } }])).toThrow(/Different calendars/);
});
