/**
 * The 14-day replay that the Smart review shows before a user approves a pair.
 *
 * It runs the live rule (`decidePair`) over the hourly closes of the chosen pool, with the bot's own ledger: 10 XOR,
 * 2 XOR of it for network fees, one position at a time. Closes carry no reserves, so every hour uses today's liquidity
 * at that hour's price. An order fills at the lowest output it would accept, which is 0.5% below its quote.
 *
 * This shows how the selected rule behaves in recent prices. For a comparison on recorded reserves including
 * delays and failed transactions, see `docs/reports/smart-pairs-retests.md`.
 */
import { fromCodec, toCodec } from './amounts';
import {
  PAIR_WINDOW,
  usesPairConfirmation,
  waitForPairReentry,
  PAIR_FIRST_ENTRY_HOURS,
  PAIR_POLICY,
  decidePair,
  pairLevel,
  pairFeesAhead,
  pairPoolAt,
  pairPurchaseLimit,
  pairSaleLimit,
  pairSell,
  type PairCosts,
  type PairLot,
  type PairPolicy,
  type PairPool,
} from './pair-rule';
import { PAIR_BUDGET_XOR, PAIR_FEE_RESERVE_XOR, PAIR_LAST_ENTRY_MS, PAIR_MAX_ORDER_XOR } from './pair-policy';

const HOUR = 3_600_000;
const BPS = 10_000n;
const units = (value: string) => BigInt(toCodec(value, 18));

export interface PairReplayFill {
  side: 'buy' | 'sell';
  timestamp: number;
  inputCodec: string;
  outputCodec: string;
}

export interface PairReplay {
  /** Change of the 10 XOR budget with two decimals. An open position counts at what selling it would pay. */
  returnPercent: string;
  drawdownPercent: string;
  trades: number;
  fills: PairReplayFill[];
  open: boolean;
}

/** Percent with two decimals, rounded down so that a gain is never overstated. */
function percentOf(change: bigint, base: bigint): string {
  const scaled = change * BPS;
  const floor = scaled / base - (scaled % base < 0n ? 1n : 0n);
  const digits = (floor < 0n ? -floor : floor).toString();
  return `${floor < 0n ? '-' : ''}${fromCodec(digits, 2)}`;
}

/**
 * Replay `closes`, consecutive hourly pool prices with 36 decimals. The first `PAIR_WINDOW - 1` only fill the average.
 * `startAt` is the time of the first close.
 */
export function replayPair(
  closes: readonly bigint[],
  startAt: number,
  pool: PairPool,
  costs: PairCosts,
  policy: PairPolicy = PAIR_POLICY
): PairReplay {
  if (closes.length <= PAIR_WINDOW) throw new Error('bots.errors.history');
  const budget = units(PAIR_BUDGET_XOR);
  const reserve = units(PAIR_FEE_RESERVE_XOR);
  const maximum = units(PAIR_MAX_ORDER_XOR);
  const maxTokens = pairPurchaseLimit(pairSaleLimit(pool, budget));
  const lastEntry = closes.length - PAIR_LAST_ENTRY_MS / HOUR;
  const least = (amount: bigint) => (amount * (BPS - costs.slippageBps)) / BPS;
  const fills: PairReplayFill[] = [];
  let cash = budget;
  let paid = 0n;
  let lot: PairLot | null = null;
  let peak = budget;
  let value = budget;
  let drawdown = 0n;
  for (let i = PAIR_WINDOW - 1; i < closes.length; i++) {
    const now = pairPoolAt(pool, closes[i]);
    const window = closes.slice(i - PAIR_WINDOW + 1, i + 1);
    const pause =
      usesPairConfirmation(policy) &&
      !lot &&
      fills.length >= 2 &&
      waitForPairReentry(window, fills.at(-1)!.timestamp, cash - budget, budget, closes.length - i, policy);
    const level = pause
      ? undefined
      : pairLevel(
          window,
          policy,
          !!lot,
          closes.length - i,
          fills.length >= 2,
          lot ? Math.floor((startAt + i * HOUR - fills.at(-1)!.timestamp) / HOUR) : 0,
          now
        );
    const left = reserve - paid;
    const free = i < lastEntry || level?.sizing.quoteCheck?.minimumHours === PAIR_FIRST_ENTRY_HOURS ? cash - left : 0n;
    const spendable = free < maximum ? free : maximum;
    const funded = left >= pairFeesAhead(costs, !!lot);
    const decision =
      funded && level && !level.watch
        ? decidePair(now, level.price, lot, spendable, costs, { ...level.sizing, maxTokens })
        : null;
    const timestamp = startAt + i * HOUR;
    if (decision?.side === 'buy') {
      const { order } = decision.entry;
      const tokens = decision.entry.minimumTokens;
      cash -= order + costs.buyFee;
      paid += costs.buyFee;
      lot = { tokens, principal: order, buyFee: costs.buyFee };
      fills.push({ side: 'buy', timestamp, inputCodec: order.toString(), outputCodec: tokens.toString() });
    } else if (decision && lot) {
      cash += decision.minimum - costs.sellFee;
      paid += costs.sellFee;
      fills.push({
        side: 'sell',
        timestamp,
        inputCodec: lot.tokens.toString(),
        outputCodec: decision.minimum.toString(),
      });
      lot = null;
    }
    const exit = lot ? least(pairSell(now, lot.tokens)) - costs.sellFee : 0n;
    value = cash + (exit > 0n ? exit : 0n);
    if (value > peak) peak = value;
    const down = ((peak - value) * BPS + peak - 1n) / peak;
    if (down > drawdown) drawdown = down;
  }
  return {
    returnPercent: percentOf(value - budget, budget),
    drawdownPercent: fromCodec(drawdown.toString(), 2),
    trades: fills.length,
    fills,
    open: lot !== null,
  };
}
