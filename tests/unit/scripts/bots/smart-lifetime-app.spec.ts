// @vitest-environment node
/** What the shipped ledger does today with a broadcast order that never reaches a block.
 * These tests describe current behaviour for docs/reports/smart-lifetime. They change nothing. */
import { expect, it } from 'vitest';
import { pendingOrder } from '@/features/bot-trading/policy';
import { cancelLocallyUnbroadcastSubmittedOrder, reserveOrder, settleOrder } from '@/features/bot-trading/storage';
import type { BotDefinition, BotOrder } from '@/features/bot-trading/types';

type Ledger = Parameters<typeof settleOrder>[0];
const account = 'cnTestAccount';
const order = (id: string, status: BotOrder['status'], botId = 'one') =>
  ({
    id,
    intentId: 'intent-' + id,
    botId,
    account,
    network: 'sora',
    status,
    txHash: '0x' + 'a'.repeat(64),
    signedEnvelopeDigest: '0x' + 'b'.repeat(64),
  }) as unknown as BotOrder;
const ledger = (...orders: BotOrder[]) =>
  ({
    bots: ['one', 'two'].map((id) => ({ id, account, network: 'sora', mode: 'live', status: 'running' })),
    orders,
  }) as unknown as Ledger & { bots: BotDefinition[]; orders: BotOrder[] };

it('keeps a submitted order pending without a finalized receipt', () => {
  const state = ledger(order('lost', 'submitted'));
  const nothing = { success: false, outputCodec: '0', actualFeeCodec: '0' };
  for (const result of [nothing, { ...nothing, unbroadcast: true }])
    expect(() => settleOrder(state, 'lost', result as Parameters<typeof settleOrder>[2])).toThrow(
      'bots.errors.receipt'
    );
  expect(state.orders[0].status).toBe('submitted');
  expect(pendingOrder(state.orders[0])).toBe(true);
});

it('blocks every other live bot of the same account while that order is pending', () => {
  const state = ledger(order('lost', 'submitted'));
  for (const botId of ['one', 'two'])
    expect(() => reserveOrder(state, order('next', 'reserved', botId), {})).toThrow('bots.errors.pending');
  // Another account gets past this check and stops at a later one.
  const other = { ...order('other', 'reserved'), account: 'cnOther' };
  expect(() => reserveOrder(state, other, {})).toThrow('bots.errors.session');
});

it('can only take back a submitted order before it was sent, which needs the live executor', () => {
  // Outside the executor nothing calls this after send. A signed order that was never submitted is released.
  expect(() => cancelLocallyUnbroadcastSubmittedOrder(ledger(order('x', 'signed')), 'x')).toThrow(
    'bots.errors.pending'
  );
});
