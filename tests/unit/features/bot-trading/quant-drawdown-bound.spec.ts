// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import { replayQuantCandidate, type QuantMarket, type QuantReplay } from '@/features/bot-trading/quant-loop';
import { practiceComparison } from '@/features/bot-trading/quant-practice';
import fees from '../../../fixtures/bot-trading/mainnetFees20260914.json';
import { comparisonPanels } from '../../../../scripts/bots/super-smart-compare';
import { capturedMarket } from './quant-hourly-market';

vi.unmock('@/lib/substrate/sdk/assets/consts');

const HOURS = 14 * 24;
const XOR = 10n ** 18n;
const CAPITAL = 10n * XOR;
const FIRST = 2n * XOR;
const ENLARGED = (23n * XOR) / 10n;
const MAXIMUM = 3n * XOR;
const COSTS = { networkFeeXor: fees.networkFeeXor, swapFeePercent: '0.6', slippagePercent: '0.5' };
const FEE = BigInt(toCodec(COSTS.networkFeeXor, 18));
const FEES = 2n * FEE;
type Reserves = { x: bigint[]; y: bigint[] };

/** Price the fixed opening with all intermediate floors from the independent XYK equations. */
function firstGain({ x, y }: Reserves, i: number, j: number, amount: bigint): bigint {
  const input = (amount * 994n) / 1000n;
  const dai = (((input * y[i]) / (x[i] + input)) * 995n) / 1000n;
  const gross = (dai * x[j]) / (y[j] + dai);
  const proceeds = (((gross * 994n) / 1000n) * 995n) / 1000n;
  return i === j && proceeds < FEE ? -amount - FEE : proceeds - amount - FEES;
}

/**
 * Drop intermediate floors on the two monotone swaps. At buy i and sale j, the
 * relaxed proceeds for z XOR units are a*z/(d+b*z). Each swap keeps 994/1000
 * on the XOR side and each minimum output retains 995/1000. Flooring the final
 * fraction still bounds every integer payout from above.
 */
function curve({ x, y }: Reserves, i: number, j: number) {
  const retain = 994n * 995n;
  return {
    a: retain * retain * x[j] * y[i],
    d: 10n ** 12n * x[i] * y[j],
    b: 10n ** 6n * (994000n * y[j] + retain * y[i]),
  };
}

/**
 * The running peak cannot be below pre-buy cash. Even an immediate liquidation
 * at the optimistic price must fit that cash's drawdown allowance. At i=j,
 * a<d so this loss increases with size. Ignore all later troughs.
 */
function allowedSize(pool: Reserves, i: number, allowance: bigint): bigint {
  if (allowance < FEE) return 0n;
  const { a, d, b } = curve(pool, i, i);
  let lo = 0n;
  let hi = MAXIMUM + 1n;
  while (hi - lo > 1n) {
    const z = (lo + hi) / 2n;
    const proceeds = (a * z) / (d + b * z);
    const mark = proceeds > FEE ? proceeds - FEE : 0n;
    if (z + FEE - mark <= allowance) lo = z;
    else hi = z;
  }
  return lo;
}

/**
 * Offline hindsight bound for exactly k positive whole-lot sales. At each buy i
 * use an upper bound on cash after i-1. Extra cash can only relax the
 * drawdown constraint. Ignore trading signals, impact caps and gain restrictions.
 * Fixed openings use exact swap outputs. The variable opening and all repeats
 * can use any positive size up to 3 XOR, including sizes the policy would skip.
 * No first-hour fill, overlapping lots, same-hour re-entry or final 12-hour buys.
 */
function bestBySales(market: QuantMarket, bp: bigint, opening: bigint | 'variable'): bigint[] {
  const pool = { x: market.xorReserves.slice(-HOURS), y: market.tokenReserves.slice(-HOURS) };
  const best = Array.from({ length: HOURS + 1 }, () => Array<bigint>(10).fill(-1n));
  best[0][0] = 0n;
  for (let i = 0; i < HOURS; i++) {
    const prior = best[i];
    for (let k = 0; k <= 9; k++) {
      if (prior[k] > best[i + 1][k]) best[i + 1][k] = prior[k];
    }
    if (!i || i >= HOURS - 12) continue;
    const fixed = opening !== 'variable' && -firstGain(pool, i, i, opening) * 10000n <= bp * CAPITAL ? opening : 0n;
    const sizes = prior.map((gain) => (gain < 0n ? 0n : allowedSize(pool, i, ((CAPITAL + gain) * bp) / 10000n)));
    for (let j = i + 1; j < HOURS; j++) {
      const after = best[j + 1];
      if (fixed) {
        const first = firstGain(pool, i, j, fixed);
        if (first > 0n && first > after[1]) after[1] = first;
      }

      const { a, d, b } = curve(pool, i, j);
      // Relaxed net gain is concave. A nonnegative slope at z makes z optimal
      // on [0,z]. Otherwise the tangent's intercept bounds that whole interval.
      for (let k = opening === 'variable' ? 0 : 1; k < 9; k++) {
        const z = sizes[k];
        if (!z) continue;
        const den = d + b * z;
        const gain = (a * d >= den * den ? (a * z) / den - z : (a * b * z * z) / (den * den)) - FEES;
        if (gain > 0n && prior[k] + gain > after[k + 1]) after[k + 1] = prior[k] + gain;
      }
    }
  }
  return best[HOURS];
}

/** Check that the replay belongs to the class of closed schedules bounded above. */
function sixSaleGain(replay: QuantReplay, opening: string): bigint {
  expect(replay.xorBalance).toBeUndefined();
  expect(replay.fills[0].input).toBe(opening);
  const buys = replay.fills.filter((fill) => fill.side === 'buy');
  expect(buys).toHaveLength(6);
  expect(buys.every((fill) => BigInt(toCodec(fill.input, 18)) <= MAXIMUM)).toBe(true);
  const sales = replay.fills.filter((fill) => fill.side === 'sell');
  expect(sales).toHaveLength(6);
  expect(sales.every((fill) => BigInt(toCodec(fill.roundTripNetXor!, 18)) > 0n)).toBe(true);
  return BigInt(toCodec(replay.equity.at(-1)!.value, 18)) - CAPITAL;
}

it('bounds the 10 UTC fortnight across arbitrary repeat sizes for the two fixed-opening policies', () => {
  const market = capturedMarket('risk');
  const bound = (bp: bigint) => bestBySales(market, bp, FIRST);
  const end = market.timestamps.length;
  expect(market.timestamps.at(-1)).toBe(Date.UTC(2026, 11, 15, 10));
  expect(9n * FEES).toBeLessThanOrEqual(2n * XOR);
  expect(10n * FEES).toBeGreaterThan(2n * XOR);
  const unconstrained = bound(10000n);
  expect(unconstrained.slice(6)).toEqual([
    1_895_849_740_409_587_924n,
    1_662_516_427_020_802_432n,
    1_364_100_092_961_904_702n,
    -1n,
  ]);
  expect(bound(344n)[6]).toBe(1_796_052_328_921_413_085n);
  expect(bound(345n).slice(6, 8)).toEqual([1_800_388_592_018_258_083n, 1_569_963_418_727_867_164n]);
  expect(bound(346n)[6]).toBe(1_804_690_139_080_537_568n);

  const [row] = practiceComparison(market, 14, 2, COSTS, false, 'super-smart-flex').rows;
  const previous = replayQuantCandidate(
    market,
    { ...row.candidate, quotePolicy: 'super-smart-adaptive' },
    end - HOURS,
    end,
    COSTS
  );
  const shield = replayQuantCandidate(
    market,
    { ...row.candidate, quotePolicy: 'super-smart-shield' },
    end - HOURS,
    end,
    COSTS
  );
  expect(previous.drawdownPercent).toBe('3.46');
  expect(previous.equity.at(-1)?.value).toBe('11.796889882423763011');
  expect(row.candidate.amount).toBe('3');
  for (const replay of [previous, shield]) {
    const gain = sixSaleGain(replay, '2');
    expect(gain).toBeGreaterThan(unconstrained[7]);
    expect(gain).toBeLessThanOrEqual(bound(BigInt(toCodec(replay.drawdownPercent, 2)))[6]);
  }
}, 120_000);

it('bounds six through nine profitable sales with a variable opening in the 11 UTC fortnight', () => {
  const market = capturedMarket('edge');
  expect(market.timestamps.at(-1)).toBe(Date.UTC(2026, 11, 15, 11));
  const tight = bestBySales(market, 342n, 'variable');
  const wider = bestBySales(market, 345n, 'variable');
  expect(tight.slice(6, 8)).toEqual([1_953_983_037_088_678_289n, 1_722_797_640_180_296_900n]);
  expect(wider.slice(6, 8)).toEqual([1_982_365_208_131_108_755n, 1_749_156_868_378_270_624n]);

  const [{ candidate }] = practiceComparison(market, 14, 2, COSTS, false, 'super-smart-flex').rows;
  const end = market.timestamps.length;
  const replay = replayQuantCandidate(
    market,
    { ...candidate, quotePolicy: 'super-smart-edge' },
    end - HOURS,
    end,
    COSTS
  );
  expect(candidate.amount).toBe('3');
  expect(replay.drawdownPercent).toBe('3.42');
  const gain = sixSaleGain(replay, '2.3');
  expect(gain).toBe(1_936_642_738_867_453_501n);
  expect(gain).toBeLessThanOrEqual(tight[6]);
  expect(gain).toBeGreaterThan(bestBySales(market, 342n, FIRST)[6]);
  // Nine trips exhaust the fee budget. An unreachable count has bound -1.
  for (const limits of [tight, wider]) {
    for (const extra of limits.slice(8)) expect(extra).toBeLessThanOrEqual(limits[7]);
    expect(gain).toBeGreaterThan(limits[7]);
  }
});

/** Recover the hourly peak-to-trough percentage, floored to 18 places before display rounding. */
function drawdownAtPrecision(replay: QuantReplay): bigint {
  let peak = CAPITAL;
  let worst = 0n;
  for (const point of replay.equity) {
    const value = BigInt(toCodec(point.value, 18));
    if (value > peak) peak = value;
    const decline = ((peak - value) * 100n * 10n ** 18n) / peak;
    if (decline > worst) worst = decline;
  }
  return worst;
}

it('bounds Pulse on the 12 UTC fortnight and compares the same opening against Edge', () => {
  const market = capturedMarket('pulse');
  const end = market.timestamps.length;
  expect(market.timestamps.at(-1)).toBe(Date.UTC(2026, 11, 15, 12));
  const [{ candidate }] = practiceComparison(market, 14, 2, COSTS, false, 'super-smart-flex').rows;
  const replay = replayQuantCandidate(
    market,
    { ...candidate, quotePolicy: 'super-smart-pulse' },
    end - HOURS,
    end,
    COSTS
  );
  expect(candidate.amount).toBe('3');
  const edge = replayQuantCandidate(market, { ...candidate, quotePolicy: 'super-smart-edge' }, end - HOURS, end, COSTS);
  const prior = sixSaleGain(edge, '2.3');
  expect(prior).toBe(1_936_642_738_867_453_501n);
  const gain = sixSaleGain(replay, '2.3');
  expect(gain).toBe(1_942_729_055_051_163_562n);
  expect(gain).toBeGreaterThan(prior);
  expect(replay.drawdownPercent).toBe('3.42');
  expect(edge.drawdownPercent).toBe(replay.drawdownPercent);
  const previousDrawdown = drawdownAtPrecision(edge);
  const drawdown = drawdownAtPrecision(replay);
  expect(previousDrawdown).toBe(3_416_416_041_548_540_415n);
  expect(drawdown).toBe(3_414_999_685_115_611_608n);
  expect(drawdown).toBeLessThan(previousDrawdown);

  // Six profitable sales with the same opening cannot match Pulse at 3.41% drawdown,
  // even with hindsight. At 3.42% also check arbitrary openings up to 3 XOR.
  const tighter = bestBySales(market, 341n, ENLARGED);
  const same = bestBySales(market, 342n, ENLARGED);
  expect(tighter[6]).toBe(1_942_479_853_626_398_242n);
  expect(same[6]).toBe(1_946_823_918_998_382_138n);
  expect(gain).toBeGreaterThan(tighter[6]);
  expect(gain).toBeLessThanOrEqual(same[6]);
  const variable = bestBySales(market, 342n, 'variable');
  expect(variable.slice(6, 8)).toEqual([1_953_983_037_088_678_289n, 1_722_797_640_180_296_900n]);
  for (const extra of variable.slice(7)) expect(gain).toBeGreaterThan(extra);
});

it.each([13, 14])(
  'bounds Curve and Orbit across order sizes and extra profitable sales at %i UTC',
  (hour) => {
    const latest = hour === 13 ? comparisonPanels(true).latest : capturedMarket('orbit');
    const end = latest.timestamps.length;
    expect(latest.timestamps.at(-1)).toBe(Date.UTC(2026, 11, 15, hour));
    const [{ candidate }] = practiceComparison(latest, 14, 2, COSTS, false, 'super-smart-flex').rows;
    expect(candidate.quotePolicy).toBe('smart-v22');
    const run = (quotePolicy: 'super-smart-curve' | 'super-smart-guarded' | 'super-smart-orbit') =>
      replayQuantCandidate(latest, { ...candidate, quotePolicy }, end - HOURS, end, COSTS, undefined, {
        impactLimit: 4n,
      });
    const old = run('super-smart-guarded');
    const current = run('super-smart-curve');
    expect(sixSaleGain(old, '2.3')).toBe(1_954_623_619_424_588_511n);
    const gain = sixSaleGain(current, '2.35');
    expect(gain).toBe(1_983_988_672_530_950_688n);
    const orbit = run('super-smart-orbit');
    const orbitGain = sixSaleGain(orbit, '2.35');
    expect(orbitGain).toBe(1_985_293_152_934_580_964n);
    expect(drawdownAtPrecision(orbit)).toBe(drawdownAtPrecision(current));
    expect(drawdownAtPrecision(current)).toBeLessThan(drawdownAtPrecision(old));
    expect(current.drawdownPercent).toBe('3.46');
    expect(old.drawdownPercent).toBe('3.47');
    const tighter = bestBySales(latest, 345n, 'variable');
    expect(tighter[6]).toBe(1_982_365_208_131_108_755n);
    expect(orbitGain).toBeGreaterThan(tighter[6]);
    const same = bestBySales(latest, 346n, 'variable');
    expect(orbitGain).toBeLessThanOrEqual(same[6]);
    const prior = bestBySales(latest, 347n, 'variable');
    expect(same.slice(6, 8)).toEqual([1_991_698_061_378_200_073n, 1_757_589_067_342_339_743n]);
    expect(prior.slice(6, 8)).toEqual([2_000_836_951_920_352_051n, 1_765_962_078_982_482_940n]);
    expect(gain).toBeLessThanOrEqual(same[6]);
    for (const ceiling of prior.slice(7)) expect(gain).toBeGreaterThan(ceiling);
  },
  120_000
);
