// @vitest-environment node
/** Synthetic accounts only. No scored prices or ledgers. */
import { expect, it, vi } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import * as attribution from '../../../../scripts/bots/smart-horizon-attribution';
import {
  horizonAccount,
  horizonChanges,
  horizonImpact,
  horizonOutcomes,
  riskSummary,
} from '../../../../scripts/bots/smart-horizon-outcomes';

type Trace = Parameters<typeof horizonAccount>[0];
const hour = 3_600_000;
const unit = (s: string) => toCodec(s, 18);
const fee = unit('0.1');
function trace(arm = 'horizon'): Trace {
  return {
    arm,
    startMs: 0,
    phase: 0,
    scenario: 'delay',
    panel: 'older',
    history: [],
    decisions: [],
    events: [],
    fills: [],
    failed: [],
    heldDai: '0',
  };
}

/** Record decisions and actual receipts independently, including replacement orders. */
function buy(t: Trace, h: number, action: 'submit' | 'add' | 'veto' | 'pass' | 'failed' = 'submit') {
  const at = h * hour,
    terms = { at, input: unit('1'), minimum: unit('10'), fee };
  const admitted = action !== 'pass' && action !== 'veto';
  if (!t.events.length)
    t.decisions.push({
      ...terms,
      action: 'opening',
      admitted,
      ...(t.arm !== 'screen' && { horizon: { add: action === 'add', veto: action === 'veto' } }),
    });
  if (!admitted) return;
  t.events.push({ ...terms, side: 'buy', action: 'submit' });
  const receipt = { quotedAt: at, timestamp: at + hour, side: 'buy' as const, fee: '0.1' };
  if (action === 'failed') t.failed.push({ ...receipt, reason: 'slippage' });
  else {
    t.fills.push({ ...receipt, input: '1', output: '10', swapFeeXor: '0.01' });
    t.heldDai = '10';
  }
}

function sell(t: Trace, h: number, output: string, net: string, advance = false) {
  const input = net === 'partial' ? '5' : t.heldDai,
    at = h * hour;
  const terms = { at, input: unit(input), minimum: unit(output), fee };
  if (advance) t.decisions.push({ ...terms, action: 'advance', admitted: true, horizon: { advance: true } });
  t.events.push({ ...terms, action: 'submit', side: 'sell' });
  if (net === 'pending') return;
  const receipt = { quotedAt: at, timestamp: at + hour, side: 'sell' as const, fee: '0.1' };
  if (net === 'failed' || net === 'slippage') {
    t.failed.push({ ...receipt, reason: net });
    return;
  }
  t.fills.push({
    ...receipt,
    input,
    output,
    swapFeeXor: '0.01',
    ...(net === 'partial' ? { partial: true as const } : { roundTripNetXor: net }),
  });
  t.heldDai = net === 'partial' ? '5' : '0';
}

it('keeps early losses apart from the exact unsold debit after a partial, a failed sale and a pending retry', () => {
  const t = trace();
  buy(t, 0, 'failed');
  buy(t, 2);
  sell(t, 5, '1.4', 'slippage');
  sell(t, 7, '1.3', '-0.1');
  buy(t, 300);
  sell(t, 312, '0.6', 'partial');
  sell(t, 318, '0.8', 'slippage');
  sell(t, 335, '0.9', 'pending');
  const a = horizonAccount(t, '-0.2');
  expect(a.grant).toMatchObject({
    completed: 1,
    losses: 1,
    unsold: true,
    pending: true,
    cashXor: '-0.8',
    feesXor: '0.74',
    inventoryMarkXor: '0.6',
  });
  expect(a.risks).toMatchObject([
    {
      lot: 1,
      status: 'loss',
      cause: 'failedOrderFees',
      cashXor: '-0.1',
      markedXor: '-0.1',
      inventoryMarkXor: '0',
      failedBuyFeesXor: '0.1',
      failedSaleFeesXor: '0.1',
      hoursAfterLastFailure: 2,
    },
    {
      lot: 2,
      status: 'unsold',
      cause: 'pendingSale',
      pending: true,
      buyHoursLeft: 35,
      bidHoursLeft: 36,
      heldDai: '5',
      partialSales: 1,
      lastFailedExitHoursLeft: 17,
      lastFailureReason: 'slippage',
      cashXor: '-0.7',
      debitXor: '0.7',
      markedXor: '-0.1',
      inventoryMarkXor: '0.6',
      feesXor: '0.32',
    },
  ]);
  expect(() => horizonAccount(t, '-0.81')).toThrow(/mark/);
  t.fills[1].roundTripNetXor = '0';
  expect(() => horizonAccount(t, '-0.2')).toThrow(/Lot cash/);
});

it('classifies turnover losses, exact fee losses and independent failed bids after closure', () => {
  const t = trace();
  buy(t, 1);
  sell(t, 4, '0.95', '-0.25');
  buy(t, 6);
  sell(t, 9, '1.199999999999999999', '-0.000000000000000001');
  buy(t, 20, 'failed');
  const a = horizonAccount(t, '-0.350000000000000001');
  expect(a.grant.unattachedFeesXor).toBe('0.1');
  expect(riskSummary(a.risks)).toMatchObject({
    lots: 2,
    starts: 1,
    cashXor: '-0.250000000000000001',
    causes: { proceedsBelowPrincipal: { lots: 1 }, networkFees: { lots: 1, cashXor: '-0.000000000000000001' } },
  });
  expect(() => horizonAccount(t, '0')).toThrow(/mark/);
});

it('distinguishes no sale, last submission failures and partial-only exits while counting repeated hours', () => {
  const states = ['noSaleSubmitted', 'staleSale', 'failedSale', 'partialExit'].map((cause, i) => {
    const t = trace();
    t.startMs = i * 24 * hour;
    buy(t, 100, 'add');
    if (i) sell(t, 200, '1.3', i === 1 ? 'slippage' : 'failed');
    if (i === 3) sell(t, 240, '0.7', 'partial');
    const [r] = horizonAccount(t, '0').risks;
    expect(r.cause).toBe(cause);
    return r;
  });
  expect(riskSummary(states)).toMatchObject({
    lots: 4,
    starts: 4,
    added: 4,
    buys: { distinct: 1, repeats: 3 },
    lastFailedExits: { distinct: 1, repeats: 2 },
    afterFailedExit: 3,
    partial: 1,
  });
});

it('prices an added order once even when the same account also advances a sale', () => {
  const s = trace('screen'),
    t = trace();
  buy(s, 1, 'pass');
  buy(t, 1, 'add');
  sell(t, 6, '1.6', '0.4', true);
  const changes = horizonChanges(horizonAccount(s, '0'), horizonAccount(t, '0.4'));
  expect(changes).toMatchObject([
    { match: 'matched', kind: 'add', receipt: 'filled', cashDeltaXor: '0.4' },
    { match: 'prefix', kind: 'advance', screen: null, cashDeltaXor: null },
  ]);
  expect(horizonImpact(changes)).toMatchObject({
    decisions: 2,
    matched: 1,
    cashDeltaXor: '0.4',
    screen: { idle: 1 },
    candidate: { completed: 1 },
  });
  expect(() => horizonImpact([changes[0], changes[0]])).toThrow(/Repeated matched/);
});

it('accounts for a later replacement after a veto and suppresses an unmatched history', () => {
  const s = trace('screen'),
    t = trace('horizonEntry');
  buy(s, 1);
  sell(s, 5, '1.1', '-0.1');
  buy(t, 1, 'veto');
  buy(t, 3, 'veto');
  buy(t, 6);
  const changes = () => horizonChanges(horizonAccount(s, '-0.1'), horizonAccount(t, '-0.2'));
  expect(horizonImpact(changes())).toMatchObject({
    decisions: 2,
    matched: 1,
    replacement: 1,
    cashDeltaXor: '-1',
    markedDeltaXor: '-0.1',
    screen: { losses: 1 },
    candidate: { unsold: 1 },
  });
  t.history.push({ knownAt: 0 });
  expect(changes().every((r) => r.match === 'history' && r.screen === null)).toBe(true);
});

it('matches a signed earlier sale to the same lot and validates exact terms', () => {
  const s = trace('screen'),
    t = trace('horizonExit');
  buy(s, 1);
  buy(t, 1);
  sell(s, 330, '1', '-0.2');
  sell(t, 5, '1.5', '0.3', true);
  const changes = () => horizonChanges(horizonAccount(s, '-0.2'), horizonAccount(t, '0.3'));
  expect(changes()).toMatchObject([{ kind: 'advance', match: 'matched', cashDeltaXor: '0.5' }]);
  t.decisions[1].minimum = '1';
  expect(changes).toThrow(/Early sale changed/);
});

it('retains zero refusals, matches controls and validates fees over the four synthetic ledgers', () => {
  const mock = vi.spyOn(attribution, 'horizonFiles').mockImplementation((_root, arm) => {
    const records: Trace[] = [],
      csv = ['header'];
    for (const scenario of ['direct', 'delay', 'delayHalf'])
      for (let i = 0; i < 177; i++) {
        const accepted = i < 117,
          phase = i < 10 || (i >= 117 && i < 121) ? 0 : 1,
          startMs = i * 24 * hour;
        const t = { ...trace(arm), scenario, phase, startMs };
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
    const report = horizonOutcomes('unused');
    expect(report.summary).toHaveLength(24);
    expect(report.summary[0]).toMatchObject({ scheduled: 14, accepted: 10, loss: { lots: 0 }, unsold: { lots: 0 } });
    expect(report.risks).toEqual([]);
    expect(report.changes).toEqual([]);
    const original = attribution.horizonFiles('unused', 'screen');
    mock.mockReturnValueOnce({
      ...original,
      csv: original.csv.replace('screen,accepted,0,0,0', 'screen,accepted,0,0,1'),
    });
    expect(() => horizonOutcomes('unused')).toThrow(/Grant fees mismatch/);
  } finally {
    mock.mockRestore();
  }
});
