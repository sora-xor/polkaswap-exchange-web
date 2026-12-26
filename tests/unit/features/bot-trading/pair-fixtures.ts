import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { SwapModule } from '@/lib/substrate/sdk/swap';
import { Consts, LiquiditySourceTypes } from '@/lib/substrate/liquidity-proxy/consts';
import { FPNumber } from '@/lib/substrate/math';
import { codec, fromCodec, toCodec } from '@/features/bot-trading/amounts';
import { PAIR_ASSETS, PAIR_IMPACT_PERCENT, pairStrategy } from '@/features/bot-trading/pair-policy';
import { PAIR_WINDOW, pairPrice, type PairPool } from '@/features/bot-trading/pair-rule';
import type { AgentSwapQuote } from '@/features/agent-trading/types';
import type { BotAsset, BotCandle, BotDefinition } from '@/features/bot-trading/types';
import { smartExecutionBot } from './smart-execution-fixtures';

const HOUR = 3_600_000;
export const units = (value: string) => toCodec(value, 18);
/** A pool with the depth that XOR/DAI had in autumn 2026. One token costs 0.25 XOR. */
export const PAIR_POOL: PairPool = { xor: 120n * 10n ** 18n, token: 480n * 10n ** 18n };

export const poolCodec = (pool: PairPool): NonNullable<BotCandle['pool']> => ({
  xorCodec: pool.xor.toString(),
  tokenCodec: pool.token.toString(),
});

/** A freshly reviewed live Smart pair bot without trades. */
export function pairBot(at: number, asset: BotAsset = PAIR_ASSETS[0]): BotDefinition {
  const base = smartExecutionBot(at);
  const initial = { [XOR.address]: units('10'), [asset.address]: '0' };
  return {
    ...base,
    assetOut: { ...asset },
    strategy: pairStrategy(),
    policy: {
      ...base.policy,
      maxPriceImpactPercent: PAIR_IMPACT_PERCENT,
      maxTradeCodec: { [XOR.address]: units('8'), [asset.address]: units('100') },
    },
    portfolio: { initial, holdings: { ...initial }, feesPaidCodec: '0', trades: 0 },
    research: {
      ...base.research!,
      priceImpactPercent: '1',
      sellPriceImpactPercent: '1',
      feeObservation: { ...base.research!.feeObservation!, amountIn: '1', sellAmountIn: '4' },
    },
  };
}

/** The same bot after one booked purchase of `tokens` for `principal` XOR. */
export function pairHolding(at: number, principal = '4', tokens = '20', asset = PAIR_ASSETS[0]): BotDefinition {
  const bot = pairBot(at, asset);
  const fee = units('0.1');
  bot.portfolio = {
    ...bot.portfolio,
    trades: 1,
    guardPeakCodec: units('10'),
    openLotPrincipalCodec: units(principal),
    openLotFeeCodec: fee,
    openLotBlockTime: at,
    feesPaidCodec: fee,
    holdings: {
      [XOR.address]: (codec(units('10')) - codec(units(principal)) - codec(fee)).toString(),
      [asset.address]: units(tokens),
    },
  };
  bot.state.lastTradeAt = at;
  return bot;
}

const price = (value: bigint) => fromCodec(value.toString(), 36);

/** `PAIR_WINDOW` hourly closes whose average lies about `percent` above the pool's price, which is the last close. */
export function pairCandles(at: number, percent: number, pool = PAIR_POOL): BotCandle[] {
  const end = Math.floor(at / HOUR) * HOUR;
  const now = pairPrice(pool);
  // The last close pulls the average down, so the others lie a little further away.
  const before = now + (now * BigInt(Math.round((percent * PAIR_WINDOW * 100) / (PAIR_WINDOW - 1)))) / 10_000n;
  return Array.from({ length: PAIR_WINDOW }, (_, i) => ({
    timestamp: end - (PAIR_WINDOW - 1 - i) * HOUR,
    close: price(i === PAIR_WINDOW - 1 ? now : before),
  }));
}

/** The SDK's answer for one direct swap in `pool`, with its rounding, fee side and slippage bound. */
export function pairQuote(
  bot: BotDefinition,
  action: 'buy' | 'sell',
  amount: string,
  pool: PairPool = PAIR_POOL
): AgentSwapQuote {
  const buying = action === 'buy';
  const input = buying ? bot.assetIn : bot.assetOut;
  const output = buying ? bot.assetOut : bot.assetIn;
  const [reserveIn, reserveOut] = buying ? [pool.xor, pool.token] : [pool.token, pool.xor];
  const amountCodec = codec(units(amount));
  const keep = (value: bigint) =>
    codec(FPNumber.fromCodecValue(value.toString(), 18).mul(FPNumber.ONE.sub(Consts.XYK_FEE)).toCodecString());
  const paid = buying ? keep(amountCodec) : amountCodec;
  const gross = (reserveOut * paid) / (reserveIn + paid);
  const out = buying ? gross : keep(gross);
  const flat = (reserveOut * paid) / reserveIn;
  const ideal = buying ? flat : keep(flat);
  const fee = (buying ? amountCodec - paid : gross - out).toString();
  const natural = (value: bigint | string) => fromCodec(value.toString(), 18);
  const sdk = new SwapModule({} as never);
  const meta = (asset: BotAsset, value: string) => ({
    asset,
    value: natural(value),
    decimals: asset.decimals,
    codec: value,
  });
  return {
    assetIn: input,
    assetOut: output,
    request: { side: 'input', amount, slippageTolerance: '0.5', dexId: 'best' },
    amountIn: amount,
    amountOut: natural(out),
    amountWithoutImpact: natural(ideal),
    amountInMeta: meta(input, amountCodec.toString()),
    amountOutMeta: meta(output, out.toString()),
    amountWithoutImpactMeta: meta(output, ideal.toString()),
    minMaxCodec: sdk.getMinMaxValue(input as never, output as never, amount, natural(out), false, '0.5'),
    priceImpact: sdk.getPriceImpact(input as never, output as never, amount, natural(out), ideal.toString(), false),
    dexId: 0,
    route: [input.address, output.address],
    liquiditySources: [LiquiditySourceTypes.XYKPool],
    distribution: [
      [
        {
          input: input.address,
          output: output.address,
          market: LiquiditySourceTypes.XYKPool,
          income: amount,
          outcome: natural(out),
          fee: natural(fee),
        },
      ],
    ],
    liquidityProviderFee: fee,
    raw: { amount: out.toString(), amountWithoutImpact: ideal.toString(), fee },
  } as unknown as AgentSwapQuote;
}
