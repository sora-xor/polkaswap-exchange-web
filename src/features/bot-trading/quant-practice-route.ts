/** Exact hourly spot prices and simulated XYK swaps through the indexed XOR pools. */
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { codec, toCodec } from './amounts';
import type { QuantMarket, QuantReplayCosts } from './quant-loop';

/** A null leg is XOR itself. Both pools, when present, must come from the same verified study. */
export interface PracticeRoute {
  inputPool: QuantMarket | null;
  outputPool: QuantMarket | null;
}

const MAX_BALANCE = (1n << 128n) - 1n;
const PERCENT = 100n * 10n ** 36n;

/** Validate the requested observation without scanning the entire study on every simulated fill. */
function checkRoute({ inputPool, outputPool }: PracticeRoute, index: number): void {
  if (inputPool?.asset.address === outputPool?.asset.address) throw new Error('bots.errors.config');
  if (!Number.isSafeInteger(index) || index < 0) throw new Error('bots.errors.history');
  for (const pool of [inputPool, outputPool]) {
    if (pool === null) continue;
    const { address, decimals } = pool.asset;
    const xor = pool.xorReserves[index];
    const token = pool.tokenReserves[index];
    if (
      !address ||
      address === XOR.address ||
      !Number.isInteger(decimals) ||
      decimals < 0 ||
      decimals > 36 ||
      typeof xor !== 'bigint' ||
      xor <= 0n ||
      xor > MAX_BALANCE ||
      typeof token !== 'bigint' ||
      token <= 0n ||
      token > MAX_BALANCE
    )
      throw new Error('bots.errors.history');
  }
  if (inputPool && outputPool && inputPool.timestamps[index] !== outputPool.timestamps[index])
    throw new Error('bots.errors.history');
}

/** Price of one output token in input tokens, floored once at 36 places after composing both ratios. */
export function practiceClose(route: PracticeRoute, index: number): bigint {
  checkRoute(route, index);
  const { inputPool, outputPool } = route;
  const inputDecimals = inputPool?.asset.decimals ?? XOR.decimals;
  const outputDecimals = outputPool?.asset.decimals ?? XOR.decimals;
  const scale = 10n ** BigInt(36 + outputDecimals - inputDecimals);
  const numerator = (inputPool?.tokenReserves[index] ?? 1n) * (outputPool?.xorReserves[index] ?? 1n);
  const denominator = (inputPool?.xorReserves[index] ?? 1n) * (outputPool?.tokenReserves[index] ?? 1n);
  const price = (numerator * scale) / denominator;
  if (price === 0n) throw new Error('bots.errors.history');
  return price;
}

/** Fraction retained after a fee or slippage percentage, expressed in units of PERCENT. */
function retained(value: string): bigint {
  const rate = codec(toCodec(value, 36));
  if (rate >= PERCENT) throw new Error('bots.errors.policy');
  return PERCENT - rate;
}

/**
 * Quote a buy or sell in base units. Pool fees are deducted in XOR. A reviewed cross-token quote
 * already combines both pool fees. Slippage applies once to the final output, network fees separately.
 */
export function createPracticeSwap(route: PracticeRoute, costs: QuantReplayCosts, combinedFee: boolean) {
  // Parse the rates once for all recipes and inventory valuations in this comparison.
  const buy = retained(costs.swapFeePercent);
  const sell = retained(costs.sellSwapFeePercent ?? costs.swapFeePercent);
  const slippage = retained(costs.slippagePercent);
  return (index: number, side: 'buy' | 'sell', amount: bigint) => {
    checkRoute(route, index);
    if (side !== 'buy' && side !== 'sell') throw new Error('bots.errors.config');
    if (typeof amount !== 'bigint' || amount <= 0n || amount > MAX_BALANCE) throw new Error('bots.errors.amount');
    const from = side === 'buy' ? route.inputPool : route.outputPool;
    const to = side === 'buy' ? route.outputPool : route.inputPool;
    const gross = from ? (amount * from.xorReserves[index]) / (from.tokenReserves[index] + amount) : amount;
    // Before a combined quote, both A → XOR → B and B → XOR → A sell first and then buy.
    const net =
      from && to && !combinedFee
        ? (((gross * sell) / PERCENT) * buy) / PERCENT
        : (gross * (side === 'buy' ? buy : sell)) / PERCENT;
    const proceeds = to ? (net * to.tokenReserves[index]) / (to.xorReserves[index] + net) : net;
    const output = (proceeds * slippage) / PERCENT;

    // Multiply the XYK execution-to-spot ratios before rounding the total impact up to one basis point.
    const numerator = (from?.tokenReserves[index] ?? 1n) * (to?.xorReserves[index] ?? 1n);
    const denominator = (from ? from.tokenReserves[index] + amount : 1n) * (to ? to.xorReserves[index] + net : 1n);
    const bps = ((denominator - numerator) * 10_000n + denominator - 1n) / denominator;
    const impactPercent = `${bps / 100n}.${String(bps % 100n).padStart(2, '0')}`;
    return { output, feeXor: gross - net, impactPercent };
  };
}
