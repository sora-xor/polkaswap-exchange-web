import { describe, expect, it } from 'vitest';
import {
  PAIR_POOL_FEE_BPS,
  PAIR_WINDOW,
  decidePair,
  pairBuy,
  pairPrice,
  type PairPool,
} from '@/features/bot-trading/pair-rule';
import { pairCapacity } from '../../../../scripts/bots/pairs-capacity';
import {
  COSTS,
  HOUR,
  LATE_MS,
  MAX_ORDER,
  RULE,
  SESSION_HOURS,
  type Series,
} from '../../../../scripts/bots/pairs-study';

const XOR = 10n ** 18n;
const OPEN = 168;
const END = OPEN + SESSION_HOURS;
const BUY = { xor: 100n * XOR, token: 100n * XOR };
const SALE = { ...BUY, xor: 150n * XOR };

interface Hour {
  hour: number;
  close: PairPool;
  quote?: PairPool;
  fill?: PairPool;
  quoteDelay?: number;
  fillDelay?: number;
}

/** Only two hours have intrahour samples. Other closes build history without permitting orders. */
function market(buy: Partial<Hour> = {}, sale: Partial<Hour> = {}, starts = 1): Series {
  const length = END + (starts - 1) * 24;
  const hours = Array.from({ length }, (_, i) => ({ at: i * HOUR, ...BUY }));
  const samples: Series['samples'] = [];
  for (const item of [
    { hour: 200, close: BUY, ...buy },
    { hour: END - 1, close: SALE, ...sale },
  ]) {
    const { hour, close, quote = close, fill = quote, quoteDelay = RULE.quoteMs, fillDelay = RULE.fillMs } = item;
    hours[hour] = { at: hour * HOUR, ...close };
    const at = hour * HOUR + quoteDelay;
    samples.push({ at, ...quote }, { at: at + fillDelay, ...fill });
  }
  return { start: 0, hours, samples: [...hours, ...samples].sort((a, b) => a.at - b.at) };
}

/** Count one market's successful starts. */
function possible(series: Series) {
  return pairCapacity({ DAI: series }, 0).daily.possible;
}

describe('recorded pair capacity in hindsight', () => {
  it('can search later quotes and a first entry with more than one day remaining', () => {
    const later = market({ hour: END - 25, quoteDelay: HOUR / 2 });
    const count = (series: Series) => pairCapacity({ DAI: series }, 0, 'standard', true).daily.possible;
    expect(possible(later)).toBe(0);
    expect(count(later)).toBe(1);
    expect(count(market({ hour: END - 24 }))).toBe(0);
    expect(count(market({ hour: END - 25, fillDelay: LATE_MS + 1 }))).toBe(0);
    later.hours[END - 26] = undefined;
    expect(count(later)).toBe(0);
  });

  it('keeps the one-decision-per-hour limit and checks the quoted sale without a close signal', () => {
    const same = market({ hour: OPEN }, { hour: OPEN, quoteDelay: HOUR / 2 });
    expect(pairCapacity({ DAI: same }, 0, 'standard', true).daily.possible).toBe(0);
    const spike = market({}, { close: BUY, quote: SALE, fill: SALE });
    expect(possible(spike)).toBe(0);
    expect(pairCapacity({ DAI: spike }, 0, 'standard', true).daily.possible).toBe(1);
  });
  it('uses the selected waits on both sides of a potential round trip', () => {
    const slow = { quoteDelay: 300_000, fillDelay: 300_000 };
    const markets = { DAI: market(slow, slow), KUSD: market({ fillDelay: 300_000 }, slow), ETH: market() };
    expect(pairCapacity(markets, 0).daily.possible).toBe(3);
    expect(pairCapacity(markets, 0, 'slow-fill').daily.possible).toBe(2);
    expect(pairCapacity(markets, 0, 'five-minutes').daily.possible).toBe(1);
  });

  it('checks the exact depth threshold on a timely quote before requiring a successful purchase or sale', () => {
    const threshold = (100n * XOR + 11n) / 12n;
    const enough = { ...BUY, xor: threshold };
    const shallow = { ...BUY, xor: threshold - 1n };
    const count = (series: Series) => pairCapacity({ ETH: series }, 0, 'standard', true).daily;
    const missing = { sessions: 1, possible: 0, withoutTimelyDepth: 1 };
    const noSale = { sessions: 1, possible: 0, withoutTimelyDepth: 0 };
    expect(count(market({ quote: shallow }))).toEqual(missing);
    expect(count(market({ quote: enough }, { close: enough }))).toEqual(noSale);
    expect(count(market({ quote: enough, fill: BUY }))).toEqual(noSale);
    expect(count(market({ quote: enough, fillDelay: LATE_MS + 1 }))).toEqual(missing);
    expect(count(market({ quote: enough, hour: END - 24 }))).toEqual(missing);
    const gap = market({ quote: enough });
    gap.hours[199] = undefined;
    expect(count(gap)).toEqual(missing);
    expect(pairCapacity({ ETH: market() }, 0, 'slow-fill', true).daily).toEqual(missing);
  });

  it('counts each overlapping start once and applies the same split to every market', () => {
    const dai = market({ hour: OPEN }, {}, 2);
    const val = market({}, {}, 2);
    expect(pairCapacity({ DAI: dai, VAL: val }, (OPEN + 24) * HOUR)).toEqual({
      daily: { sessions: 4, possible: 3, withoutTimelyDepth: 1 },
      later: { sessions: 2, possible: 1, withoutTimelyDepth: 1 },
      withoutVAL: {
        daily: { sessions: 2, possible: 1, withoutTimelyDepth: 1 },
        later: { sessions: 1, possible: 0, withoutTimelyDepth: 1 },
      },
      pairs: {
        DAI: {
          daily: { sessions: 2, possible: 1, withoutTimelyDepth: 1 },
          later: { sessions: 1, possible: 0, withoutTimelyDepth: 1 },
        },
        VAL: {
          daily: { sessions: 2, possible: 2, withoutTimelyDepth: 0 },
          later: { sessions: 1, possible: 1, withoutTimelyDepth: 0 },
        },
      },
    });
  });

  it('requires the exact 3% margin after both network fees, pool fees and sale slippage', () => {
    // At 12% of 8.34 XOR, only the minimum 1 XOR order fits the size grid.
    const buy = { ...BUY, xor: (834n * XOR) / 100n };
    const tokens = pairBuy(buy, XOR);
    const ceil = (n: bigint, d: bigint) => (n + d - 1n) / d;
    const target = 1_233_042_630_000_000_000n; // (1 + 0.100021) * 1.03 + 0.100021 XOR
    const afterFee = ceil(target * 10_000n, 10_000n - COSTS.slippageBps);
    const gross = ceil(afterFee * 10_000n, 10_000n - PAIR_POOL_FEE_BPS);
    const xor = ceil(gross * (SALE.token + tokens), tokens);
    expect(possible(market({ close: buy }, { close: { ...SALE, xor } }))).toBe(1);
    expect(possible(market({ close: buy }, { close: { ...SALE, xor: xor - 1n } }))).toBe(0);
  });

  it('finds an intermediate size when fixed fees rule out the minimum and impact rules out the maximum', () => {
    const sale = { ...SALE, xor: 119n * XOR };
    for (const principal of [XOR, MAX_ORDER]) {
      const lot = { principal, tokens: pairBuy(BUY, principal), buyFee: COSTS.buyFee };
      expect(decidePair(sale, pairPrice(sale), lot, 0n, COSTS)).toBeNull();
    }
    expect(possible(market({}, { close: sale }))).toBe(1);
  });

  it('respects the final entry cutoff, final sale hour and a gap in the last 48 closes', () => {
    const last = END - RULE.lastEntryHours - 1;
    expect(possible(market({ hour: last }))).toBe(1);
    expect(possible(market({ hour: last + 1 }))).toBe(0);
    expect(possible(market({}, { hour: END }, 2))).toBe(1);
    const gap = market();
    gap.hours[END - PAIR_WINDOW] = undefined;
    expect(possible(gap)).toBe(0);
    const missing = market();
    missing.hours[OPEN] = undefined;
    expect(() => possible(missing)).toThrow('Missing opening pool');
  });

  it('requires timely quotes and fills and rejects either fill below its minimum', () => {
    expect(possible(market({ quoteDelay: LATE_MS }, { fillDelay: LATE_MS }))).toBe(1);
    expect(possible(market({ quoteDelay: LATE_MS + 1 }))).toBe(0);
    expect(possible(market({}, { fillDelay: LATE_MS + 1 }))).toBe(0);
    expect(possible(market({ fill: { ...BUY, xor: 102n * XOR } }))).toBe(0);
    expect(possible(market({}, { fill: { ...SALE, xor: 145n * XOR } }))).toBe(0);
  });

  it('enforces pool share and sale impact at the close and the quote', () => {
    const shallow = { ...BUY, xor: 8n * XOR };
    const highImpact = { ...SALE, token: 5n * XOR };
    expect(possible(market({ close: shallow, quote: BUY }))).toBe(0);
    expect(possible(market({ quote: shallow }))).toBe(0);
    expect(possible(market({}, { close: highImpact, quote: SALE }))).toBe(0);
    expect(possible(market({}, { quote: highImpact }))).toBe(0);
    expect(possible(market({}, { close: BUY, quote: SALE }))).toBe(0);
    expect(possible(market({}, { quote: BUY }))).toBe(0);
  });

  it('applies each opening allowance to both the quoted amount and a better purchase fill', () => {
    const quoted = market({}, {}, 2);
    quoted.hours[OPEN] = { at: OPEN * HOUR, xor: 20n * XOR, token: XOR };
    expect(possible(quoted)).toBe(1);
    const better = market({ fill: { ...BUY, xor: 90n * XOR } }, {}, 2);
    better.hours[OPEN] = { at: OPEN * HOUR, xor: 20n * XOR, token: (102n * XOR) / 100n };
    expect(possible(better)).toBe(1);
  });
});
