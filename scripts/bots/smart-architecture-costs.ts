/**
 * Exact cost calculator for the ways a Smart round trip could execute on SORA v2.
 *
 * It reads no market data, wallet or network. The fee schedule is transcribed from the SORA v2
 * runtime source and checked against two recorded charges (see docs/reports/smart-architecture).
 * Every XOR amount is a BigInt in base units. Ratios are BigInt fractions of ONE.
 *
 *   node --import ./scripts/bots/smart-viability-guard.mjs --import tsx scripts/bots/smart-architecture-costs.ts
 */
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

export const ONE = 10n ** 18n;

/** Recorded weight part of a swap charge: SMALL_FEE times the on-chain multiplier. */
export const FLAT_SWAP = 99_999_812_589_707_326n;
/** TransactionByteFee, 0.0000001 XOR. The multiplier does not apply to it. */
export const BYTE = 100_000_000_000n;
/** Encoded length behind the development charge of 0.100020612589707326 XOR. */
export const SWAP_BYTES = 208n;
/** pallet-order-book MAX_ORDER_LIFESPAN, 30 days in milliseconds. */
export const MAX_LIFESPAN = 30n * 24n * 60n * 60n * 1000n;
/** Shares kept after the 0.6% pool fee, buy side and sell side, as used by the archived replays. */
export const KEEP_BUY = 994n * 10n ** 15n;
export const KEEP_SELL = ONE - 6_000_000_000_000_000n - 1n;

/** Round a positive quotient up. */
const ceil = (a: bigint, b: bigint) => (a + b - 1n) / b;

/** Encoded length charge. */
export function lengthFee(bytes: bigint): bigint {
  assert(bytes > 0n, 'length');
  return bytes * BYTE;
}

/** A direct swap, swap-transfer, deposit, asset transfer or crossing limit order. It ignores the outcome. */
export function swapFee(bytes = SWAP_BYTES): bigint {
  return FLAT_SWAP + lengthFee(bytes);
}

/** Withdrawing liquidity uses BIG_FEE, ten times SMALL_FEE. */
export function withdrawFee(bytes = SWAP_BYTES): bigint {
  return 10n * FLAT_SWAP + lengthFee(bytes);
}

/** A limit order that rests: half a swap fee times (4/7 + 3/7 of its share of the maximum life). */
export function makerFee(lifespanMs: bigint, bytes = SWAP_BYTES): bigint {
  assert(lifespanMs > 0n && lifespanMs <= MAX_LIFESPAN, 'lifespan');
  return (FLAT_SWAP * (4n * MAX_LIFESPAN + 3n * lifespanMs)) / (14n * MAX_LIFESPAN) + lengthFee(bytes);
}

/** Calls without a flat fee pay 7,000,000 base units per unit of reference time, times the multiplier. */
export function weightFee(refTime: bigint, bytes = SWAP_BYTES): bigint {
  assert(refTime > 0n, 'weight');
  const small = 7n * 10n ** 14n;
  return (refTime * 7_000_000n * FLAT_SWAP) / small + lengthFee(bytes);
}

/** One way to run a buy and its sale. `keep` is the share of value left after pool fee and worst signed haircut. */
export type Trip = {
  /** Charges when both orders fill the first time. */
  fees: bigint;
  /** Extra charge for each failed sale. */
  failedSale: bigint;
  /** Extra charge for each failed purchase. */
  failedBuy: bigint;
  keepBuy: bigint;
  keepSell: bigint;
  /** Which legs swap against the pool and so pay their own price impact. Resting orders do not. */
  swaps: 'both' | 'buy' | 'none';
};

/** Apply a haircut in basis points to a retained share, rounding against the trader. */
export function cut(keep: bigint, bps: bigint): bigint {
  assert(keep > 0n && keep <= ONE && bps >= 0n && bps < 10_000n, 'haircut');
  return (keep * (10_000n - bps)) / 10_000n;
}

/** Total network charge of one completed trip with the given number of failed attempts. */
export function tripFees(trip: Trip, failedSales = 0n, failedBuys = 0n): bigint {
  assert(failedSales >= 0n && failedBuys >= 0n, 'attempts');
  return trip.fees + failedSales * trip.failedSale + failedBuys * trip.failedBuy;
}

/**
 * Smallest DAI-per-XOR fall, as a fraction of ONE rounded up, that returns the lot and every charge
 * even when both orders fill at their signed limits. Price impact is excluded:
 * 1 - keepBuy * keepSell * q / (q + charges).
 */
export function requiredDrop(lot: bigint, trip: Trip, failedSales = 0n, failedBuys = 0n): bigint {
  assert(lot > 0n, 'lot');
  const charges = tripFees(trip, failedSales, failedBuys);
  const kept = (trip.keepBuy * trip.keepSell * lot) / (ONE * (lot + charges));
  return ONE - kept;
}

/** Integer square root, rounded down. */
export function root(value: bigint): bigint {
  assert(value >= 0n, 'root');
  if (value === 0n) return 0n;
  let guess = 1n << BigInt((value.toString(2).length + 1) >> 1);
  for (;;) {
    const next = (guess + value / guess) >> 1n;
    if (next >= guess) return guess;
    guess = next;
  }
}

/**
 * The same fall including the lot's own price impact on a constant-product pool holding `pool` XOR at the
 * purchase. `depth` divides the sale-side reserves: 2 is the half-depth stress of the replays. After the
 * price moves along the curve to a DAI reserve V, the sale of D DAI returns keepSell*(X*T/V)*D/(V + depth*D).
 */
export function requiredDropInPool(
  lot: bigint,
  trip: Trip,
  pool: bigint,
  depth: 1n | 2n = 2n,
  failedSales = 0n,
  failedBuys = 0n
): bigint {
  assert(lot > 0n && pool > 0n, 'lot');
  const needed = lot + tripFees(trip, failedSales, failedBuys);
  // Seven DAI per XOR and nine guard digits. The result does not depend on the price.
  const x = pool * 10n ** 9n;
  const t = 7n * x;
  const net = trip.swaps === 'none' ? 0n : (lot * 10n ** 9n * KEEP_BUY) / ONE;
  const held = (t * trip.keepBuy * lot * 10n ** 9n) / (ONE * (x + net));
  const own = trip.swaps === 'both' ? depth * held : 0n;
  const target = (trip.keepSell * x * t * held) / (ONE * needed * 10n ** 9n);
  const v = (root(own * own + 4n * target) - own) / 2n;
  return ONE - (v * v * ONE) / (t * t);
}

/** Per-trip cost when session-level charges are spread over completed trips, rounded up. */
export function perTrip(trip: Trip, sessionFees: bigint, trips: bigint): bigint {
  assert(trips > 0n && sessionFees >= 0n, 'trips');
  return trip.fees + ceil(sessionFees, trips);
}

/**
 * Network charge per member of an N-member pool that swaps once for everyone. Each member still
 * pays one deposit and one withdrawal transfer. Direct trading costs two swap fees per trip.
 */
export function pooledFee(members: bigint, trips: bigint): bigint {
  assert(members > 0n && trips > 0n, 'pool');
  return 2n * swapFee() + ceil(2n * swapFee() * trips, members);
}

const FEE = swapFee();
const DAY = 24n * 60n * 60n * 1000n;
const taker = { keepBuy: cut(KEEP_BUY, 50n), keepSell: cut(KEEP_SELL, 50n) };

/** Named execution designs. `status` says what each needs; nothing here is a claim about a live market. */
export const TRIPS = {
  shipped: {
    status: 'available today',
    note: 'one wallet, two swaps, 50 bp signed limits',
    trip: { swaps: 'both', fees: 2n * FEE, failedSale: FEE, failedBuy: FEE, ...taker },
  },
  separateSale: {
    status: 'app engineering, confirm on a local chain',
    note: 'sale signed by an account holding less than one fee',
    trip: { swaps: 'both', fees: 2n * FEE, failedSale: 0n, failedBuy: FEE, ...taker },
  },
  separateSaleTight: {
    status: 'app engineering, confirm on a local chain',
    note: 'as above with a 5 bp signed limit on the sale',
    trip: {
      swaps: 'both',
      fees: 2n * FEE,
      failedSale: 0n,
      failedBuy: FEE,
      keepBuy: taker.keepBuy,
      keepSell: cut(KEEP_SELL, 5n),
    },
  },
  restingSale: {
    status: 'hypothetical, needs a trading XOR/DAI order book',
    note: 'swap in, 14-day limit order out',
    trip: {
      swaps: 'buy',
      fees: FEE + makerFee(14n * DAY),
      failedSale: 0n,
      failedBuy: FEE,
      keepBuy: taker.keepBuy,
      keepSell: ONE,
    },
  },
  restingBoth: {
    status: 'hypothetical, needs a trading XOR/DAI order book',
    note: 'two 14-day limit orders',
    trip: { swaps: 'none', fees: 2n * makerFee(14n * DAY), failedSale: 0n, failedBuy: 0n, keepBuy: ONE, keepSell: ONE },
  },
  halfFee: {
    status: 'hypothetical, needs governance',
    note: 'multiplier halved',
    trip: { swaps: 'both', fees: FEE, failedSale: FEE / 2n, failedBuy: FEE / 2n, ...taker },
  },
} as const satisfies Record<string, { status: string; note: string; trip: Trip }>;

/** Format base units with a fixed number of decimals, truncating. */
export function show(value: bigint, digits = 6): string {
  assert(value >= 0n && digits >= 0 && digits <= 18, 'format');
  const whole = value / ONE;
  const rest = (value % ONE).toString().padStart(18, '0').slice(0, digits);
  return digits ? `${whole}.${rest}` : `${whole}`;
}

/** Format a fraction of ONE as a percentage with two decimals, rounded to nearest. */
export function percent(share: bigint): string {
  assert(share >= 0n, 'format');
  return `${show(((share * 10_000n + ONE / 2n) / ONE) * (ONE / 100n), 2)}%`;
}

/** Cautious pool of the break-even study, in XOR. Filled reference purchases met a median near 75 to 81. */
export const POOL = 65n * ONE;

/**
 * The fixed table used in the report. Lots are the Smart bounds plus three larger illustrative lots. `clean`
 * and `oneFailedSale` leave out price impact. The `inPool` values include it at POOL and half sale depth.
 */
export function costTable() {
  const lots = [1_000_206_125_897_073_260n, 1_179_979_387_410_292_674n, 2n * ONE, 3n * ONE, 8n * ONE];
  return Object.entries(TRIPS).map(([name, { status, note, trip }]) => ({
    name,
    status,
    note,
    roundTrip: show(tripFees(trip), 6),
    failedSale: show(trip.failedSale, 6),
    failedBuy: show(trip.failedBuy, 6),
    drop: lots.map((lot) => ({
      lot: show(lot, 3),
      clean: percent(requiredDrop(lot, trip)),
      oneFailedSale: percent(requiredDrop(lot, trip, 1n)),
      cleanInPool: percent(requiredDropInPool(lot, trip, POOL)),
      oneFailedSaleInPool: percent(requiredDropInPool(lot, trip, POOL, 2n, 1n)),
    })),
  }));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const swapPair = 346_169_000n + 14n * 25_000_000n + 8n * 100_000_000n;
  console.log(
    JSON.stringify(
      {
        swap: show(swapFee(), 18),
        withdraw: show(withdrawFee(), 18),
        maker: {
          oneMinute: show(makerFee(60_000n), 6),
          days14: show(makerFee(14n * DAY), 6),
          days30: show(makerFee(30n * DAY), 6),
        },
        batchedSwapAtLeast: show(weightFee(swapPair), 6),
        liquidityRoundTrip: show(swapFee() + withdrawFee(), 6),
        pooled10: [1n, 2n, 4n].map((trips) => ({
          trips: Number(trips),
          pooled: show(pooledFee(10n, trips)),
          direct: show(2n * swapFee() * trips),
        })),
        // Objects, not bare strings: JSON.stringify and Prettier then agree byte for byte.
        separateSaleWithSweep: [1n, 2n, 4n].map((trips) => ({
          trips: Number(trips),
          perTrip: show(perTrip(TRIPS.separateSale.trip, FEE, trips)),
        })),
        shippedByPool: [65n, 81n, 100n, 1000n].map((pool) => ({
          pool: Number(pool),
          lot1180: percent(requiredDropInPool(1_179_979_387_410_292_674n, TRIPS.shipped.trip, pool * ONE)),
          lot3000: percent(requiredDropInPool(3n * ONE, TRIPS.shipped.trip, pool * ONE)),
          lot5000: percent(requiredDropInPool(5n * ONE, TRIPS.shipped.trip, pool * ONE)),
        })),
        table: costTable(),
      },
      null,
      2
    )
  );
}
