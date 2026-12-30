/**
 * What a run of the Smart pair rule must show. Computed from the finalized blocks, the orders that passed the proxy
 * and the journal of the app's ledger, which do not depend on each other.
 *
 * Everything here is pure. Token amounts are integers in base units. A check that does not hold is a finding.
 */
import { holds, type Check } from '../lib/verdict';

/** An order of the trading account in a finalized block, with the call that it carried. */
export interface ChainOrder {
  hash: string;
  height: number;
  success: boolean;
  error?: string;
  /** Network fee taken from the account. */
  fee: bigint;
  dexId: number;
  input: string;
  output: string;
  amountIn: bigint;
  minimumOut: bigint;
  sources: string[];
  filter: string;
  /** What the chain exchanged. Missing when the order failed. */
  filled?: { amountIn: bigint; amountOut: bigint; sources: string[] };
}

/** The stored order fields that these checks use. */
export interface PairOrder {
  id: string;
  botId: string;
  status: string;
  txHash?: string;
  inputAsset: string;
  outputAsset: string;
  inputCodec: string;
  outputCodec?: string;
  actualFeeCodec?: string;
}

/** The stored bot fields that these checks use. */
export interface PairBot {
  id: string;
  name: string;
  status: string;
  assetOut: { address: string; symbol: string };
  portfolio: {
    initial: Record<string, string>;
    holdings: Record<string, string>;
    feesPaidCodec: string;
    failedFeesCodec?: string;
    trades: number;
  };
}

/**
 * Exact input swaps between XOR and the token on the main exchange, in one step. The rule reads the pair's own pool, but
 * its orders take the best route: the call names no source, and `checkFormula` shows that this never costs anything.
 */
export function checkCalls(orders: readonly ChainOrder[], xor: string, tokens: readonly string[]): Check {
  const wrong = orders.filter(
    ({ dexId, input, output, sources, filter, filled, minimumOut }) =>
      dexId !== 0 ||
      sources.length > 0 ||
      filter !== 'Disabled' ||
      minimumOut <= 0n ||
      !((input === xor && tokens.includes(output)) || (output === xor && tokens.includes(input))) ||
      (filled !== undefined && !filled.sources.includes('XYKPool'))
  );
  return holds(
    'every order swaps its pair directly, by the best route and with a minimum',
    '0 others',
    `${wrong.length} others of ${orders.length}`,
    orders.length > 0 && !wrong.length
  );
}

/** Every signed order of the account is in the ledger with the amounts and the fee of its block, and the reverse. */
export function checkLedger(orders: readonly ChainOrder[], stored: readonly PairOrder[]): Check {
  const differs = orders.filter((order) => {
    const record = stored.find(({ txHash }) => txHash === order.hash);
    return (
      !record ||
      record.status !== (order.success ? 'confirmed' : 'failed') ||
      record.inputAsset !== order.input ||
      record.outputAsset !== order.output ||
      record.inputCodec !== order.amountIn.toString() ||
      record.actualFeeCodec !== order.fee.toString() ||
      (order.success && record.outputCodec !== order.filled?.amountOut.toString())
    );
  });
  const extra = stored.length - orders.length;
  return holds(
    'ledger has every order with the amounts and fee of its block',
    'no difference',
    `${differs.length} differ, ${extra} without a block`,
    !differs.length && !extra
  );
}

/** The outcomes that the run was built to produce, in order. */
export function checkOutcomes(orders: readonly ChainOrder[], xor: string, expected: readonly string[]): Check {
  const seen = orders.map(({ input, success }) => `${input === xor ? 'buy' : 'sell'}${success ? '' : ' failed'}`);
  return holds('orders of the bot, in order', expected.join(', '), seen.join(', '), seen.join() === expected.join());
}

/** Size of a purchase against the size that the rule gives for the pool and the average of that moment. */
export function checkSize(symbol: string, order: ChainOrder | undefined, expected: bigint | undefined): Check {
  return holds(
    `${symbol}: size of the first purchase`,
    String(expected),
    String(order?.amountIn),
    expected !== undefined && order?.amountIn === expected
  );
}

/** A sale takes the whole position and leaves at least 3% on everything that was paid for it. */
export function checkRoundTrip(symbol: string, orders: readonly ChainOrder[], xor: string): Check {
  const buy = orders.findLast(({ input, success }) => input === xor && success);
  const sell = orders.findLast(({ output, success }) => output === xor && success);
  if (!buy?.filled || !sell?.filled) return holds(`${symbol}: round trip`, 'bought and sold', 'incomplete', false);
  const failedSales = orders
    .filter(({ output, success, height }) => output === xor && !success && height > buy.height)
    .reduce((sum, { fee }) => sum + fee, 0n);
  const paid = buy.amountIn + buy.fee + failedSales;
  const received = sell.filled.amountOut - sell.fee;
  // The order already promises the gain at its lowest accepted output, not only at the fill.
  const promised = sell.minimumOut - sell.fee;
  return holds(
    `${symbol}: whole position sold for at least 3% more than it cost`,
    `sells ${buy.filled.amountOut}, promises at least ${(paid * 103n + 99n) / 100n}`,
    `sells ${sell.amountIn}, promises ${promised}, receives ${received} for ${paid}`,
    sell.amountIn === buy.filled.amountOut && promised * 100n >= paid * 103n && received >= promised
  );
}

/** A filled order beside the state of its pool in the block before it. Prices are XOR per token with 36 decimals. */
export interface PairFill {
  symbol: string;
  side: 'buy' | 'sell';
  /** Output that the rule's formula gives for that pool. */
  predicted: bigint;
  actual: bigint;
  price: bigint;
  /** Average of the 48 closes that were complete when the order was sent. */
  average: bigint;
}

/** The formula behind every size and every promised gain is the one of the chain, apart from its last digits. */
export function checkFormula(fills: readonly PairFill[]): Check {
  const worse = fills.filter(({ predicted, actual }) => (predicted - actual) * 1_000_000_000n > predicted);
  const exact = fills.filter(({ predicted, actual }) => predicted === actual).length;
  return holds(
    'no fill is worse than what the rule calculates for the pool, to one part in a billion',
    '0 worse',
    `${worse.length} worse and ${exact} equal of ${fills.length}`,
    fills.length > 0 && !worse.length
  );
}

/** Purchases below the average, sales at or above it. */
export function checkPrices(fills: readonly PairFill[]): Check {
  const wrong = fills.filter(({ side, price, average }) => (side === 'buy' ? price >= average : price < average));
  return holds(
    'bought below the average and sold at or above it',
    '0 others',
    `${wrong.length} others of ${fills.length}`,
    fills.length > 0 && !wrong.length
  );
}

const total = (values: readonly (string | undefined)[]): bigint =>
  values.reduce((sum, value) => sum + BigInt(value ?? '0'), 0n);

/** The bots' own books explain the change of the account to the last base unit. */
export function checkAccount(
  bots: readonly PairBot[],
  xor: string,
  account: { xorBefore: bigint; xorAfter: bigint; tokensAfter: Record<string, bigint> }
): Check {
  const booked =
    total(bots.map(({ portfolio }) => portfolio.holdings[xor])) -
    total(bots.map(({ portfolio }) => portfolio.initial[xor]));
  const change = account.xorAfter - account.xorBefore;
  const tokens = bots.every(
    ({ assetOut, portfolio }) =>
      BigInt(portfolio.holdings[assetOut.address] ?? '0') === (account.tokensAfter[assetOut.address] ?? 0n)
  );
  return holds(
    'account changed by exactly what the bots booked',
    `${booked} XOR, tokens equal`,
    `${change} XOR, tokens ${tokens ? 'equal' : 'differ'}`,
    booked === change && tokens
  );
}

/** One decision per completed hour: never two orders of a bot on the same close. */
export function checkHourly(times: readonly { botId: string; sentAt: number }[]): Check {
  const hours = times.map(({ botId, sentAt }) => `${botId}:${Math.floor(sentAt / 3_600_000)}`);
  const repeated = hours.length - new Set(hours).size;
  return holds('one order per bot and hour at most', '0 repeated', `${repeated} repeated`, repeated === 0);
}

/** Statuses that a bot had after its start. A run has no reason to pause or flag it. */
export function checkStatuses(names: readonly string[], statuses: readonly (readonly string[])[]): Check {
  const observed = names.map((name, index) => `${name}: ${statuses[index].join(' > ')}`).join('; ');
  const ok = statuses.length > 0 && statuses.every((list) => list.length === 1 && list[0] === 'running');
  return holds('every bot stayed running', 'running', observed, ok);
}
