// @vitest-environment node
/** Synthetic ledgers only. */
import { expect, it, vi } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import * as files from '../../../../scripts/bots/smart-defer-attribution';
import { deferRetries, retryAccount, retryChanges, retryTotals } from '../../../../scripts/bots/smart-defer-retries';

type Trace = Parameters<typeof retryAccount>[0];
const hour = 3600000;
const unit = (s: string) => toCodec(s, 18);
function start(arm = 'defer'): Trace {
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
  const at = h * hour,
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

it('keeps strict winner-to-loss flips apart from zero, buy failures and recovered profits', () => {
  const t = start();
  order(t, 0, 'buy', 'miss');
  order(t, 2, 'buy', 'fill');
  order(t, 4, 'sell', 'miss');
  order(t, 6, 'sell', '-0.05', '1.35');
  order(t, 8, 'buy', 'fill');
  order(t, 10, 'sell', 'miss');
  order(t, 12, 'sell', '-0.1', '1.2');
  order(t, 14, 'buy', 'fill');
  order(t, 16, 'sell', 'miss');
  order(t, 18, 'sell', 'wait');
  order(t, 20, 'sell', 'miss');
  order(t, 22, 'sell', '0.1');
  order(t, 24, 'buy', 'miss');
  const result = retryTotals([retryAccount(t, '-0.15')]);
  expect(result).toMatchObject({
    completed: 3,
    losses: 2,
    winnerToLoss: 1,
    winnerToLossNetXor: '-0.05',
    winnerToLossFeesXor: '0.1',
    winnerToLossBeforeFeesXor: '0.05',
    flatToLoss: 1,
    failedSales: 4,
    firstMisses: 3,
    subsequentMisses: 1,
    failedSaleFeesXor: '0.4',
    retryMisses: 1,
    repeatedMissLots: 1,
    retryAttempts: 4,
    retryNetworkFeesXor: '0.4',
    retryPoolFeesXor: '0.03',
    retryFeesXor: '0.43',
    retryMissFeesXor: '0.1',
    recoveredWinners: 1,
    recoveredNetXor: '0.1',
    recoveredMissFeesXor: '0.2',
    closedCashXor: '-0.05',
    cashXor: '-0.15',
    unattachedFeesXor: '0.1',
  });
  t.fills[1].roundTripNetXor = '0';
  expect(() => retryAccount(t, '-0.15')).toThrow(/Lot cash/);
});

it('keeps pending retries unpaid, partial proceeds spendable and inventory marks separate', () => {
  const t = start();
  order(t, 0, 'buy', 'fill');
  order(t, 3, 'sell', 'miss');
  order(t, 6, 'sell', 'partial', '0.8');
  order(t, 8, 'sell', 'miss');
  order(t, 335, 'sell', 'pending');
  const account = retryAccount(t, '-0.1');
  const result = retryTotals([account, account]);
  expect(result).toMatchObject({
    firstMisses: 2,
    subsequentMisses: 2,
    retryAttempts: 4,
    retryMisses: 0,
    pendingRetries: 2,
    failedSaleHours: 2,
    retryHours: 2,
    failedSaleFeesXor: '0.4',
    retryFeesXor: '0.22',
    unsold: 2,
    completed: 0,
    heldDai: '10',
    heldAfterMissDai: '10',
    unsoldAfterMiss: 2,
    openCashXor: '-1.2',
    openMarkCreditXor: '1',
    openMarkedXor: '-0.2',
    openMissFeesXor: '0.4',
    losses: 0,
    winnerToLoss: 0,
  });
  t.heldDai = '10';
  expect(() => retryAccount(t, '-0.1')).toThrow(/Held DAI/);
});

it('distinguishes activated, replaced and later changed orders without double counting starts', () => {
  const idle = retryAccount(start(), '0');
  const t = start();
  order(t, 0, 'buy', 'fill');
  const open = retryAccount(structuredClone(t), '0');
  order(t, 4, 'sell', '0.3');
  const closed = retryAccount(t, '0.3');
  const other = start();
  order(other, 3, 'buy', 'miss');
  const displaced = retryAccount(other, '-0.1');
  const changes = retryChanges([
    { before: idle, after: open },
    { before: displaced, after: idle },
    { before: open, after: closed },
    { before: idle, after: idle },
    { before: displaced, after: closed },
  ]);
  expect(changes).toMatchObject({
    activated: { starts: 1, unsold: 1, heldDai: '10', cashXor: '-1.1' },
    newlyIdle: { starts: 1, cashXor: '0.1' },
    displaced: { starts: 1, filledStarts: 1, completed: 1, cashXor: '0.4' },
    laterOrders: { starts: 1, unsold: -1, cashXor: '1.4' },
    unchanged: { starts: 1, cashXor: '0' },
  });
});

it('checks all cohorts against synthetic grants including refusals and rejects missing receipts', () => {
  let omit = false;
  const read = vi.spyOn(files, 'deferFiles').mockImplementation((_, arm) => {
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
    const result = deferRetries('mock');
    expect(result.summary).toHaveLength(30);
    expect(result.comparisons).toHaveLength(36);
    expect(result.summary.every((r) => r.idle === (r.daily ? 117 : 10) && r.scheduled === (r.daily ? 177 : 14))).toBe(
      true
    );
    expect(result.comparisons.every((r) => r.byChange.unchanged.starts === (r.daily ? 117 : 10))).toBe(true);
    omit = true;
    expect(() => deferRetries('mock')).toThrow(/Missing trace/);
  } finally {
    read.mockRestore();
  }
});
