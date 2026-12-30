/**
 * Offline hindsight diagnostic for the daily starts in pairs-compare.ts.
 * Run with yarn tsx scripts/bots/pairs-capacity.ts. Read only the development manifest.
 * The optional --five-minutes and --slow-fill waits match pairs-compare.ts.
 * Use --intrahour to consider every observed quote after the minimum wait and v14's
 * one-day cutoff. This deliberately ignores signal, poll and signing restrictions.
 *
 * Count starts permitting at least one successful buy and whole-lot sale under recorded execution.
 * Give each start perfect timing, skip every failure and ignore signals, projected recoveries and
 * their sizing limits. This optimistic count bounds coverage for these particular recorded pools
 * and execution rules. It cannot predict live opportunities or choose trades for the app.
 *
 * Each group also reports withoutTimelyDepth. These starts have no eligible purchase quote
 * with room for the minimum order at the pool share cap and a recorded fill within the time
 * limit. Gaps in history or fill data can contribute. This check precedes price, slippage,
 * opening allowance and exit checks.
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import {
  PAIR_FIRST_ENTRY_HOURS,
  PAIR_MARGIN_BPS,
  PAIR_MIN_ORDER,
  PAIR_ORDER_STEP,
  PAIR_POOL_FEE_BPS,
  PAIR_POOL_SHARE_BPS,
  PAIR_WINDOW,
  decidePair,
  fitsPairMinimum,
  pairBuy,
  pairFeesAhead,
  pairPrice,
  pairPurchaseLimit,
  pairSaleLimit,
  pairSell,
  type PairLot,
  type PairPool,
} from '@/features/bot-trading/pair-rule';
import {
  BUDGET,
  COSTS,
  HOUR,
  LATE_MS,
  MAX_ORDER,
  RESERVE,
  REPLAY_WAITS,
  replayDelay,
  RULE,
  SESSION_HOURS,
  buildSeries,
  parseRows,
  sampleAfter,
  type Series,
} from './pairs-study';

const BPS = 10_000n;
const kept = BPS - PAIR_POOL_FEE_BPS;
const margin = BPS + PAIR_MARGIN_BPS;
const fixed = COSTS.buyFee * margin + COSTS.sellFee * BPS;

interface Execution {
  hour: number;
  close?: PairPool;
  quote: PairPool;
  fill: PairPool;
}

/** The hourly study requires the first quote. The optimistic intrahour study allows any later quote. */
function recordedHours(series: Series, delay: keyof typeof REPLAY_WAITS, intrahour: boolean): Execution[] {
  const { quoteMs, fillMs } = REPLAY_WAITS[delay];
  let history = 0;
  const opportunities: Execution[] = [];
  let first = 0;
  for (const [hour, close] of series.hours.entries()) {
    history = close ? history + 1 : 0;
    if (!close || history < PAIR_WINDOW) continue;
    const at = series.start + hour * HOUR;
    while (first < series.samples.length && series.samples[first].at < at + quoteMs) first++;
    for (let index = first; index < series.samples.length; index++) {
      const quote = series.samples[index];
      if (intrahour ? quote.at >= at + HOUR : quote.at - at > LATE_MS) break;
      const fill = sampleAfter(series.samples, quote.at + fillMs);
      if (fill && fill.at - quote.at <= LATE_MS)
        opportunities.push({ hour, close: intrahour ? undefined : close, quote, fill });
      if (!intrahour) break;
    }
  }
  return opportunities;
}

/**
 * Skip unprofitable pairs of hours before searching the size grid. Without rounding, input t
 * at the buy fill yields a minimum sale output A*t/(B+D*t) after pool fees and sale slippage.
 * This can only overstate the integer output. To reach (margin*t+fixed)/BPS for any positive t,
 * margin*D*t² - gap*t + fixed*B must be nonpositive. Keep ties for the exact checks below.
 */
function couldPay(buy: PairPool, sell: PairPool): boolean {
  const a = sell.xor * buy.token * kept * kept * (BPS - COSTS.slippageBps);
  const b = sell.token * buy.xor * BPS ** 3n;
  const d = (sell.token + buy.token) * kept * BPS ** 2n;
  const gap = a * BPS - margin * b - fixed * d;
  return gap > 0n && gap * gap >= 4n * margin * d * fixed * b;
}

/** A close only needs room for a minimum order. The executable order is sized again on the quote. */
function purchases(buy: Execution) {
  const lots: Array<PairLot & { quoted: bigint }> = [];
  const limit = (buy.quote.xor * PAIR_POOL_SHARE_BPS) / BPS;
  for (let principal = PAIR_MIN_ORDER; principal <= limit && principal <= MAX_ORDER; principal += PAIR_ORDER_STEP) {
    const quoted = pairBuy(buy.quote, principal);
    const tokens = pairBuy(buy.fill, principal);
    if (tokens > 0n && tokens >= (quoted * (BPS - COSTS.slippageBps)) / BPS)
      lots.push({ principal, tokens, buyFee: COSTS.buyFee, quoted });
  }
  return lots;
}

/** Remove only the exit price signal. Retain both impact and margin checks and the quoted minimum. */
function canSell(lot: PairLot, sell: Execution): boolean {
  if (sell.close && !decidePair(sell.close, pairPrice(sell.close), lot, 0n, COSTS)) return false;
  const decision = decidePair(sell.quote, pairPrice(sell.quote), lot, 0n, COSTS);
  return decision?.side === 'sell' && pairSell(sell.fill, lot.tokens) >= decision.minimum;
}

/** Search each pair of hours once across overlapping starts, preserving each opening token allowance. */
function capacityStarts(series: Series, delay: keyof typeof REPLAY_WAITS, intrahour: boolean) {
  const starts: Array<{
    from: number;
    end: number;
    sale: bigint;
    purchase: bigint;
    hasTimelyDepth: boolean;
    possible: boolean;
  }> = [];
  for (let from = 168; from + SESSION_HOURS <= series.hours.length; from += 24) {
    const opening = series.hours[from];
    if (!opening) throw new Error('Missing opening pool for the review.');
    const sale = pairSaleLimit(opening, BUDGET);
    starts.push({
      from,
      end: from + SESSION_HOURS,
      sale,
      purchase: pairPurchaseLimit(sale),
      hasTimelyDepth: false,
      possible: false,
    });
  }
  const funded = RESERVE >= pairFeesAhead(COSTS, false);
  const opportunities = recordedHours(series, delay, intrahour);
  const cutoff = intrahour ? PAIR_FIRST_ENTRY_HOURS : RULE.lastEntryHours;
  for (const [index, buy] of opportunities.entries()) {
    if (!fitsPairMinimum(buy.quote)) continue;
    const pending = starts.filter((s) => !s.possible && s.from <= buy.hour && buy.hour < s.end - cutoff);
    for (const start of pending) start.hasTimelyDepth = true;
    if (!funded || !pending.length || (buy.close && !fitsPairMinimum(buy.close))) continue;
    let lots: ReturnType<typeof purchases> | undefined;
    for (let next = index + 1; next < opportunities.length; next++) {
      const sell = opportunities[next];
      if (!pending.some((s) => !s.possible && sell.hour < s.end)) break;
      if (sell.hour === buy.hour || !couldPay(buy.fill, sell.quote) || (sell.close && !couldPay(buy.fill, sell.close)))
        continue;
      lots ??= purchases(buy);
      if (!lots.length) break;
      // Both quoted and filled token outputs increase with order size. If this smallest winner
      // exceeds a start's allowance, every larger order for this pair of hours does too.
      const winner = lots.find((lot) => canSell(lot, sell));
      if (!winner) continue;
      for (const s of pending) {
        if (sell.hour < s.end && winner.quoted <= s.purchase && winner.tokens <= s.sale) s.possible = true;
      }
    }
  }
  return starts;
}

/** Count daily sessions once per pair. Later sessions must start on or after the comparison split. */
export function pairCapacity(
  markets: Record<string, Series>,
  split: number,
  delay: keyof typeof REPLAY_WAITS = 'standard',
  intrahour = false
) {
  const starts = Object.entries(markets).flatMap(([symbol, series]) =>
    capacityStarts(series, delay, intrahour).map(({ from, possible, hasTimelyDepth }) => ({
      symbol,
      possible,
      hasTimelyDepth,
      later: series.start + from * HOUR >= split,
    }))
  );
  const count = (runs: typeof starts) => ({
    sessions: runs.length,
    possible: runs.filter((s) => s.possible).length,
    withoutTimelyDepth: runs.filter((s) => !s.hasTimelyDepth).length,
  });
  const summarize = (runs: typeof starts) => ({
    daily: count(runs),
    later: count(runs.filter((s) => s.later)),
  });
  return {
    ...summarize(starts),
    withoutVAL: summarize(starts.filter((s) => s.symbol !== 'VAL')),
    pairs: Object.fromEntries(
      Object.keys(markets).map((symbol) => [symbol, summarize(starts.filter((s) => s.symbol === symbol))])
    ),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = 'docs/reports/smart-pairs';
  const { files } = JSON.parse(readFileSync(`${dir}/development.json`, 'utf8')) as { files: string[] };
  const data = parseRows(
    files.map((name) => {
      if (!/^development-\w+$/.test(name)) throw new Error('Development files only.');
      return readFileSync(`${dir}/data/${name}.ndjson`, 'utf8');
    })
  );
  const markets = Object.fromEntries(
    ['DAI', 'KUSD', 'VAL', 'ETH'].map((symbol) => [symbol, buildSeries(data, 'XOR/' + symbol)])
  );
  console.log(
    JSON.stringify(
      pairCapacity(markets, Date.UTC(2026, 8, 19, 1), replayDelay(process.argv), process.argv.includes('--intrahour')),
      null,
      2
    )
  );
}
