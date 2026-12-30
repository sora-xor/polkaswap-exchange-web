/**
 * Offline XOR/DAI bounds for the two overlapping idle Smart grants.
 * Run node --import tsx scripts/bots/smart-idle-bound.ts from the repository root.
 *
 * Add --week for the 168 hourly closes ending 16 Dec 2026 at 11 UTC.
 * Add --fees instead for per-swap fee ceilings on all three windows. Fees
 * are equal on each leg. The ceilings are necessary conditions for break-even.
 *
 * Use --capacity to bound both the count and aggregate profit of successive
 * winning cycles in the latest complete week and fortnight. No future price
 * or result from this script enters the browser strategy.
 *
 * Use --exposure for the number of historically admitted grants where
 * even perfect timing cannot pay both fees at a given opening cash limit.
 *
 * Give the first round trip perfect timing at any two distinct hourly closes in
 * the grant. Ignore buy signals, size grids, deadlines, shocks and profit targets.
 * A negative upper bound rules out a profitable first trip under these costs.
 * The cash cap is the principal plus buy fee, independent of marked drawdown.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { fromCodec } from '@/features/bot-trading/amounts';
import { parseQuantArchive, type QuantMarket } from '@/features/bot-trading/quant-loop';
import { DAI, XOR } from '@/lib/substrate/sdk/assets/consts';
import { defaultStudioState, STUDIO_SMART_RECIPE, studioCandidate } from '@/features/bot-trading/quant-studio';

import extension from '../../docs/reports/bots-smart-v13-warmup-extension.json';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';
import { launchReview } from './super-smart-forward';

type Reserves = Pick<QuantMarket, 'timestamps' | 'xorReserves' | 'tokenReserves'>;
const UNIT = 10n ** 18n;
const PEAK = 10n * UNIT;
const FEE = 100020612589707326n; // XOR base units per swap
const MINIMUM = 10n * FEE; // Two fixed fees may consume at most 20% of principal.
const BUY = 994n;
const SLIP = 995n;
const SCALE = 1000n;
const SELL = 99399999999999999982n;
const SELL_SCALE = 10n ** 20n;

/** Tangent to the pre-network-fee gain, expressed as (intercept + slope*q)/scale. */
function tangent(a: bigint, b: bigint, c: bigint, cap: bigint) {
  const scale = (b + c * cap) ** 2n;
  return { intercept: a * c * cap ** 2n, slope: a * b - scale, scale };
}

/**
 * Omitting payout floors gives a concave XYK return A*q/(B+C*q). Its tangent
 * at the cap bounds every size from the minimum to the cap. Subtract principal
 * and choose the endpoint maximizing that line. Only the payout is rounded down,
 * since an executable payout is an integer. Fixed fees are charged separately.
 */
export function tangentUpper(a: bigint, b: bigint, c: bigint, minimum: bigint, cap: bigint): bigint {
  assert(a > 0n && b > 0n && c > 0n && minimum > 0n && minimum <= cap);
  const { intercept, slope, scale } = tangent(a, b, c, cap);
  const endpoint = slope >= 0n ? cap : minimum;
  return (intercept + (slope + scale) * endpoint) / scale - endpoint;
}

/**
 * A fee f on each of k swaps requires k*f*scale <= intercept + slope*q.
 * If the tangent rises, substitute each upper limit on q (impact and cash-f).
 * Otherwise substitute each lower limit (1 XOR and 10*f). This lets the lot
 * change when fees fall. Ignore negative bounds as no fee can be recovered.
 */
export function feeUpper(a: bigint, b: bigint, c: bigint, cash: bigint, impactCap: bigint, legs: 2n | 3n): bigint {
  const cap = impactCap < cash - FEE ? impactCap : cash - FEE;
  assert(a > 0n && b > 0n && c > 0n && cap >= UNIT);
  const { intercept, slope, scale } = tangent(a, b, c, cap);
  const cost = legs * scale;
  const fixed = (intercept + slope * (slope >= 0n ? impactCap : UNIT)) / cost;
  const moving = slope >= 0n ? (intercept + slope * cash) / (cost + slope) : intercept / (cost - 10n * slope);
  // The 20% fee ceiling requires q >= 10*f even with a split sale.
  const ceiling = [fixed, moving, impactCap / 10n, cash / 11n, cash - UNIT].reduce((x, y) => (x < y ? x : y));
  return ceiling > 0n ? ceiling : 0n;
}

/** Format a signed bound without rounding a base unit. */
function xor(v: bigint) {
  return (v < 0n ? '-' : '') + fromCodec(String(v < 0n ? -v : v), 18);
}

/** XYK output A*q/(B+C*q) before integer payout floors. Omitting sale
 * impact lets every piece receive the best available spot rate.
 */
function roundTripCurve(market: Reserves, buy: number, sell: number) {
  const { xorReserves: x, tokenReserves: y } = market;
  const d = BUY * SLIP * y[buy];
  const a = d * x[sell] * SELL * SLIP;
  const b = y[sell] * SCALE ** 2n * x[buy] * SELL_SCALE * SCALE;
  const c = y[sell] * SCALE * BUY;
  return { a, b, whole: (c + d) * SELL_SCALE * SCALE, split: c * SELL_SCALE * SCALE };
}

/**
 * Upper bounds after exactly k profitable cycles, starting with zero cycles.
 * prior[t] is the largest possible cash upper bound through the first t
 * closes. A larger balance permits every size available with a smaller one,
 * so only the largest bound is needed at each t. Require a fresh close after
 * each sale. Relax the grid, purchase signals, fee budget and impact vetoes.
 * Credit every piece of a split at its best close and charge only three fees.
 * Treat that close as the end of the cycle, even if the real last sale was later.
 */
export function winningBounds(market: Reserves, cashCapBps: bigint): bigint[] {
  const n = market.timestamps.length;
  assert(cashCapBps > 0n && cashCapBps <= 10000n);
  assert(market.xorReserves.length === n && market.tokenReserves.length === n);
  assert(
    market.timestamps.every(
      (v, i) =>
        Number.isSafeInteger(v) &&
        (!i || v - market.timestamps[i - 1] === 3600000) &&
        market.xorReserves[i] > 0n &&
        market.tokenReserves[i] > 0n
    )
  );
  let prior = Array<bigint>(n + 1).fill(PEAK);
  const bounds = [0n];
  for (let k = 1; 2 * k <= n; k++) {
    const next = Array<bigint>(n + 1).fill(0n);
    for (let buy = 2 * k - 2; buy < n - 1; buy++) {
      const cash = prior[buy];
      // Peak is at least current cash, so this relaxation overstates capacity.
      const cap = (cash * cashCapBps) / 10000n - FEE;
      if (cap < MINIMUM) continue;
      for (let sell = buy + 1; sell < n; sell++) {
        const { a, b, whole, split } = roundTripCurve(market, buy, sell);
        const one = tangentUpper(a, b, whole, MINIMUM, cap) - 2n * FEE;
        const many = tangentUpper(a, b, split, MINIMUM, cap) - 3n * FEE;
        const net = one > many ? one : many;
        if (net > 0n && cash + net > next[sell + 1]) next[sell + 1] = cash + net;
      }
    }
    for (let t = 1; t <= n; t++) if (next[t - 1] > next[t]) next[t] = next[t - 1];
    if (!next[n]) break;
    bounds.push(next[n] - PEAK);
    prior = next;
  }
  return bounds;
}

/** Bound a complete exit and, separately, a hypothetical split into at least two paid sales. */
function grantBound(
  market: Reserves,
  start: number,
  hours: number,
  cashCapBps: bigint,
  impactBps?: bigint,
  fees = false
) {
  const { timestamps, xorReserves: x, tokenReserves: y } = market;
  const end = start + hours;
  assert(start >= 0 && end <= timestamps.length);
  const cash = (PEAK * cashCapBps) / 10000n;
  const cashCap = cash - FEE;
  let whole = -PEAK;
  let split = -PEAK;
  let pairs = 0;
  let blocked = 0;
  for (let buy = start; buy < end - 1; buy++) {
    // Invert rounded-up impact and the floored pool input to the last base unit.
    const maxNet = impactBps && (impactBps * x[buy]) / (10000n - impactBps);
    const impactCap = maxNet === undefined ? cash : ((maxNet + 1n) * SCALE - 1n) / BUY;
    const cap = impactCap < cashCap ? impactCap : cashCap;
    if (cap < (fees ? UNIT : MINIMUM)) continue;
    const net = (cap * BUY) / SCALE;
    const lot = (((net * y[buy]) / (x[buy] + net)) * SLIP) / SCALE;
    for (let sell = buy + 1; sell < end; sell++) {
      pairs++;
      if (!fees && 19n * lot > y[sell]) blocked++; // Any smaller lot also fits if this one passes 5%.
      const curve = roundTripCurve(market, buy, sell);
      const { a, b } = curve;
      const bound = (coefficient: bigint, legs: 2n | 3n) =>
        fees
          ? feeUpper(a, b, coefficient, cash, impactCap, legs)
          : tangentUpper(a, b, coefficient, MINIMUM, cap) - legs * FEE;
      const direct = bound(curve.whole, 2n);
      // All pieces together cannot beat the best later spot rate with zero sale impact.
      const pieces = bound(curve.split, 3n);
      if (direct > whole) whole = direct;
      if (pieces > split) split = pieces;
    }
  }
  assert(pairs > 0);
  const row = [new Date(timestamps[start]).toISOString(), cashCapBps, impactBps ?? 'unrestricted'];
  if (fees) return [...row, hours, xor(whole), xor(split)];
  return [...row, pairs, blocked, xor(whole), xor(split)];
}

/** Append only the five archived warmup closes to the pinned 06 UTC market. */
function recentWindow(genesisHash: string, hours: 168 | 336): Reserves {
  const { latest } = comparisonPanels('smart-ten-forward');
  const assets = [XOR, DAI];
  const metadata = Object.fromEntries(assets.map(({ address, symbol, decimals }) => [address, { symbol, decimals }]));
  const end = Date.UTC(2026, 11, 16, 11);
  assert.equal(extension.at(-1)!.timestamp, end);
  assert.equal(extension[0].timestamp, latest.timestamps.at(-1)! + 3600000);
  const {
    markets: [added],
  } = parseQuantArchive({
    kind: 'sora-pool-reserves-hourly',
    version: 1,
    baseAsset: XOR.address,
    genesisHash,
    assets,
    generatedAt: end,
    rows: extension.map((row) => ({ ...row, metadata })),
  });
  const join = <T>(a: T[], b: T[]) => [...a, ...b].slice(-hours);
  return {
    timestamps: join(latest.timestamps, added.timestamps),
    xorReserves: join(latest.xorReserves, added.xorReserves),
    tokenReserves: join(latest.tokenReserves, added.tokenReserves),
  };
}

/**
 * Find a lower bound on the number of admitted grants for which no opening
 * can earn XOR. Maintain the earliest feasible sale for the suffix of buys
 * starting at each hour, walking backwards. A later sale cannot help an
 * earlier grant. The upper bounds deliberately ignore the lot grid, signals,
 * the new delay reserve and actual sale impact limits.
 */
export function constrainedStarts(
  market: Reserves,
  starts: readonly number[],
  hours: number,
  exposureBps: bigint
): number {
  const { timestamps, xorReserves: x, tokenReserves: y } = market;
  const n = timestamps.length;
  assert(Number.isSafeInteger(hours) && hours >= 2 && exposureBps > 0n && exposureBps <= 10000n);
  assert(n === x.length && n === y.length);
  assert(
    timestamps.every(
      (t, i) => Number.isSafeInteger(t) && (!i || t - timestamps[i - 1] === 3600000) && x[i] > 0n && y[i] > 0n
    )
  );
  assert(starts.every((i, k) => Number.isSafeInteger(i) && i >= 0 && i + hours <= n && (!k || i > starts[k - 1])));
  if (!starts.length) return 0;
  const cashCap = (PEAK * exposureBps) / 10000n - FEE;
  let first = n;
  let count = 0;
  let index = starts.length - 1;
  for (let buy = starts[index] + hours - 2; buy >= starts[0]; buy--) {
    // The three-sale test requires at most 197 bp of opening impact.
    const maxNet = (197n * x[buy]) / 9803n;
    const impactCap = ((maxNet + 1n) * SCALE - 1n) / BUY;
    const cap = cashCap < impactCap ? cashCap : impactCap;
    if (cap >= MINIMUM) {
      const end = Math.min(first, buy + hours);
      for (let sell = buy + 1; sell < end; sell++) {
        const { a, b, whole, split } = roundTripCurve(market, buy, sell);
        if (tangentUpper(a, b, whole, MINIMUM, cap) > 2n * FEE || tangentUpper(a, b, split, MINIMUM, cap) > 3n * FEE) {
          first = sell;
          break;
        }
      }
    }
    if (buy === starts[index]) {
      if (first >= buy + hours) count++;
      index--;
    }
  }
  return count;
}

/** Reuse the exact v22 review cohort and vary only the opening debit limit. */
function exposureStudy(): string {
  const { older, recent } = comparisonPanels('smart-ten-forward');
  const fees = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  const strategy = { ...studioCandidate(defaultStudioState(STUDIO_SMART_RECIPE)), quotePolicy: 'smart-v22' as const };
  const cohorts = [older, recent].map((market) => {
    const starts: number[] = [];
    for (let i = 502; i + 336 <= market.timestamps.length; i++) {
      if (!('rejection' in launchReview(market, strategy, fees, i + 1))) starts.push(i);
    }
    return { market, starts };
  });
  const accepted = cohorts.reduce((n, c) => n + c.starts.length, 0);
  const rows = ['exposureBps,accepted,noProfitableOpeningAtLeast'];
  for (const cap of [1100n, 1125n, 1150n, 1175n, 1200n, 1225n, 1250n, 1275n, 1278n, 1279n, 1280n]) {
    const count = cohorts.reduce((n, c) => n + constrainedStarts(c.market, c.starts, 336, cap), 0);
    rows.push([cap, accepted, count].join(','));
  }
  return rows.join('\n') + '\n';
}

/** Compare the three-sale cap with the two-buyer guard and an unrestricted weekly bound. */
export function idleBounds(mode?: string): string {
  if (mode === '--exposure') return exposureStudy();
  assert(
    mode === undefined || mode === '--week' || mode === '--fees' || mode === '--capacity',
    'Expected --week, --fees, --capacity, --exposure or no arguments'
  );
  const archive = parseQuantArchive(
    JSON.parse(readFileSync('public/bot-history/sora-mainnet-hourly-2026-03-01.json', 'utf8'))
  );
  assert.equal(archive.xor.address, XOR.address);
  const market = archive.markets.find(({ asset }) => asset.address === DAI.address);
  assert(market);
  const fees = mode === '--fees';
  const rows = [
    fees
      ? 'start,cashCapBps,buyImpactCapBps,hours,wholeFeeUpperXor,splitFeeUpperXor'
      : 'start,cashCapBps,buyImpactCapBps,hourPairs,blockedAtCap,wholeUpperXor,splitUpperXor',
  ];
  // The three-sale test caps impact at 197 bp. Even without it, two equal
  // buyers must satisfy 2*i*10000 <= 500*(10000+i), hence i <= 256 bp.
  const caps = [1290n, 1280n];
  if (mode === '--capacity') {
    const results = ['end,hours,cashCapBps,winningCycles,netUpperXor'];
    for (const hours of [168, 336] as const) {
      const recent = recentWindow(archive.genesisHash, hours);
      assert.equal(recent.timestamps.length, hours);
      for (const cap of caps) {
        const values = winningBounds(recent, cap);
        for (const [cycles, value] of values.entries())
          results.push(
            [new Date(recent.timestamps[hours - 1]).toISOString(), hours, cap, cycles, xor(value)].join(',')
          );
      }
    }
    return results.join('\n') + '\n';
  }
  if (mode !== '--week') {
    for (const hour of [13, 16]) {
      const start = market.timestamps.indexOf(Date.UTC(2026, 2, 31, hour));
      for (const cashCap of caps)
        for (const impact of [197n, 256n]) rows.push(grantBound(market, start, 336, cashCap, impact, fees).join(','));
    }
  }
  if (mode) {
    const week = recentWindow(archive.genesisHash, 168);
    for (const cashCap of caps)
      for (const impact of [197n, undefined]) rows.push(grantBound(week, 0, 168, cashCap, impact, fees).join(','));
  }
  return rows.join('\n') + '\n';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length <= 3, 'Pass one mode at a time');
  process.stdout.write(idleBounds(process.argv[2]));
}
