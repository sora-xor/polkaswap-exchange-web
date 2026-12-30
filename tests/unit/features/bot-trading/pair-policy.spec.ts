// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ETH, KUSD, PSWAP, VAL, XOR } from '@/lib/substrate/sdk/assets/consts';
import { codec, fromCodec, toCodec } from '@/features/bot-trading/amounts';
import {
  acceptsPaperQuote,
  canResumePairSale,
  applyPaperFill,
  evaluateStrategy,
  isLiveSmart,
  validateStrategy,
} from '@/features/bot-trading/engine';
import { usesGuardedMarks } from '@/features/bot-trading/liquidation';
import { fetchBotMarketSnapshot } from '@/features/bot-trading/market';
import {
  PAIR_ASSETS,
  PAIR_LAST_ENTRY_MS,
  acceptsPairFill,
  isPairAsset,
  pairCosts,
  pairSignal,
  pairStrategy,
  validPairLedger,
} from '@/features/bot-trading/pair-policy';
import {
  decidePair,
  pairAverage,
  pairBuy,
  pairPoolAt,
  pairPrice,
  pairRecovery,
  type PairPool,
} from '@/features/bot-trading/pair-rule';
import { assertQuote, consentIdentity, passesPaperQuotePolicy, validatePolicy } from '@/features/bot-trading/policy';
import {
  isLivePolicy,
  isPairPolicy,
  isSmartPolicy,
  quoteTargetWindow,
  quoteTermKeys,
  recordsPurchase,
  recordsTradeTime,
  smartRiskKey,
} from '@/features/bot-trading/quote-target';
import type { AgentStatus, PolkaswapAgentApi } from '@/features/agent-trading/types';
import type { BotDefinition } from '@/features/bot-trading/types';
import { PAIR_POOL, pairBot, pairCandles, pairHolding, pairQuote, poolCodec, units } from './pair-fixtures';

vi.unmock('@/lib/substrate/sdk/assets/consts');

const HOUR = 3_600_000;
const now = Date.UTC(2026, 11, 15, 14, 10);
const early = Date.UTC(2026, 11, 15, 14, 1);
const decide = (bot: BotDefinition, percent: number, pool = PAIR_POOL, at = now) =>
  evaluateStrategy(bot, pairCandles(at, percent, pool), at, undefined, undefined, poolCodec(pool));
const clockOf = (bot: BotDefinition, at = now) => ({ at, expiresAt: bot.sessionExpiresAt });
const buyFill = (bot: BotDefinition, inputCodec: string, outputCodec: string) => ({
  inputAsset: XOR.address,
  inputCodec,
  outputAsset: bot.assetOut.address,
  outputCodec,
  feeAsset: XOR.address,
  feeCodec: units('0.1'),
  priceImpactPercent: '3',
});
const sellFill = (bot: BotDefinition, outputCodec: string) => ({
  inputAsset: bot.assetOut.address,
  inputCodec: bot.portfolio.holdings[bot.assetOut.address],
  outputAsset: XOR.address,
  outputCodec,
  feeAsset: XOR.address,
  feeCodec: units('0.1'),
  priceImpactPercent: '3',
});

afterEach(() => vi.useRealTimers());

describe('pair policy terms', () => {
  it('restricts the separate exit to a verified break after purchase and two current, consecutive closes', () => {
    const bot = pairHolding(early - 8 * HOUR);
    bot.strategy = pairStrategy('pair-v21');
    const full = pairCandles(early, 0);
    const interrupted = full.filter((_, i) => i !== 44);
    const check = (candles: typeof full, missing = 1) => canResumePairSale(bot, candles, early, missing);
    const signal = (candles: typeof full, missing = 1) =>
      evaluateStrategy(bot, candles, early, undefined, undefined, poolCodec(PAIR_POOL), missing);
    expect(check(interrupted)).toBe(true);
    expect(signal(interrupted).proposal.action).toBe('sell');
    const lower = pairPoolAt(PAIR_POOL, (pairPrice(PAIR_POOL) * 9999n) / 10000n);
    expect(evaluateStrategy(bot, interrupted, early, undefined, undefined, poolCodec(lower), 1).proposal.action).toBe(
      'hold'
    );
    expect(check(full)).toBe(false);
    expect(check(interrupted, 0)).toBe(false);
    expect(check(interrupted.slice(-2))).toBe(false);
    expect(check(full.filter((_, i) => i !== 46))).toBe(false);
    expect(check(full.slice(0, -1))).toBe(false);
    expect(check(full.filter((_, i) => i !== 37))).toBe(false);
    expect(check([...interrupted, interrupted.at(-1)!])).toBe(false);
    expect(check(full.filter((_, i) => i !== 43 && i !== 44))).toBe(false);
    expect(() => signal(interrupted, 0)).toThrow('bots.errors.history');
    const volatile = interrupted.map((c, i) => (i === interrupted.length - 2 ? { ...c, close: '0.4' } : c));
    expect(signal(volatile).proposal.action).toBe('hold');
    const empty = pairBot(early);
    empty.strategy = pairStrategy('pair-v21');
    expect(canResumePairSale(empty, interrupted, early, 1)).toBe(false);
    bot.strategy = pairStrategy('pair-v20');
    expect(check(interrupted)).toBe(false);
    expect(() => signal(interrupted)).toThrow('bots.errors.history');
  });

  it('limits a v28 floor break to minutes two through three and preserves eight days at signing', () => {
    const bot = pairBot(early);
    bot.strategy = pairStrategy('pair-v28');
    const at = early + 60000;
    bot.sessionExpiresAt = at + 192 * HOUR + 30000;
    const price = pairPrice(PAIR_POOL);
    const closes = [
      ...Array.from({ length: 24 }, (_, i) => (i % 2 ? 115n : 125n)),
      ...Array<bigint>(12).fill(115n),
      ...Array<bigint>(6).fill(112n),
      ...Array<bigint>(5).fill(108n),
      100n,
    ].map((n) => (n * price) / 100n);
    expect(pairSignal(bot, closes, PAIR_POOL, at - 1)).toMatchObject({ action: 'hold', watchQuote: true });
    const signal = pairSignal(bot, closes, PAIR_POOL, at);
    if (signal.action !== 'buy') throw new Error('Expected a confirmed break');
    const ref = signal.reference!;
    expect(ref).toMatchObject({ extended: true, floorBreak: true, validUntil: at + 30000 });
    const fill = buyFill(bot, ref.order.toString(), pairBuy(PAIR_POOL, ref.order).toString());
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at - 1))).toBe(false);
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at))).toBe(true);
    expect(acceptsPairFill(bot, fill, { ...ref, validUntil: at + 30001 }, clockOf(bot, at))).toBe(false);
    expect(acceptsPairFill(bot, fill, { ...ref, flatRetest: true }, clockOf(bot, at))).toBe(false);
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at + 30000))).toBe(false);
    bot.strategy = pairStrategy('pair-v27');
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at))).toBe(false);
    expect(pairSignal(bot, closes, PAIR_POOL, at).action).toBe('hold');
  });

  it('rechecks the v27 flat retest at signing, including the exclusive 60-hour cutoff', () => {
    const bot = pairBot(early);
    bot.strategy = pairStrategy('pair-v27');
    bot.sessionExpiresAt = early + 60 * HOUR + 30000;
    const price = pairPrice(PAIR_POOL);
    const closes = [
      ...Array.from({ length: 24 }, (_, i) => (i % 2 ? 106n : 94n)),
      ...Array<bigint>(12).fill(100n),
      ...Array<bigint>(9).fill(108n),
      115n,
      100n,
      100n,
    ].map((v) => (price * v) / 100n);
    const signal = pairSignal(bot, closes, PAIR_POOL, early);
    if (signal.action !== 'buy') throw new Error('Expected a flat retest');
    const ref = signal.reference!;
    expect(ref).toMatchObject({
      flatRetest: true,
      extended: false,
      validUntil: early + 30000,
      order: BigInt(units('3.46')),
    });
    const fill = buyFill(bot, ref.order.toString(), pairBuy(PAIR_POOL, ref.order).toString());
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, early))).toBe(true);
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, early + 30000))).toBe(false);
    expect(acceptsPairFill(bot, fill, { ...ref, confirmedTurn: true }, clockOf(bot, early))).toBe(false);
    expect(acceptsPairFill(bot, fill, { ...ref, validUntil: early + 30001 }, clockOf(bot, early))).toBe(false);
    expect(pairSignal(bot, closes, PAIR_POOL, early + 30000).action).toBe('hold');
    bot.strategy = pairStrategy('pair-v26');
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, early))).toBe(false);
  });

  it.each([
    ['pair-v26', 72],
    ['pair-v27', 60],
    ['pair-v28', 60],
  ] as const)('requires a fresh minute-two %s quote for a partial recovery after two upticks', (policy, hours) => {
    const bot = pairBot(early);
    bot.strategy = pairStrategy(policy);
    const at = early + 60000;
    bot.sessionExpiresAt = at + (hours + 1) * HOUR;
    const price = pairPrice(PAIR_POOL);
    const closes = [
      ...Array.from({ length: 24 }, (_, i) => (i % 2 ? 180n : 150n)),
      ...Array<bigint>(12).fill(145n),
      ...Array<bigint>(6).fill(120n),
      ...Array<bigint>(3).fill(115n),
      95n,
      98n,
      100n,
    ].map((n) => (n * price) / 100n);
    expect(pairSignal(bot, closes, PAIR_POOL, at - 1)).toMatchObject({ action: 'hold', watchQuote: true });
    const signal = pairSignal(bot, closes, PAIR_POOL, at);
    if (signal.action !== 'buy') throw new Error('Expected a confirmed recovery');
    const ref = signal.reference!;
    expect(ref).toMatchObject({
      extended: false,
      confirmedTurn: true,
      validUntil: at + 60000,
      order: BigInt(units('3.46')),
    });
    const fill = buyFill(bot, ref.order.toString(), pairBuy(PAIR_POOL, ref.order).toString());
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at))).toBe(true);
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at + 60000))).toBe(false);
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at - 1))).toBe(false);
    expect(acceptsPairFill(bot, fill, ref, { at, expiresAt: at + hours * HOUR + 10000 })).toBe(false);
    expect(acceptsPairFill(bot, fill, { ...ref, coverRetry: true }, clockOf(bot, at))).toBe(false);
    expect(pairSignal(bot, closes, PAIR_POOL, at + 60000).action).toBe('hold');
  });

  it('binds a v25 narrow quote to the original decision and the last two days', () => {
    const at = early + 49 * 60000;
    const bot = pairBot(early);
    bot.strategy = pairStrategy('pair-v25');
    bot.sessionExpiresAt = at + 49 * HOUR;
    const price = pairPrice(PAIR_POOL);
    const closes = [1000n, 918n, ...Array<bigint>(46).fill(1000n)].map((n) => (n * price) / 1000n);
    const pool = pairPoolAt(PAIR_POOL, (price * 905n) / 1000n);
    expect(pairSignal(bot, closes, pool, at - 1).action).toBe('hold');
    const signal = pairSignal(bot, closes, pool, at);
    if (signal.action !== 'buy') throw new Error('Expected a narrow dip');
    const ref = signal.reference!;
    expect(ref).toMatchObject({ dipWindow: 'narrow', dipAt: at, validUntil: at + 30000 });
    const fill = buyFill(bot, ref.order.toString(), pairBuy(pool, ref.order).toString());
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at))).toBe(true);
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at + 30000))).toBe(false);
    expect(acceptsPairFill(bot, fill, ref, { at, expiresAt: at + 48 * HOUR + 10000 })).toBe(false);
    expect(acceptsPairFill(bot, fill, { ...ref, retest: true }, clockOf(bot, at))).toBe(false);
    expect(acceptsPairFill(bot, fill, { ...ref, dipAt: at - 1 }, clockOf(bot, at))).toBe(false);
    bot.strategy = pairStrategy('pair-v24');
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at))).toBe(false);
    expect(pairSignal(bot, closes, pool, at).action).toBe('hold');
  });

  it('revalidates the two-minute confirmation and ledger for a v25 minimum retry', () => {
    const at = early + 60000;
    const bot = pairBot(early);
    bot.strategy = pairStrategy('pair-v25');
    bot.sessionExpiresAt = at + 49 * HOUR;
    bot.portfolio.failedFeesCodec = bot.portfolio.feesPaidCodec = units('0.1');
    bot.portfolio.holdings[XOR.address] = units('9.9');
    const price = pairPrice(PAIR_POOL);
    const closes = [
      ...Array.from({ length: 24 }, (_, i) => (i % 2 ? 180n : 150n)),
      ...Array<bigint>(12).fill(135n),
      88n,
      ...Array<bigint>(5).fill(101n),
      ...Array<bigint>(4).fill(107n),
      108n,
      100n,
    ].map((n) => (n * price) / 100n);
    expect(pairSignal(bot, closes, PAIR_POOL, at - 1)).toMatchObject({ action: 'hold', watchQuote: true });
    const signal = pairSignal(bot, closes, PAIR_POOL, at);
    if (signal.action !== 'buy') throw new Error('Expected a confirmed retry');
    const ref = signal.reference!;
    expect(ref).toMatchObject({ controlledRetry: true, coverRetry: true, validUntil: at + 60000 });
    const fill = buyFill(bot, ref.order.toString(), pairBuy(PAIR_POOL, ref.order).toString());
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at))).toBe(true);
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at - 1))).toBe(false);
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at + 60000))).toBe(false);
    expect(acceptsPairFill(bot, fill, { ...ref, coverRetry: undefined }, clockOf(bot, at))).toBe(false);
    expect(acceptsPairFill(bot, fill, ref, { at, expiresAt: at + 48 * HOUR + 10000 })).toBe(false);
    bot.portfolio.failedFeesCodec = bot.portfolio.feesPaidCodec = units('0.2');
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at))).toBe(false);
    expect(pairSignal(bot, closes, PAIR_POOL, at).action).toBe('hold');
  });

  it('binds the v24 rising retry to a paid failure, fresh quote and more than two days left', () => {
    const at = early + 4 * 60000;
    const bot = pairBot(early);
    bot.strategy = pairStrategy('pair-v24');
    bot.sessionExpiresAt = at + 49 * HOUR;
    bot.portfolio.failedFeesCodec = units('0.1');
    bot.portfolio.feesPaidCodec = units('0.1');
    bot.portfolio.holdings[XOR.address] = units('9.9');
    const price = pairPrice(PAIR_POOL);
    const closes = [
      ...Array.from({ length: 24 }, (_, i) => (i % 2 ? 120n : 101n)),
      ...Array<bigint>(12).fill(110n),
      ...Array<bigint>(6).fill(146n),
      160n,
      140n,
      140n,
      140n,
      116n,
      100n,
    ].map((p) => (p * price) / 100n);
    const pool = pairPoolAt(PAIR_POOL, (price * 102n) / 100n);
    expect(pairSignal(bot, closes, pool, early)).toMatchObject({ action: 'hold', watchQuote: true });
    const signal = pairSignal(bot, closes, pool, at);
    if (signal.action !== 'buy') throw new Error('Missing confirmed retry');
    const ref = signal.reference!;
    expect(ref).toMatchObject({ coverRetry: true, retest: true, dipAt: at, validUntil: at + 30000 });
    const fill = buyFill(bot, ref.order.toString(), pairBuy(pool, ref.order).toString());
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at))).toBe(true);
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at + 30000))).toBe(false);
    expect(acceptsPairFill(bot, fill, ref, { at, expiresAt: at + 48 * HOUR })).toBe(false);
    bot.portfolio.failedFeesCodec = '0';
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at))).toBe(false);
  });

  it('binds a v23 rebound to the original first order, one week of recovery and a fresh observation', () => {
    const at = early + 3 * 60000;
    const bot = pairBot(early);
    bot.strategy = pairStrategy('pair-v23');
    bot.sessionExpiresAt = at + 169 * HOUR;
    const flat = (n: number, p: bigint) => Array<bigint>(n).fill(p);
    const prices = [
      ...flat(24, 123n),
      ...Array.from({ length: 12 }, (_, i) => (i % 2 ? 144n : 130n)),
      ...flat(6, 132n),
      ...flat(4, 125n),
      124n,
      100n,
    ].map((p) => (p * pairPrice(PAIR_POOL)) / 100n);
    const pool = pairPoolAt(PAIR_POOL, (pairPrice(PAIR_POOL) * 112n) / 100n);
    expect(pairSignal(bot, prices, pool, early)).toMatchObject({ action: 'hold', watchQuote: true });
    const buy = pairSignal(bot, prices, pool, at);
    if (buy.action !== 'buy') throw new Error('Missing confirmed first order');
    const ref = buy.reference!;
    expect(ref).toMatchObject({ retest: true, dipWindow: 'firstBounce', validUntil: at + 30000 });
    const fill = buyFill(bot, ref.order.toString(), pairBuy(pool, ref.order).toString());
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at))).toBe(true);
    expect(acceptsPairFill(bot, fill, ref, { at, expiresAt: at + 168 * HOUR })).toBe(false);
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at + 30000))).toBe(false);
    bot.portfolio.failedFeesCodec = units('0.1');
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at))).toBe(false);
  });

  it('binds the v23 rising retest to a completed sale and the two-day cutoff', () => {
    const at = early + 3 * 60000;
    const bot = pairBot(early);
    bot.strategy = pairStrategy('pair-v23');
    bot.sessionExpiresAt = at + 49 * HOUR;
    bot.portfolio.trades = 2;
    bot.portfolio.lastSaleBlockTime = bot.state.lastTradeAt = early;
    const prices = [...Array<bigint>(34).fill(100n), ...Array<bigint>(12).fill(117n), 100n, 101n].map(
      (p) => (p * pairPrice(PAIR_POOL)) / 100n
    );
    const pool = pairPoolAt(PAIR_POOL, prices.at(-1)!);
    expect(pairSignal(bot, prices, pool, early)).toMatchObject({ action: 'hold', watchQuote: true });
    const buy = pairSignal(bot, prices, pool, at);
    if (buy.action !== 'buy') throw new Error('Missing repeat');
    const ref = buy.reference!;
    expect(ref).toMatchObject({ repeatDip: true, retest: true, dipWindow: 'rising', validUntil: at + 30000 });
    const fill = buyFill(bot, ref.order.toString(), pairBuy(pool, ref.order).toString());
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at))).toBe(true);
    expect(acceptsPairFill(bot, fill, ref, { at, expiresAt: at + 48 * HOUR })).toBe(false);
    expect(acceptsPairFill(bot, fill, { ...ref, repeatDip: undefined }, clockOf(bot, at))).toBe(false);
    bot.strategy = pairStrategy('pair-v22');
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at))).toBe(false);
  });

  it('rechecks v22 rebound timing, the original failed purchase fee and the three-day window', () => {
    const at = early + 3 * 60000;
    const bot = pairBot(early);
    bot.strategy = pairStrategy('pair-v22');
    bot.sessionExpiresAt = at + 73 * HOUR;
    bot.portfolio.failedFeesCodec = units('0.1');
    bot.portfolio.feesPaidCodec = units('0.1');
    bot.portfolio.holdings[XOR.address] = units('9.9');
    const price = pairPrice(PAIR_POOL);
    const closes = [
      ...Array.from({ length: 24 }, (_, i) => (i % 2 ? 204n : 162n)),
      ...Array<bigint>(12).fill(160n),
      ...Array<bigint>(10).fill(136n),
      128n,
      100n,
    ].map((p) => (p * price) / 100n);
    const pool = pairPoolAt(PAIR_POOL, (price * 103n) / 100n);
    expect(pairSignal(bot, closes, pool, early)).toMatchObject({ action: 'hold', watchQuote: true });
    const signal = pairSignal(bot, closes, pool, at);
    if (signal.action !== 'buy') throw new Error('Expected an initial retry');
    const ref = signal.reference!;
    expect(ref).toMatchObject({ coverRetry: true, retest: true, extended: true, dipAt: at, validUntil: at + 30000 });
    const fill = buyFill(bot, ref.order.toString(), pairBuy(pool, ref.order).toString());
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at))).toBe(true);
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at + 30000))).toBe(false);
    expect(acceptsPairFill(bot, fill, { ...ref, retest: undefined }, clockOf(bot, at))).toBe(false);
    expect(acceptsPairFill(bot, fill, ref, { at, expiresAt: at + 72 * HOUR })).toBe(false);
    bot.strategy = pairStrategy('pair-v23');
    bot.sessionExpiresAt = at + 49 * HOUR;
    const lateRetry = pairSignal(bot, closes, pool, at);
    if (lateRetry.action !== 'buy') throw new Error('Missing retry after paid failure');
    expect(lateRetry.reference?.repeatDip).toBeUndefined();
    expect(acceptsPairFill(bot, fill, lateRetry.reference, clockOf(bot, at))).toBe(true);
    expect(acceptsPairFill(bot, fill, lateRetry.reference, { at, expiresAt: at + 48 * HOUR })).toBe(false);
    bot.sessionExpiresAt = at + 37 * HOUR;
    bot.strategy = pairStrategy('pair-v24');
    expect(pairSignal(bot, closes, pool, at).action).toBe('hold');
    bot.strategy = pairStrategy('pair-v25');
    const confirmed = pairSignal(bot, closes, pool, at);
    if (confirmed.action !== 'buy') throw new Error('Expected a v25 retest');
    const retry = confirmed.reference!;
    expect(retry).toMatchObject({ dipWindow: 'retry', lateFirst: true, retest: true, coverRetry: true });
    expect(acceptsPairFill(bot, fill, retry, clockOf(bot, at))).toBe(true);
    expect(acceptsPairFill(bot, fill, retry, { at, expiresAt: at + 36 * HOUR + 10000 })).toBe(false);
    expect(acceptsPairFill(bot, fill, { ...retry, coverRetry: undefined }, clockOf(bot, at))).toBe(false);
    expect(acceptsPairFill(bot, fill, { ...retry, lateFirst: undefined }, clockOf(bot, at))).toBe(false);
    bot.sessionExpiresAt = at + 36 * HOUR;
    expect(pairSignal(bot, closes, pool, at).action).toBe('hold');
    bot.sessionExpiresAt = at + 73 * HOUR;
    bot.strategy = pairStrategy('pair-v21');
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at))).toBe(false);
    bot.strategy = pairStrategy('pair-v22');
    bot.portfolio.failedFeesCodec = '0';
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at))).toBe(false);
  });

  it('requires a prior sale, the doubled fee floor and the correct policy for a repeat balanced dip', () => {
    const bot = pairBot(early);
    bot.strategy = pairStrategy('pair-v22');
    const at = early + 51 * 60000;
    bot.sessionExpiresAt = at + 49 * HOUR;
    bot.portfolio.trades = 2;
    bot.portfolio.lastSaleBlockTime = bot.state.lastTradeAt = early;
    const base = { xor: BigInt(units('80')), token: BigInt(units('430')) };
    const flat = (n: number, p: bigint) => Array<bigint>(n).fill(p);
    const closes = [...flat(24, 99n), 89n, 109n, ...flat(10, 101n), ...flat(6, 99n), ...flat(4, 101n), 102n, 100n].map(
      (p) => (p * pairPrice(base)) / 100n
    );
    const pool = pairPoolAt(base, (94n * pairPrice(base)) / 100n);
    const signal = pairSignal(bot, closes, pool, at);
    if (signal.action !== 'buy') throw new Error('Expected a balanced repeat');
    const ref = signal.reference!;
    expect(ref).toMatchObject({ dipWindow: 'balanced', repeatDip: true, extended: true });
    const fill = buyFill(bot, ref.order.toString(), pairBuy(pool, ref.order).toString());
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at))).toBe(true);
    expect(acceptsPairFill(bot, { ...fill, feeCodec: units('0.125') }, ref, clockOf(bot, at))).toBe(false);
    expect(acceptsPairFill(bot, fill, { ...ref, repeatDip: undefined }, clockOf(bot, at))).toBe(false);
    bot.strategy = pairStrategy('pair-v21');
    expect(pairSignal(bot, closes, pool, at).action).toBe('hold');
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at))).toBe(false);
  });

  it('binds a first balanced discount to its fee floor, observation window and policy at signing', () => {
    const bot = pairBot(early);
    bot.strategy = pairStrategy('pair-v20');
    bot.sessionExpiresAt = early + 120 * HOUR;
    const at = early + 51 * 60000;
    const base = { xor: BigInt(units('80')), token: BigInt(units('430')) };
    const flat = (n: number, p: bigint) => Array<bigint>(n).fill(p);
    const prices = [...flat(24, 99n), 89n, 109n, ...flat(10, 101n), ...flat(6, 99n), ...flat(4, 101n), 102n, 100n].map(
      (p) => (p * pairPrice(base)) / 100n
    );
    const pool = pairPoolAt(base, (94n * pairPrice(base)) / 100n);
    expect(pairSignal(bot, prices, pool, early).action).toBe('hold');
    const signal = pairSignal(bot, prices, pool, at);
    if (signal.action !== 'buy') throw new Error('Expected a balanced discount');
    const ref = signal.reference!;
    expect(ref).toMatchObject({ extended: true, dipWindow: 'balanced', dipAt: at, validUntil: at + 30000 });
    const fill = buyFill(bot, ref.order.toString(), pairBuy(pool, ref.order).toString());
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at))).toBe(true);
    expect(acceptsPairFill(bot, { ...fill, feeCodec: units('0.125') }, ref, clockOf(bot, at))).toBe(false);
    for (const change of [
      { dipAt: undefined },
      { dipAt: early },
      { repeatDip: true },
      { retest: true },
      { extended: false },
    ] as const)
      expect(acceptsPairFill(bot, fill, { ...ref, ...change }, clockOf(bot, at))).toBe(false);
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at + 30000))).toBe(false);
    bot.strategy = pairStrategy('pair-v19');
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at))).toBe(false);
  });

  it('checks the current ledger when a projected recovery depends on recouping a failed buy', () => {
    const bot = pairBot(early);
    bot.strategy = pairStrategy('pair-v20');
    bot.sessionExpiresAt = early + 120 * HOUR;
    bot.portfolio.failedFeesCodec = units('0.1');
    const pool = { xor: BigInt(units('80')), token: BigInt(units('430')) };
    const flat = (n: number, p: bigint) => Array<bigint>(n).fill(p);
    const prices = [
      ...Array.from({ length: 24 }, (_, i) => (i % 2 ? 120n : 85n)),
      ...flat(12, 115n),
      ...flat(6, 106n),
      ...flat(5, 112n),
      100n,
    ].map((p) => p * (pairPrice(pool) / 100n));
    const signal = pairSignal(bot, prices, pool, early);
    if (signal.action !== 'buy') throw new Error('Expected a retry with a projected surplus');
    const ref = signal.reference!;
    expect(ref).toMatchObject({ extended: true, coverRetry: true });
    const fill = buyFill(bot, ref.order.toString(), pairBuy(pool, ref.order).toString());
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, early))).toBe(true);
    expect(acceptsPairFill(bot, fill, { ...ref, validUntil: early + HOUR }, clockOf(bot, early))).toBe(false);
    for (const amount of ['0', '1']) {
      bot.portfolio.failedFeesCodec = units(amount);
      expect(acceptsPairFill(bot, fill, ref, clockOf(bot, early))).toBe(false);
    }
  });

  it('uses repeat lot age at the hourly close even if the sixth hour passes before the live quote', () => {
    const bot = pairHolding(early - 6 * HOUR, '4', '25');
    bot.portfolio.trades = 3;
    bot.sessionExpiresAt = early + 120 * HOUR;
    const prices = [
      ...Array<bigint>(24).fill(90n),
      ...Array<bigint>(18).fill(110n),
      ...Array<bigint>(5).fill(100n),
      120n,
    ].map((p) => (p * pairPrice(PAIR_POOL)) / 120n);
    bot.strategy = pairStrategy('pair-v19');
    expect(pairSignal(bot, prices, PAIR_POOL, early).action).toBe('hold');
    expect(pairSignal(bot, prices, PAIR_POOL, early + HOUR).action).toBe('sell');
    bot.strategy = pairStrategy('pair-v18');
    expect(pairSignal(bot, prices, PAIR_POOL, early).action).toBe('sell');
  });

  it('requires a live discount for a late first order and preserves 36 hours at signing', () => {
    const prices = [
      ...Array.from({ length: 24 }, (_, i) => (i % 2 ? 155n : 125n)),
      ...Array<bigint>(12).fill(80n),
      ...Array<bigint>(6).fill(105n),
      103n,
      103n,
      96n,
      112n,
      112n,
      100n,
    ].map((p) => (p * pairPrice(PAIR_POOL)) / 100n);
    const bot = pairBot(early);
    const at = early + 180000;
    bot.strategy = pairStrategy('pair-v18');
    bot.sessionExpiresAt = at + 36 * HOUR + 10000;
    const pool = pairPoolAt(PAIR_POOL, (pairPrice(PAIR_POOL) * 93n) / 100n);
    expect(pairSignal(bot, prices, PAIR_POOL, at)).toMatchObject({ action: 'hold', watchQuote: true });
    expect(pairSignal(bot, prices, pool, early + 119999).action).toBe('hold');
    const signal = pairSignal(bot, prices, pool, at);
    if (signal.action !== 'buy') throw new Error('Expected a discounted late order');
    const ref = signal.reference!;
    expect(ref).toMatchObject({
      lateFirst: true,
      extended: true,
      dipWindow: 'high',
      dipAt: at,
      validUntil: at + 10000,
    });
    const fill = buyFill(bot, ref.order.toString(), pairBuy(pool, ref.order).toString());
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at + 9999))).toBe(true);
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at + 10000))).toBe(false);
    for (const change of [{ dipAt: undefined }, { lateFirst: undefined }, { validUntil: at + 10001 }, { dipAt: early }])
      expect(acceptsPairFill(bot, fill, { ...ref, ...change }, clockOf(bot, at))).toBe(false);
    expect(pairSignal(bot, prices, pool, at + 10000).action).toBe('hold');
    bot.sessionExpiresAt = at + 120 * HOUR;
    const normal = pairSignal(bot, prices, pool, at);
    if (normal.action !== 'buy') throw new Error('Expected a live discount earlier in the session');
    expect(normal.reference!.lateFirst).toBeUndefined();
    expect(acceptsPairFill(bot, fill, normal.reference, clockOf(bot, at))).toBe(true);
    bot.portfolio.trades = 2;
    expect(acceptsPairFill(bot, fill, normal.reference, clockOf(bot, at))).toBe(false);
    bot.portfolio.trades = 0;
    bot.sessionExpiresAt = at + 36 * HOUR + 10000;
    bot.strategy = pairStrategy('pair-v17');
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at))).toBe(false);
    expect(pairSignal(bot, prices, pool, at).action).toBe('hold');
  });

  it('keeps a sharp first decline available for the next quote without extending the original deadline', () => {
    const closes = [100n, 100n, ...Array<bigint>(22).fill(110n), ...Array<bigint>(22).fill(116n), 112n, 100n].map(
      (p) => (p * pairPrice(PAIR_POOL)) / 100n
    );
    const bot = pairBot(early);
    bot.sessionExpiresAt = early + 180 * HOUR;
    bot.strategy = pairStrategy('pair-v16');
    expect(pairSignal(bot, closes, PAIR_POOL, early).action).toBe('buy');
    bot.strategy = pairStrategy('pair-v17');
    expect(pairSignal(bot, closes, PAIR_POOL, early + 59_999)).toMatchObject({ action: 'hold', watchQuote: true });
    expect(pairSignal(bot, closes, PAIR_POOL, early + 60_000)).toMatchObject({
      action: 'buy',
      reference: { validUntil: early + 540_001 },
    });
    expect(pairSignal(bot, closes, PAIR_POOL, early + 540_001).action).toBe('hold');
  });

  it('uses the confirmed sale minute even when the receipt arrives two minutes later', () => {
    expect(recordsTradeTime('pair-v16', true)).toBe(true);
    expect(recordsTradeTime('pair-v16', false)).toBe(false);
    expect(recordsTradeTime('pair-v17', false)).toBe(true);
    const bot = pairBot(early);
    bot.strategy = pairStrategy('pair-v17');
    bot.sessionExpiresAt = early + 180 * HOUR;
    bot.portfolio.trades = 2;
    bot.portfolio.feesPaidCodec = units('0.2');
    bot.state.lastTradeAt = early + 5 * 60_000;
    const at = early + HOUR;
    const closes = [...Array<bigint>(24).fill(140n), ...Array<bigint>(23).fill(130n), 100n].map(
      (p) => (p * pairPrice(PAIR_POOL)) / 100n
    );
    expect(validPairLedger(bot)).toBe(false);
    expect(pairSignal(bot, closes, PAIR_POOL, at).action).toBe('hold');
    bot.portfolio.lastSaleBlockTime = bot.state.lastTradeAt + 30_001;
    expect(validPairLedger(bot)).toBe(false);
    bot.portfolio.lastSaleBlockTime = bot.state.lastTradeAt - 120_000;
    expect(validPairLedger(bot)).toBe(true);
    expect(pairSignal(bot, closes, PAIR_POOL, at).action).toBe('buy');
    bot.portfolio.lastSaleBlockTime = bot.state.lastTradeAt;
    expect(pairSignal(bot, closes, PAIR_POOL, at).action).toBe('hold');
  });

  it('waits until minute fifty for a new sale quote when the purchase landed just across the hour', () => {
    const boundary = early - 60_000;
    const bot = pairHolding(boundary - 2 * HOUR + 5_000);
    bot.strategy = pairStrategy('pair-v17');
    bot.sessionExpiresAt = boundary + 120 * HOUR;
    const close = pairPrice(PAIR_POOL);
    const closes = [...Array<bigint>(47).fill((close * 105n) / 100n), close];
    const pool = { xor: 135n * 10n ** 18n, token: 430n * 10n ** 18n };
    const at = boundary + 50 * 60_000;
    expect(pairSignal(bot, closes, pool, at - 1)).toMatchObject({ action: 'hold', watchQuote: true });
    const signal = pairSignal(bot, closes, pool, at);
    if (signal.action !== 'sell') throw new Error('Expected a watched sale');
    bot.state.lastRuleObservationAt = boundary;
    const fill = sellFill(bot, units('5'));
    expect(acceptsPairFill(bot, fill, signal.reference, clockOf(bot, at))).toBe(true);
    expect(
      acceptsPairFill(bot, fill, { ...signal.reference!, saleAt: at - 1, validUntil: at + 29_999 }, clockOf(bot, at))
    ).toBe(false);
    bot.strategy = pairStrategy('pair-v16');
    expect(pairSignal(bot, closes, pool, at).action).toBe('hold');
  });

  it('enforces the v16 support deadline at signing even when the quote would otherwise still be fresh', () => {
    const closes = [...Array<bigint>(24).fill(111n), 90n, ...Array<bigint>(21).fill(102n), 100n, 100n].map(
      (p) => (p * pairPrice(PAIR_POOL)) / 100n
    );
    const bot = pairBot(early);
    bot.strategy = pairStrategy('pair-v16');
    const end = early - 60_000 + 3_570_000;
    const at = end - 12_000;
    bot.sessionExpiresAt = at + 144 * HOUR;
    const pool = pairPoolAt(PAIR_POOL, (pairPrice(PAIR_POOL) * 91n) / 100n);
    const signal = pairSignal(bot, closes, pool, at);
    if (signal.action !== 'buy') throw new Error('Expected a support check');
    const ref = signal.reference!;
    expect(ref).toMatchObject({ dipWindow: 'support', dipAt: at, validUntil: end });
    const fill = buyFill(bot, ref.order.toString(), pairBuy(pool, ref.order).toString());
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, end - 1))).toBe(true);
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, end))).toBe(false);
    expect(acceptsPairFill(bot, fill, { ...ref, validUntil: end + 1 }, clockOf(bot, at))).toBe(false);
    expect(acceptsPairFill(bot, fill, { ...ref, retest: true }, clockOf(bot, at))).toBe(false);
    expect(pairSignal(bot, closes, pool, end).action).toBe('hold');
    bot.strategy = pairStrategy('pair-v15');
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at))).toBe(false);
  });

  it('validates the five-minute rebound observation again before signing', () => {
    const closes = [
      ...Array.from({ length: 20 }, (_, i) => (i % 2 ? 95n : 115n)),
      ...Array<bigint>(26).fill(99n),
      88n,
      100n,
    ].map((p) => (p * pairPrice(PAIR_POOL)) / 100n);
    const bot = pairBot(early);
    const at = early + 4 * 60_000;
    bot.sessionExpiresAt = at + 140 * HOUR;
    bot.strategy = pairStrategy('pair-v16');
    const pool = pairPoolAt(PAIR_POOL, (pairPrice(PAIR_POOL) * 93n) / 100n);
    expect(pairSignal(bot, closes, pool, at - 1)).toMatchObject({ action: 'hold', watchQuote: true });
    const signal = pairSignal(bot, closes, pool, at);
    if (signal.action !== 'buy') throw new Error('Expected a rebound retest');
    const ref = signal.reference!;
    expect(ref).toMatchObject({ dipWindow: 'rebound', retest: true, dipAt: at });
    const fill = buyFill(bot, ref.order.toString(), pairBuy(pool, ref.order).toString());
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at))).toBe(true);
    expect(acceptsPairFill(bot, fill, { ...ref, dipAt: at - 1, validUntil: at + 10_000 }, clockOf(bot, at))).toBe(
      false
    );
    bot.strategy = pairStrategy('pair-v15');
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at))).toBe(false);
  });

  it('uses paid failed fees to pause retries of the first v15 order only', () => {
    const prices = [
      ...Array.from({ length: 24 }, (_, i) => (i % 2 ? 90n : 150n)),
      ...Array<bigint>(23).fill(110n),
      100n,
    ].map((p) => (p * pairPrice(PAIR_POOL)) / 100n);
    const bot = pairBot(early);
    bot.strategy = pairStrategy('pair-v15');
    bot.sessionExpiresAt = early + 200 * HOUR;
    expect(pairSignal(bot, prices, PAIR_POOL, early).action).toBe('buy');
    bot.portfolio.failedFeesCodec = units('0.1');
    bot.portfolio.feesPaidCodec = units('0.1');
    bot.portfolio.holdings[XOR.address] = units('9.9');
    expect(pairSignal(bot, prices, PAIR_POOL, early).action).toBe('hold');
    bot.strategy = pairStrategy('pair-v14');
    expect(pairSignal(bot, prices, PAIR_POOL, early).action).toBe('buy');
  });

  it('reserves the last day even on a steep first discount and rechecks the cutoff at signing', () => {
    const bot = pairBot(early);
    const prices = [...Array<bigint>(24).fill(140n), ...Array<bigint>(23).fill(115n), 100n].map(
      (p) => (p * pairPrice(PAIR_POOL)) / 100n
    );
    bot.sessionExpiresAt = early + 24 * HOUR + 10_000;
    bot.strategy = pairStrategy('pair-v13');
    expect(pairSignal(bot, prices, PAIR_POOL, early).action).toBe('hold');
    bot.strategy = pairStrategy('pair-v14');
    const signal = pairSignal(bot, prices, PAIR_POOL, early);
    if (signal.action !== 'buy') throw new Error('Expected the first purchase');
    const ref = signal.reference!;
    expect(ref).toMatchObject({ lateFirst: true, extended: false, validUntil: early + 10_000 });
    const fill = buyFill(bot, ref.order.toString(), pairBuy(PAIR_POOL, ref.order).toString());
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, early + 9_999))).toBe(true);
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, early + 10_000))).toBe(false);
    expect(pairSignal(bot, prices, PAIR_POOL, early + 10_000).action).toBe('hold');
    for (const change of [{ lateFirst: undefined }, { extended: true }, { validUntil: early + 10_001 }])
      expect(acceptsPairFill(bot, fill, { ...ref, ...change }, clockOf(bot, early))).toBe(false);
    bot.strategy = pairStrategy('pair-v13');
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, early))).toBe(false);
    bot.strategy = pairStrategy('pair-v14');
    bot.portfolio.trades = 2;
    expect(pairSignal(bot, prices, PAIR_POOL, early).action).toBe('hold');
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, early))).toBe(false);
  });

  it('bounds a high-volatility retest by the ten-minute cutoff and the original policy', () => {
    const prices = [
      ...Array.from({ length: 21 }, (_, i) => (i % 2 ? 89n : 115n)),
      ...Array<bigint>(25).fill(110n),
      114n,
      100n,
    ].map((p) => (p * pairPrice(PAIR_POOL)) / 100n);
    const bot = pairBot(early);
    bot.strategy = pairStrategy('pair-v14');
    bot.sessionExpiresAt = early + 140 * HOUR;
    const pool = pairPoolAt(PAIR_POOL, (pairPrice(PAIR_POOL) * 96n) / 100n);
    expect(pairSignal(bot, prices, pool, early)).toMatchObject({ action: 'hold', watchQuote: true });
    const signal = pairSignal(bot, prices, pool, now - 10_000);
    if (signal.action !== 'buy') throw new Error('Expected a retest');
    const ref = signal.reference!;
    expect(ref).toMatchObject({ retest: true, dipAt: now - 10_000, validUntil: now });
    const fill = buyFill(bot, ref.order.toString(), pairBuy(pool, ref.order).toString());
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, now - 1))).toBe(true);
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, now))).toBe(false);
    expect(pairSignal(bot, prices, pool, now).action).toBe('hold');
    bot.strategy = pairStrategy('pair-v13');
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, now - 1))).toBe(false);
  });

  it('rechecks the completed sale and the two-day cutoff before signing a repeat dip', () => {
    const prices = [
      ...Array.from({ length: 21 }, (_, i) => (i % 2 ? 89n : 115n)),
      ...Array<bigint>(25).fill(110n),
      114n,
      100n,
    ].map((p) => (p * pairPrice(PAIR_POOL)) / 100n);
    const bot = pairBot(early);
    const at = now - 20_000;
    bot.strategy = pairStrategy('pair-v15');
    bot.sessionExpiresAt = at + 48 * HOUR + 10_000;
    const pool = pairPoolAt(PAIR_POOL, (pairPrice(PAIR_POOL) * 96n) / 100n);
    expect(pairSignal(bot, prices, pool, at).action).toBe('hold');
    bot.portfolio.trades = 2;
    const signal = pairSignal(bot, prices, pool, at);
    if (signal.action !== 'buy') throw new Error('Expected a repeat retest');
    const ref = signal.reference!;
    expect(ref).toMatchObject({ repeatDip: true, retest: true, validUntil: at + 10_000 });
    const fill = buyFill(bot, ref.order.toString(), pairBuy(pool, ref.order).toString());
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at + 9_999))).toBe(true);
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at + 10_000))).toBe(false);
    expect(pairSignal(bot, prices, pool, at + 10_000).action).toBe('hold');
    expect(acceptsPairFill(bot, fill, { ...ref, repeatDip: undefined }, clockOf(bot, at))).toBe(false);
    bot.strategy = pairStrategy('pair-v14');
    expect(pairSignal(bot, prices, pool, at).action).toBe('hold');
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at))).toBe(false);
    bot.strategy = pairStrategy('pair-v15');
    bot.portfolio.trades = 0;
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at))).toBe(false);
  });

  it('requires a fresh v12 dip and enforces the observed quote, signing and remaining-time limits', () => {
    const at = early + 49 * 60_000;
    const bot = pairBot(early);
    const price = pairPrice(PAIR_POOL);
    const closes = [101n, ...Array<bigint>(47).fill(111n)].map((p) => (p * price) / 100n);
    bot.strategy = pairStrategy('pair-v11');
    bot.sessionExpiresAt = at + 100 * HOUR;
    expect(pairSignal(bot, closes, PAIR_POOL, at).action).toBe('hold');
    bot.strategy = pairStrategy('pair-v12');
    expect(pairSignal(bot, closes, PAIR_POOL, early)).toMatchObject({ action: 'hold', watchQuote: true });
    const signal = pairSignal(bot, closes, PAIR_POOL, at);
    if (signal.action !== 'buy') throw new Error('Expected a late dip');
    const ref = signal.reference!;
    expect(ref).toMatchObject({ dipAt: at, validUntil: at + 30000, extended: true });
    const fill = buyFill(bot, ref.order.toString(), pairBuy(PAIR_POOL, ref.order).toString());
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at + 29999))).toBe(true);
    for (const t of [at - 1, at + 30000, at + HOUR])
      expect(acceptsPairFill(bot, fill, ref, clockOf(bot, t))).toBe(false);
    for (const invalid of [{ dipAt: undefined }, { extended: false }, { validUntil: at + 30001 }])
      expect(acceptsPairFill(bot, fill, { ...ref, ...invalid }, clockOf(bot, at))).toBe(false);
    bot.sessionExpiresAt = at + 72 * HOUR;
    expect(pairSignal(bot, closes, PAIR_POOL, at).action).toBe('hold');
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at))).toBe(false);
    bot.sessionExpiresAt = at + 100 * HOUR;
    bot.strategy = pairStrategy('pair-v11');
    expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at))).toBe(false);
  });
  it('binds monitored sale signing to the consumed decision, exact lot and unexpired session', () => {
    const boundary = early - 60_000 + HOUR;
    const at = boundary - 6_000;
    const bot = pairHolding(boundary - 2 * HOUR + 300_000);
    bot.strategy = pairStrategy('pair-v13');
    bot.sessionExpiresAt = boundary + 100 * HOUR;
    const decision = evaluateStrategy(
      bot,
      pairCandles(early, 5),
      at,
      undefined,
      undefined,
      poolCodec({ xor: 135n * 10n ** 18n, token: 430n * 10n ** 18n })
    );
    expect(decision.proposal.action).toBe('sell');
    bot.state = decision.state;
    const ref = decision.quoteReference!.pair!;
    const fill = sellFill(bot, units('6'));
    const clock = clockOf(bot, at + 10_000);
    expect(ref).toMatchObject({ saleAt: at, validUntil: at + 30_000 });
    expect(acceptsPairFill(bot, fill, ref, clock)).toBe(true);
    for (const delta of [-1, 30_000, 31_000])
      expect(acceptsPairFill(bot, fill, ref, clockOf(bot, at + delta))).toBe(false);
    for (const edit of [{ order: 1n }, { saleAt: at + 1 }, { validUntil: at + 30_001 }, { dipAt: at }])
      expect(acceptsPairFill(bot, fill, { ...ref, ...edit }, clock)).toBe(false);
    expect(acceptsPairFill(bot, sellFill(bot, units('1')), ref, clock)).toBe(false);
    bot.state.lastRuleObservationAt = boundary;
    expect(acceptsPairFill(bot, fill, ref, clock)).toBe(false);
    bot.state.lastRuleObservationAt = boundary - HOUR;
    bot.strategy = pairStrategy('pair-v12');
    expect(acceptsPairFill(bot, fill, ref, clock)).toBe(false);
  });

  it('keeps a delayed holding eligible until the first profitable quote, then consumes the hour', () => {
    const hour = early - 60_000;
    const bot = pairHolding(hour - HOUR + 300_000);
    bot.strategy = pairStrategy('pair-v11');
    bot.sessionExpiresAt = hour + 220 * HOUR;
    const candles = pairCandles(early, 5);
    const quote = poolCodec({ xor: 135n * 10n ** 18n, token: 430n * 10n ** 18n });
    const first = evaluateStrategy(bot, candles, early, undefined, undefined, quote);
    expect(first.proposal.action).toBe('hold');
    expect(first.state.lastRuleObservationAt).toBeUndefined();
    bot.state = first.state;
    const at = hour + 300_000;
    const absent = evaluateStrategy(bot, candles, at, undefined, undefined, poolCodec(PAIR_POOL));
    expect(absent.proposal.action).toBe('hold');
    expect(absent.state.lastRuleObservationAt).toBeUndefined();
    const old = { ...bot, strategy: pairStrategy('pair-v10') };
    expect(evaluateStrategy(old, candles, at, undefined, undefined, quote).proposal.action).toBe('hold');
    // Even if the completed close itself now suffices, leave time to sign in this hour.
    expect(decide(bot, -1, PAIR_POOL, hour + HOUR - 5001).proposal.action).toBe('sell');
    expect(decide(bot, -1, PAIR_POOL, hour + HOUR - 5000).proposal.action).toBe('hold');
    expect(evaluateStrategy(bot, candles, hour + HOUR - 5000, undefined, undefined, quote).proposal.action).toBe(
      'hold'
    );
    const live = evaluateStrategy(bot, candles, at, undefined, undefined, quote);
    expect(live.proposal).toMatchObject({ action: 'sell', amount: '20' });
    expect(live.state.lastRuleObservationAt).toBe(hour);
    bot.state = live.state;
    expect(evaluateStrategy(bot, candles, at + 60_000, undefined, undefined, quote).proposal.action).toBe('hold');
  });

  it('withdraws a rebound purchase if the three-day cutoff passes while the wallet is open', () => {
    const bot = pairBot(early);
    bot.strategy = pairStrategy('pair-v10');
    bot.sessionExpiresAt = early + 72 * HOUR + 1;
    const price = pairPrice(PAIR_POOL);
    const closes = [
      ...Array.from({ length: 24 }, (_, i) => (i % 2 ? 125n : 145n)),
      ...Array<bigint>(12).fill(114n),
      ...Array<bigint>(6).fill(105n),
      ...Array<bigint>(3).fill(96n),
      90n,
      95n,
      100n,
    ].map((percent) => (price * percent) / 100n);
    const signal = pairSignal(bot, closes, PAIR_POOL, early);
    if (signal.action !== 'buy') throw new Error('Expected a rebound purchase');
    const { order, validUntil } = signal.reference!;
    expect(validUntil).toBe(early + 1);
    const fill = buyFill(bot, order.toString(), pairBuy(PAIR_POOL, order).toString());
    expect(acceptsPairFill(bot, fill, signal.reference, clockOf(bot, early))).toBe(true);
    expect(acceptsPairFill(bot, fill, signal.reference, clockOf(bot, early + 1))).toBe(false);
  });

  it('binds slow fills to a separate approval and enforces four days on a fresh quote', () => {
    const bot = pairBot(early);
    const price = pairPrice(PAIR_POOL);
    const hours = (n: number, percent: bigint) => Array<bigint>(n).fill((price * percent) / 100n);
    const closes = [...hours(24, 100n), ...hours(12, 114n), ...hours(6, 100n), ...hours(4, 114n), ...hours(2, 100n)];
    bot.strategy = pairStrategy('pair-v10');
    const ordinary = consentIdentity(bot);
    bot.strategy = pairStrategy('pair-v10-slow');
    expect(consentIdentity(bot)).not.toBe(ordinary);
    expect(isLiveSmart(bot)).toBe(true);
    expect(quoteTermKeys('pair-v10-slow')).toEqual(['bots.smartPair.slowBuys', 'bots.smartPair.flexSells']);
    bot.sessionExpiresAt = early + 96 * HOUR + 1;
    const signal = pairSignal(bot, closes, PAIR_POOL, early);
    if (signal.action !== 'buy') throw new Error('Expected supported range');
    const { order, validUntil } = signal.reference!;
    expect(validUntil).toBe(early + 1);
    const fill = buyFill(bot, order.toString(), pairBuy(PAIR_POOL, order).toString());
    expect(acceptsPairFill(bot, fill, signal.reference, clockOf(bot, early))).toBe(true);
    expect(acceptsPairFill(bot, fill, signal.reference, clockOf(bot, early + 1))).toBe(false);
    expect(pairSignal(bot, closes, PAIR_POOL, early + 1).action).toBe('hold');
  });

  it.each(['pair-v10', 'pair-v10-slow'] as const)(
    'uses the confirmed purchase time for a mature %s exit and still requires the margin',
    (policy) => {
      const bot = pairHolding(now - 96 * HOUR);
      bot.strategy = pairStrategy(policy);
      bot.sessionExpiresAt = now + 96 * HOUR;
      expect(decide(bot, 1).proposal).toMatchObject({ action: 'sell', amount: '20' });
      bot.sessionExpiresAt++;
      expect(decide(bot, 1).proposal.action).toBe('hold');
      bot.sessionExpiresAt--;
      bot.portfolio.openLotBlockTime!++;
      expect(decide(bot, 1).proposal.action).toBe('hold');
      const expensive = pairHolding(now - 96 * HOUR, '4.6');
      expensive.strategy = pairStrategy(policy);
      expensive.sessionExpiresAt = now + 96 * HOUR;
      expect(decide(expensive, 1).proposal.action).toBe('hold');
    }
  );

  it.each([
    'pair-v6',
    'pair-v7',
    'pair-v8',
    'pair-v9',
    'pair-v10',
    'pair-v11',
    'pair-v12',
    'pair-v13',
    'pair-v14',
    'pair-v15',
    'pair-v16',
    'pair-v17',
    'pair-v18',
    'pair-v19',
    'pair-v20',
    'pair-v21',
    'pair-v22',
    'pair-v23',
    'pair-v24',
    'pair-v25',
    'pair-v26',
    'pair-v27',
    'pair-v28',
  ] as const)('checks completed sales in the ledger before a new %s opening signal', (policy) => {
    const at =
      policy === 'pair-v9' ||
      policy === 'pair-v10' ||
      policy === 'pair-v11' ||
      policy === 'pair-v12' ||
      policy === 'pair-v13' ||
      policy === 'pair-v14' ||
      policy === 'pair-v15' ||
      policy === 'pair-v16' ||
      policy === 'pair-v17' ||
      policy === 'pair-v18' ||
      policy === 'pair-v19' ||
      policy === 'pair-v20' ||
      policy === 'pair-v21' ||
      policy === 'pair-v22' ||
      policy === 'pair-v23' ||
      policy === 'pair-v24' ||
      policy === 'pair-v25' ||
      policy === 'pair-v26' ||
      policy === 'pair-v27' ||
      policy === 'pair-v28'
        ? early
        : now;
    const bot = pairBot(at);
    bot.strategy = pairStrategy(policy);
    const price = pairPrice(PAIR_POOL);
    const closes = [...Array<bigint>(45).fill(price), (price * 14n) / 10n, (price * 12n) / 10n, price];
    expect(pairSignal(bot, closes, PAIR_POOL, at).action).toBe('buy');
    bot.portfolio.trades = 2;
    expect(pairSignal(bot, closes, PAIR_POOL, at).action).toBe('hold');
  });

  it('checks for a further price drop at the quote on saved v8 approvals', () => {
    const bot = pairBot(now);
    const price = pairPrice(PAIR_POOL);
    const closes = [...Array<bigint>(47).fill((price * 125n) / 100n), price];
    const lower = { ...PAIR_POOL, xor: (PAIR_POOL.xor * 98n) / 100n };
    bot.strategy = pairStrategy('pair-v7');
    expect(pairSignal(bot, closes, lower, now).action).toBe('buy');
    bot.strategy = pairStrategy('pair-v8');
    expect(pairSignal(bot, closes, PAIR_POOL, now).action).toBe('buy');
    expect(pairSignal(bot, closes, lower, now).action).toBe('hold');
  });

  it('expires a v9 purchase that needs a fast quote exactly three minutes after the close', () => {
    const bot = pairBot(early);
    bot.strategy = pairStrategy('pair-v9');
    const price = pairPrice(PAIR_POOL);
    const closes = [...Array<bigint>(47).fill((price * 125n) / 100n), price];
    const cutoff = Date.UTC(2026, 11, 15, 14, 3);
    const signal = pairSignal(bot, closes, PAIR_POOL, early);
    if (signal.action !== 'buy') throw new Error('Expected an early purchase');
    const reference = signal.reference!;
    expect(reference.validUntil).toBe(cutoff);
    const { order } = reference;
    const fill = buyFill(bot, order.toString(), pairBuy(PAIR_POOL, order).toString());
    expect(acceptsPairFill(bot, fill, reference, clockOf(bot, cutoff - 1))).toBe(true);
    expect(acceptsPairFill(bot, fill, { ...reference, validUntil: undefined }, clockOf(bot, early))).toBe(false);
    expect(acceptsPairFill(bot, fill, reference, clockOf(bot, cutoff))).toBe(false);
    expect(acceptsPairFill(bot, fill, reference, clockOf(bot, early + HOUR))).toBe(false);
    expect(pairSignal(bot, closes, PAIR_POOL, cutoff - 1).action).toBe('buy');
    expect(pairSignal(bot, closes, PAIR_POOL, cutoff).action).toBe('hold');
    bot.strategy = pairStrategy('pair-v8');
    expect(pairSignal(bot, closes, PAIR_POOL, cutoff).action).toBe('buy');
  });

  it('rechecks both the ten-minute maximum quote age and four days left on a slower v9 buy', () => {
    const bot = pairBot(now);
    bot.strategy = pairStrategy('pair-v9');
    const price = pairPrice(PAIR_POOL);
    const high = (price * 114n) / 100n;
    const hours = (n: number, value: bigint) => Array<bigint>(n).fill(value);
    const closes = [...hours(24, price), ...hours(12, high), ...hours(6, price), ...hours(5, high), price];
    const signal = pairSignal(bot, closes, PAIR_POOL, now);
    if (signal.action !== 'buy') throw new Error('Expected a slower purchase');
    const reference = signal.reference!;
    const { order } = reference;
    const fill = buyFill(bot, order.toString(), pairBuy(PAIR_POOL, order).toString());
    expect(acceptsPairFill(bot, fill, reference, clockOf(bot))).toBe(true);
    expect(acceptsPairFill(bot, fill, reference, clockOf(bot, now + 1))).toBe(false);
    expect(pairSignal(bot, closes, PAIR_POOL, now + 1).action).toBe('hold');
    bot.sessionExpiresAt = now + 96 * HOUR;
    expect(acceptsPairFill(bot, fill, reference, clockOf(bot))).toBe(false);
    expect(pairSignal(bot, closes, PAIR_POOL, now).action).toBe('hold');
    bot.sessionExpiresAt++;
    expect(acceptsPairFill(bot, fill, reference, clockOf(bot))).toBe(true);
    expect(pairSignal(bot, closes, PAIR_POOL, now).action).toBe('buy');
  });

  it('rechecks the network fee limit on a v8 extension before accepting a purchase', () => {
    const bot = pairBot(now);
    bot.strategy = pairStrategy('pair-v8');
    const price = pairPrice(PAIR_POOL);
    const closes = [...Array<bigint>(35).fill((price * 114n) / 100n), ...Array<bigint>(13).fill(price)];
    const signal = pairSignal(bot, closes, PAIR_POOL, now);
    if (signal.action !== 'buy') throw new Error('Expected a qualifying pause');
    const reference = signal.reference!;
    expect(reference.extended).toBe(true);
    const { order } = reference;
    const fill = buyFill(bot, order.toString(), pairBuy(PAIR_POOL, order).toString());
    const limit = (order * 10n - pairCosts(bot)!.sellFee * 100n) / 103n;
    const quote = { ...fill, feeCodec: limit.toString() };
    expect(acceptsPairFill(bot, quote, reference, clockOf(bot))).toBe(true);
    expect(acceptsPairFill(bot, quote, { ...reference, extended: undefined }, clockOf(bot))).toBe(false);
    expect(acceptsPairFill(bot, { ...fill, feeCodec: (limit + 1n).toString() }, reference, clockOf(bot))).toBe(false);
  });

  it('uses the approved expiry to limit a v5 projection on the same live close', () => {
    const bot = pairBot(now);
    bot.strategy = pairStrategy('pair-v5');
    const price = pairPrice(PAIR_POOL);
    const closes = [price, ...Array<bigint>(46).fill((price * 112n) / 100n), price];
    bot.sessionExpiresAt = now + 144 * HOUR;
    expect(pairSignal(bot, closes, PAIR_POOL, now).action).toBe('hold');
    bot.sessionExpiresAt += 1;
    expect(pairSignal(bot, closes, PAIR_POOL, now).action).toBe('buy');
  });

  it('distinguishes missing history from a completed hour with no pullback', () => {
    const bot = pairBot(now);
    bot.strategy = pairStrategy('pair-v4');
    const flat = Array<bigint>(48).fill(pairPrice(PAIR_POOL));
    expect(pairSignal(bot, flat.slice(1), PAIR_POOL, now)).toEqual({ action: 'hold', reason: 'bots.events.warmup' });
    expect(pairSignal(bot, flat, PAIR_POOL, now)).toEqual({ action: 'hold', reason: 'bots.events.noSignal' });
  });

  it.each([
    ['pair-v3', '3.46'],
    ['pair-v4', '3.46'],
    ['pair-v5', '3.81'],
    ['pair-v6', '3.81'],
    ['pair-v7', '3.81'],
    ['pair-v8', '4.33'],
    ['pair-v9', '4.33'],
    ['pair-v10', '4.33'],
    ['pair-v11', '4.33'],
    ['pair-v12', '4.33'],
    ['pair-v13', '4.33'],
    ['pair-v14', '4.33'],
    ['pair-v15', '4.33'],
    ['pair-v16', '4.33'],
    ['pair-v17', '4.33'],
    ['pair-v18', '4.33'],
    ['pair-v19', '4.33'],
    ['pair-v20', '4.33'],
    ['pair-v21', '4.33'],
    ['pair-v22', '4.33'],
    ['pair-v23', '4.33'],
    ['pair-v24', '4.33'],
    ['pair-v25', '4.33'],
    ['pair-v26', '4.33'],
    ['pair-v27', '4.33'],
    ['pair-v28', '4.33'],
  ] as const)('requires separate consent for %s and rechecks the minimum receipt', (policy, amount) => {
    const at =
      policy === 'pair-v9' ||
      policy === 'pair-v10' ||
      policy === 'pair-v11' ||
      policy === 'pair-v12' ||
      policy === 'pair-v13' ||
      policy === 'pair-v14' ||
      policy === 'pair-v15' ||
      policy === 'pair-v16' ||
      policy === 'pair-v17' ||
      policy === 'pair-v18' ||
      policy === 'pair-v19' ||
      policy === 'pair-v20' ||
      policy === 'pair-v21' ||
      policy === 'pair-v22' ||
      policy === 'pair-v23' ||
      policy === 'pair-v24' ||
      policy === 'pair-v25' ||
      policy === 'pair-v26' ||
      policy === 'pair-v27' ||
      policy === 'pair-v28'
        ? early
        : now;
    const bot = pairBot(at);
    const consent = consentIdentity(bot);
    const candles = pairCandles(at, 0);
    for (const candle of [...candles.slice(0, 10), ...candles.slice(-11, -1)]) candle.close = '0.3125';
    const signal = () => evaluateStrategy(bot, candles, at, undefined, undefined, poolCodec(PAIR_POOL));
    expect(signal().proposal.action).toBe('hold');
    bot.strategy = pairStrategy('pair-v3');
    const oldActive = consentIdentity(bot);
    bot.strategy = pairStrategy('pair-v4');
    const pullback = consentIdentity(bot);
    bot.strategy = pairStrategy('pair-v5');
    const recovery = consentIdentity(bot);
    bot.strategy = pairStrategy('pair-v6');
    const retest = consentIdentity(bot);
    bot.strategy = pairStrategy('pair-v7');
    const patient = consentIdentity(bot);
    bot.strategy = pairStrategy('pair-v8');
    const checked = consentIdentity(bot);
    bot.strategy = pairStrategy(policy);
    if (policy !== 'pair-v3') expect(consentIdentity(bot)).not.toBe(oldActive);
    if (policy !== 'pair-v4') expect(consentIdentity(bot)).not.toBe(pullback);
    if (policy !== 'pair-v5') expect(consentIdentity(bot)).not.toBe(recovery);
    if (policy !== 'pair-v6') expect(consentIdentity(bot)).not.toBe(retest);
    if (policy !== 'pair-v7') expect(consentIdentity(bot)).not.toBe(patient);
    if (policy !== 'pair-v8') expect(consentIdentity(bot)).not.toBe(checked);
    expect(consentIdentity(bot)).not.toBe(consent);
    expect(isLiveSmart(bot)).toBe(true);
    const terms = {
      'pair-v3': ['activeBuys', 'activeSells'],
      'pair-v4': ['pullbackBuys', 'activeSells'],
      'pair-v5': ['recoveryBuys', 'recoverySells'],
      'pair-v6': ['retestBuys', 'retestSells'],
      'pair-v7': ['patientBuys', 'patientSells'],
      'pair-v8': ['checkedBuys', 'checkedSells'],
      'pair-v9': ['timedBuys', 'timedSells'],
      'pair-v10': ['flexBuys', 'flexSells'],
      'pair-v11': ['watchBuys', 'watchSells'],
      'pair-v12': ['dipBuys', 'watchSells'],
      'pair-v13': ['dipBuys', 'freshSells'],
      'pair-v14': ['dayBuys', 'freshSells'],
      'pair-v15': ['dayBuys', 'freshSells'],
      'pair-v16': ['dayBuys', 'freshSells'],
      'pair-v17': ['dayBuys', 'freshSells'],
      'pair-v18': ['dayBuys', 'freshSells'],
      'pair-v19': ['dayBuys', 'freshSells'],
      'pair-v20': ['dayBuys', 'freshSells'],
      'pair-v21': ['dayBuys', 'freshSells'],
      'pair-v22': ['dayBuys', 'freshSells'],
      'pair-v23': ['dayBuys', 'freshSells'],
      'pair-v24': ['dayBuys', 'freshSells'],
      'pair-v25': ['dayBuys', 'freshSells'],
      'pair-v26': ['dayBuys', 'freshSells'],
      'pair-v27': ['dayBuys', 'freshSells'],
      'pair-v28': ['dayBuys', 'freshSells'],
    };
    expect(quoteTermKeys(policy)).toEqual(terms[policy].map((key) => 'bots.smartPair.' + key));
    expect(smartRiskKey(policy)).toBe('bots.smartPair.risk');
    expect(quoteTargetWindow(bot.strategy.rules!, policy)).toBe(48);
    const { proposal, quoteReference } = signal();
    expect(proposal).toMatchObject({ action: 'buy', amount });
    const quote = pairQuote(bot, 'buy', proposal.amount, PAIR_POOL);
    const fill = buyFill(bot, units(amount), quote.minMaxCodec);
    expect(acceptsPairFill(bot, fill, quoteReference?.pair, clockOf(bot, at))).toBe(true);
    expect(acceptsPairFill(bot, { ...fill, outputCodec: units('10') }, quoteReference?.pair, clockOf(bot, at))).toBe(
      false
    );
    const reference = quoteReference!.pair!;
    const projected = pairRecovery(reference.pool, reference.average, codec(fill.outputCodec), pairCosts(bot)!);
    const feeLimit = (projected * 100n) / 103n - codec(fill.inputCodec);
    const acceptsFee = (fee: bigint) =>
      acceptsPairFill(bot, { ...fill, feeCodec: fee.toString() }, reference, clockOf(bot, at));
    expect(acceptsFee(feeLimit)).toBe(true);
    expect(acceptsFee(feeLimit + 1n)).toBe(false);
  });

  it.each(PAIR_ASSETS.map((asset) => [asset.symbol, asset] as const))(
    'admits a live and a practice bot for %s with the fixed terms',
    (_symbol, asset) => {
      const bot = pairBot(now, asset);
      expect(isLiveSmart(bot)).toBe(true);
      expect(usesGuardedMarks(bot)).toBe(true);
      expect(() => validatePolicy(bot)).not.toThrow();
      expect(() => validateStrategy(bot)).not.toThrow();
      const paper = { ...bot, mode: 'paper' as const, network: 'paper', account: 'paper' };
      delete paper.smartDenominator;
      expect(usesGuardedMarks(paper)).toBe(true);
      expect(() => validateStrategy(paper)).not.toThrow();
    }
  );

  it('supports DAI, KUSD, VAL and ETH and nothing that only looks like them', () => {
    expect(PAIR_ASSETS.map(({ symbol }) => symbol)).toEqual(['DAI', 'KUSD', 'VAL', 'ETH']);
    for (const asset of [
      XOR,
      PSWAP,
      { ...VAL, address: KUSD.address },
      { ...ETH, symbol: 'eth' },
      { ...KUSD, decimals: 6 },
    ]) {
      expect(isPairAsset(asset)).toBe(false);
      const bot = pairBot(now, { address: asset.address, symbol: asset.symbol, decimals: asset.decimals });
      expect(() => validateStrategy(bot)).toThrow('bots.errors');
    }
  });

  it('is its own policy: no older Smart rule applies to it', () => {
    expect(pairStrategy().quotePolicy).toBe('pair-v2');
    expect([isPairPolicy('pair-v2'), isLivePolicy('pair-v2'), recordsPurchase('pair-v2')]).toEqual([true, true, true]);
    expect(quoteTermKeys('pair-v2')).toEqual(quoteTermKeys('pair-v1'));
    expect([isPairPolicy('pair-v1'), isLivePolicy('pair-v1'), recordsPurchase('pair-v1')]).toEqual([true, true, true]);
    expect([isSmartPolicy('pair-v1'), isPairPolicy('smart-v22'), isPairPolicy(undefined)]).toEqual([
      false,
      false,
      false,
    ]);
    expect(isLivePolicy('smart-v22')).toBe(true);
    expect(isLivePolicy('super-smart-curve')).toBe(false);
    expect(quoteTermKeys('pair-v1')).toEqual(['bots.smartPair.buys', 'bots.smartPair.sells']);
    expect([smartRiskKey('pair-v1'), smartRiskKey('smart-v22')]).toEqual([
      'bots.smartPair.risk',
      'bots.smartLaunch.risk',
    ]);
    expect(quoteTargetWindow(pairStrategy().rules!, 'pair-v1')).toBe(48);
  });

  it.each([
    ['amount', (bot: BotDefinition) => (bot.strategy.amount = '7')],
    ['window', (bot: BotDefinition) => Object.assign(bot.strategy.rules!.entry.conditions[0], { window: 25 })],
    ['threshold', (bot: BotDefinition) => Object.assign(bot.strategy.rules!.entry.conditions[0], { threshold: '1' })],
    ['impact', (bot: BotDefinition) => (bot.policy.maxPriceImpactPercent = '15')],
    ['order cap', (bot: BotDefinition) => (bot.policy.maxTradeCodec[XOR.address] = units('8.1'))],
    ['fee reserve', (bot: BotDefinition) => (bot.policy.feeBudgetCodec = units('3'))],
    ['fee review', (bot: BotDefinition) => (bot.research!.feeObservation!.amountIn = '8')],
    ['position mode', (bot: BotDefinition) => delete bot.strategy.positionMode],
  ])('refuses a live bot with a changed %s and asks for a new consent', (_name, change) => {
    const bot = pairBot(now);
    const before = consentIdentity(bot);
    change(bot);
    expect(() => {
      validateStrategy(bot);
      validatePolicy(bot);
    }).toThrow('bots.errors');
    if (_name !== 'fee review') expect(consentIdentity(bot)).not.toEqual(before);
  });

  it('needs both reviewed network fees', () => {
    const bot = pairBot(now);
    expect(pairCosts(bot)).toEqual({ buyFee: 10n ** 17n, sellFee: 10n ** 17n, slippageBps: 50n });
    delete bot.research!.sellNetworkFeeXor;
    expect(pairCosts(bot)).toBeUndefined();
    expect(decide({ ...bot, mode: 'paper' }, 20).proposal).toMatchObject({ action: 'hold' });
  });
});

describe('pair decisions', () => {
  it('buys the size that the shared rule gives for this pool, and nothing without a real dip', () => {
    const bot = pairBot(now);
    const { proposal, quoteReference, state } = decide(bot, 20);
    const average = pairAverage(pairCandles(now, 20).map(({ close }) => codec(toCodec(close, 36))))!;
    const expected = decidePair(PAIR_POOL, average, null, codec(units('8')), pairCosts(bot)!);
    expect(expected?.side).toBe('buy');
    expect(proposal).toEqual({
      action: 'buy',
      amount: fromCodec((expected as { entry: { order: bigint } }).entry.order.toString(), 18),
      reason: 'bots.rules.entryMatch',
    });
    expect(quoteReference?.pair).toMatchObject({ pool: PAIR_POOL, average });
    expect(state.lastRuleObservationAt).toBe(Math.floor(now / HOUR) * HOUR);
    expect(decide(bot, 5).proposal).toEqual({ action: 'hold', amount: '0', reason: 'bots.events.noSignal' });
  });

  it('decides once per completed hour', () => {
    const bot = pairBot(now);
    bot.state = decide(bot, 20).state;
    expect(decide(bot, 20).proposal.action).toBe('hold');
    expect(decide(bot, 20, PAIR_POOL, now + HOUR).proposal.action).toBe('buy');
  });

  it('needs the dip at the last close and on the live pool', () => {
    const bot = pairBot(now);
    const recovered: PairPool = { xor: 132n * 10n ** 18n, token: 440n * 10n ** 18n };
    const candles = pairCandles(now, 20);
    const at = (pool: PairPool) => evaluateStrategy(bot, candles, now, undefined, undefined, poolCodec(pool)).proposal;
    expect(at(PAIR_POOL).action).toBe('buy');
    expect(at(recovered).action).toBe('hold');
    // A dip that appeared only after the close waits for the next close.
    expect(
      evaluateStrategy(bot, pairCandles(now, 0, recovered), now, undefined, undefined, poolCodec(PAIR_POOL)).proposal
        .action
    ).toBe('hold');
  });

  it('holds without a pool, and refuses missing or broken closes', () => {
    const bot = pairBot(now);
    const candles = pairCandles(now, 20);
    expect(evaluateStrategy(bot, candles, now).proposal).toMatchObject({
      action: 'hold',
      reason: 'bots.events.noData',
    });
    const pool = poolCodec(PAIR_POOL);
    const short = candles.slice(1);
    expect(() => evaluateStrategy(bot, short, now, undefined, undefined, pool)).toThrow('bots.errors.history');
    const paper = { ...bot, mode: 'paper' as const, network: 'paper', account: 'paper' };
    expect(evaluateStrategy(paper, short, now, undefined, undefined, pool).proposal.action).toBe('hold');
    const gap = candles.map((c, i) => (i ? c : { ...c, timestamp: c.timestamp - HOUR }));
    expect(() => evaluateStrategy(bot, gap, now, undefined, undefined, pool)).toThrow('bots.errors.history');
  });

  it.each([
    'pair-v6',
    'pair-v7',
    'pair-v8',
    'pair-v9',
    'pair-v10',
    'pair-v11',
    'pair-v12',
    'pair-v13',
    'pair-v14',
    'pair-v15',
    'pair-v16',
    'pair-v17',
    'pair-v18',
    'pair-v19',
    'pair-v20',
    'pair-v21',
    'pair-v22',
    'pair-v23',
    'pair-v24',
    'pair-v25',
    'pair-v26',
    'pair-v27',
    'pair-v28',
  ] as const)('applies the approved %s cutoff to both decisions and receipts', (policy) => {
    const at =
      policy === 'pair-v9' ||
      policy === 'pair-v10' ||
      policy === 'pair-v11' ||
      policy === 'pair-v12' ||
      policy === 'pair-v13' ||
      policy === 'pair-v14' ||
      policy === 'pair-v15' ||
      policy === 'pair-v16' ||
      policy === 'pair-v17' ||
      policy === 'pair-v18' ||
      policy === 'pair-v19' ||
      policy === 'pair-v20' ||
      policy === 'pair-v21' ||
      policy === 'pair-v22' ||
      policy === 'pair-v23' ||
      policy === 'pair-v24' ||
      policy === 'pair-v25' ||
      policy === 'pair-v26' ||
      policy === 'pair-v27' ||
      policy === 'pair-v28'
        ? early
        : now;
    const bot = pairBot(at);
    bot.strategy = pairStrategy(policy);
    bot.sessionExpiresAt = at + PAIR_LAST_ENTRY_MS + 1;
    // A sharp break from a flat range has its own five-day cutoff on new reviews.
    if (
      policy === 'pair-v22' ||
      policy === 'pair-v23' ||
      policy === 'pair-v24' ||
      policy === 'pair-v25' ||
      policy === 'pair-v26' ||
      policy === 'pair-v27' ||
      policy === 'pair-v28'
    )
      expect(decide(bot, 20, PAIR_POOL, at).proposal.action).toBe('hold');
    const discount =
      policy === 'pair-v22' ||
      policy === 'pair-v23' ||
      policy === 'pair-v24' ||
      policy === 'pair-v25' ||
      policy === 'pair-v26' ||
      policy === 'pair-v27' ||
      policy === 'pair-v28'
        ? 19
        : 20;
    const first = decide(bot, discount, PAIR_POOL, at);
    expect(first.proposal.action).toBe('buy');
    const { order } = first.quoteReference!.pair!;
    const fill = buyFill(bot, order.toString(), pairBuy(PAIR_POOL, order).toString());
    expect(acceptsPairFill(bot, fill, first.quoteReference?.pair, clockOf(bot, at))).toBe(true);
    bot.sessionExpiresAt -= 1;
    expect(decide(bot, discount, PAIR_POOL, at).proposal.action).toBe(policy === 'pair-v6' ? 'buy' : 'hold');
    expect(acceptsPairFill(bot, fill, first.quoteReference?.pair, clockOf(bot, at))).toBe(policy === 'pair-v6');
  });

  it('opens nothing in the last two days, and still sells then', () => {
    const bot = pairBot(now);
    bot.sessionExpiresAt = now + PAIR_LAST_ENTRY_MS;
    expect(decide(bot, 20).proposal.action).toBe('buy');
    bot.sessionExpiresAt -= 1;
    expect(decide(bot, 20).proposal.action).toBe('hold');
    const held = pairHolding(now - 3 * HOUR);
    held.sessionExpiresAt = now + HOUR;
    expect(decide(held, -1).proposal).toEqual({ action: 'sell', amount: '20', reason: 'bots.rules.exitMatch' });
  });

  it('sells the whole position only at the average and only when it pays for the round trip', () => {
    // 20 tokens at 0.25 are worth 5 XOR before impact, against 4 XOR paid.
    expect(decide(pairHolding(now - HOUR), -1).proposal.action).toBe('sell');
    expect(decide(pairHolding(now - HOUR), 1).proposal.action).toBe('hold');
    expect(decide(pairHolding(now - HOUR, '4.6'), -1).proposal.action).toBe('hold');
  });

  it('counts failed sales as a cost of the position', () => {
    const bot = pairHolding(now - HOUR, '4.4');
    expect(decide(bot, -1).proposal.action).toBe('sell');
    bot.portfolio.failedFeesCodec = bot.portfolio.openLotFailedFeesCodec = units('0.2');
    bot.portfolio.feesPaidCodec = units('0.3');
    bot.portfolio.holdings[XOR.address] = units('5.3');
    expect(validPairLedger(bot)).toBe(true);
    expect(decide(bot, -1).proposal.action).toBe('hold');
  });

  it('stops buying when the fee reserve cannot pay for the sale and one failed sale as well', () => {
    const bot = pairBot(now);
    bot.portfolio.trades = 2;
    bot.portfolio.guardPeakCodec = units('10');
    bot.portfolio.feesPaidCodec = units('1.7');
    expect(decide(bot, 20).proposal.action).toBe('buy');
    bot.portfolio.feesPaidCodec = units('1.700000000000000001');
    expect(decide(bot, 20)).toMatchObject({
      proposal: { action: 'hold', reason: 'bots.flow.budgetSkipped' },
      blockedAction: 'buy',
    });
  });

  it('sizes within the token allowance, or waits if even the smallest viable purchase is too large', () => {
    const bot = pairBot(now);
    bot.policy.maxTradeCodec[bot.assetOut.address] = units('10');
    expect(decide(bot, 20).proposal).toMatchObject({ action: 'buy', amount: '2.51' });
    expect(pairBuy(PAIR_POOL, codec(units('2.51')))).toBeLessThanOrEqual(codec(units('9.8')));
    expect(pairBuy(PAIR_POOL, codec(units('2.52')))).toBeGreaterThan(codec(units('9.8')));
    bot.policy.maxTradeCodec[bot.assetOut.address] = units('5');
    expect(decide(bot, 20)).toMatchObject({ proposal: { action: 'hold' }, blockedAction: 'buy' });
  });

  it('keeps the original single-size decision and 2% headroom for previously reviewed bots', () => {
    const bot = pairBot(now);
    const consent = consentIdentity(bot);
    expect(decide(bot, 18).proposal.action).toBe('buy');
    bot.strategy.quotePolicy = 'pair-v1';
    expect(consentIdentity(bot)).not.toBe(consent);
    expect(decide(bot, 18).proposal.action).toBe('hold');
    const { proposal } = decide(bot, 20);
    expect(proposal.amount).toBe('5.12');
    const planned = pairBuy(PAIR_POOL, codec(units(proposal.amount)));
    bot.policy.maxTradeCodec[bot.assetOut.address] = planned.toString();
    expect(decide(bot, 20)).toMatchObject({ proposal: { action: 'hold' }, blockedAction: 'buy' });
    bot.policy.maxTradeCodec[bot.assetOut.address] = ((planned * 100n) / 98n + 1n).toString();
    expect(decide(bot, 20).proposal.action).toBe('buy');
  });

  it('spends at most 8 XOR and never more than the ledger holds beside the fee reserve', () => {
    const bot = pairBot(now);
    const deep = { xor: PAIR_POOL.xor * 20n, token: PAIR_POOL.token * 20n };
    const cash = (value: string) => {
      Object.assign(bot.portfolio, { trades: 2, guardPeakCodec: units('15'), feesPaidCodec: units('0.2') });
      bot.portfolio.holdings[XOR.address] = units(value);
      bot.policy.maxTradeCodec[bot.assetOut.address] = units('1000');
      return decide(bot, 20, deep).proposal;
    };
    expect(cash('15')).toMatchObject({ action: 'buy', amount: '8' });
    expect(cash('4.5')).toMatchObject({ action: 'buy', amount: '2.7' });
    expect(cash('2.7')).toMatchObject({ action: 'hold' });
  });
});

describe('pair quotes', () => {
  /** The decision for a 20% dip, with the bot already past that observation. */
  const decided = () => {
    const bot = pairBot(now);
    const { proposal, quoteReference, state } = decide(bot, 20);
    bot.state = state;
    const input = toCodec(proposal.amount, 18);
    const tokens = pairBuy(PAIR_POOL, codec(input));
    return { bot, reference: quoteReference!, input, tokens };
  };

  it('accepts a purchase of the decided size and refuses every other one', () => {
    const { bot, reference, input, tokens } = decided();
    const accept = (fill = {}, clock = clockOf(bot), given: typeof reference | undefined = reference) =>
      acceptsPaperQuote(
        bot,
        { ...buyFill(bot, input, ((tokens * 995n) / 1000n).toString()), ...fill },
        given,
        undefined,
        clock
      );
    expect(accept()).toBe(true);
    expect(accept({ inputCodec: (codec(input) + 1n).toString() })).toBe(false);
    expect(accept({ outputCodec: ((tokens * 8n) / 10n).toString() })).toBe(false);
    Object.assign(bot.portfolio, { trades: 2, guardPeakCodec: units('10'), feesPaidCodec: units('1.7') });
    expect(accept()).toBe(true);
    expect(accept({ feeCodec: units('0.100000000000000001') })).toBe(false);
    expect(accept({ priceImpactPercent: '14.1' })).toBe(false);
    expect(accept({ priceImpactPercent: undefined })).toBe(false);
    expect(accept({}, { at: now, expiresAt: now + PAIR_LAST_ENTRY_MS - 1 })).toBe(false);
    expect(acceptsPairFill(bot, buyFill(bot, input, tokens.toString()), undefined, clockOf(bot))).toBe(false);
  });

  it('checks each limit of a purchase again at the quote, without relying on the decision', () => {
    const { bot, reference, input, tokens } = decided();
    const accept = (change: (copy: BotDefinition) => unknown = () => undefined, fill = {}, at = now) => {
      const copy: BotDefinition = JSON.parse(JSON.stringify(bot));
      change(copy);
      const sent = { ...buyFill(copy, input, ((tokens * 995n) / 1000n).toString()), ...fill };
      return acceptsPairFill(copy, sent, reference.pair, { at, expiresAt: bot.sessionExpiresAt });
    };
    expect(accept()).toBe(true);
    expect(accept(undefined, { priceImpactPercent: '14' })).toBe(true);
    expect(accept(undefined, { priceImpactPercent: '14.000001' })).toBe(false);
    expect(accept(undefined, {}, bot.sessionExpiresAt - PAIR_LAST_ENTRY_MS)).toBe(true);
    expect(accept(undefined, {}, bot.sessionExpiresAt - PAIR_LAST_ENTRY_MS + 1)).toBe(false);
    expect(accept((copy) => (copy.portfolio.holdings[XOR.address] = units('5')))).toBe(false);
    expect(accept((copy) => (copy.policy.maxTradeCodec[copy.assetOut.address] = tokens.toString()))).toBe(false);
    // A bot that already holds the token may not buy a second time, even with enough XOR and fees left.
    const held = pairHolding(now - HOUR, '1');
    expect(codec(held.portfolio.holdings[XOR.address])).toBeGreaterThan(codec(input) + codec(units('2')));
    expect(accept((copy) => (copy.portfolio = held.portfolio))).toBe(false);
  });

  it('needs the network fee of a sale in the reserve', () => {
    const bot = pairHolding(now - HOUR);
    const accept = () => acceptsPairFill(bot, sellFill(bot, units('4.5')), undefined, clockOf(bot));
    bot.portfolio.feesPaidCodec = units('1.9');
    expect(accept()).toBe(true);
    bot.portfolio.feesPaidCodec = units('1.900000000000000001');
    expect(accept()).toBe(false);
  });

  it('accepts a sale only for the whole position at a paying minimum', () => {
    const bot = pairHolding(now - HOUR);
    bot.state.lastRuleObservationAt = Math.floor(now / HOUR) * HOUR;
    const accept = (fill = {}) =>
      acceptsPaperQuote(bot, { ...sellFill(bot, units('4.323')), ...fill }, undefined, undefined, clockOf(bot));
    // (4 + 0.1) · 1.03 + 0.1 = 4.323
    expect(accept()).toBe(true);
    expect(accept({ outputCodec: units('4.322999999999999999') })).toBe(false);
    expect(accept({ inputCodec: units('19') })).toBe(false);
  });

  it('books a practice round trip and refuses a second purchase or a part of the position', () => {
    const { bot, input, tokens } = decided();
    Object.assign(bot, { mode: 'paper', network: 'paper', account: 'paper' });
    delete bot.smartDenominator;
    bot.portfolio = applyPaperFill(bot, buyFill(bot, input, tokens.toString()));
    expect(bot.portfolio).toMatchObject({ trades: 1, openLotPrincipalCodec: input, openLotFeeCodec: units('0.1') });
    expect(validPairLedger(bot)).toBe(true);
    expect(() => applyPaperFill(bot, buyFill(bot, input, tokens.toString()))).toThrow('bots.errors.policy');
    // The books are also checked after a fill: a failed fee only exists for a live bot.
    const broken: BotDefinition = JSON.parse(JSON.stringify(bot));
    broken.portfolio.failedFeesCodec = units('0.1');
    expect(validPairLedger(broken)).toBe(false);
    const sale = sellFill(bot, units('9'));
    expect(() => applyPaperFill(bot, { ...sale, inputCodec: (tokens - 1n).toString() })).toThrow('bots.errors.policy');
    bot.portfolio = applyPaperFill(bot, sale);
    expect(bot.portfolio.trades).toBe(2);
    expect(bot.portfolio.openLotPrincipalCodec).toBeUndefined();
    expect(bot.portfolio.openLotFeeCodec).toBeUndefined();
    expect(codec(bot.portfolio.guardPeakCodec!)).toBeGreaterThan(codec(units('10')));
    expect(validPairLedger(bot)).toBe(true);
  });
});

describe('pair ledger', () => {
  it('accepts a held position with failed orders on either side of the purchase', () => {
    const bot = pairHolding(now);
    Object.assign(bot.portfolio, {
      failedFeesCodec: units('0.3'),
      openLotFailedFeesCodec: units('0.1'),
      feesPaidCodec: units('0.4'),
    });
    bot.portfolio.holdings[XOR.address] = units('5.6');
    expect(validPairLedger(bot)).toBe(true);
    expect(() => validateStrategy(bot)).not.toThrow();
  });

  it.each<[string, Partial<BotDefinition['portfolio']>]>([
    ['a missing price', { openLotPrincipalCodec: undefined }],
    ['a missing fee', { openLotFeeCodec: undefined }],
    ['a missing block time', { openLotBlockTime: undefined }],
    ['a block time after the booking', { openLotBlockTime: now + 60_000 }],
    ['an even trade count', { trades: 2 }],
    ['a price that does not explain the balance', { openLotPrincipalCodec: units('3.9') }],
    ['a price above the approved size', { openLotPrincipalCodec: units('8.01') }],
    ['fees that were never paid', { feesPaidCodec: units('0.05') }],
    ['failed sale fees without failed fees', { openLotFailedFeesCodec: units('0.1') }],
    ['a field of the staged policies', { partialSaleInputCodec: units('1') }],
  ])('refuses %s', (_name, change) => {
    const bot = pairHolding(now);
    Object.assign(bot.portfolio, change);
    for (const [key, value] of Object.entries(change))
      if (value === undefined) delete bot.portfolio[key as keyof typeof bot.portfolio];
    expect(validPairLedger(bot)).toBe(false);
    expect(() => validateStrategy(bot)).toThrow('bots.errors.strategy');
  });

  it('refuses leftovers of a position after everything was sold, and an unexplained first balance', () => {
    const bot = pairBot(now);
    expect(validPairLedger(bot)).toBe(true);
    for (const change of [
      { openLotFeeCodec: units('0.1') },
      { openLotBlockTime: now },
      { feesPaidCodec: units('0.1') },
      { holdings: { ...bot.portfolio.holdings, [XOR.address]: units('9') } },
    ])
      expect(validPairLedger({ ...bot, portfolio: { ...bot.portfolio, ...change } })).toBe(false);
  });
});

describe('pair market snapshot', () => {
  const asked = vi.fn();
  const snapshot = (bot: BotDefinition, pool: PairPool, change: (quote: ReturnType<typeof pairQuote>) => void) => {
    const quote = pairQuote(bot, 'buy', '8', pool);
    change(quote);
    const status = {
      node: {
        connected: true,
        endpoint: 'wss://node.example',
        blockNumber: 100,
        genesisHash: bot.network,
        runtimeSpecVersion: 1,
      },
      wallet: { connected: true, address: bot.account, source: 'internal' },
    } as AgentStatus;
    asked.mockClear();
    asked.mockResolvedValue(quote);
    const agent = { status: () => status, quoteSwap: asked } as unknown as PolkaswapAgentApi;
    return fetchBotMarketSnapshot(agent, bot);
  };

  it.each([
    ['XOR/DAI depth', PAIR_POOL],
    ['a shallow pool', { xor: 28n * 10n ** 18n, token: 113n * 10n ** 18n + 7n }],
    ['a token worth thousands of XOR', { xor: 130n * 10n ** 18n, token: 11n * 10n ** 15n + 3n }],
  ])('recovers the reserves of %s from one verified quote', async (_name, pool) => {
    vi.useFakeTimers({ now });
    const candle = await snapshot(pairBot(now), pool, () => undefined);
    const near = (a: bigint, b: bigint) => (a > b ? a - b : b - a) * 1_000_000n <= b;
    expect(near(codec(candle.pool!.xorCodec), pool.xor)).toBe(true);
    expect(near(codec(candle.pool!.tokenCodec), pool.token)).toBe(true);
    expect(near(codec(toCodec(candle.close, 36)), pairPrice(pool))).toBe(true);
  });

  it('gives no reserves for another route, another size or an older policy', async () => {
    vi.useFakeTimers({ now });
    const bot = pairBot(now, PAIR_ASSETS[1]);
    expect((await snapshot(bot, PAIR_POOL, () => undefined)).pool).toBeDefined();
    const stray = (quote: ReturnType<typeof pairQuote>) =>
      Object.assign((quote.distribution as object[][])[0][0], { market: 'MulticollateralBondingCurvePool' });
    expect((await snapshot(bot, PAIR_POOL, stray).catch(() => ({ pool: undefined }))).pool).toBeUndefined();
    bot.policy.maxTradeCodec[XOR.address] = units('9');
    expect((await snapshot(bot, PAIR_POOL, () => undefined)).pool).toBeUndefined();
    const older = pairBot(now);
    older.strategy = { ...older.strategy, quotePolicy: 'smart-v22' };
    expect((await snapshot(older, PAIR_POOL, () => undefined)).pool).toBeUndefined();
    const unlisted = pairBot(now, { address: PSWAP.address, symbol: PSWAP.symbol, decimals: PSWAP.decimals });
    expect((await snapshot(unlisted, PAIR_POOL, () => undefined)).pool).toBeUndefined();
  });

  it('asks the XOR pool itself, so that a better split elsewhere cannot hide its reserves', async () => {
    vi.useFakeTimers({ now });
    const bot = pairBot(now);
    await snapshot(bot, PAIR_POOL, () => undefined);
    expect(asked).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ amount: '8', dexId: 0, liquiditySource: 'XYKPool' })
    );
    bot.strategy = { ...bot.strategy, quotePolicy: 'smart-v22' };
    await snapshot(bot, PAIR_POOL, () => undefined);
    expect(asked.mock.calls[0][0]).not.toHaveProperty('dexId');
    expect(asked.mock.calls[0][0]).not.toHaveProperty('liquiditySource');
  });

  it('passes the real quote of a decided purchase and sale through the shared quote checks', () => {
    vi.useFakeTimers({ now });
    const bot = pairBot(now);
    const { proposal } = decide(bot, 20);
    const buy = pairQuote(bot, 'buy', proposal.amount);
    expect(() => assertQuote(bot, proposal, buy)).not.toThrow();
    expect(passesPaperQuotePolicy(bot, proposal, buy)).toBe(true);
    const held = pairHolding(now - HOUR);
    const sale = decide(held, -1).proposal;
    expect(() => assertQuote(held, sale, pairQuote(held, 'sell', sale.amount))).not.toThrow();
  });
});
