/** Receipt-driven Smart experiment. All principals, minimum receipts and fees are integer base units. */
import assert from 'node:assert/strict';
import { componentCap } from './smart-timing-switches';
import type { RecoveryTerms } from './smart-recovery-model';

const HOUR = 3_600_000;
const RATE = 10n ** 20n;

export interface FailedOpening {
  principal: bigint;
  minimum: bigint;
  fee: bigint;
}

export interface SaleOffer {
  at: number;
  held: bigint;
  minimum: bigint;
  cost: bigint;
  fee: bigint;
}

/** Optional observations for offline attribution. No receipt data is reconstructed in a policy decision. */
export interface PatienceEvent {
  at: number;
  action: 'recovery' | 'retry' | 'repeat' | 'advance';
  admitted: boolean;
  lagMs: number;
  input: string;
  minimum: string;
  fee: string;
  prior?: string;
  target?: string;
  floor?: string;
  limit?: string;
}

/** Scale a symmetric relative quote move by the slow receipt's fraction of an hour. */
export function confirmsQuote(first: bigint, second: bigint, lagMs: number, slip: bigint) {
  assert(Number.isSafeInteger(lagMs) && lagMs >= 0 && lagMs <= HOUR && slip >= 0n && slip < RATE);
  if (first <= 0n || second <= 0n) return false;
  const lo = first < second ? first : second;
  return (first + second - 2n * lo) * BigInt(lagMs) * RATE <= lo * BigInt(HOUR) * slip;
}

/** Reprice this exact bid at the preceding completed book, with the same fee and slippage floors. */
export function trailingBid(input: bigint, x: bigint, t: bigint, costs: RecoveryTerms['costs']) {
  const { buyRate, slip } = costs;
  assert(input > 0n && x > 0n && t > 0n && buyRate >= 0n && buyRate < RATE && slip >= 0n && slip < RATE);
  const net = (input * (RATE - buyRate)) / RATE;
  return (((net * t) / (x + net)) * (RATE - slip)) / RATE;
}

/** Only the first confirmed stale opening creates an option. A second failure extinguishes it. */
export function recoveryOption(
  failures: number,
  trades: number,
  reason: 'failed' | 'slippage',
  lagMs: number,
  order: FailedOpening
) {
  assert(Number.isSafeInteger(failures) && failures > 0 && Number.isSafeInteger(trades) && trades >= 0);
  assert(Number.isSafeInteger(lagMs) && lagMs >= 0 && lagMs <= HOUR);
  if (trades || failures !== 1 || reason !== 'slippage' || lagMs <= 300_000) return;
  assert(order.principal > 0n && order.minimum > 0n && order.fee > 0n);
  return { ...order };
}

/** Preserve the immediate-liquidity cap. A replacement must fit the original spend including both fees. */
export function bidCap(terms: RecoveryTerms, xs: readonly bigint[], ts: readonly bigint[], prior?: FailedOpening) {
  const limit = componentCap('nativeNow', terms, xs, ts);
  if (!prior) return limit;
  assert(terms.opening && terms.costs.buyFee > 0n && prior.principal > 0n);
  const room = prior.principal - terms.costs.buyFee;
  return room <= 0n ? 0n : room < limit ? room : limit;
}

/** No new exposure on a smaller replacement that would deliver less DAI than the failed bid promised. */
export function acceptsBid(
  input: bigint,
  minimum: bigint,
  fee: bigint,
  previous: bigint,
  lagMs: number,
  slip: bigint,
  prior?: FailedOpening
) {
  assert(input > 0n && fee > 0n);
  if (prior && (input + fee > prior.principal || minimum < prior.minimum)) return false;
  return confirmsQuote(previous, minimum, lagMs, slip);
}

/**
 * Only the discretionary profit premium decays. A prior offer cannot authorize a new signature.
 * The actual signed minimum always remains the entire current quote after the existing haircut.
 */
export function saleHurdle(
  target: bigint,
  current: SaleOffer,
  prior: SaleOffer | undefined,
  lagMs: number,
  lastReceipt: number,
  slip: bigint
) {
  const { held, at, minimum, cost, fee } = current;
  assert(
    [at, lastReceipt, lagMs].every(Number.isSafeInteger) &&
      lastReceipt >= 0 &&
      at > lastReceipt &&
      lagMs >= 0 &&
      lagMs <= HOUR
  );
  assert(held > 0n && minimum > 0n && cost > 0n && fee > 0n && target >= 0n);
  if (
    !prior ||
    lagMs <= 300_000 ||
    prior.at <= lastReceipt ||
    prior.at !== at - HOUR ||
    prior.cost !== cost ||
    prior.fee !== fee ||
    prior.held !== held ||
    !confirmsQuote(prior.minimum, minimum, lagMs, slip)
  )
    return target;
  const basis = cost + fee;
  if (target <= basis + 1n) return target;
  const remaining = ((target - basis) * BigInt(HOUR - lagMs) + BigInt(HOUR - 1)) / BigInt(HOUR);
  const floor = basis + (remaining || 1n);
  return prior.minimum >= floor && minimum >= floor ? floor : target;
}
