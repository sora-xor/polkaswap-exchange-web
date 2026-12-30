/** Closed-form economics of one Smart round trip. Every token amount is a BigInt in base
 * units and mirrors the floors of priceCohortOrder(). No data access and no strategy hooks. */
import assert from 'node:assert/strict';
import { NETWORK, SELL_RATE } from './smart-dual-margin-model';
import { CAPITAL } from './smart-validation-replay';

export type Pool = Readonly<{ x: bigint; t: bigint }>;
export type Costs = Readonly<{ haircut: 25 | 50; depth: 50 | 100 }>;

export const RATE = 10n ** 20n;
export const SALE_KEEP = RATE - SELL_RATE;
/** Fixed-point scale of the ratios and precision guard of the square roots below. */
export const ONE = 10n ** 18n;
const BPS = 10000n;

/** Post-haircut multiplier in basis points. */
export const keepBps = (haircut: 25 | 50) => BPS - BigInt(haircut);
/** Divisor of the sale-side reserves: 1 at full depth, 2 at half depth. */
export const saleFactor = (depth: 50 | 100) => (depth === 100 ? 1n : 2n);

/** Integer square root rounded down. The first guess exceeds the root, so Newton descends to it. */
export function isqrt(n: bigint) {
  assert(n >= 0n);
  if (n < 2n) return n;
  const bits = n.toString(16).length * 4;
  const shift = BigInt(Math.max(0, (bits - 100) >> 1) & ~1);
  // Above 100 bits a double of the leading digits is a guess that is good to about 50 bits.
  let r = ((BigInt(Math.ceil(Math.sqrt(Number(n >> (2n * shift))) * (1 + 2 ** -40))) + 1n) << shift) + 1n;
  for (;;) {
    const next = (r + n / r) >> 1n;
    if (next >= r) return r;
    r = next;
  }
}

/** DAI received for a gross XOR purchase after the buy pool fee and haircut. */
export function buyOut(pool: Pool, q: bigint, haircut: 25 | 50) {
  const input = (q * 994n) / 1000n;
  return (((input * pool.t) / (pool.x + input)) * keepBps(haircut)) / BPS;
}

/** XOR received for a whole sale of DAI after pool fee and haircut, at the stated share of depth. */
export function saleOut(pool: Pool, held: bigint, { haircut, depth }: Costs) {
  const f = saleFactor(depth);
  const u = pool.x / f,
    v = pool.t / f;
  return (((((held * u) / (v + held)) * SALE_KEEP) / RATE) * keepBps(haircut)) / BPS;
}

/** Net XOR of a filled round trip after n equal network charges. */
export function lotNet(q: bigint, buy: Pool, sale: Pool, costs: Costs, charges = 2, fee = NETWORK) {
  return saleOut(sale, buyOut(buy, q, costs.haircut), costs) - q - BigInt(charges) * fee;
}

/** Proceeds of k identical lots that share both books, first bought first sold: R_k = R(kq) - R((k-1)q).
 * Priced order by order through the pool, exactly like the queue simulator. */
export function queuedNets(
  q: bigint,
  buy: Pool,
  sale: Pool,
  costs: Costs,
  wallets: number,
  charges = 2,
  fee = NETWORK
) {
  assert(q > 0n && Number.isSafeInteger(wallets) && wallets > 0);
  const f = saleFactor(costs.depth);
  let { x, t } = buy;
  const held = Array.from({ length: wallets }, () => {
    const input = (q * 994n) / 1000n;
    const gross = (input * t) / (x + input);
    x += input;
    t -= gross;
    return (gross * keepBps(costs.haircut)) / BPS;
  });
  let { x: u, t: v } = sale;
  return held.map((d) => {
    const gross = (d * (u / f)) / (v / f + d);
    u -= f * gross;
    v += f * d;
    return (((gross * SALE_KEEP) / RATE) * keepBps(costs.haircut)) / BPS - q - BigInt(charges) * fee;
  });
}

/** Coefficients of the real-valued proceeds R(q) = alpha*q / (beta + gamma*q), an upper envelope of the
 * integer receipts. N wallets on the same books replace gamma by N*gamma for the average wallet. */
export function curve(buy: Pool, sale: Pool, { haircut, depth }: Costs, wallets = 1) {
  const f = saleFactor(depth),
    h = keepBps(haircut);
  const u = sale.x / f,
    v = sale.t / f;
  assert(buy.x > 0n && buy.t > 0n && u > 0n && v > 0n && wallets > 0);
  return {
    alpha: 994n * h * h * SALE_KEEP * buy.t * u,
    beta: 1000n * BPS * BPS * RATE * buy.x * v,
    gamma: 994n * BPS * RATE * (BPS * v + h * buy.t) * BigInt(wallets),
  };
}
export type Curve = ReturnType<typeof curve>;

/** Real maximizer of R(q) - q over [lo, hi], rounded down and clipped. */
export function bestSize({ alpha, beta, gamma }: Curve, lo: bigint, hi: bigint) {
  assert(lo > 0n && hi >= lo);
  const rises = (q: bigint) => (beta + gamma * q) ** 2n < alpha * beta;
  if (!rises(lo)) return lo;
  if (rises(hi)) return hi;
  return (isqrt(alpha * beta) - beta) / gamma;
}

/** Smallest integer certainly at or above the real maximum of R(q) - q on [lo, hi]. */
export function certifiedMax(c: Curve, lo: bigint, hi: bigint) {
  const { alpha, beta, gamma } = c;
  const at = (q: bigint) => (alpha * q) / (beta + gamma * q) + 1n - q;
  const rises = (q: bigint) => (beta + gamma * q) ** 2n < alpha * beta;
  if (!rises(lo)) return at(lo);
  if (rises(hi)) return at(hi);
  // (sqrt(alpha) - sqrt(beta))^2 / gamma, with the cross term rounded down.
  return (alpha + beta - 2n * isqrt(alpha * beta)) / gamma + 1n;
}

/** Sizes whose real net R(q) - q - cost is positive, or null when no size works.
 * The interval is nonempty exactly when sqrt(A) > 1 + sqrt(B * cost). */
export function viableSizes({ alpha, beta, gamma }: Curve, cost: bigint) {
  assert(cost >= 0n);
  const linear = alpha - beta - gamma * cost;
  const inside = linear * linear - 4n * gamma * beta * cost;
  if (linear <= 0n || inside <= 0n) return null;
  const root = isqrt(inside);
  return { min: (linear - root) / (2n * gamma) + 1n, max: (linear + root) / (2n * gamma) };
}

/** Largest price ratio P_sale / P_buy, scaled by 1e18, at which the lot still covers `surplus` after n
 * charges, for books on one constant product curve. A null depth means an unlimited pool.
 * Solves V^2 + dVD - bhXTD/c = 0 for the sale-side DAI reserve V. Independent of the DAI scale. */
export function breakEvenRatio(
  q: bigint,
  depthXor: bigint | null,
  charges: number,
  costs: Costs,
  surplus = 0n,
  fee = NETWORK
) {
  assert(q > 0n && Number.isSafeInteger(charges) && charges >= 2 && surplus >= 0n && fee >= 0n);
  const h = keepBps(costs.haircut);
  const c = q + BigInt(charges) * fee + surplus;
  if (depthXor === null) return (994n * h * h * SALE_KEEP * q * ONE) / (1000n * BPS * BPS * RATE * c);
  const x = depthXor,
    t = depthXor * 7n;
  const factor = saleFactor(costs.depth);
  const held = (h * 994n * q * t * ONE) / (BPS * (1000n * x + 994n * q));
  const product = (4n * SALE_KEEP * h * x * t * held * ONE) / (RATE * BPS * c);
  const v = (isqrt(factor * factor * held * held + product) - factor * held) / 2n;
  return (v * v * ONE) / (t * t * ONE * ONE);
}

/** The same ratio when every size is allowed: the cheapest round trip this pool can offer. */
export function bestBreakEvenRatio(depthXor: bigint, charges: number, costs: Costs, surplus = 0n, fee = NETWORK) {
  const cost = BigInt(charges) * fee + surplus;
  const buy = { x: depthXor, t: depthXor * 7n };
  // Bisect the sale-side DAI reserve. Net proceeds fall as it rises.
  const works = (v: bigint) =>
    viableSizes(curve(buy, { x: (buy.x * buy.t) / v, t: v }, costs), cost > 0n ? cost : 1n) !== null;
  let lo = buy.t / 64n,
    hi = 2n * buy.t;
  assert(works(lo) && !works(hi));
  while (hi - lo > 1n) {
    const mid = (lo + hi) / 2n;
    if (works(mid)) lo = mid;
    else hi = mid;
  }
  const sizes = viableSizes(curve(buy, { x: (buy.x * buy.t) / lo, t: lo }, costs), cost > 0n ? cost : 1n)!;
  return { ratio: (lo * lo * ONE) / (buy.t * buy.t), size: (sizes.min + sizes.max) / 2n };
}

/** Break-even ratio for the wallet at a queue position on both legs. Bisects the sale-side reserve on the
 * real curve A*q >= c*(1 + Bq(k-1))*(1 + Bqk). Position 1 must agree with the closed form above. */
export function queuedBreakEvenRatio(
  q: bigint,
  depthXor: bigint,
  charges: number,
  costs: Costs,
  position = 1,
  fee = NETWORK
) {
  assert(Number.isSafeInteger(position) && position > 0);
  const buy = { x: depthXor * ONE, t: depthXor * 7n * ONE };
  const cost = (q + BigInt(charges) * fee) * ONE;
  const works = (v: bigint) => {
    const { alpha, beta, gamma } = curve(buy, { x: (buy.x * buy.t) / v, t: v }, costs);
    const z = gamma * q * ONE;
    return alpha * q * ONE * beta >= cost * (beta + z * BigInt(position - 1)) * (beta + z * BigInt(position));
  };
  let lo = 1n,
    hi = 2n * buy.t;
  assert(!works(hi));
  while (hi - lo > 1n) {
    const mid = (lo + hi) / 2n;
    if (works(mid)) lo = mid;
    else hi = mid;
  }
  return (lo * lo * ONE) / (buy.t * buy.t);
}

/** Books after the price moves by `ratio` (1e18 scale) along one constant product curve. */
export function movedBook(buy: Pool, ratio: bigint) {
  assert(ratio > 0n);
  const t = isqrt((buy.t * buy.t * ratio) / ONE);
  return { x: (buy.x * buy.t) / t, t };
}

/** Ratio needed at the first failed quote when r sales miss and P rises by riseBps before each retry. */
export function retryRatio(
  q: bigint,
  depthXor: bigint | null,
  failures: number,
  riseBps: number,
  costs: Costs,
  fee = NETWORK
) {
  assert(Number.isSafeInteger(failures) && failures >= 0 && Number.isSafeInteger(riseBps) && riseBps >= 0);
  let ratio = breakEvenRatio(q, depthXor, 2 + failures, costs, 0n, fee);
  for (let i = 0; i < failures; i++) ratio = (ratio * BPS) / (BPS + BigInt(riseBps));
  return ratio;
}

/** Highest uniform charge per order keeping at least `minimum` on these proceeds. Null if even free fails. */
export function sustainableFee(proceeds: bigint, q: bigint, charges: number, minimum = 1n) {
  assert(Number.isSafeInteger(charges) && charges > 0);
  const room = proceeds - q - minimum;
  return room < 0n ? null : room / BigInt(charges);
}

/** Extra proceeds, before the extra charge, from selling two equal halves on separate copies of one book. */
export function halvingGain(sale: Pool, held: bigint, costs: Costs) {
  const half = held / 2n;
  return saleOut(sale, half, costs) + saleOut(sale, held - half, costs) - saleOut(sale, held, costs);
}

/** Ceiling on what any split can add over the best single sale of the same lot at a legal price: the
 * whole sale's impact loss, less one additional charge. Nonpositive means splitting cannot help. */
export function splitCeiling(sale: Pool, held: bigint, costs: Costs, fee = NETWORK) {
  const v = sale.t / saleFactor(costs.depth),
    u = sale.x / saleFactor(costs.depth);
  const free = (held * u * SALE_KEEP * keepBps(costs.haircut)) / (v * RATE * BPS) + 1n;
  return free - saleOut(sale, held, costs) - fee;
}

/** Largest number of identical lots on one pair of books for which the last wallet nets at least `minimum`.
 * Solves A*q >= cost*(1 + Bq(k-1))*(1 + Bqk) on the real curve, then confirms on integer receipts. */
export function capacity(
  q: bigint,
  buy: Pool,
  sale: Pool,
  costs: Costs,
  charges = 2,
  minimum = 1n,
  fee = NETWORK,
  limit = 4096
) {
  let n = 0;
  const { alpha, beta, gamma } = curve(buy, sale, costs);
  const cost = q + BigInt(charges) * fee + minimum;
  const z = gamma * q;
  while (n < limit && alpha * q * beta >= cost * (beta + z * BigInt(n)) * (beta + z * BigInt(n + 1))) n++;
  // The real curve bounds the receipts from above, so rounding can only remove the last rank.
  while (n > 0 && queuedNets(q, buy, sale, costs, n, charges, fee)[n - 1] < minimum) n--;
  return n;
}

/** Total net of k lots on one pair of books, and the k that maximizes it. */
export function groupOptimum(q: bigint, buy: Pool, sale: Pool, costs: Costs, limit = 64, fee = NETWORK) {
  const nets = queuedNets(q, buy, sale, costs, limit, 2, fee);
  let total = 0n,
    best = { wallets: 0, total: 0n };
  nets.forEach((net, i) => {
    total += net;
    if (total > best.total) best = { wallets: i + 1, total };
  });
  return best;
}

/** Strict minimum XOR gain, in base units, that beats both launch benchmarks at this terminal spot. */
export function dualHurdle(launch: Pool, end: Pool) {
  const floor = (CAPITAL * launch.t * end.x) / (launch.x * end.t);
  return (floor > CAPITAL ? floor - CAPITAL : 0n) + 1n;
}

/** Fewest equal cycles whose compounded gain clears the terminal hurdle. Each invests q XOR and sells at
 * `ratio` (1e18 scale) of its purchase price against an unlimited pool. Null when a cycle does not earn. */
export function cyclesNeeded(hurdle: bigint, q: bigint, ratio: bigint, costs: Costs, charges = 2, fee = NETWORK) {
  assert(hurdle > 0n && q > 0n && ratio > 0n);
  const h = keepBps(costs.haircut);
  const gain = (994n * h * h * SALE_KEEP * q * ONE) / (1000n * BPS * BPS * RATE * ratio) - q - BigInt(charges) * fee;
  return gain <= 0n ? null : Number((hurdle + gain - 1n) / gain);
}

/** XOR lost when P rises by riseBps before a forced whole sale, including both legs and n charges.
 * A null rise is the total loss of the lot. The DAI keeps its own value, only XOR purchasing power falls. */
export function adverseLoss(
  q: bigint,
  depthXor: bigint,
  riseBps: number | null,
  costs: Costs,
  charges = 2,
  fee = NETWORK
) {
  const paid = q + BigInt(charges) * fee;
  if (riseBps === null) return paid;
  assert(Number.isSafeInteger(riseBps) && riseBps >= 0);
  const buy = { x: depthXor, t: depthXor * 7n };
  const sale = movedBook(buy, (ONE * (BPS + BigInt(riseBps))) / BPS);
  return paid - saleOut(sale, buyOut(buy, q, costs.haircut), costs);
}
