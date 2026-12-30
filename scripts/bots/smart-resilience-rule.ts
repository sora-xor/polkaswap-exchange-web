/** Offline Smart opening evidence. All amounts are integers in their respective token's base units. */
import assert from 'node:assert/strict';
import { retryCost, type CadenceState } from './smart-cadence-rule';
import { confirmsQuote, saleHurdle, trailingBid, type PatienceEvent, type SaleOffer } from './smart-patience-rule';
import type { CapacityCosts } from './smart-execution-capacity';

const RATE = 10n ** 20n;
const HOUR = 3_600_000;
const WEEK = 168;

export type ResilienceEvent =
  | PatienceEvent
  | (Omit<PatienceEvent, 'action'> & {
      action: 'opening';
      alternative: boolean;
      confirmed: number;
      span: number;
    });

/** Exact whole-lot signed proceeds after halving both reserves, including pool charge and quote haircut. */
export function stressedSale(held: bigint, x: bigint, t: bigint, costs: CapacityCosts, limitBps: bigint) {
  const { sellRate, slip } = costs;
  assert(held > 0n && x > 0n && t > 0n && sellRate >= 0n && sellRate < RATE && slip >= 0n && slip < RATE);
  const y = t / 2n;
  assert(limitBps > 0n && limitBps <= 500n);
  if (10000n * held > limitBps * (y + held)) return 0n;
  const gross = (held * (x / 2n)) / (y + held);
  return (((gross * (RATE - sellRate)) / RATE) * (RATE - slip)) / RATE;
}

/**
 * Reprice the guaranteed inventory on completed books only. A historical offer must cover
 * both fees and clear its own signed minimum one hour later. Require a second observation
 * a day apart. For an independent bid also require one extra fee on a quarter of weekly pairs.
 */
export function exitSupport(
  q: bigint,
  held: bigint,
  costs: CapacityCosts,
  xs: readonly bigint[],
  ts: readonly bigint[],
  sunk: bigint,
  alternative: boolean,
  limitBps: bigint
) {
  assert(q > 0n && held > 0n && costs.buyFee > 0n && costs.sellFee > 0n && sunk >= 0n);
  assert(xs.length === 503 && ts.length === 503);
  const basis = q + costs.buyFee + costs.sellFee + sunk;
  const steady = !alternative || confirmsQuote(trailingBid(q, xs[501], ts[501], costs), held, HOUR, costs.slip);
  if (alternative && !steady) return;
  let latest = -1,
    span = 0,
    confirmed = 0;
  let inclusion = stressedSale(held, xs[502], ts[502], costs, limitBps);
  for (let i = 501; i >= 0; i--) {
    const minimum = stressedSale(held, xs[i], ts[i], costs, limitBps);
    if (minimum > basis && inclusion >= minimum) {
      if (latest < 0) latest = i;
      span = latest - i;
      if (i >= 502 - WEEK && minimum > basis + costs.sellFee) confirmed++;
    }
    inclusion = minimum;
    if (i === 502 - WEEK && alternative && 4 * confirmed < WEEK) return;
    if (i <= 502 - WEEK && span >= 24) return { span, confirmed, alternative };
  }
  return;
}

/**
 * Keep the existing exit target as an upper bound. An early sale also reserves the
 * expected cost of failures using preceding steady moves and the estimated receipt lag.
 */
export function profitableHurdle(
  target: bigint,
  current: SaleOffer,
  prior: SaleOffer | undefined,
  lagMs: number,
  lastReceipt: number,
  slip: bigint,
  state: CadenceState | undefined
) {
  const floor = saleHurdle(target, current, prior, lagMs, lastReceipt, slip);
  if (!state || !prior || floor >= target) return target;
  const reserve = current.cost + current.fee + retryCost(state, 'sell', current.fee);
  const needed = floor > reserve ? floor : reserve;
  return needed < target && prior.minimum >= needed && current.minimum >= needed ? needed : target;
}
