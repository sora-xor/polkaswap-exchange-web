/**
 * Closed-form bounds on how often a small wallet should trade when each order pays a fixed charge.
 *
 * These are statistics, not token accounting, so they use ordinary numbers. Nothing here reads market
 * data. Inputs are ratios: `cost` is one network charge divided by wallet wealth.
 *
 *   node --import ./scripts/bots/smart-viability-guard.mjs --import tsx scripts/bots/smart-architecture-bands.ts
 */
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { show, swapFee, withdrawFee } from './smart-architecture-costs';

const positive = (...values: number[]) =>
  assert(
    values.every((v) => Number.isFinite(v) && v > 0),
    'positive input'
  );

/**
 * Half-width of the no-trade region for one risky asset and a small fixed cost per rebalance:
 * (12 / gamma * w^2 (1 - w)^2 * cost)^(1/4). Altarovici, Muhle-Karbe and Soner (2015), leading order.
 */
export function bandHalfWidth(cost: number, weight = 0.5, gamma = 1): number {
  positive(cost, weight, 1 - weight, gamma);
  return ((12 / gamma) * (weight * (1 - weight)) ** 2 * cost) ** 0.25;
}

/** Price multiple that carries the risky weight from `weight` up to the edge of the band. */
export function bandPriceMultiple(cost: number, weight = 0.5, gamma = 1): number {
  const edge = weight + bandHalfWidth(cost, weight, gamma);
  assert(edge < 1, 'The band covers every weight, so rebalancing never pays');
  return edge / (1 - edge) / (weight / (1 - weight));
}

/**
 * Smallest net-edge-to-risk ratio of one round trip that raises expected log wealth. A lot x of wealth
 * earns x*m - x^2*s^2/2 - 2*cost, which peaks at m^2/(2 s^2) - 2*cost. It needs m/s > 2*sqrt(cost).
 */
export function minimumTripRatio(cost: number): number {
  positive(cost);
  return 2 * Math.sqrt(cost);
}

/** Net edge a round trip needs when the lot is capped at `share` of wealth: 2*cost/share + share*risk^2/2. */
export function cappedTripEdge(cost: number, share: number, risk: number): number {
  positive(cost, share, risk);
  assert(share <= 1, 'share');
  return (2 * cost) / share + (share * risk * risk) / 2;
}

/** Constant-product LP value divided by holding both tokens, before fees, after the price changes by `multiple`. */
export function liquidityVersusHold(multiple: number): number {
  positive(multiple);
  return (2 * Math.sqrt(multiple)) / (1 + multiple);
}

/** Fees an LP must earn over a period, as a share of the deposit: sigma^2/8 of variance plus the fixed charges. */
export function requiredLiquidityYield(variance: number, fixed: number, deposit: number): number {
  positive(variance, fixed, deposit);
  return variance / 8 + fixed / deposit;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const fee = Number(show(swapFee(), 18));
  const liquidity = Number(show(3n * swapFee() + withdrawFee(), 18));
  const round = (value: number) => Number(value.toPrecision(4));
  const wallets = [10, 25, 50, 100, 500, 1000].map((wallet) => {
    const cost = fee / wallet;
    return {
      wallet,
      halfWidth: round(bandHalfWidth(cost)),
      priceMultiple: round(bandPriceMultiple(cost)),
      tripRatio: round(minimumTripRatio(cost)),
      edgeAtCap10: round(cappedTripEdge(cost, 0.1, 0.1)),
      edgeAtHalf10: round(cappedTripEdge(cost, 0.5, 0.1)),
      // Two swaps, one deposit and one withdrawal. Variance for 14 days at 5% daily volatility.
      liquidityYield14: round(requiredLiquidityYield(14 * 0.05 ** 2, liquidity, wallet)),
    };
  });
  console.log(JSON.stringify({ fee, wallets }, null, 2));
}
