import { describe, expect, it } from 'vitest';
import { codec, fromCodec, toCodec } from '@/features/bot-trading/amounts';
import { assertQuote, validatePolicy } from '@/features/bot-trading/policy';
import type { BotDefinition, TradeProposal } from '@/features/bot-trading/types';
import type { AgentSwapQuote } from '@/features/agent-trading/types';
import { FPNumber } from '@/lib/substrate/math';
import { SwapModule } from '@/lib/substrate/sdk/swap';
import { executionBot } from './execution-fixtures';

/**
 * The chain library sets an order's minimum output, and the bot policy refuses every other value. Both sides here are
 * the shipped code, so a change of either formula or its rounding fails these tests.
 */
interface Pair {
  /** Quoted output in base units. */
  amount: bigint;
  decimals: number;
  slippage: string;
}

const U128 = (1n << 128n) - 1n;
/** The smallest step a slippage setting can have, and the largest slippage that a policy allows. */
const SMALLEST = '0.000000000000000001';
const LARGEST = '50';
const library = new SwapModule({} as never);

/** A live bot that is not Smart, with exactly the amounts of one order, and the quote it would get. */
function order({ amount, decimals, slippage }: Pair, action: 'buy' | 'sell' = 'buy') {
  const bot: BotDefinition = executionBot();
  bot.policy.slippagePercent = slippage;
  const [input, output] = action === 'buy' ? [bot.assetIn, bot.assetOut] : [bot.assetOut, bot.assetIn];
  output.decimals = decimals;
  bot.portfolio.holdings[input.address] = toCodec('10', input.decimals);
  const amountOut = fromCodec(amount.toString(), decimals);
  const proposal: TradeProposal = { action, amount: '1', reason: 'test' };
  const quote = {
    assetIn: input,
    assetOut: output,
    amountIn: '1',
    amountOut,
    amountInMeta: { codec: toCodec('1', input.decimals) },
    request: { side: 'input', slippageTolerance: slippage },
    priceImpact: '0',
    minMaxCodec: library.getMinMaxValue(input as never, output as never, '1', amountOut, false, slippage),
  } as AgentSwapQuote;
  return { bot, proposal, quote };
}

/** Whether the shipped policy check takes this minimum. Any other error than the policy's fails the test. */
function accepts({ bot, proposal, quote }: ReturnType<typeof order>, minimum = quote.minMaxCodec): boolean {
  try {
    assertQuote(bot, proposal, { ...quote, minMaxCodec: minimum });
    return true;
  } catch (error) {
    if ((error as Error).message !== 'bots.errors.policy') throw error;
    return false;
  }
}

/** The same bound in integers: the amount less the deduction, rounded down to a base unit. */
const exactMinimum = ({ amount, slippage }: Pair): string =>
  (amount - (amount * codec(toCodec(slippage, 18))) / (100n * 10n ** 18n)).toString();

/** The policy's formula up to the last commit: the retained share of the amount, rounded down. */
const formerMinimum = ({ amount, decimals, slippage }: Pair): string =>
  new FPNumber(fromCodec(amount.toString(), decimals), decimals)
    .mul(new FPNumber('1').sub(new FPNumber(slippage).div(new FPNumber('100'))))
    .toCodecString();

const name = ({ amount, decimals, slippage }: Pair) => `${amount} base units, ${decimals} decimals, ${slippage}%`;

/** The library's value is accepted, one base unit more or less is not. */
function expectParity(pair: Pair, action?: 'buy' | 'sell'): void {
  const planned = order(pair, action);
  const minimum = planned.quote.minMaxCodec;
  expect(minimum, name(pair)).toBe(exactMinimum(pair));
  expect(accepts(planned), name(pair)).toBe(true);
  for (const delta of [-1n, 1n])
    expect(accepts(planned, (BigInt(minimum) + delta).toString()), `${name(pair)}, ${delta}`).toBe(false);
}

/** Pseudo-random pairs from a fixed seed: the same ones in every run. */
function randomPairs(count: number, seed: number): Pair[] {
  let state = seed;
  /** The next 32 bits (mulberry32). */
  const word = (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return (mixed ^ (mixed >>> 14)) >>> 0;
  };
  const below = (limit: number) => word() % limit;
  const wide = () => [word(), word(), word(), word()].reduce((sum, next) => (sum << 32n) | BigInt(next), 0n);
  return Array.from({ length: count }, () => {
    // Every size from a few base units to the largest balance of the chain is as likely as any other.
    const amount = (wide() >> BigInt(below(126))) + 1n;
    const places = below(19);
    const fraction = places ? `.${(wide() % 10n ** BigInt(places)).toString().padStart(places, '0')}` : '';
    return {
      amount: amount > U128 ? U128 : amount,
      decimals: [0, 2, 6, 8, 12, 18, 18, 18][below(8)],
      slippage: `${below(50)}${fraction}`,
    };
  });
}

describe('the minimum output of a live order', () => {
  it('covers the whole range of slippage that a policy allows', () => {
    const allowed = (slippagePercent: string) => () => {
      const bot = executionBot();
      validatePolicy({ ...bot, policy: { ...bot.policy, slippagePercent } });
    };
    expect(allowed(SMALLEST)).not.toThrow();
    expect(allowed(LARGEST)).not.toThrow();
    expect(allowed('50.000000000000000001')).toThrow('bots.errors.policy');
    expect(allowed('0.0000000000000000001')).toThrow('bots.errors.amount');
  });

  it.each<[string, bigint[]]>([
    ['one base unit and its neighbours', [1n, 2n, 3n, 99n, 100n, 101n]],
    ['amounts that divide exactly', [200n, 1_000n, 10n ** 18n, 2n * 10n ** 18n]],
    ['amounts that do not', [199n, 1_001n, 10n ** 18n + 1n, 12_231_928_488_790_116_015n, 333_333_333_333_333_333n]],
    ['very large amounts', [9_007_199_254_740_993n * 10n ** 18n + 1n, U128 - 1n, U128]],
  ])('is the same in the chain library and in the policy for %s', (_name, amounts) => {
    for (const amount of amounts)
      for (const decimals of [0, 2, 6, 8, 12, 17, 18])
        for (const slippage of [
          '0',
          SMALLEST,
          '0.01',
          '0.1',
          '0.123456',
          '0.5',
          '1',
          '3.3333',
          '5.0',
          '49.99',
          LARGEST,
        ])
          for (const action of ['buy', 'sell'] as const) expectParity({ amount, decimals, slippage }, action);
  });

  it('is the same for 3000 pseudo-random amounts and slippages', () => {
    const pairs = randomPairs(3_000, 20_261_224);
    // The sample reaches what it is meant to reach.
    expect(new Set(pairs.map(name)).size).toBe(3_000);
    expect(pairs.some(({ amount }) => amount < 100n)).toBe(true);
    expect(pairs.some(({ amount }) => amount > 1n << 120n)).toBe(true);
    for (const pair of pairs) expectParity(pair);
  });

  it('would refuse most orders with the formula of the last commit', () => {
    const pairs = randomPairs(3_000, 20_261_224);
    const refused = pairs.filter((pair) => !accepts(order(pair), formerMinimum(pair)));
    expect(refused.length).toBeGreaterThan(pairs.length / 2);
    // It is also refused at the usual setting: 1% of an amount that does not divide by 100.
    const usual = { amount: 12_231_928_488_790_116_015n, decimals: 18, slippage: '1' };
    expect(BigInt(exactMinimum(usual)) - BigInt(formerMinimum(usual))).toBe(1n);
    expect(accepts(order(usual), formerMinimum(usual))).toBe(false);
  });
});
