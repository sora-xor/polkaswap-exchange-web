import { describe, expect, it } from 'vitest';
import {
  archivedReference,
  historyAt,
  LAST_ANCHOR,
  seriesBefore,
  type ReferenceRun,
} from '../../../../scripts/bots/smart-fillprice-data';
import { CAPITAL } from '../../../../scripts/bots/smart-fillprice-labels';
import type { Pool } from '../../../../scripts/bots/smart-fillprice-model';
import { HOUR, HOURS, PRIOR } from '../../../../scripts/bots/smart-validation-replay';

const UNIT = 10n ** 18n;
const book = (i: number): Pool => ({ x: BigInt(i + 1), t: BigInt(2 * i + 1) });
const S0 = 1700000 * HOUR;
/** Books numbered by absolute hour, so overlaps agree by construction. */
const window = (startMs: number) => ({
  startMs,
  books: Array.from({ length: PRIOR + HOURS }, (_, i) => book((startMs - S0) / HOUR + i)),
});

describe('fillprice data', () => {
  it('stitches overlapping windows and stops strictly before the cut', () => {
    const starts = [window(S0), window(S0 + 336 * HOUR), window(S0 + 5000 * HOUR)];
    const all = seriesBefore(starts, Infinity);
    expect(all.map((s) => s.books.length)).toEqual([838 + 336, 838]);
    expect(all[0].fromMs).toBe(S0 - PRIOR * HOUR);
    all[0].books.forEach((b, i) => expect(b).toEqual(book(i)));
    const cut = seriesBefore(starts, S0 + 10 * HOUR);
    expect(cut).toHaveLength(1);
    expect(cut[0].books).toHaveLength(PRIOR + 10); // hours -502 to 9
    expect(cut[0].books.at(-1)).toEqual(book(PRIOR + 9));
    expect(seriesBefore(starts, S0 - PRIOR * HOUR)).toEqual([]);
    const broken = window(S0 + 336 * HOUR);
    broken.books[0] = book(-1);
    expect(() => seriesBefore([window(S0), broken], Infinity)).toThrow('overlap');
  });

  it('returns only completed earlier books', () => {
    const s = window(S0);
    const h = historyAt(s, 7);
    expect(h.xs).toHaveLength(PRIOR);
    expect(h.xs.at(-1)).toBe(s.books[PRIOR + 6].x);
    expect(h.ts[0]).toBe(s.books[7].t);
    expect(historyAt(s, 7, 3).xs).toEqual(s.books.slice(PRIOR + 4, PRIOR + 7).map((b) => b.x));
    expect(() => historyAt(s, HOURS)).toThrow();
    expect(() => historyAt(s, 0, PRIOR + 1)).toThrow();
    expect(LAST_ANCHOR).toBe(311);
  });

  it('collects every eligible hour but only fresh distinct offers', () => {
    const shadow = (wallet: number, hour: number, minute: number, cash = CAPITAL) => ({
      startMs: S0,
      wallet,
      at: S0 + hour * HOUR + minute * 60000,
      source: 'ordinary',
      cash: String(cash),
      available: String(2n * UNIT),
      gross: String(UNIT),
      held: '5',
      x: '7',
      t: '9',
    });
    const trace = (wallet: number, hour: number) => ({ wallet, quotedAt: S0 + hour * HOUR });
    const run = {
      // Wallet 1 trades at hour 3, so its offer at hour 9 is no longer fresh.
      shadow: [shadow(1, 3, 0), shadow(2, 3, 0), shadow(3, 3, 30), shadow(1, 9, 0, CAPITAL - 1n)],
      control: {
        replay: { outcomes: [{ startMs: S0, traces: [trace(1, 3), trace(1, 12)] }] },
        checks: [
          { startMs: S0, wallet: 4, at: S0 + 20 * HOUR, input: String(UNIT), minimum: '5', quoteX: '7', quoteT: '9' },
        ],
        denials: [
          {
            side: 'buy',
            startMs: S0,
            wallet: 5,
            at: S0 + 30 * HOUR,
            input: '994',
            minimum: '5',
            quoteX: '7',
            quoteT: '9',
          },
          {
            side: 'sell',
            startMs: S0,
            wallet: 5,
            at: S0 + 31 * HOUR,
            input: '994',
            minimum: '5',
            quoteX: '7',
            quoteT: '9',
          },
        ],
      },
    } as unknown as ReferenceRun;
    const { offers, hours, records, stale } = archivedReference([{ startMs: S0 }], [run]);
    expect([...hours.get(S0)!].sort((a, b) => a - b)).toEqual([3, 9, 20, 30]);
    expect({ records, stale }).toEqual({ records: 6, stale: 1 });
    // The same quote half an hour later has one whole hour less to run.
    expect(offers.map((o) => [o.hour, o.hours, o.count])).toEqual([
      [3, 332, 2],
      [3, 331, 1],
      [20, 315, 1],
      [30, 305, 1],
    ]);
    expect(offers[3].gross).toBe(1000n); // 994 net of the 0.6% pool fee
    expect([...offers[2].sources]).toEqual(['watch']);
  });
});
