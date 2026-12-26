/** Side-by-side paper experiments on a pair of tokens from one verified hourly study. */
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { codec, fromCodec, toCodec } from './amounts';
import { QUANT_SESSION_DAYS } from './quant-deploy';
import {
  QUANT_FEE_BUDGET_XOR,
  QUANT_MIN_MEDIAN_XOR_DEPTH,
  exactSignals,
  percentOf,
  prefixSums,
  quantPriceChange,
  replayQuantCandidate,
  type QuantCandidate,
  type QuantExecutionScenario,
  type QuantMarket,
  type QuantReplay,
  type QuantReplayCosts,
} from './quant-loop';
import { practiceClose, createPracticeSwap, type PracticeRoute } from './quant-practice-route';
import {
  normalizeStudioState,
  studioCandidate,
  studioRecipe,
  STUDIO_AMOUNTS,
  STUDIO_RECIPES,
  type StudioState,
  type StudioRecipeId,
} from './quant-studio';
import { isPracticeDai, usesCrowdRules } from './quote-target';
import { requiredRuleCandles } from './strategy-rules';
import type { BotAsset } from './types';

export interface PracticeRow {
  input: BotAsset;
  output: BotAsset;
  /** Starting input holdings. For non-XOR inputs the fee reserve is funded separately. */
  capital: string;
  /** Full starting portfolio including the reserve, marked in the input token. */
  initialValue: string;
  state: StudioState;
  candidate: QuantCandidate;
  replay: QuantReplay;
  startAt: number;
  endAt: number;
  latestClose: string;
  networkFees: string;
  swapFees: string;
  /** Acquired tokens still held at the final close, before the hypothetical exit. */
  openAmount: string;
  /** Earlier non-overlapping sessions, newest first. Each restarts with the same XOR and fee budget. */
  earlier: { startAt: number; endAt: number; net: string; trades: number; open: boolean }[];
}

const HOUR = 3_600_000;
const ONE_XOR = 10n ** BigInt(XOR.decimals);
const FEE_RESERVE = codec(toCodec(QUANT_FEE_BUDGET_XOR, XOR.decimals));
const MAX_BALANCE = (1n << 128n) - 1n;
const STANDARD_RECIPES = STUDIO_RECIPES.filter((recipe) => !recipe.positionMode);
const DAI_RECIPES = [...STUDIO_RECIPES.filter((recipe) => recipe.positionMode === 'round-trip'), ...STANDARD_RECIPES];

export { isPracticeDai };

/**
 * Preserve the Studio grid for XOR. For another input, fix a unit near one XOR at the
 * latest completed close, rounded down to two significant digits in token base units.
 * A change of test window must never silently change the order.
 */
export function practiceSizes(pool: QuantMarket | null) {
  let unit = ONE_XOR;
  const decimals = pool?.asset.decimals ?? XOR.decimals;
  if (pool) {
    const index = pool.timestamps.length - 1;
    practiceClose({ inputPool: pool, outputPool: null }, index);
    const raw = (ONE_XOR * pool.tokenReserves[index]) / pool.xorReserves[index];
    const step = 10n ** BigInt(Math.max(0, raw.toString().length - 2));
    unit = (raw / step) * step;
  }
  const balance = unit * 10n;
  if (!unit || balance > MAX_BALANCE || balance > 1_000_000_000n * 10n ** BigInt(decimals))
    throw new Error('bots.errors.amount');
  return {
    capital: fromCodec(balance.toString(), decimals),
    orders: STUDIO_AMOUNTS.map((size) => ({ size, amount: fromCodec((unit * BigInt(size)).toString(), decimals) })),
  };
}

/** An incomplete or misaligned leg cannot supply a routed price. */
function checkPool(market: QuantMarket, end: number, endAt: number): void {
  if (
    market.asset.address === XOR.address ||
    !Number.isFinite(market.medianXorDepth) ||
    market.medianXorDepth < QUANT_MIN_MEDIAN_XOR_DEPTH ||
    !Number.isInteger(market.asset.decimals) ||
    market.asset.decimals < 0 ||
    market.asset.decimals > 36 ||
    [market.timestamps, market.closeUnits, market.xorReserves, market.tokenReserves].some(
      (series) => series.length !== end
    )
  )
    throw new Error('bots.errors.history');

  for (let i = 0; i < end; i++) {
    if (
      market.timestamps[i] !== endAt - (end - 1 - i) * HOUR ||
      !(market.xorReserves[i] > 0n) ||
      !(market.tokenReserves[i] > 0n) ||
      !(market.closeUnits[i] > 0n)
    )
      throw new Error('bots.errors.history');
  }
}

/**
 * A non-XOR input holds a separate XOR reserve even when buying XOR itself. Only purchased
 * inventory can be sold. Mark unused fees at the hourly input/XOR spot, as in valuePortfolio.
 * Trades fill one hour after the decision, including the impact of each indexed pool.
 */
function replayTokenInput(
  route: PracticeRoute & { inputPool: QuantMarket },
  prices: { closeUnits: bigint[] },
  candidate: QuantCandidate,
  capital: string,
  start: number,
  costs: QuantReplayCosts,
  swap: ReturnType<typeof createPracticeSwap>
): QuantReplay {
  const { inputPool, outputPool } = route;
  const inputDecimals = inputPool.asset.decimals;
  const outputDecimals = outputPool?.asset.decimals ?? XOR.decimals;
  const amount = codec(toCodec(candidate.amount, inputDecimals));
  const sellScale = amount * 10n ** BigInt(36 + outputDecimals - inputDecimals);
  const buyFee = codec(toCodec(costs.networkFeeXor, XOR.decimals));
  const sellFee = codec(toCodec(costs.sellNetworkFeeXor ?? costs.networkFeeXor, XOR.decimals));
  const signals = exactSignals(prices, candidate);
  const fills: QuantReplay['fills'] = [];
  const equity: QuantReplay['equity'] = [];
  let balance = codec(toCodec(capital, inputDecimals));
  let inventory = 0n;
  let basis = 0n;
  let reserve = FEE_RESERVE;
  const feeValue = (xor: bigint, i: number) => (xor * inputPool.tokenReserves[i]) / inputPool.xorReserves[i];
  const opening = balance + feeValue(reserve, start);
  let value = opening;
  let peak = opening;
  let worst = { loss: 0n, peak };
  let maxImpact = 0n;
  for (let i = start; i < signals.length; i++) {
    const signal = i === start ? 0 : signals[i - 1];
    const buying = signal === 1;
    const fee = buying ? buyFee : sellFee;
    const timestamp = inputPool.timestamps[i];
    if (signal > 0 && reserve >= fee) {
      const price = prices.closeUnits[i - 1];
      const desired = buying ? amount : sellScale / price;
      const lot = buying ? (balance >= amount ? amount : 0n) : desired < inventory ? desired : inventory;
      if (lot) {
        const side = buying ? 'buy' : 'sell';
        const fill = swap(i, side, lot);
        if (fill.output > 0n) {
          reserve -= fee;
          const allocated = buying ? 0n : (basis * lot) / inventory;
          if (buying) {
            balance -= lot;
            inventory += fill.output;
            basis += lot + feeValue(fee, i);
          } else {
            inventory -= lot;
            basis -= allocated;
            balance += fill.output;
          }
          if (inventory > MAX_BALANCE || balance > MAX_BALANCE) throw new Error('bots.errors.amount');
          const impact = codec(toCodec(fill.impactPercent, 2));
          if (impact > maxImpact) maxImpact = impact;
          fills.push({
            timestamp,
            side,
            input: fromCodec(lot.toString(), buying ? inputDecimals : outputDecimals),
            output: fromCodec(fill.output.toString(), buying ? outputDecimals : inputDecimals),
            fee: fromCodec(fee.toString(), XOR.decimals),
            swapFeeXor: fromCodec(fill.feeXor.toString(), XOR.decimals),
            price: fromCodec(price.toString(), 36),
            pnlPercent: allocated ? percentOf(fill.output - feeValue(fee, i) - allocated, allocated) : '0.00',
            impactPercent: fill.impactPercent,
          });
        }
      }
    }
    const proceeds = inventory ? swap(i, 'sell', inventory).output : 0n;
    const exitFee = feeValue(sellFee, i);
    value = balance + feeValue(reserve, i) + (proceeds > exitFee ? proceeds - exitFee : 0n);
    if (value > peak) peak = value;
    if ((peak - value) * worst.peak > worst.loss * peak) worst = { loss: peak - value, peak };
    equity.push({ timestamp, value: fromCodec(value.toString(), inputDecimals) });
  }
  return {
    returnPercent: percentOf(value - opening, opening),
    drawdownPercent: percentOf(worst.loss, worst.peak, true),
    trades: fills.length,
    fills,
    equity,
    maxImpactPercent: percentOf(maxImpact, 10_000n),
  };
}

/**
 * Compute the exact remaining position, including partial sales in general strategies.
 * A positive final mark can still represent tokens that have not been sold.
 */
function inventory(replay: QuantReplay, decimals: number): bigint {
  return replay.fills.reduce(
    (amount, fill) =>
      fill.side === 'buy'
        ? amount + codec(toCodec(fill.output, decimals))
        : amount - codec(toCodec(fill.input, decimals)),
    0n
  );
}

/**
 * Compare the same size and exact completed hours for each rule. A bare market keeps the
 * original XOR-input Studio behavior. A reviewed route already includes both legs' fees.
 * Compare lists current choices only. On the exact XOR/DAI pair a recipe ID runs that preset alone,
 * including archived controls for historical research. A mismatched pair must never substitute a different rule.
 */
export function practiceComparison(
  market: QuantMarket | PracticeRoute,
  days: (typeof QUANT_SESSION_DAYS)[number],
  amount: (typeof STUDIO_AMOUNTS)[number],
  costs: QuantReplayCosts,
  combinedFee = false,
  view: 'compare' | StudioRecipeId = 'compare'
) {
  if (!QUANT_SESSION_DAYS.includes(days) || !STUDIO_AMOUNTS.includes(amount)) throw new Error('bots.errors.config');
  const route = 'inputPool' in market ? market : { inputPool: null, outputPool: market };
  const { inputPool, outputPool } = route;
  const reference = outputPool ?? inputPool;
  if (!reference || inputPool?.asset.address === outputPool?.asset.address) throw new Error('bots.errors.config');
  const input = inputPool?.asset ?? XOR;
  const output = outputPool?.asset ?? XOR;
  const end = reference.timestamps.length;
  const start = end - days * 24;
  const startAt = reference.timestamps[start];
  const endAt = reference.timestamps[end - 1];
  if (start < 0 || !Number.isSafeInteger(endAt)) throw new Error('bots.errors.history');
  if (inputPool) checkPool(inputPool, end, endAt);
  if (outputPool) checkPool(outputPool, end, endAt);
  const { capital, orders } = practiceSizes(inputPool);
  const order = orders.find((item) => item.size === amount)!.amount;
  const prices = inputPool ? { closeUnits: reference.timestamps.map((_, i) => practiceClose(route, i)) } : reference;
  const latestClose = fromCodec(prices.closeUnits[end - 1].toString(), 36);
  const swap = createPracticeSwap(route, costs, combinedFee);
  const orderUnits = codec(toCodec(order, input.decimals));
  const estimate = swap(end - 1, 'buy', orderUnits);
  if (!estimate.output) throw new Error('bots.errors.amount');
  // Same-close cost illustration only. The entry screen uses each decision hour's own pool.
  const roundTripCost = inputPool
    ? null
    : fromCodec(
        (
          orderUnits -
          swap(end - 1, 'sell', estimate.output).output +
          codec(toCodec(costs.networkFeeXor, XOR.decimals)) +
          codec(toCodec(costs.sellNetworkFeeXor ?? costs.networkFeeXor, XOR.decimals))
        ).toString(),
        XOR.decimals
      );
  const prefix = inputPool ? undefined : prefixSums(prices);
  const xorDai = !inputPool && isPracticeDai(output);
  if (view !== 'compare' && !xorDai) throw new Error('bots.errors.strategy');
  const recipes = view !== 'compare' ? [studioRecipe(view)] : xorDai ? DAI_RECIPES : STANDARD_RECIPES;
  const rows: PracticeRow[] = recipes.map(({ id }) => {
    const state = normalizeStudioState({ recipe: id, values: { amount } });
    const preset = studioCandidate(state);
    const candidate = inputPool ? { ...preset, amount: order } : preset;
    // Practice authorizes exactly the selected duration. A shorter view of
    // the live 14-day grant is a different study and must keep its own expiry.
    const execution: QuantExecutionScenario | undefined = usesCrowdRules(candidate.quotePolicy)
      ? { production: { grantHours: days * 24, quoteMinute: 0 } }
      : undefined;
    const replay = inputPool
      ? replayTokenInput({ inputPool, outputPool }, prices, candidate, capital, start, costs, swap)
      : replayQuantCandidate(reference, candidate, start, end, costs, prefix, execution);
    const earlier: PracticeRow['earlier'] = [];
    if (xorDai) {
      const hours = end - start;
      const warmup = requiredRuleCandles(candidate.rules) - 1;
      for (let to = start; to - hours >= warmup; to -= hours) {
        const from = to - hours;
        const prior = replayQuantCandidate(reference, candidate, from, to, costs, prefix, execution);
        const gain = codec(toCodec(prior.equity.at(-1)!.value, XOR.decimals)) - codec(toCodec(capital, XOR.decimals));
        const magnitude = fromCodec((gain < 0n ? -gain : gain).toString(), XOR.decimals);
        earlier.push({
          startAt: reference.timestamps[from],
          endAt: reference.timestamps[to - 1],
          net: gain < 0n ? '-' + magnitude : magnitude,
          trades: prior.trades,
          open: inventory(prior, output.decimals) > 0n,
        });
      }
    }
    let network = 0n;
    let pool = 0n;
    const open = inventory(replay, output.decimals);
    for (const fill of replay.fills) {
      if (fill.swapFeeXor === undefined) throw new Error('bots.errors.history');
      network += codec(toCodec(fill.fee, XOR.decimals));
      pool += codec(toCodec(fill.swapFeeXor, XOR.decimals));
    }
    return {
      input,
      output,
      capital,
      // XOR includes its fee reserve and may trade on the first close. Other inputs carry a separate XOR reserve.
      initialValue: inputPool ? replay.equity[0].value : capital,
      state,
      candidate,
      replay,
      startAt,
      endAt,
      latestClose,
      networkFees: fromCodec(network.toString(), XOR.decimals),
      swapFees: fromCodec(pool.toString(), XOR.decimals),
      openAmount: fromCodec(open.toString(), output.decimals),
      earlier,
    };
  });
  // An idle strategy still owns its XOR reserve. Compare its value at the same two closes.
  const opening = codec(toCodec(rows[0].initialValue, input.decimals));
  const holding = inputPool
    ? codec(toCodec(capital, input.decimals)) +
      (FEE_RESERVE * inputPool.tokenReserves[end - 1]) / inputPool.xorReserves[end - 1]
    : opening;
  return {
    rows,
    xorDai,
    holdPercent: quantPriceChange(prices, start, end),
    holdStartingPercent: percentOf(holding - opening, opening),
    estimatedInput: order,
    estimatedOutput: fromCodec(estimate.output.toString(), output.decimals),
    impactPercent: estimate.impactPercent,
    roundTripCost,
  };
}

/** Draw all curves against a shared zero-return line so inactive and losing rules remain comparable. */
export function practiceTraces(rows: PracticeRow[]): string[] {
  if (!rows.length) return [];
  const { input, initialValue } = rows[0];
  const capital = codec(toCodec(initialValue, input.decimals));
  let extent = capital / 100n || 1n;
  const curves = rows.map(({ replay }) =>
    replay.equity.map(({ value }) => {
      const distance = codec(toCodec(value, input.decimals)) - capital;
      const absolute = distance < 0n ? -distance : distance;
      if (absolute > extent) extent = absolute;
      return distance;
    })
  );
  return curves.map((curve) =>
    curve
      .map(
        (v, i) =>
          `${i === 0 ? 'M' : 'L'}${Math.round((120 * i) / Math.max(1, curve.length - 1))} ${18 - Number((160n * v) / extent) / 10}`
      )
      .join('')
  );
}
