// @vitest-environment node
/** Synthetic first-bid changes, including overlapping starts, failed sales and replacement orders. */
import { expect, it, vi } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import * as attribution from '../../../../scripts/bots/smart-joint-attribution';
import {
  firstRound,
  jointOutcomes,
  matchJointOutcomes,
  outcomeSummary,
} from '../../../../scripts/bots/smart-joint-outcomes';

type Trace = Parameters<typeof firstRound>[0];
const hour = 3_600_000;
const at = 50 * hour;
const codec = (s: string) => toCodec(s, 18);
const fee = codec('0.1');
const terms = { input: codec('1'), minimum: codec('10'), fee };

/** A trace starts without an order. The opening is populated only when the decision is made. */
function trace(arm: string): Trace {
  return {
    startMs: 0,
    panel: 'older',
    phase: 0,
    scenario: 'delay',
    arm,
    heldDai: '0',
    events: [],
    fills: [],
    failed: [],
    decisions: [],
    history: [],
  };
}

/** Append an unsigned decision or an actual purchase. Failed bids keep the principal. */
function bid(t: Trace, time: number, admitted: boolean, change?: 'add' | 'veto', failed = false) {
  const joint = { mode: 'joint' as const, add: change === 'add', veto: change === 'veto' };
  t.decisions.push({ ...terms, at: time, admitted, action: 'opening', ...(t.arm !== 'screen' && { joint }) });
  if (!admitted) return;
  t.events.push({ ...terms, at: time, action: 'submit', side: 'buy' });
  if (failed) {
    t.failed.push({ timestamp: time + hour, quotedAt: time, side: 'buy', fee: '0.1', reason: 'slippage' });
    return;
  }
  t.fills.push({
    side: 'buy',
    quotedAt: time,
    timestamp: time + hour,
    fee: '0.1',
    input: '1',
    output: '10',
    swapFeeXor: '0.01',
  });
  t.heldDai = '10';
}

/** Append final, partial or stale sale receipts. */
function sale(t: Trace, time: number, output: string, net?: string, partial = false) {
  const input = partial ? '5' : t.heldDai;
  t.events.push({ at: time, side: 'sell', input: codec(input), minimum: codec(output), fee, action: 'submit' });
  if (!net && !partial) {
    t.failed.push({ timestamp: time + hour, quotedAt: time, side: 'sell', fee: '0.1', reason: 'slippage' });
    return;
  }
  t.fills.push({
    side: 'sell',
    quotedAt: time,
    timestamp: time + hour,
    fee: '0.1',
    input,
    output,
    swapFeeXor: '0.01',
    ...(partial ? { partial: true as const } : { roundTripNetXor: net }),
  });
  t.heldDai = partial ? '5' : '0';
}

it('prices the first completed cycle once, counting failed sales, staged fills and earlier paid bids', () => {
  const t = trace('joint');
  bid(t, at, true, 'add', true);
  const replacement = trace('joint');
  bid(replacement, at + 2 * hour, true);
  t.events.push(...replacement.events);
  t.fills.push(...replacement.fills);
  t.heldDai = '10';
  sale(t, at + 4 * hour, '1.6');
  sale(t, at + 6 * hour, '0.8', undefined, true);
  sale(t, at + 8 * hour, '0.9', '0.2');
  bid(t, at + 10 * hour, true);
  sale(t, at + 12 * hour, '1.1', '-0.1');
  expect(firstRound(t)).toMatchObject({
    firstBid: 'failed',
    failedBidThenBought: true,
    failedBuys: 1,
    failedSales: 1,
    failedSaleThenRecovered: true,
    holdingHours: 6,
    postFailureHours: 4,
    cashXor: '0.2',
    networkFeesXor: '0.5',
    poolFeesXor: '0.03',
    feesXor: '0.53',
    failedBuyFeesXor: '0.1',
    failedSaleFeesXor: '0.1',
    outcome: 'profit',
  });
});

it('distinguishes a stale purchase, unsold inventory and a losing recovery from a missed profitable sale', () => {
  const screen = trace('screen'),
    candidate = trace('joint');
  bid(screen, at, false);
  bid(candidate, at, true, 'add');
  sale(candidate, at + 2 * hour, '1.4');
  const open = matchJointOutcomes(screen, candidate);
  expect(open[0]).toMatchObject({
    match: 'matched',
    kind: 'add',
    cashDeltaXor: '-1.2',
    candidate: { outcome: 'open', holdingHours: 285, postFailureHours: 283, failedSaleThenClosed: false },
  });
  sale(candidate, at + 5 * hour, '1.25', '-0.05');
  expect(firstRound(candidate)).toMatchObject({
    outcome: 'loss',
    failedSaleThenClosed: true,
    failedSaleThenRecovered: false,
  });
  const failed = trace('joint');
  bid(failed, at, true, 'add', true);
  expect(outcomeSummary(matchJointOutcomes(screen, failed)).matched.candidate).toMatchObject({
    feeOnly: 1,
    failedBuys: 1,
    firstFailed: 1,
    cashXor: '-0.1',
    feesXor: '0.1',
    open: 0,
  });
});

it('prices a veto against an actual later order, avoiding duplicate attribution after a second veto', () => {
  const screen = trace('screen'),
    candidate = trace('joint');
  bid(screen, at - hour, false);
  bid(candidate, at - hour, false);
  bid(screen, at, true);
  sale(screen, at + 2 * hour, '1.5', '0.3');
  bid(candidate, at, false, 'veto');
  bid(candidate, at + hour, false, 'veto');
  bid(candidate, at + 2 * hour, true);
  sale(candidate, at + 4 * hour, '1.3', '0.1');
  const changes = matchJointOutcomes(screen, candidate);
  expect(changes.map((r) => r.match)).toEqual(['matched', 'prefix']);
  expect(changes[1].screen).toBeNull();
  expect(outcomeSummary(changes)).toMatchObject({
    decisions: 2,
    starts: 1,
    observedCandidate: { profitable: 1 },
    matched: {
      starts: 1,
      hours: 1,
      laterCandidateOrders: 1,
      lostProfitXor: '0.2',
      cashDeltaXor: '-0.2',
      screen: { profitableXor: '0.3' },
      candidate: { profitableXor: '0.1' },
    },
  });
});

it('requires the exact prior proposals, receipt history, current terms and start to price any missed gains', () => {
  const screen = trace('screen'),
    candidate = trace('joint');
  bid(screen, at - hour, false);
  bid(candidate, at - hour, false);
  bid(screen, at, true);
  sale(screen, at + 2 * hour, '1.4', '0.2');
  bid(candidate, at, false, 'veto');
  const changed = () => matchJointOutcomes(screen, candidate)[0];
  expect(changed()).toMatchObject({ match: 'matched', cashDeltaXor: '-0.2', candidate: { outcome: 'idle' } });
  candidate.decisions[1].minimum = '1';
  expect(changed()).toMatchObject({ match: 'proposal', cashDeltaXor: null });
  candidate.decisions[0].input = '1';
  expect(changed().match).toBe('prefix');
  candidate.history.push({ at });
  expect(changed().match).toBe('history');
  candidate.phase = 1;
  expect(changed).toThrow(/Different start/);
});

it('counts a shared quote once and rejects duplicate matched comparisons', () => {
  const screen = trace('screen'),
    candidate = trace('joint');
  bid(screen, at, false);
  bid(candidate, at, true, 'add');
  const [row] = matchJointOutcomes(screen, candidate);
  const repeated = { ...row, startMs: 24 * hour, phase: 1 };
  expect(outcomeSummary([row, repeated])).toMatchObject({
    hours: 1,
    repeatedHours: 1,
    matched: { starts: 2, hours: 1 },
    matchedHours: [{ starts: 2 }],
  });
  expect(() => outcomeSummary([row, row])).toThrow(/Duplicate/);
});

it('joins all six accepted calendars by actual start and rejects orphaned accounts', () => {
  const mock = vi.spyOn(attribution, 'jointFiles').mockImplementation((_root, arm) => {
    const records: Trace[] = [],
      csv = ['header'];
    for (const scenario of ['direct', 'delay', 'delayHalf'])
      for (let i = 0; i < 117; i++) {
        const phase = i < 10 ? 0 : 1,
          startMs = i * 24 * hour;
        const t = { ...trace(arm), phase, startMs, scenario };
        records.push(t);
        csv.push(
          [
            new Date(startMs).toISOString(),
            t.panel,
            phase,
            scenario,
            arm,
            'accepted',
            '0,0,0,0,0,0,false,0,false',
          ].join()
        );
      }
    return { csv: csv.join('\n'), fills: JSON.stringify(records.reverse()) };
  });
  try {
    const result = jointOutcomes('unused');
    expect(result.summary).toHaveLength(18);
    expect(result.changes).toEqual([]);
    const orphan = trace('screen');
    mock.mockReturnValueOnce({ csv: 'header', fills: JSON.stringify([orphan]) });
    expect(() => jointOutcomes('unused')).toThrow(/Orphaned/);
  } finally {
    mock.mockRestore();
  }
});
