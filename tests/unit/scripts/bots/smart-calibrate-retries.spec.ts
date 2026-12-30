// @vitest-environment node
/** Synthetic ledgers only. */
import { expect, it, vi } from 'vitest';
import * as files from '../../../../scripts/bots/smart-calibrate-attribution';
import { nextFirstLot } from '../../../../scripts/bots/smart-next-retries';
import { calibrateRetries } from '../../../../scripts/bots/smart-calibrate-retries';

type Trace = Parameters<typeof nextFirstLot>[0];
const hour = 3600000;
/** An approved but idle account on the hourly clock. */
function start(arm = 'calibrate'): Trace {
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
  const read = vi.spyOn(files, 'calibrateFiles').mockImplementation((_, arm) => {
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
    const result = calibrateRetries('mock');
    expect(result.summary).toHaveLength(30);
    expect(result.waits).toEqual([]);
    expect(result.summary.every((r) => r.saleWaits === 0 && r.saleRetryWaits === 0 && r.saleFirstWaits === 0)).toBe(
      true
    );
    expect(new Set(result.summary.map((r) => r.arm))).toEqual(
      new Set(['screen', 'splitBoth', 'calibrateSale', 'calibrateEntry', 'calibrate'])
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
    expect(() => calibrateRetries('mock')).toThrow(/Missing trace/);
  } finally {
    read.mockRestore();
  }
});
