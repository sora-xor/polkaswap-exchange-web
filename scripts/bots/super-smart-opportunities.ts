/**
 * Hindsight only. Run from the repository root with Node 26:
 * node --import tsx scripts/bots/super-smart-opportunities.ts > idle.csv
 *
 * Recreate the ordinary, individually reviewed 2 XOR Curve weeks. For each idle start ask whether
 * even one strictly profitable whole-lot round trip existed. Zero allows abstention. The upper
 * bounds ignore signals and sale floors. Witnesses use exact intermediate floors and reviewed
 * impacts. The last scenario chooses the opening hour with hindsight and waives buy valuation,
 * retaining the signal, frozen size, risk checks and first permitted sale. No live execution.
 */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { fromCodec, toCodec } from '@/features/bot-trading/amounts';
import { fitsGuardedBudget, impactBps } from '@/features/bot-trading/guarded-order';
import {
  exactSignals,
  prefixSums,
  replayQuantCandidate,
  type QuantCandidate,
  type QuantMarket,
} from '@/features/bot-trading/quant-loop';
import { studioCandidate } from '@/features/bot-trading/quant-studio';
import {
  minimumExitOutput,
  quoteReference,
  superSmartExitTrend,
  superSmartOrder,
  type QuoteReference,
} from '@/features/bot-trading/quote-target';
import fees from '../../tests/fixtures/bot-trading/mainnetFees20260914.json';
import { comparisonPanels, reviewLimit } from './super-smart-compare';

const HOUR = 3_600_000;
const WEEK = 168;
const UNIT = 10n ** 18n;
const BASE = 2n * UNIT;
const MAX = 3n * UNIT;
const CAPITAL = 10n * UNIT;
const POLICY = 'super-smart-curve';
const costs = {
  networkFeeXor: fees.networkFeeXor,
  sellNetworkFeeXor: fees.sellNetworkFeeXor,
  swapFeePercent: '0.6',
  slippagePercent: '0.5',
};
const buyFee = BigInt(toCodec(costs.networkFeeXor, 18));
const sellFee = BigInt(toCodec(costs.sellNetworkFeeXor, 18));
const FEES = buyFee + sellFee;
const min = (x: bigint, y: bigint) => (x < y ? x : y);
const max = (x: bigint, y: bigint) => (x > y ? x : y);
const decimal = (v: bigint) => fromCodec(String(v), 18);
const utc = (time: number) => new Date(time).toISOString();
interface Pool {
  x: bigint;
  y: bigint;
}

/**
 * Drop intermediate floors in the two monotone XYK quotes. For z XOR atoms, proceeds are
 * bounded by a*z/(d+b*z). Net gain is concave with slope a*d/(d+b*z)^2 - 1. The best integer
 * is at the cap or one of the two atoms around the slope reversal. Flooring the upper bound
 * at those points remains safe for integer gains. No grid or floating-point approximation.
 */
export function relaxedTrip(buy: Pool, sell: Pool, cap = MAX, network = FEES): bigint {
  assert(buy.x > 0n && buy.y > 0n && sell.x > 0n && sell.y > 0n && cap >= 0n && cap <= MAX && network >= 0n);
  const keep = 994n * 995n;
  const a = keep * keep * buy.y * sell.x;
  const d = 10n ** 12n * buy.x * sell.y;
  if ((a - d) * cap <= d * network) return 0n;
  const b = 10n ** 6n * (994000n * sell.y + keep * buy.y);
  const gain = (z: bigint) => (a * z) / (d + b * z) - z - network;
  const rising = (z: bigint) => a * d >= (d + b * z) ** 2n;
  if (rising(cap)) return max(0n, gain(cap));
  let lo = 0n;
  let hi = cap;
  while (hi - lo > 1n) {
    const mid = (lo + hi) / 2n;
    if (rising(mid)) lo = mid;
    else hi = mid;
  }
  return max(0n, max(gain(lo), gain(hi)));
}

/** Largest pre-floor input giving at most the indicated output after a per-thousand deduction. */
function inverse(output: bigint, keep: bigint) {
  return ((output + 1n) * 1000n - 1n) / keep;
}

/**
 * Invert the rounded buy to cap its net input by both the sale impact and whole-lot review.
 * The exact buy impact must fit 85% of review (absolute 14.99%), or 2.5% on an enlarged
 * opening. A net input n has buy impact n/(x+n). The DAI sale has impact lot/(y+lot).
 */
export function reviewedCap(buy: Pool, sell: Pool, limit: bigint, lotCap: bigint): bigint {
  assert(limit > 0n && limit <= 20n && lotCap >= 0n && buy.x > 0n && buy.y > 0n && sell.y > 0n);
  const sale = min(1499n, limit * 100n);
  const lot = min(lotCap, (sell.y * sale) / (10_000n - sale));
  const next = inverse(lot, 995n) + 1n;
  // floor(n*y/(x+n)) < next iff n*(y-next) < next*x.
  const netByLot = buy.y <= next ? MAX : (next * buy.x - 1n) / (buy.y - next);
  const bid = min(1499n, limit * 85n);
  const netByBid = (buy.x * bid) / (10_000n - bid);
  const expansion = max(BASE, inverse(buy.x / 39n, 994n));
  return min(MAX, min(expansion, inverse(min(netByLot, netByBid), 994n)));
}

/** Exact quotes in token atoms, with pool fee in XOR and slippage on each output. */
function purchase(pool: Pool, order: bigint) {
  const net = (order * 994n) / 1000n;
  return { net, lot: (((net * pool.y) / (pool.x + net)) * 995n) / 1000n };
}

/** Sell the entire DAI inventory for XOR before network expenses. */
function proceeds(pool: Pool, lot: bigint) {
  const gross = (lot * pool.x) / (pool.y + lot);
  return (((gross * 994n) / 1000n) * 995n) / 1000n;
}

interface Trip {
  gain: bigint;
  order: bigint;
  buy: number;
  sell: number;
}

/** Prepare only the completed information seen by Curve one hour before the selected fill. */
function openingTape(market: QuantMarket, candidate: QuantCandidate, prefix: bigint[]) {
  const signals = exactSignals(market, candidate, prefix);
  const references = new Map<number, QuoteReference>();
  const net = (MAX * 994n) / 1000n;
  return (i: number, limit: bigint, lotCap: bigint) => {
    if (signals[i - 1] !== 1) return;
    let reference = references.get(i);
    if (!reference) {
      reference = quoteReference(market.closeUnits.slice(i - WEEK, i), candidate.rules, POLICY, true);
      references.set(i, reference);
    }
    if (reference.momentum?.blocked || !reference.regime) return;
    const budget = {
      cash: CAPITAL,
      peak: CAPITAL,
      costBps: 220n,
      limitBps: limit * 100n,
      impactBps: impactBps(net, market.xorReserves[i - 1] + net),
    };
    const order = superSmartOrder(MAX, { ...reference, budget }, undefined, FEES);
    if (!order) return;
    const buy = { x: market.xorReserves[i], y: market.tokenReserves[i] };
    const quote = purchase(buy, order);
    if (!quote.lot || quote.lot > lotCap || (order > BASE && quote.net * 40n > buy.x + quote.net)) return;
    if (!fitsGuardedBudget(order, FEES, budget, reference.regime, impactBps(quote.net, buy.x + quote.net))) return;
    return { order, lot: quote.lot };
  };
}

/** Keep the first accepted sale, including a zero or loss that rules out waiting for a better hour. */
function firstExit(market: QuantMarket, buy: number, end: number, limit: bigint, order: bigint, lot: bigint) {
  for (let sell = buy + 1; sell < end; sell++) {
    const pool = { x: market.xorReserves[sell], y: market.tokenReserves[sell] };
    if (lot * 10_000n > min(1499n, limit * 100n) * (pool.y + lot)) continue;
    const out = proceeds(pool, lot);
    if (out < order + FEES && end - sell > 6) continue;
    const trend = superSmartExitTrend(market.closeUnits.slice(sell - 25, sell), true);
    const floor = minimumExitOutput(
      order,
      buyFee,
      sellFee,
      POLICY,
      (end - sell) * HOUR,
      (sell - buy) * HOUR,
      true,
      0n,
      trend,
      MAX
    );
    if (out >= floor) return { gain: out - order - FEES, order, buy, sell };
  }
}

/** For one window, progressively impose the timing, impact, size and sale constraints. */
function auditWeek(market: QuantMarket, start: number, limit: bigint, opening: ReturnType<typeof openingTape>) {
  const end = start + WEEK;
  const pool = (i: number) => ({ x: market.xorReserves[i], y: market.tokenReserves[i] });
  const lotCap = ((CAPITAL * 10n ** 54n) / market.closeUnits[start] + UNIT - 1n) / UNIT;
  let unrestricted = 0n,
    lagged = 0n,
    timed = 0n,
    impact = 0n;
  const fixed = [(3n * UNIT) / 2n, BASE, (47n * UNIT) / 20n];
  const best = [0n, 0n, 0n];
  let baseTrip: Trip | undefined;
  let curveTrip: Trip | undefined;
  let eligibleHours = 0;
  for (let i = start; i < end - 1; i++) {
    const buy = pool(i);
    const lots = fixed.map((order) => purchase(buy, order).lot);
    let possible = false;
    for (let j = i + 1; j < end; j++) {
      const sell = pool(j);
      const upper = relaxedTrip(buy, sell);
      unrestricted = max(unrestricted, upper);
      if (!upper || i === start) continue;
      lagged = max(lagged, upper);
      if (end - i <= 12) continue;
      timed = max(timed, upper);
      const cap = reviewedCap(buy, sell, limit, lotCap);
      const bounded = cap === MAX ? upper : relaxedTrip(buy, sell, cap);
      impact = max(impact, bounded);
      if (!bounded) continue;
      possible = true;
      for (const [k, order] of fixed.entries()) {
        if (order > cap) continue;
        const gain = proceeds(sell, lots[k]) - order - FEES;
        assert(gain <= bounded);
        if (gain <= best[k]) continue;
        best[k] = gain;
        if (order === BASE) baseTrip = { gain, order, buy: i, sell: j };
      }
    }
    if (!possible) continue;
    const frozen = opening(i, limit, lotCap);
    if (!frozen) continue;
    const trip = firstExit(market, i, end, limit, frozen.order, frozen.lot);
    if (trip && trip.gain > 0n) {
      eligibleHours++;
      if (!curveTrip || trip.gain > curveTrip.gain) curveTrip = trip;
    }
  }
  const time = (i?: number) => (i === undefined ? '' : utc(market.timestamps[i]));
  return {
    startUtc: time(start),
    lastCloseUtc: time(end - 1),
    reviewPct: String(limit),
    anyHourUpperXor: decimal(unrestricted),
    laggedUpperXor: decimal(lagged),
    timedUpperXor: decimal(timed),
    reviewedUpperXor: decimal(impact),
    best1_5Xor: decimal(best[0]),
    best2Xor: decimal(best[1]),
    best2_35Xor: decimal(best[2]),
    best2BuyUtc: time(baseTrip?.buy),
    best2SellUtc: time(baseTrip?.sell),
    profitableEntryHours: eligibleHours,
    firstExitNetXor: decimal(curveTrip?.gain ?? 0n),
    firstExitSizeXor: decimal(curveTrip?.order ?? 0n),
    firstExitBuyUtc: time(curveTrip?.buy),
    firstExitSellUtc: time(curveTrip?.sell),
  };
}

/** Replay each prior week ending at its own approval close, then audit only zero-fill sessions. */
export function* idleOpportunities(market: QuantMarket) {
  const prefix = prefixSums(market);
  const candidate: QuantCandidate = {
    ...studioCandidate({ recipe: 'super-smart-flex', values: { amount: 2, window: 168, ceiling: 50 } }),
    quotePolicy: POLICY,
  };
  assert.equal(candidate.amount, '3');
  const opening = openingTape(market, candidate, prefix);
  for (let start = WEEK - 1; start + WEEK <= market.timestamps.length; start++) {
    const run = (from: number, impactLimit: bigint) =>
      replayQuantCandidate(market, candidate, from, from + WEEK, costs, prefix, {
        impactLimit,
        conservativeMarks: true,
      });
    const prior = run(start + 1 - WEEK, 20n);
    const limit = reviewLimit(market, start, prior.maxImpactPercent, MAX);
    if (limit && run(start, limit).trades === 0) yield auditWeek(market, start, limit, opening);
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const { older, recent } = comparisonPanels(true);
  let header = true;
  for (const market of [older, recent]) {
    for (const row of idleOpportunities(market)) {
      if (header) console.log(Object.keys(row).join(','));
      console.log(Object.values(row).join(','));
      header = false;
    }
  }
}
