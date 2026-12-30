// @vitest-environment node
/** Synthetic receipts only. No wallet, clock, or historical market panel is used. */
import { describe, expect, it } from 'vitest';
import { observedBid } from '@/features/bot-trading/latency/observation';
import type { QuantFailedFill, QuantFill } from '@/features/bot-trading/quant-loop';
import { buyObservations, GrantHistory } from '../../../../scripts/bots/smart-latency-history';
import { bidRisk } from '../../../../scripts/bots/smart-latency-rule';

const HOUR = 3_600_000;
const GRANT = 336 * HOUR;
const START = 1_000 * HOUR;
const END = START + GRANT;

/** Keep the synthetic signal time distinct from the quote in both directions. */
function fill(quotedAt: number, lag = 0, side: QuantFill['side'] = 'buy'): QuantFill {
  return {
    decisionAt: quotedAt - HOUR / 4,
    quotedAt,
    timestamp: quotedAt + lag,
    side,
    input: '1',
    output: '2',
    fee: '0.1',
    price: '0.5',
    pnlPercent: '0',
    impactPercent: '1',
  };
}

/** A paid rejection has no fill, regardless of the inclusion time. */
function rejection(quotedAt: number, lag: number, reason: QuantFailedFill['reason'] = 'slippage'): QuantFailedFill {
  return { decisionAt: quotedAt - HOUR / 4, quotedAt, timestamp: quotedAt + lag, side: 'buy', fee: '0.1', reason };
}

describe('Smart bid observation clocks', () => {
  it('keeps a same-block failed bid and separates inclusion from a late reconciliation', () => {
    const late = END + 9 * HOUR;
    expect(observedBid(START, START, START, true)).toEqual({
      headAt: START,
      includedAt: START,
      knownAt: START,
      failed: true,
    });
    expect(observedBid(START, START + 1, late, false)).toEqual({
      headAt: START,
      includedAt: START + 1,
      knownAt: late,
      failed: false,
    });
  });
  it('refuses invalid timestamps, inconsistent order and coercible failure flags', () => {
    for (const bad of [
      NaN,
      Infinity,
      -Infinity,
      0,
      -1,
      START + 0.1,
      Number.MAX_SAFE_INTEGER + 1,
      '1' as unknown as number,
    ]) {
      expect(observedBid(bad, START, END, true)).toBeUndefined();
      expect(observedBid(START, bad, END, false)).toBeUndefined();
      expect(observedBid(START, START, bad, true)).toBeUndefined();
    }
    expect(observedBid(START, START - 1, END, false)).toBeUndefined();
    expect(observedBid(START, END, END - 1, true)).toBeUndefined();
    for (const bad of ['false', 0, 1, undefined, null]) {
      expect(observedBid(START, START, END, bad as unknown as boolean)).toBeUndefined();
    }
  });
});

describe('Smart synthetic bid history', () => {
  it('merges fast and slow settled bids in receipt order, including paid failures and excluding sales and pending swaps', () => {
    const replay = {
      fills: [fill(START + 6 * HOUR, HOUR / 4), fill(START), fill(START + HOUR, 0, 'sell')],
      failedFills: [
        rejection(START + 5 * HOUR, 0, 'failed'),
        { ...rejection(START + 3 * HOUR, 0), side: 'sell' as const },
        rejection(START + 2 * HOUR, (3 * HOUR) / 4),
      ],
      pendingSwap: true,
    };
    const before = structuredClone(replay);
    const result = buyObservations(START, replay);
    expect(result).toEqual([
      { headAt: START, includedAt: START, knownAt: START + HOUR, failed: false },
      { headAt: START + 2 * HOUR, includedAt: START + (11 * HOUR) / 4, knownAt: START + (15 * HOUR) / 4, failed: true },
      { headAt: START + 5 * HOUR, includedAt: START + 5 * HOUR, knownAt: START + 6 * HOUR, failed: true },
      {
        headAt: START + 6 * HOUR,
        includedAt: START + (25 * HOUR) / 4,
        knownAt: START + (29 * HOUR) / 4,
        failed: false,
      },
    ]);
    expect(result.every(Object.isFrozen)).toBe(true);
    expect(replay).toEqual(before);
    expect(buyObservations(START, { ...replay, fills: [], failedFills: [] })).toEqual([]);
  });

  it('refuses missing quotes, trades outside the grant, overlapping submissions and impossible clocks', () => {
    for (const fills of [
      [{ ...fill(START), quotedAt: undefined }],
      [fill(START - 1, HOUR)],
      [fill(END - 1, 1)],
      [fill(START + 1, -1)],
      [fill(START, HOUR), fill(START + HOUR)],
      [fill(START), fill(START)],
    ]) {
      expect(() => buyObservations(START, { fills })).toThrow();
    }
    expect(() =>
      buyObservations(START, { fills: [fill(START, HOUR)], failedFills: [rejection(START + 1, HOUR)] })
    ).toThrow();
  });

  it('isolates stress paths, panels and phases even when their calendar times coincide', () => {
    const bank = new GrantHistory();
    const late = bank.open('one', 0, 'slow', START);
    const fast = bank.open('one', 0, 'fast', START);
    const shifted = bank.open('one', 1, 'slow', START);
    const second = bank.open('two', 0, 'slow', START);
    late.close({ fills: [], failedFills: [rejection(START + HOUR, HOUR)] });
    second.close({ fills: [] });
    shifted.close({ fills: [fill(START + 4 * HOUR, HOUR / 4)] });
    fast.close({ fills: [fill(START + 3 * HOUR)] });
    expect(bank.open('one', 0, 'slow', END).history).toEqual([
      observedBid(START + HOUR, START + 2 * HOUR, START + 3 * HOUR, true),
    ]);
    expect(bank.open('one', 0, 'fast', END).history).toEqual([
      observedBid(START + 3 * HOUR, START + 3 * HOUR, START + 4 * HOUR, false),
    ]);
    expect(bank.open('one', 1, 'slow', END).history).toEqual([
      observedBid(START + 4 * HOUR, START + (17 * HOUR) / 4, START + (21 * HOUR) / 4, false),
    ]);
    expect(bank.open('two', 0, 'slow', END).history).toEqual([]);
  });

  it('expires at exactly one grant of age, rolls over finalized bids and never mutates an old snapshot', () => {
    const bank = new GrantHistory();
    const first = bank.open('one', 13, 'mixed', START);
    expect(first.history).toEqual([]);
    first.close({ fills: [fill(START), fill(START + 1)], failedFills: [rejection(END - 2 * HOUR, HOUR)] });
    const next = bank.open('one', 13, 'mixed', END);
    const snapshot = [
      observedBid(START + 1, START + 1, START + 1 + HOUR, false),
      observedBid(END - 2 * HOUR, END - HOUR, END, true),
    ];
    expect(next.history).toEqual(snapshot);
    expect(Object.isFrozen(next.history)).toBe(true);
    next.close({ fills: [fill(END + HOUR)] });
    const third = bank.open('one', 13, 'mixed', END + GRANT);
    expect(third.history).toEqual([observedBid(END + HOUR, END + HOUR, END + 2 * HOUR, false)]);
    third.close({ fills: [] });
    expect(bank.open('one', 13, 'mixed', END + GRANT * 2).history).toEqual([]);
    expect(next.history).toEqual(snapshot);
  });

  it('carries a late report but uses it only for decisions strictly after reconciliation', () => {
    const bank = new GrantHistory();
    bank.open('one', 0, 'lag', START).close({ fills: [], failedFills: [rejection(END - HOUR, 1)] });
    const { history } = bank.open('one', 0, 'lag', END);
    expect(history).toEqual([observedBid(END - HOUR, END - HOUR + 1, END + 1, true)]);
    expect(bidRisk(END, history)).toEqual(bidRisk(END));
    expect(bidRisk(END + 1, history)).toEqual(bidRisk(END + 1));
    expect(bidRisk(END + 2, history)).toMatchObject({ samples: 1, failed: 1 });
    expect(bidRisk(END - HOUR + GRANT, history)).toMatchObject({ samples: 1, failed: 1 });
    expect(bidRisk(END - HOUR + GRANT + 1, history)).toMatchObject({ samples: 0, failed: 0 });
  });

  it('prevents concurrent opens, backdating, and a stale handle replacing a later history', () => {
    const bank = new GrantHistory();
    const open = (at: number) => bank.open('one', 0, 'slow', at);
    const first = open(START);
    expect(() => open(END)).toThrow();
    first.close({ fills: [fill(START + HOUR)] });
    expect(() => open(END - 1)).toThrow();
    expect(() => open(START - 1)).toThrow();
    const second = open(END);
    expect(() => first.close({ fills: [] })).toThrow();
    expect(second.history).toHaveLength(1);
    second.close({ fills: [fill(END + HOUR)] });
    expect(() => second.close({ fills: [] })).toThrow();
    expect(open(END + GRANT).history).toEqual([observedBid(END + HOUR, END + HOUR, END + 2 * HOUR, false)]);
  });

  it('rejects unkeyed grants, invalid phases and unsafe time bounds', () => {
    const bank = new GrantHistory();
    expect(() => bank.open('', 0, 'ok', START)).toThrow();
    expect(() => bank.open('ok', 0, '', START)).toThrow();
    for (const phase of [-1, 14, 0.5, NaN]) expect(() => bank.open('ok', phase, 'ok', START)).toThrow();
    for (const at of [-1, 0, NaN, START + 0.5, Number.MAX_SAFE_INTEGER]) {
      expect(() => bank.open('ok', 0, 'ok', at)).toThrow();
      expect(() => buyObservations(at, { fills: [] })).toThrow();
    }
  });
});
