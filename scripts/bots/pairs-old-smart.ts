/**
 * The Smart rule that the app traded with before the pair rule (`smart-v22`), replayed by its own engine on the data
 * of the pair study. The study uses it only to compare both rules on the same sessions and delays.
 *
 * It decides at the hourly close, quotes at the first recorded state a minute later and fills a minute after that.
 */
import { DAI } from '@/lib/substrate/sdk/assets/consts';
import { replayQuantCandidate, type QuantMarket } from '@/features/bot-trading/quant-loop';
import { STUDIO_SMART_RECIPE, normalizeStudioState, studioCandidate } from '@/features/bot-trading/quant-studio';
import { pairPrice } from '@/features/bot-trading/pair-rule';
import { HOUR, LATE_MS, RULE, SESSION_HOURS, SLOW_MS, sampleAfter, type Series } from './pairs-study';

type QuantPools = ReadonlyMap<number, readonly [bigint, bigint]>;
const MINUTE = 60_000;
/** Hourly closes that the old rule needs before its first decision. */
export const OLD_WINDOW = 168;
/** The old engine names its two later states by these minutes. The states themselves come from the study. */
const QUOTE = 15;
const DELAY = 15;
const COSTS = {
  networkFeeXor: '0.10002',
  sellNetworkFeeXor: '0.10002',
  swapFeePercent: '0.6',
  sellSwapFeePercent: '0.6',
  slippagePercent: '0.5',
};

/** The hourly pool states in the form that the old engine reads. A missing hour keeps the state before it. */
export function oldSmartMarket({ hours, start }: Series): QuantMarket {
  const filled = hours.map((_, index) => hours.slice(0, index + 1).findLast(Boolean)!);
  const closeUnits = filled.map(pairPrice);
  return {
    asset: DAI,
    timestamps: filled.map((_, index) => start + index * HOUR),
    xorReserves: filled.map(({ xor }) => xor),
    tokenReserves: filled.map(({ token }) => token),
    closeUnits,
    closes: Float64Array.from(closeUnits, (value) => Number(value) / 1e36),
    medianXorDepth: 0,
  };
}

/** Results of the old rule for sessions that start `step` hours apart from hour index `first`. In XOR. */
export function oldSmartSessions(series: Series, first: number, step: number) {
  if (first < OLD_WINDOW) throw new Error('Not enough closes for the old rule.');
  const market = oldSmartMarket(series);
  const candidate = studioCandidate(normalizeStudioState({ recipe: STUDIO_SMART_RECIPE, values: { amount: 2 } }));
  const quoteAt = (hour: number) => sampleAfter(series.samples, hour + RULE.quoteMs);
  const fillAt = (hour: number) => {
    const quote = quoteAt(hour);
    return quote && sampleAfter(series.samples, quote.at + RULE.fillMs);
  };
  /** Hours without a quote or fill in time. As in the study, the bot places no order in them. */
  const blocked = new Set<number>();
  /** Hours with a closer block still to read, as in the study. */
  const slow = new Set<number>();
  // The engine only reads this map, one state at a time.
  const pools = {
    get(at: number): readonly [bigint, bigint] | undefined {
      const hour = Math.floor(at / HOUR) * HOUR;
      const index = (hour - series.start) / HOUR;
      const minute = (at - hour) / MINUTE;
      if (minute === QUOTE && blocked.has(index)) return undefined;
      const state = minute === QUOTE ? quoteAt(hour) : minute === QUOTE + DELAY ? fillAt(hour) : undefined;
      // Only a pass that finds a late hour uses its close. The next pass places no order in that hour.
      if (state && state.at - hour <= LATE_MS) return [state.xor, state.token];
      return market.xorReserves[index] === undefined
        ? undefined
        : [market.xorReserves[index], market.tokenReserves[index]];
    },
  } as Pick<QuantPools, 'get'> as QuantPools;
  const results: number[] = [];
  let trades = 0;
  for (let from = first; from + SESSION_HOURS <= market.timestamps.length; from += step) {
    for (;;) {
      const replay = replayQuantCandidate(market, candidate, from, from + SESSION_HOURS, COSTS, undefined, {
        production: { grantHours: SESSION_HOURS, quoteMinute: QUOTE, inclusionMinutes: DELAY, pools },
      });
      const traded = replay.fills.map((fill) => Math.floor((fill.decisionAt ?? fill.timestamp) / HOUR) * HOUR);
      const slower = (limit: number) =>
        traded.filter((hour) => {
          const [quote, fill] = [quoteAt(hour), fillAt(hour)];
          return !quote || !fill || quote.at - hour > limit || fill.at - quote.at > limit;
        });
      for (const hour of slower(SLOW_MS)) slow.add((hour - series.start) / HOUR);
      const late = slower(LATE_MS);
      if (late.length) {
        for (const hour of late) blocked.add((hour - series.start) / HOUR);
        continue;
      }
      results.push(Number(replay.equity.at(-1)!.value) - 10);
      trades += replay.trades;
      break;
    }
  }
  const sorted = [...results].sort((a, b) => a - b);
  return {
    late: [...blocked],
    slow: [...slow],
    table: {
      sessions: results.length,
      mean: results.reduce((sum, value) => sum + value, 0) / (results.length || 1),
      median: sorted[(sorted.length - 1) >> 1] ?? 0,
      worst: sorted[0] ?? 0,
      down: results.filter((value) => value < -0.001).length,
      trades,
    },
  };
}
