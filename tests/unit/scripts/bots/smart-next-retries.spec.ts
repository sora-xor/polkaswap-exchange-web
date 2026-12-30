// @vitest-environment node
/** Synthetic ledgers only. */
import { expect, it, vi } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import * as files from '../../../../scripts/bots/smart-next-attribution';
import { nextRetries, nextFirstLot } from '../../../../scripts/bots/smart-next-retries';

type Trace = Parameters<typeof nextFirstLot>[0];
const hour = 3600000;
const unit = (s: string) => toCodec(s, 18);
function start(arm = 'next'): Trace {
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

/** Generate a bid or sale whose paid fee is 0.1 XOR. A pending order has no receipt. */
function order(t: Trace, h: number, side: 'buy' | 'sell', result: string, output = '1.5') {
  const at = t.startMs + h * hour,
    input = side === 'buy' ? '1' : result === 'partial' ? '5' : t.heldDai;
  if (side === 'buy') output = '10';
  t.events.push({
    at,
    side,
    action: result === 'wait' ? 'wait' : 'submit',
    input: unit(input),
    minimum: unit(output),
    fee: unit('0.1'),
  });
  if (result === 'pending' || result === 'wait') return;
  const receipt = { side, quotedAt: at, timestamp: at + hour, fee: '0.1' };
  if (result === 'miss') {
    t.failed.push({ ...receipt, reason: 'slippage' });
    return;
  }
  const exit = side === 'sell' && result !== 'partial';
  t.fills.push({
    ...receipt,
    input,
    output,
    swapFeeXor: '0.01',
    ...(result === 'partial' ? { partial: true as const } : exit ? { roundTripNetXor: result } : {}),
  });
  t.heldDai = exit ? '0' : result === 'partial' ? '5' : '10';
}

it('uses confirmed receipts for the first funded lot and omits later rounds', () => {
  const t = start();
  t.startMs = 100 * hour;
  order(t, 0, 'buy', 'wait');
  order(t, 2, 'buy', 'miss');
  order(t, 10, 'buy', 'fill');
  order(t, 15, 'sell', 'miss');
  order(t, 32, 'sell', '0.1');
  order(t, 34, 'buy', 'miss');
  expect(nextFirstLot(t)).toMatchObject({
    firstBid: 'failed',
    firstBidHour: 2,
    laterFill: true,
    staleBuys: 1,
    failedBuys: 1,
    failedBuyFeesXor: '0.1',
    status: 'sold',
    hoursToFillOrExpiry: 11,
    hoursToCloseOrExpiry: 33,
    holdingHours: 22,
    fillHoursLeft: 325,
    closeHoursLeft: 303,
    cashXor: '0.1',
    failedSales: 1,
    feesXor: '0.42',
  });
});

it('reports censored starts, pending bids and failed bids without assigning a phantom fill', () => {
  const t = start();
  expect(nextFirstLot(t)).toMatchObject({
    status: 'noOrder',
    hoursToFillOrExpiry: 336,
    fillHoursLeft: null,
    holdingHours: 0,
  });
  order(t, 335, 'buy', 'pending');
  expect(nextFirstLot(t)).toMatchObject({
    status: 'pendingBuy',
    pending: true,
    hoursToFillOrExpiry: 336,
    cashXor: '0',
  });
  const stale = start();
  order(stale, 1, 'buy', 'miss');
  order(stale, 335, 'buy', 'pending');
  expect(nextFirstLot(stale)).toMatchObject({
    status: 'staleBuy',
    staleBuys: 1,
    pending: true,
    laterFill: false,
    hoursToFillOrExpiry: 336,
    cashXor: '-0.1',
  });
  stale.failed[0].reason = 'failed';
  expect(nextFirstLot(stale)).toMatchObject({ status: 'failedBuy', staleBuys: 0, failedBuys: 1 });
  const late = start();
  order(late, 335, 'buy', 'fill');
  expect(() => nextFirstLot(late)).toThrow(/receipt/);
});

it('marks unresolved partial exits open through the grant boundary', () => {
  const t = start();
  t.scenario = 'delayHalf';
  order(t, 320, 'buy', 'fill');
  order(t, 329, 'sell', 'partial', '0.8');
  order(t, 335, 'sell', 'pending');
  expect(nextFirstLot(t)).toMatchObject({
    status: 'open',
    firstBid: 'filled',
    pending: true,
    hoursToFillOrExpiry: 321,
    hoursToCloseOrExpiry: 336,
    holdingHours: 15,
    fillHoursLeft: 15,
    closeHoursLeft: null,
    cashXor: '-0.4',
  });
});
it('checks all cohorts against synthetic grants including refusals and rejects missing receipts', () => {
  let omit = false;
  const read = vi.spyOn(files, 'nextFiles').mockImplementation((_, arm) => {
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
    const result = nextRetries('mock');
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
    expect(() => nextRetries('mock')).toThrow(/Missing trace/);
  } finally {
    read.mockRestore();
  }
});
