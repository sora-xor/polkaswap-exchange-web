/**
 * Replay of the Smart pair rule over the history that `pairs-collect.ts` saved.
 *
 * It scores the same module that the app trades with (`pair-rule.ts`), in token base units. A session is what one
 * user gets: 10 XOR for 14 days, 2 XOR of it kept for fees, one position at a time. At most one order per
 * completed hour. A close that calls for a trade asks for a quote a minute later, the rule decides
 * again on that quote, and the order fills another minute later. Both are pool states that were read from the chain.
 * A watched position can also trigger on a later quote. A fill below the order's minimum still costs the network fee.
 *
 * The bot's own swaps are not in the recorded pools. After a purchase the replay assumes that the pool returns to its
 * recorded path at once, so the bot gets no credit for the price it moved.
 *
 * This file reads `development-*.ndjson` only. `pairs-score.ts` opens the sealed file, once.
 */
import { existsSync, readFileSync } from 'node:fs';
import {
  usesPairRetest,
  PAIR_PREMIUM_HOURS,
  PAIR_REPEAT_HOLD_HOURS,
  PAIR_ACTIVE_HOLD_HOURS,
  PAIR_EARLY_REPEAT_HOURS,
  usesFreshPairSale,
  usesPairConfirmation,
  PAIR_HIGH_ENTRY_HOURS,
  PAIR_FIRST_ENTRY_HOURS,
  watchesPairDip,
  PAIR_SALE_LIFETIME_MS,
  PAIR_BOUNCE_HOURS,
  usesPairDeadline,
  PAIR_FADE_HOURS,
  PAIR_RECOVERY_HOURS,
  PAIR_RETEST_HOURS,
  PAIR_EXIT_ONLY_HOURS,
  PAIR_WINDOW,
  PAIR_WATCH_MS,
  pairDipEndMs,
  usesPairRetryChecks,
  usesPairSupport,
  waitForPairReentry,
  PAIR_DIP_LIFETIME_MS,
  pairDipRange,
  pairDipHours,
  pairDipLevel,
  pairWatchEndMs,
  pairWatchStartMs,
  pairSaleConfirmMs,
  allowsWatchedSale,
  type PairDipRange,
  watchesPairSale,
  decidePair,
  pairLevel,
  pairBuy,
  pairBuyLifetimeMs,
  pairFeesAhead,
  waitForPairRetry,
  pairPrice,
  pairResumedSale,
  usesPairQuietRecovery,
  canWatchPairDip,
  PAIR_TURN_HOURS,
  PAIR_FLOOR_HOURS,
  usesPairFlatRetest,
  PAIR_ACTIVE_POLICY,
  PAIR_OPENING_HOURS,
  PAIR_PLATEAU_HOURS,
  pairPurchaseLimit,
  pairSaleLimit,
  pairSell,
  type PairCosts,
  type PairLot,
  type PairPolicy,
  type PairPool,
} from '@/features/bot-trading/pair-rule';
import type { PairRow } from './pairs-collect';

const XOR = 10n ** 18n;
export const HOUR = 3_600_000;
export const SESSION_HOURS = 336;
export const BUDGET = 10n * XOR;
export const RESERVE = 2n * XOR;
/** The largest order that the user approves: the budget without the fee reserve. */
export const MAX_ORDER = BUDGET - RESERVE;
/** A fee observed on a live bot order of 209 bytes, rounded up. */
export const NETWORK_FEE = 100_021_000_000_000_000n;
export const COSTS: PairCosts = { buyFee: NETWORK_FEE, sellFee: NETWORK_FEE, slippageBps: 50n };
/** A close older than this is a gap in the data, not a price. */
const MAX_CLOSE_AGE = 40 * 60_000;

export interface Sample extends PairPool {
  at: number;
}
/** One pool: the state at every completed hour, and every state read from the chain, both in time order. */
export interface Series {
  hours: Array<Sample | undefined>;
  samples: Sample[];
  start: number;
}

/** Parse saved rows, drop repeated heights and sort them. Rows of two denominations never mix. */
export function parseRows(texts: readonly string[]): PairRow[] {
  const rows = new Map<number, PairRow>();
  for (const text of texts)
    for (const line of text.split('\n')) if (line) rows.set(JSON.parse(line).height, JSON.parse(line) as PairRow);
  const sorted = [...rows.values()].sort((a, b) => a.timestamp - b.timestamp);
  if (new Set(sorted.map(({ denominator }) => denominator)).size > 1) throw new Error('Rows of two denominations.');
  return sorted;
}

export function loadRows(names: readonly string[], folder = 'docs/reports/smart-pairs/data'): PairRow[] {
  return parseRows(
    names
      .map((name) => `${folder}/${name}.ndjson`)
      .filter(existsSync)
      .map((f) => readFileSync(f, 'utf8'))
  );
}

/** The pool's own history. An hour without a recent sample stays undefined and stops new purchases there. */
export function buildSeries(rows: readonly PairRow[], pool: string): Series {
  const samples = rows.flatMap((row) => {
    const pair = row.pools[pool];
    return pair ? [{ at: row.timestamp, xor: BigInt(pair[0]), token: BigInt(pair[1]) }] : [];
  });
  if (!samples.length) return { hours: [], samples, start: 0 };
  const start = Math.ceil(samples[0].at / HOUR) * HOUR;
  const hours: Series['hours'] = [];
  let index = 0;
  // The archive's hourly block can be up to a minute after the hour that it stands for.
  for (let at = start; at <= samples.at(-1)!.at + 60_000; at += HOUR) {
    while (index + 1 < samples.length && samples[index + 1].at <= at + 15_000) index++;
    hours.push(at - samples[index].at <= MAX_CLOSE_AGE ? samples[index] : undefined);
  }
  return { hours, samples, start };
}

export interface Session {
  result: bigint;
  spendable: bigint;
  buys: number;
  sales: number;
  failures: number;
  open: boolean;
  drawdownBps: number;
  gains: bigint[];
  trades: Array<{ side: 'buy' | 'sell'; hour: number; at: number; order: bigint }>;
  /** Hours that called for a trade but have no quote or fill within `LATE_MS`. The bot places no order in them. */
  late: number[];
  /** Hours whose quote or fill came more than `SLOW_MS` after its cue. The chain has closer blocks to read. */
  slow: number[];
}

export interface Rule {
  /** Opt in to a reviewed session with its opening sale cap. Omission preserves the original uncapped v1 study. */
  policy?: PairPolicy;
  /** Sensitivity check only. Fill every hour's signal at its minimum without using later samples. */
  minimumAtClose?: boolean;
  /** Ignore favorable moves between quote and execution while retaining worse fills and failed orders. */
  capImprovement?: boolean;
  /** Required signing time before the monitored quote expires. */
  watchLeadMs?: number;
  /** Optional signing time inside the ordinary hourly purchase deadline. */
  buyLeadMs?: number;
  /** Stress the old signing boundary even when a watched sale has a rolling deadline. */
  strictHour?: boolean;
  /** Shortest time from the hourly close to the quote, and from the quote to the fill. */
  quoteMs: number;
  fillMs: number;
  /** No purchase in the last hours of a session. */
  lastEntryHours: number;
  /** Share of the pool's XOR that competitors take ahead of every order, in basis points. */
  rivalBps: bigint;
}
export const RULE: Rule = { quoteMs: 60_000, fillMs: 60_000, lastEntryHours: PAIR_EXIT_ONLY_HOURS, rivalBps: 0n };
/** Keep the strategy comparison and the separate capacity diagnostic on identical wait times. */
export const REPLAY_WAITS = {
  standard: { quoteMs: RULE.quoteMs, fillMs: RULE.fillMs },
  'five-minutes': { quoteMs: 300_000, fillMs: 300_000 },
  'slow-fill': { quoteMs: RULE.quoteMs, fillMs: 300_000 },
  'slow-fill-plus-signing': { quoteMs: RULE.quoteMs, fillMs: 310_000, watchLeadMs: 10_000, buyLeadMs: 10_000 },
  'six-minute-fill': { quoteMs: RULE.quoteMs, fillMs: 360_000 },
} as const;

/** Select a single delay scenario from the offline command line. */
export function replayDelay(args: readonly string[]): keyof typeof REPLAY_WAITS {
  const choices = (Object.keys(REPLAY_WAITS) as (keyof typeof REPLAY_WAITS)[]).filter((key) =>
    args.includes(`--${key}`)
  );
  if (choices.length > 1) throw new Error('Choose either the standard waits or one delay scenario.');
  return choices[0] ?? 'standard';
}

/** The bot places no order when a quote or fill comes later than this after its cue. */
export const LATE_MS = 10 * 60_000;
/** A quote or fill later than this after its cue means that the closer block has not been read yet. */
export const SLOW_MS = 3 * 60_000;

/** The first recorded state at or after `at`. */
export function sampleAfter(samples: readonly Sample[], at: number): Sample | undefined {
  let low = 0;
  let high = samples.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (samples[middle].at < at) low = middle + 1;
    else high = middle;
  }
  return samples[low];
}

/** Move the pool as if someone had traded the same way first. */
function afterRival(pool: PairPool, side: 'buy' | 'sell', share: bigint): PairPool {
  if (!share) return pool;
  if (side === 'buy') {
    const input = (pool.xor * share) / 10_000n;
    return { xor: pool.xor + input, token: pool.token - (pool.token * input) / (pool.xor + input) };
  }
  const input = (pool.token * share) / 10_000n;
  return { xor: pool.xor - (pool.xor * input) / (pool.token + input), token: pool.token + input };
}

/** One 14-day session that starts at hour index `from`. */
export function runSession(series: Series, from: number, rule = RULE, costs = COSTS, hours = SESSION_HOURS): Session {
  return replaySession(series, from, rule, costs, hours);
}

type HourLevels = (
  holding: boolean,
  remaining: number,
  repeat: boolean,
  heldHours: number,
  retry: boolean
) => ReturnType<typeof pairLevel>;

/** Share only close-derived levels across replays of one fixed market and policy. A gap resets the 48-hour window. */
export function preparePairReplay(series: Series, policy: PairPolicy) {
  const closes: bigint[] = [];
  const checked = policy === 'pair-v8' || usesPairDeadline(policy);
  const patient = policy === 'pair-v7' || checked;
  const retests = policy === 'pair-v6' || patient;
  const entryBoundaries = retests
    ? [
        ...(usesPairRetest(policy) ? [PAIR_FIRST_ENTRY_HOURS] : []),
        PAIR_EXIT_ONLY_HOURS,
        ...(usesPairFlatRetest(policy) ? [PAIR_TURN_HOURS] : []),
        ...(policy === 'pair-v10' || policy === 'pair-v11' || watchesPairDip(policy) ? [PAIR_BOUNCE_HOURS] : []),
        PAIR_RETEST_HOURS,
        PAIR_PLATEAU_HOURS,
        PAIR_RECOVERY_HOURS,
        PAIR_FADE_HOURS,
        ...(policy === PAIR_ACTIVE_POLICY ? [PAIR_FLOOR_HOURS] : []),
        PAIR_EARLY_REPEAT_HOURS,
        PAIR_OPENING_HOURS,
      ]
    : policy === 'pair-v5'
      ? [PAIR_RECOVERY_HOURS]
      : [];
  const saleBoundaries = checked
    ? [
        1,
        PAIR_PREMIUM_HOURS,
        PAIR_FIRST_ENTRY_HOURS,
        PAIR_EXIT_ONLY_HOURS,
        PAIR_RETEST_HOURS,
        PAIR_RECOVERY_HOURS,
        PAIR_EARLY_REPEAT_HOURS,
      ]
    : patient
      ? [1, PAIR_EXIT_ONLY_HOURS]
      : [1];
  const holdBoundaries = [
    PAIR_REPEAT_HOLD_HOURS,
    PAIR_ACTIVE_HOLD_HOURS,
    PAIR_EXIT_ONLY_HOURS,
    PAIR_RETEST_HOURS,
    PAIR_FADE_HOURS,
  ];
  const ranges = new Map<number, PairDipRange>();
  const levels = series.hours.map((pool, i): HourLevels | undefined => {
    if (!pool) {
      closes.length = 0;
      return undefined;
    }
    closes.push(pairPrice(pool));
    if (closes.length > PAIR_WINDOW) closes.shift();
    if (closes.length < PAIR_WINDOW) return undefined;
    const window = [...closes];
    if (watchesPairDip(policy)) {
      const range = pairDipRange(window, policy);
      if (range) ranges.set(i, range);
    }
    const cache = new Map<string, ReturnType<typeof pairLevel>>();
    return (holding, remaining, repeat, heldHours, retry) => {
      // The same close may be an opening buy, a repeat buy or the final chance to sell in another run.
      const key = holding
        ? `sell:${repeat}:${saleBoundaries.find((hours) => remaining <= hours)}:${holdBoundaries.find((hours) => heldHours < hours)}`
        : `buy:${retry}:${repeat && retests}:${entryBoundaries.find((hours) => remaining <= hours)}`;
      if (!cache.has(key))
        cache.set(key, pairLevel(window, policy, holding, remaining, repeat, heldHours, pool, retry));
      return cache.get(key);
    };
  });
  return (from: number, rule: Omit<Rule, 'policy'> = RULE, costs = COSTS, hours = SESSION_HOURS) =>
    replaySession(series, from, { ...rule, policy }, costs, hours, levels, ranges);
}

/**
 * Model the existing once-a-minute valuation polling after a delayed purchase. The hourly
 * level stays fixed. Choose the first executable quote before looking up its fill. A
 * missing or failed fill therefore never lets the next quote replace an earlier proposal.
 */
function watchedSaleQuote(
  samples: readonly Sample[],
  at: number,
  close: bigint,
  level: bigint,
  lot: PairLot,
  costs: PairCosts,
  rule: Rule,
  boughtAt: number,
  initial?: Sample
): Sample | undefined {
  if (initial && initial.at - at <= LATE_MS && decidePair(initial, level, lot, 0n, costs)) return initial;
  // The first decision must still be made in this hour. The executor needs a fresh
  // quote, an unchanged lot and time to sign before the earlier of both deadlines.
  const rolling = usesFreshPairSale(rule.policy) && !rule.strictHour;
  const lead = rule.watchLeadMs ?? 0;
  if (rolling && lead >= PAIR_SALE_LIFETIME_MS) return undefined;
  const cutoff = Math.min(pairWatchEndMs(rule.policy), rolling ? HOUR : HOUR - lead);
  for (const quote of monitoredQuotes(samples, at, rule, cutoff)) {
    if (quote.at - at < pairWatchStartMs(rule.policy, boughtAt)) continue;
    if (decidePair(quote, level, lot, 0n, costs))
      return allowsWatchedSale(rule.policy, quote.at - at, close, quote) ? quote : undefined;
  }
  return undefined;
}

/** Each observed pool can qualify once. Neither side sees the fill when choosing its quote. */
function* monitoredQuotes(
  samples: readonly Sample[],
  at: number,
  rule: Rule,
  cutoff: number,
  start = PAIR_WATCH_MS
): Generator<Sample> {
  const end = at + cutoff;
  const interval = 60_000;
  let cue = at + start;
  while (cue + rule.quoteMs < end) {
    const quote = sampleAfter(samples, cue + rule.quoteMs);
    if (!quote || quote.at >= end) break;
    // Jump over ticks that would return this identical sample, including gaps in the archive.
    cue += Math.floor((quote.at - cue - rule.quoteMs) / interval) * interval;
    if (quote.at - cue <= LATE_MS) yield quote;
    cue += interval;
  }
}

/** Simulate all decisions and fills afresh, optionally using precomputed hourly levels. */
function replaySession(
  series: Series,
  from: number,
  rule: Rule,
  costs: PairCosts,
  hours: number,
  levels?: readonly (HourLevels | undefined)[],
  ranges?: ReadonlyMap<number, PairDipRange>
): Session {
  const end = Math.min(from + hours, series.hours.length);
  const opening = series.hours[from];
  if (rule.policy && !opening) throw new Error('Missing opening pool for the review.');
  const saleLimit = rule.policy && opening ? pairSaleLimit(opening, BUDGET) : undefined;
  const maxTokens = saleLimit === undefined ? undefined : pairPurchaseLimit(saleLimit);
  const minimum = rule.minimumAtClose;
  const watchLead = rule.watchLeadMs ?? 0;
  if (minimum && rule.rivalBps) throw new Error('Minimum fills cannot simulate rival orders.');
  let cash = BUDGET;
  let paid = 0n;
  let lot: (PairLot & { failedFees: bigint }) | null = null;
  let busyUntil = 0;
  let peak = BUDGET;
  let worst = 0;
  let mark = BUDGET;
  const out: Session = {
    result: 0n,
    spendable: 0n,
    buys: 0,
    sales: 0,
    failures: 0,
    open: false,
    drawdownBps: 0,
    gains: [],
    trades: [],
    late: [],
    slow: [],
  };
  const least = (amount: bigint) => (amount * (10_000n - costs.slippageBps)) / 10_000n;
  for (let i = from; i < end; i++) {
    const pool = series.hours[i];
    if (!pool) continue;
    const at = series.start + i * HOUR;
    const heldHours = lot ? Math.floor((at - out.trades.at(-1)!.at) / HOUR) : 0;
    let level: ReturnType<typeof pairLevel>;
    let range = ranges?.get(i);
    const retry = usesPairSupport(rule.policy) && !out.buys && paid > 0n;
    if (levels) {
      level = levels[i]?.(!!lot, end - i, out.sales > 0, heldHours, retry);
    } else {
      const window = series.hours.slice(Math.max(0, i - PAIR_WINDOW + 1), i + 1);
      if (window.every(Boolean)) {
        const prices = window.map((item) => pairPrice(item!));
        if (watchesPairDip(rule.policy)) range = pairDipRange(prices, rule.policy);
        level = pairLevel(prices, rule.policy ?? 'pair-v1', !!lot, end - i, out.sales > 0, heldHours, pool, retry);
      }
    }
    // Use only prices that are contiguous since a recorded gap and a lot held across it.
    if (
      usesPairQuietRecovery(rule.policy) &&
      lot &&
      !level &&
      heldHours >= 2 &&
      i >= PAIR_WINDOW - 1 &&
      series.hours[i - 1]
    ) {
      const window = series.hours.slice(i + 1 - PAIR_WINDOW, i + 1);
      const gap = window.lastIndexOf(undefined);
      if (gap > 0 && window.slice(0, gap).some(Boolean) && heldHours >= PAIR_WINDOW - 1 - gap)
        level = pairResumedSale(rule.policy, pairPrice(series.hours[i - 1]!), pairPrice(pool), pool, lot, costs);
    }
    if (usesPairConfirmation(rule.policy) && !lot && out.sales && (level || range)) {
      const closes = series.hours.slice(i + 1 - PAIR_WINDOW, i + 1).map((sample) => pairPrice(sample!));
      if (waitForPairReentry(closes, out.trades.at(-1)!.at, cash - BUDGET, BUDGET, end - i, rule.policy)) {
        level = undefined;
        range = undefined;
      }
    }
    // This restriction depends on this session's paid failures, never on shared market history alone.
    if (usesPairRetryChecks(rule.policy) && !out.buys && paid > 0n && (level || range)) {
      const closes = series.hours.slice(i + 1 - PAIR_WINDOW, i + 1).map((sample) => pairPrice(sample!));
      if (waitForPairRetry(closes, paid, costs.buyFee, level)) {
        level = undefined;
        range = undefined;
      }
    }
    if (level?.watch) {
      range = level.watch;
      level = undefined;
    }
    let dipQuote: Sample | undefined;
    if (
      at >= busyUntil &&
      range &&
      !minimum &&
      watchLead < PAIR_DIP_LIFETIME_MS &&
      !level &&
      !lot &&
      canWatchPairDip(rule.policy, range, out.sales > 0, retry) &&
      end - i >
        (pairDipHours(rule.policy, range, out.sales > 0) === PAIR_HIGH_ENTRY_HOURS &&
        rule.lastEntryHours === PAIR_EXIT_ONLY_HOURS
          ? PAIR_HIGH_ENTRY_HOURS
          : Math.max(rule.lastEntryHours, pairDipHours(rule.policy, range, out.sales > 0))) &&
      RESERVE - paid >= pairFeesAhead(costs, false)
    ) {
      const available = least2(cash - (RESERVE - paid), MAX_ORDER);
      const deadline = pairDipEndMs(range.kind);
      // Retests can use the minute-three valuation, before the ordinary sale watch starts.
      const start = range.kind === 'retest' || range.kind === 'high' ? 0 : PAIR_WATCH_MS;
      for (const quote of monitoredQuotes(series.samples, at, rule, deadline - watchLead, start)) {
        const dip = pairDipLevel(range, quote, quote.at - at, rule.policy, out.sales > 0, retry);
        if (
          !dip ||
          !decidePair(quote, dip.price, null, available, costs, { ...dip.sizing, maxTokens, failedBuyFees: paid })
        )
          continue;
        level = dip;
        dipQuote = quote;
        break;
      }
    }
    if (at >= busyUntil && level) {
      const { price } = level;
      const sizing = level.sizing.quoteCheck?.coverRetry ? { ...level.sizing, failedBuyFees: paid } : level.sizing;
      // Paid fees come out of the reserve first, as in the app's ledger. The bot stops when the reserve is used up.
      const left = RESERVE - paid;
      const funded = left >= pairFeesAhead(costs, !!lot);
      const minimumHours = sizing.quoteCheck?.minimumHours;
      const cutoff =
        (minimumHours === PAIR_FIRST_ENTRY_HOURS || minimumHours === PAIR_HIGH_ENTRY_HOURS) &&
        rule.lastEntryHours === PAIR_EXIT_ONLY_HOURS
          ? minimumHours
          : rule.lastEntryHours;
      const spendable = end - i > cutoff ? least2(cash - left, MAX_ORDER) : 0n;
      const position = lot;
      // A better fill can exceed even the headroom of the approved whole-position sale.
      const withinLimit = !position || saleLimit === undefined || position.tokens <= saleLimit;
      const closing = !dipQuote && funded && withinLimit && decidePair(pool, price, position, spendable, costs, sizing);
      const monitored =
        !minimum && position && funded && withinLimit && watchesPairSale(rule.policy, out.trades.at(-1)?.at);
      const confirmMs = monitored
        ? pairSaleConfirmMs(rule.policy, heldHours, pairPrice(pool), pairPrice(series.hours[i - 1]!))
        : (sizing.quoteCheck?.waitForMs ?? 0);
      const initial = closing
        ? minimum
          ? { ...pool, at }
          : sampleAfter(series.samples, at + Math.max(rule.quoteMs, confirmMs))
        : undefined;
      const quote =
        dipQuote ??
        (monitored
          ? watchedSaleQuote(
              series.samples,
              at,
              pairPrice(pool),
              price,
              position,
              costs,
              rule,
              out.trades.at(-1)!.at,
              initial
            )
          : initial);
      const fill = quote && (minimum ? quote : sampleAfter(series.samples, quote.at + rule.fillMs));
      const late =
        quote &&
        ((!monitored && !dipQuote && quote.at - at > LATE_MS) ||
          !fill ||
          fill.at - quote.at > LATE_MS ||
          ((monitored || dipQuote) && fill.at >= series.start + end * HOUR) ||
          (monitored && usesFreshPairSale(rule.policy) && quote.at + watchLead >= series.start + end * HOUR));
      if (late) out.late.push(i);
      if (quote && (late || quote.at - at > SLOW_MS || fill!.at - quote.at > SLOW_MS)) out.slow.push(i);
      const decision =
        quote &&
        fill &&
        !late &&
        (position ||
          dipQuote ||
          quote.at - at + (minimum ? 0 : (rule.buyLeadMs ?? 0)) < pairBuyLifetimeMs(sizing, quote)) &&
        decidePair(quote, price, position, spendable, costs, { ...sizing, maxTokens });
      if (decision?.side === 'buy') {
        const { order, minimumTokens } = decision.entry;
        const executed = minimum ? minimumTokens : pairBuy(afterRival(fill!, 'buy', rule.rivalBps), order);
        const received = rule.capImprovement && !minimum ? least2(executed, pairBuy(quote!, order)) : executed;
        cash -= costs.buyFee;
        paid += costs.buyFee;
        busyUntil = fill!.at;
        if (received >= minimumTokens) {
          cash -= order;
          lot = { tokens: received, principal: order, buyFee: costs.buyFee, failedFees: 0n };
          out.buys++;
          out.trades.push({ side: 'buy', hour: i, at: fill!.at, order });
        } else out.failures++;
      } else if (decision && lot) {
        const executed = minimum ? decision.minimum : pairSell(afterRival(fill!, 'sell', rule.rivalBps), lot.tokens);
        const received = rule.capImprovement && !minimum ? least2(executed, pairSell(quote!, lot.tokens)) : executed;
        cash -= costs.sellFee;
        paid += costs.sellFee;
        busyUntil = fill!.at;
        if (received >= decision.minimum) {
          cash += received;
          out.gains.push(received - costs.sellFee - lot.principal - lot.buyFee - lot.failedFees);
          out.trades.push({ side: 'sell', hour: i, at: fill!.at, order: received });
          lot = null;
          out.sales++;
        } else {
          out.failures++;
          lot.failedFees += costs.sellFee;
        }
      }
    }
    // An open position counts at what selling it now would pay after fees, never at the pool's price.
    const exit = lot ? least(pairSell(pool, lot.tokens)) - costs.sellFee : 0n;
    mark = cash + (exit > 0n ? exit : 0n);
    if (mark > peak) peak = mark;
    worst = Math.max(worst, Number(((peak - mark) * 10_000n) / peak));
  }
  return { ...out, result: mark - BUDGET, spendable: cash - BUDGET, open: lot !== null, drawdownBps: worst };
}

const least2 = (a: bigint, b: bigint) => (a < b ? a : b);

export const xor = (value: bigint) => Number(value) / 1e18;

/** Session results as plain numbers, for tables only. */
export function summarize(sessions: readonly Session[]) {
  const results = sessions.map((item) => xor(item.result)).sort((a, b) => a - b);
  const total = (pick: (item: Session) => number) => sessions.reduce((sum, item) => sum + pick(item), 0);
  return {
    sessions: sessions.length,
    mean: results.reduce((sum, value) => sum + value, 0) / (results.length || 1),
    median: results.length ? results[(results.length - 1) >> 1] : 0,
    worst: results[0] ?? 0,
    up: results.filter((value) => value > 0.001).length,
    down: results.filter((value) => value < -0.001).length,
    idle: sessions.filter((item) => !item.buys && !item.failures).length,
    buys: total((item) => item.buys),
    sales: total((item) => item.sales),
    failures: total((item) => item.failures),
    open: total((item) => Number(item.open)),
    worstDrawdownPercent: Math.max(0, ...sessions.map((item) => item.drawdownBps)) / 100,
  };
}
