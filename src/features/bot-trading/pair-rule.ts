/**
 * The Smart pair rule: buy a token when its XOR pool is far enough below its own 48-hour average, sell the whole
 * lot when the pool is back at the average and the sale pays for the round trip.
 *
 * One rule serves every pool, because everything it needs comes from the pool itself: the reserves give the price
 * impact, and the average gives the room for a recovery. Nothing is tuned to one token.
 *
 * Sizing. Take a pool with `x` XOR, let `r` be the square root of average price / current price, and `f` the pool
 * fee. Buying with a net input `n` and selling the tokens in the same pool at its average price returns
 * `r² · x · n / (x + (1 + r) · n)` XOR before the second pool fee. The profit is largest at
 *
 *     n = x · (r · (1 − f) − 1) / (1 + r)
 *
 * so a small dip gets a small order and a deep pool a larger one. The network fees do not change the best size. They
 * only decide whether the trade is worth making at all, which `planPairEntry` checks at the quote's own minimum.
 *
 * Amounts are integers in token base units and prices have 36 decimals. Every rounding goes against the bot. Nothing
 * here reads a clock, a wallet or the network.
 */

/** Completed hourly closes behind the average. */
export const PAIR_WINDOW = 48;
/** Pool fee of a SORA XYK swap, in basis points. It is always taken on the XOR side. */
export const PAIR_POOL_FEE_BPS = 60n;
/** Gain that the worst accepted fills must leave on the XOR spent, in basis points. */
export const PAIR_MARGIN_BPS = 300n;
/** No order may exceed this share of the pool's XOR side, in basis points. */
export const PAIR_POOL_SHARE_BPS = 1_200n;
/** No sale may move the pool by more than this, in basis points. It stays below the SDK's critical 15%. */
export const PAIR_IMPACT_BPS = 1_400n;
/** A purchase is sized so that selling it at the average moves the pool by no more than this, in basis points. The room
 * up to `PAIR_IMPACT_BPS` is for a price above the average and for liquidity that leaves in the meantime. */
export const PAIR_EXIT_BPS = 1_200n;
/** Smallest order, and the step that sizes are rounded down to. */
export const PAIR_MIN_ORDER = 10n ** 18n;
export const PAIR_ORDER_STEP = 10n ** 16n;

const BPS = 10_000n;
const PRICE = 10n ** 36n;
const ROOT = 10n ** 18n;

/** Reserves of one direct XOR pool, in base units. */
export interface PairPool {
  xor: bigint;
  token: bigint;
}

/** What one round trip costs besides price impact. Network fees are in XOR base units. */
export interface PairCosts {
  buyFee: bigint;
  sellFee: bigint;
  slippageBps: bigint;
}

/** A sized purchase, and the XOR it returns if the pool only recovers to its average. */
export interface PairEntry {
  order: bigint;
  /** Fewest tokens that the purchase may deliver. */
  minimumTokens: bigint;
  /** XOR from selling those tokens at the average, after both fees of the sale. */
  recovered: bigint;
}

/** Integer square root, rounded down. */
export function pairRoot(value: bigint): bigint {
  if (value < 0n) throw new Error('bots.errors.amount');
  if (value < 2n) return value;
  let x = 1n << BigInt(Math.ceil(value.toString(2).length / 2));
  for (;;) {
    const y = (x + value / x) / 2n;
    if (y >= x) return x;
    x = y;
  }
}

function checkPool({ xor, token }: PairPool): void {
  if (typeof xor !== 'bigint' || typeof token !== 'bigint' || xor <= 0n || token <= 0n)
    throw new Error('bots.errors.quote');
}

/** XOR base units per token base unit, with 36 decimals. */
export function pairPrice(pool: PairPool): bigint {
  checkPool(pool);
  return (pool.xor * PRICE) / pool.token;
}

/** Mean of the last `PAIR_WINDOW` closes, or undefined until that many exist. */
export function pairAverage(closes: readonly bigint[]): bigint | undefined {
  if (closes.length < PAIR_WINDOW) return undefined;
  const last = closes.slice(-PAIR_WINDOW);
  if (last.some((close) => typeof close !== 'bigint' || close <= 0n)) throw new Error('bots.errors.history');
  return last.reduce((sum, close) => sum + close, 0n) / BigInt(PAIR_WINDOW);
}

/** Tokens for `input` XOR. The pool fee comes off the input first. */
export function pairBuy(pool: PairPool, input: bigint): bigint {
  checkPool(pool);
  if (input <= 0n) return 0n;
  const net = (input * (BPS - PAIR_POOL_FEE_BPS)) / BPS;
  return (pool.token * net) / (pool.xor + net);
}

/** XOR for `input` tokens. The pool fee comes off the output. */
export function pairSell(pool: PairPool, input: bigint): bigint {
  checkPool(pool);
  if (input <= 0n) return 0n;
  return (((pool.xor * input) / (pool.token + input)) * (BPS - PAIR_POOL_FEE_BPS)) / BPS;
}

/** The same pool after other traders have moved it to `price`, with the liquidity unchanged. */
export function pairPoolAt(pool: PairPool, price: bigint): PairPool {
  const current = pairPrice(pool);
  if (current <= 0n || price <= 0n) throw new Error('bots.errors.history');
  const ratio = pairRoot((price * ROOT * ROOT) / current);
  if (ratio <= 0n) throw new Error('bots.errors.history');
  return { xor: (pool.xor * ratio) / ROOT, token: (pool.token * ROOT) / ratio };
}

/** The order with the largest expected profit, before any limit. Zero when the dip does not cover both pool fees. */
export function pairOrder(pool: PairPool, average: bigint): bigint {
  const current = pairPrice(pool);
  if (current <= 0n || average <= current) return 0n;
  const ratio = pairRoot((average * ROOT * ROOT) / current);
  const kept = (ratio * (BPS - PAIR_POOL_FEE_BPS)) / BPS;
  if (kept <= ROOT) return 0n;
  const net = (pool.xor * (kept - ROOT)) / (ROOT + ratio);
  return (net * BPS) / (BPS - PAIR_POOL_FEE_BPS);
}

/** Largest order whose tokens the pool takes back at its average within `PAIR_EXIT_BPS`. Only for a price below it. */
export function pairExitCap(pool: PairPool, average: bigint): bigint {
  const tokens = (pairPoolAt(pool, average).token * PAIR_EXIT_BPS) / (BPS - PAIR_EXIT_BPS);
  if (tokens >= pool.token) throw new Error('bots.errors.quote');
  return (((pool.xor * tokens) / (pool.token - tokens)) * BPS) / (BPS - PAIR_POOL_FEE_BPS);
}

/** Network fees that the reserve must still hold: for a purchase also those of its sale and of one failed sale. */
export function pairFeesAhead(costs: Pick<PairCosts, 'buyFee' | 'sellFee'>, holding: boolean): bigint {
  return holding ? costs.sellFee : costs.buyFee + 2n * costs.sellFee;
}

/** Smallest XOR result after the sale's network fee that a round trip accepts. */
export function pairTarget(principal: bigint, buyFee: bigint, failedFees = 0n): bigint {
  if (principal <= 0n || buyFee < 0n || failedFees < 0n) throw new Error('bots.errors.amount');
  const paid = principal + buyFee + failedFees;
  return (paid * (BPS + PAIR_MARGIN_BPS) + BPS - 1n) / BPS;
}

/** A purchase worth making now with at most `spendable` XOR, or null. */
export function planPairEntry(
  pool: PairPool,
  average: bigint | undefined,
  spendable: bigint,
  costs: PairCosts
): PairEntry | null {
  checkPool(pool);
  if (costs.buyFee < 0n || costs.sellFee < 0n || costs.slippageBps < 0n || costs.slippageBps >= BPS)
    throw new Error('bots.errors.policy');
  if (average === undefined) return null;
  const ideal = pairOrder(pool, average);
  if (!ideal) return null;
  const caps = [ideal, spendable, (pool.xor * PAIR_POOL_SHARE_BPS) / BPS, pairExitCap(pool, average)];
  const order = (caps.reduce((least, cap) => (cap < least ? cap : least)) / PAIR_ORDER_STEP) * PAIR_ORDER_STEP;
  if (order < PAIR_MIN_ORDER) return null;
  const minimumTokens = (pairBuy(pool, order) * (BPS - costs.slippageBps)) / BPS;
  const recovered = pairRecovery(pool, average, minimumTokens, costs);
  return recovered >= pairTarget(order, costs.buyFee) ? { order, minimumTokens, recovered } : null;
}

/** XOR left from selling `tokens` once the pool is back at its average, at the lowest accepted output. */
export function pairRecovery(pool: PairPool, average: bigint, tokens: bigint, costs: PairCosts): bigint {
  const gross = pairSell(pairPoolAt(pool, average), tokens);
  const least = (gross * (BPS - costs.slippageBps)) / BPS;
  return least > costs.sellFee ? least - costs.sellFee : 0n;
}

/** The open position: what it holds and everything that was paid for it. */
export interface PairLot {
  tokens: bigint;
  principal: bigint;
  buyFee: bigint;
  /** Network fees of sales of this position that failed on chain. */
  failedFees?: bigint;
}

/** Whether a sale that delivers at least `minimumOutput` XOR before its network fee pays for the round trip. */
export function paysForLot(lot: Omit<PairLot, 'tokens'>, minimumOutput: bigint, sellFee: bigint): boolean {
  return minimumOutput - sellFee >= pairTarget(lot.principal, lot.buyFee, lot.failedFees);
}

/** Price impact of selling `tokens` in one swap, in basis points and rounded up. */
export function pairSaleImpact(pool: PairPool, tokens: bigint): bigint {
  checkPool(pool);
  const total = pool.token + tokens;
  return (tokens * BPS + total - 1n) / total;
}

/** What the rule wants at one pool state: a sized purchase, a sale of the whole position, or nothing. */
export type PairDecision = { side: 'buy'; entry: PairEntry } | { side: 'sell'; minimum: bigint };

/**
 * The complete decision at one pool state. The replay and the app both call this and nothing else. Without a position
 * it plans a purchase from `spendable`. With one it sells everything, once the pool is back at its average, the sale
 * pays for the round trip and the pool is deep enough to take it.
 */
export function decidePair(
  pool: PairPool,
  average: bigint | undefined,
  lot: PairLot | null,
  spendable: bigint,
  costs: PairCosts
): PairDecision | null {
  checkPool(pool);
  if (average === undefined) return null;
  if (!lot) {
    const entry = spendable > 0n ? planPairEntry(pool, average, spendable, costs) : null;
    return entry && { side: 'buy', entry };
  }
  if (lot.tokens <= 0n) throw new Error('bots.errors.amount');
  if (pairPrice(pool) < average || pairSaleImpact(pool, lot.tokens) > PAIR_IMPACT_BPS) return null;
  const minimum = (pairSell(pool, lot.tokens) * (BPS - costs.slippageBps)) / BPS;
  return paysForLot(lot, minimum, costs.sellFee) ? { side: 'sell', minimum } : null;
}
