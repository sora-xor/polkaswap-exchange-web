// @vitest-environment node
/** Synthetic scheduled accounts. No development prices or scored ledgers are loaded. */
import { expect, it, vi } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import * as attribution from '../../../../scripts/bots/smart-rebound-attribution';
import { reboundAccount, reboundOutcomes, reboundSummary } from '../../../../scripts/bots/smart-rebound-outcomes';

type Trace = Parameters<typeof reboundAccount>[0];
const hour = 3_600_000;
const codec = (s: string) => toCodec(s, 18);
const fee = codec('0.1');

function trace(arm = 'rebound'): Trace {
  return {
    arm,
    panel: 'older',
    scenario: 'delay',
    phase: 0,
    startMs: 0,
    events: [],
    decisions: [],
    fills: [],
    failed: [],
    heldDai: '0',
    history: [],
  };
}

/** Sign a purchase or sale. Sales default to the remaining inventory. */
function order(
  t: Trace,
  h: number,
  side: 'buy' | 'sell',
  result: 'filled' | 'failed' | 'slippage' | 'partial' | 'wait' | 'pending',
  proceeds?: string,
  net?: string
) {
  const at = h * hour;
  const timestamp = at + (t.scenario === 'direct' ? 0 : hour);
  const input = side === 'buy' ? '1' : result === 'partial' ? '5' : t.heldDai;
  const output = side === 'buy' ? '10' : (proceeds ?? '1.5');
  const terms = { at, side, input: codec(input), minimum: codec(output), fee };
  t.events.push({ ...terms, action: result === 'wait' ? 'wait' : 'submit' });
  if (!t.decisions.length)
    t.decisions.push({ ...terms, action: 'opening', admitted: true, rebound: { add: t.arm === 'rebound' } });
  if (result === 'wait' || result === 'pending') return;
  const receipt = { quotedAt: at, timestamp, side, fee: '0.1' };
  if (result === 'slippage' || result === 'failed') {
    t.failed.push({ ...receipt, reason: result });
    return;
  }
  t.fills.push({
    ...receipt,
    input,
    output,
    swapFeeXor: '0.01',
    ...(result === 'partial' ? { partial: true as const } : { roundTripNetXor: net }),
  });
  t.heldDai = side === 'buy' ? '10' : result === 'partial' ? '5' : '0';
}

it('groups retries by funded lot through full closure, with partial proceeds on either side of the failure', () => {
  const t = trace();
  order(t, 0, 'buy', 'slippage');
  order(t, 2, 'buy', 'filled');
  order(t, 4, 'sell', 'partial', '0.7');
  order(t, 6, 'sell', 'slippage');
  order(t, 9, 'sell', 'failed');
  order(t, 11, 'sell', 'filled', '1.1', '0.2');
  order(t, 13, 'buy', 'filled');
  order(t, 15, 'sell', 'failed');
  order(t, 17, 'sell', 'partial', '0.5');
  order(t, 19, 'sell', 'slippage');
  order(t, 21, 'sell', 'filled', '0.8', '-0.2');
  order(t, 23, 'buy', 'slippage');
  const account = reboundAccount(t);
  expect(account).toMatchObject({
    cashXor: '-0.1',
    feesXor: '1.26',
    failedBuys: 2,
    completed: 2,
    losing: 1,
    addition: { firstBid: 'failed', failedBidThenBought: true, cashXor: '0.2' },
    episodes: [
      {
        lot: 1,
        openedByAddition: false,
        cause: 'stale',
        partialBeforeFailure: 1,
        failedBuys: 1,
        failedSales: 2,
        recoveryHours: 5,
        firstRetryHours: 2,
        cashXor: '0.2',
        feesXor: '0.63',
        failedRetryFeesXor: '0.1',
        retryFeesXor: '0.21',
      },
      {
        lot: 2,
        cause: 'failed',
        partialBeforeFailure: 0,
        partialSales: 1,
        failedBuys: 0,
        failedSales: 2,
        recoveryHours: null,
        exposureHours: 6,
        cashXor: '-0.2',
        retryFeesXor: '0.32',
      },
    ],
  });
  expect(reboundSummary([account])).toMatchObject({
    cashXor: '-0.1',
    failedBuyFeesXor: '0.2',
    all: {
      episodes: 2,
      starts: 1,
      saleHours: 4,
      closeHours: 2,
      failedSales: 4,
      firstStale: 1,
      firstFailed: 1,
      failedBuys: 1,
      cashXor: '0',
      feesXor: '1.16',
      networkFeesXor: '1.1',
      poolFeesXor: '0.06',
      failedSaleFeesXor: '0.4',
      failedRetryFeesXor: '0.2',
      postFailureHours: 11,
      retries: { submitted: 5, stale: 1, failed: 1, partial: 1, closed: 2, pending: 0 },
    },
    repeated: { episodes: 2, recovered: { count: 1, hours: 5 }, soldAtLoss: { count: 1, hours: 6 } },
    waited: { episodes: 0, waits: 0 },
    added: { episodes: 0 },
  });
});

it('keeps a partial lot pending through the deadline without charging the pending order or the wait', () => {
  const t = trace();
  order(t, 320, 'buy', 'filled');
  order(t, 327, 'sell', 'slippage');
  order(t, 329, 'sell', 'wait');
  order(t, 331, 'sell', 'partial', '0.9');
  order(t, 335, 'sell', 'pending');
  const a = reboundAccount(t);
  expect(a.episodes[0]).toMatchObject({
    heldDai: '5',
    openedByAddition: true,
    pending: true,
    outcome: 'censored',
    closedNetXor: null,
    closeUtc: null,
    recoveryHours: null,
    exposureHours: 8,
    cashXor: '-0.4',
    feesXor: '0.32',
    retryFeesXor: '0.11',
  });
  const next = { ...t, startMs: 24 * hour, phase: 1, events: t.events.slice(0, -1) };
  order(next, 359, 'sell', 'pending');
  const b = reboundAccount(next);
  const result = reboundSummary([a, b]);
  expect(result).toMatchObject({
    open: 2,
    pending: 2,
    added: { episodes: 2 },
    waited: { episodes: 2, waits: 2 },
    all: {
      firstFailureHours: 1,
      repeatedFirstFailures: 1,
      failedSaleHours: 1,
      waitHours: 1,
      open: { count: 2, hours: 40 },
      retries: { pending: 2 },
      recovered: { count: 0 },
    },
  });
  expect(result.bounds[0]).toMatchObject({ hours: 24, unknown: 1, minimumRecoveries: 0, maximumRecoveries: 1 });
});

it('counts a nonnegative full recovery exactly, including a one-base-unit profit and an earlier clean cycle', () => {
  const t = trace('screen');
  t.scenario = 'direct';
  order(t, 0, 'buy', 'filled');
  order(t, 1, 'sell', 'filled', '1.6', '0.4');
  order(t, 2, 'buy', 'filled');
  order(t, 3, 'sell', 'failed');
  order(t, 4, 'sell', 'filled', '1.3', '0');
  order(t, 5, 'buy', 'filled');
  order(t, 6, 'sell', 'failed');
  order(t, 7, 'sell', 'filled', '1.300000000000000001', '0.000000000000000001');
  const a = reboundAccount(t);
  expect(a.episodes.map((e) => e.lot)).toEqual([2, 3]);
  expect(reboundSummary([a])).toMatchObject({
    cashXor: '0.400000000000000001',
    all: { closeHours: 2, profitable: 1, flat: 1, recovered: { count: 2, hours: 2, cashXor: '0.000000000000000001' } },
  });
  t.fills.at(-1)!.roundTripNetXor = '0';
  expect(() => reboundAccount(t)).toThrow(/lot cash/);
});

it('rejects altered additions and unearned deferrals', () => {
  const t = trace();
  order(t, 0, 'buy', 'filled');
  t.decisions[0].minimum = '1';
  expect(() => reboundAccount(t)).toThrow(/Added bid changed/);
  t.decisions[0].minimum = codec('10');
  order(t, 2, 'sell', 'wait');
  expect(() => reboundAccount(t)).toThrow(/Missing paid failure/);
  t.events.pop();
  order(t, 2, 'sell', 'slippage');
  order(t, 4, 'sell', 'wait');
  order(t, 5, 'sell', 'wait');
  expect(() => reboundAccount(t)).toThrow(/Multiple waits/);
  t.events.splice(-2);
  order(t, 4, 'sell', 'partial', '0.7');
  order(t, 6, 'sell', 'wait');
  expect(() => reboundAccount(t)).toThrow(/residual lot/);
});

it('checks the four ledgers against paired controls and rejects changed fees', () => {
  const mock = vi.spyOn(attribution, 'reboundFiles').mockImplementation((_root, arm) => {
    const records: Trace[] = [],
      csv = ['header'];
    for (const scenario of ['direct', 'delay', 'delayHalf'])
      for (let i = 0; i < 177; i++) {
        const phase = i < 10 || (i >= 117 && i < 121) ? 0 : 1;
        const startMs = i * 24 * hour;
        const t = { ...trace(arm), startMs, phase, scenario };
        const accepted = i < 117;
        if (accepted) records.push(t);
        for (const label of ['control', arm])
          csv.push(
            [
              new Date(startMs).toISOString(),
              t.panel,
              phase,
              scenario,
              label,
              accepted ? 'accepted' : 'refused',
              '0,0,0,0,0,0,false,0,false',
            ].join()
          );
      }
    return { csv: csv.join('\n'), fills: JSON.stringify(records.reverse()) };
  });
  try {
    const result = reboundOutcomes('unused');
    expect(result.summary).toHaveLength(24);
    expect(result.episodes).toEqual([]);
    expect(result.additions).toEqual([]);
    const source = attribution.reboundFiles('unused', 'screen');
    mock.mockReturnValueOnce({ ...source, csv: source.csv.replace('screen,accepted,0,0,0', 'screen,accepted,0,0,1') });
    expect(() => reboundOutcomes('unused')).toThrow(/Grant fees mismatch/);
  } finally {
    mock.mockRestore();
  }
});
