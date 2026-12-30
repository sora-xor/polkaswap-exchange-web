// @vitest-environment node
/** Synthetic ledgers only. */
import { expect, it, vi } from 'vitest';
import * as files from '../../../../scripts/bots/smart-split-attribution';
import { nextFirstLot } from '../../../../scripts/bots/smart-next-retries';
import { splitRetries, splitAccessRates } from '../../../../scripts/bots/smart-split-retries';

type Trace = Parameters<typeof nextFirstLot>[0];
const hour = 3600000;
/** An approved but idle account on the hourly clock. */
function start(arm = 'splitBoth'): Trace {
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

type Timing = ReturnType<typeof nextFirstLot>;

/** Build synthetic first-lot timings with separate first bid and first paid receipt. */
function timing(
  firstBid: 'idle' | 'pending' | 'filled' | 'failed',
  firstBidHour: number | null,
  fill?: number
): Timing {
  return {
    ...nextFirstLot(start()),
    firstBid,
    firstBidHour,
    laterFill: firstBid === 'failed' && fill !== undefined,
    hoursToFillOrExpiry: fill ?? 336,
    fillHoursLeft: fill === undefined ? null : 336 - fill,
  };
}

it('keeps pending bids in the signed denominator and counts a retry only in eventual fills', () => {
  const rows = [timing('idle', null), timing('filled', 0, 1), timing('failed', 1, 24), timing('pending', 335)];
  expect(splitAccessRates(rows)).toEqual({
    signed: 3,
    firstFilled: 1,
    firstFailed: 1,
    firstPending: 1,
    signBps: 7500,
    fillGivenSignBps: 3333,
    failureGivenSignBps: 3333,
    fillGivenSettlementBps: 5000,
    firstFillBps: 2500,
    meanHoursToSignOrExpiry: 168,
    meanHoursToSign: 112,
    byHour: [
      { hours: 1, signed: 2, firstFilled: 1, filled: 1 },
      { hours: 2, signed: 2, firstFilled: 1, filled: 1 },
      { hours: 24, signed: 2, firstFilled: 1, filled: 2 },
      { hours: 168, signed: 2, firstFilled: 1, filled: 2 },
    ],
  });
});
it('distinguishes unavailable conditional rates from zero and rejects inconsistent signatures', () => {
  expect(splitAccessRates([])).toMatchObject({ meanHoursToSignOrExpiry: null, signBps: null });
  expect(splitAccessRates([timing('idle', null)])).toMatchObject({
    signBps: 0,
    fillGivenSignBps: null,
    meanHoursToSignOrExpiry: 336,
    meanHoursToSign: null,
  });
  expect(splitAccessRates([timing('pending', 335)])).toMatchObject({
    fillGivenSignBps: 0,
    fillGivenSettlementBps: null,
  });
  expect(() => splitAccessRates([timing('failed', null)])).toThrow(/Missing first bid/);
  expect(() => splitAccessRates([timing('filled', 10)])).toThrow(/Unmatched first fill/);
  expect(() => splitAccessRates([timing('idle', 12)])).toThrow(/Invalid first bid/);
});
it('checks all cohorts against synthetic grants including refusals and rejects missing receipts', () => {
  let omit = false;
  const read = vi.spyOn(files, 'splitFiles').mockImplementation((_, arm) => {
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
    const result = splitRetries('mock');
    expect(result.summary).toHaveLength(30);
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
    expect(() => splitRetries('mock')).toThrow(/Missing trace/);
  } finally {
    read.mockRestore();
  }
});
