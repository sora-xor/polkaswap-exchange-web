import { describe, expect, it } from 'vitest';
import { BotFlagged, faultReason } from '@/features/bot-trading/execution-faults';

describe('a failure that the executor already stored', () => {
  it('is an error with the reason as its message', () => {
    const failure = new BotFlagged('bots.errors.receipt');
    expect(failure).toBeInstanceOf(Error);
    expect(failure).toBeInstanceOf(BotFlagged);
    expect(failure.message).toBe('bots.errors.receipt');
    expect(failure.name).toBe('BotFlagged');
  });

  it('says whether the ledger already holds the reason', () => {
    expect(new BotFlagged('bots.errors.receipt').logged).toBe(false);
    expect(new BotFlagged('bots.errors.receipt', true).logged).toBe(true);
  });
});

describe('the reason that may be shown', () => {
  it.each(['bots.errors.receipt', 'bots.errors.noProgress', 'bots.events.paused'])('keeps the known key %s', (key) => {
    expect(faultReason(new Error(key))).toBe(key);
    expect(faultReason(new BotFlagged(key, true))).toBe(key);
  });

  it.each([
    new Error('disconnected'),
    new Error('bots.errors.'),
    new Error('bots.other.key'),
    'bots.errors.receipt',
    null,
  ])('gives the general message for %j', (failure) => {
    expect(faultReason(failure)).toBe('bots.errors.operation');
  });
});
