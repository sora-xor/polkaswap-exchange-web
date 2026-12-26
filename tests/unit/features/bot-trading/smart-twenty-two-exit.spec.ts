// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { DAI, XOR } from '@/lib/substrate/sdk/assets/consts';
import { toCodec } from '@/features/bot-trading/amounts';
import { acceptsPaperQuote } from '@/features/bot-trading/engine';
import { replayQuantCandidate } from '@/features/bot-trading/quant-loop';
import { defaultStudioState, studioCandidate, STUDIO_SMART_RECIPE } from '@/features/bot-trading/quant-studio';
import { repeatExitMinimum } from '@/features/bot-trading/quote-target';
import { comparisonPanels } from '../../../../scripts/bots/super-smart-compare';
import snapshot from '../../../fixtures/bot-trading/xorDaiSmartTen20261216.json';
import { smartExecutionBot } from './smart-execution-fixtures';

vi.unmock('@/lib/substrate/sdk/assets/consts');

type Review = 'smart-v21' | 'smart-v22';
const units = (value: string) => toCodec(value, 18);
const hour = 3600000;
const now = Date.UTC(2026, 11, 15, 14, 10);

/** Quote the entire lot against a stored review, with a real sale fee and a paid purchase fee. */
function accepts(policy: Review, impact: string, output: string, opening = false) {
  const bot = smartExecutionBot(now);
  bot.strategy.quotePolicy = policy;
  bot.portfolio = {
    ...bot.portfolio,
    trades: opening ? 1 : 3,
    guardPeakCodec: units(opening ? '10' : '10.5'),
    openLotPrincipalCodec: units('1.1'),
    openLotFeeCodec: units('0.1'),
    openLotBlockTime: now,
    feesPaidCodec: units(opening ? '0.1' : '0.3'),
    holdings: { [XOR.address]: units(opening ? '8.8' : '9.3'), [DAI.address]: units('1.6') },
  };
  bot.state.lastTradeAt = now;
  bot.state.lastRuleObservationAt = Math.floor(now / hour) * hour + 2 * hour;
  return acceptsPaperQuote(
    bot,
    {
      inputAsset: DAI.address,
      inputCodec: bot.portfolio.holdings[DAI.address],
      outputAsset: XOR.address,
      outputCodec: units(output),
      feeAsset: XOR.address,
      feeCodec: units('0.1'),
      priceImpactPercent: impact,
    },
    undefined,
    undefined,
    { at: now + 2 * hour, expiresAt: bot.sessionExpiresAt }
  );
}

describe('Smart v22 impact-sensitive repeat sales', () => {
  it('keeps both fee debits, earlier grants and the lower timed settlement target', () => {
    const cap = (impact: bigint, timed = 200n) => repeatExitMinimum(timed, 101n, 9n, 10n, impact, 'smart-v22');
    expect(cap(399n)).toBe(200n);
    expect(cap(400n)).toBe(141n);
    expect(cap(450n)).toBe(123n);
    expect(cap(499n)).toBe(121n);
    expect(cap(500n)).toBe(120n);
    expect(cap(501n)).toBe(200n);
    expect(cap(450n, 119n)).toBe(119n);
    expect(repeatExitMinimum(200n, 101n, 9n, 10n, 450n, 'smart-v21')).toBe(131n);
  });

  it('rounds up only once, including the final ten basis points below the impact limit', () => {
    for (let remaining = 1n; remaining <= 10n; remaining++) {
      const order = 5000001n;
      const gross = repeatExitMinimum(2n * order, order, 7n, 4n, 500n - remaining, 'smart-v22');
      expect(gross - order - 11n).toBe(remaining ** 3n + 1n);
    }
  });

  it('uses the rounded quote only for a repeat and enforces the full 5% ceiling independently', () => {
    expect(accepts('smart-v22', '4.5', '1.3275')).toBe(true);
    expect(accepts('smart-v22', '4.5', '1.327499999999999999')).toBe(false);
    expect(accepts('smart-v22', '4.490000000000000001', '1.3275')).toBe(true);
    expect(accepts('smart-v22', '4.49', '1.3275')).toBe(false);
    expect(accepts('smart-v21', '4.5', '1.3275')).toBe(false);
    expect(accepts('smart-v22', '4.5', '1.3275', true)).toBe(false);
    expect(accepts('smart-v22', '5', '1.3')).toBe(true);
    expect(accepts('smart-v22', '5', '1.299999999999999999')).toBe(false);
    expect(accepts('smart-v22', '5.000000000000000001', '2')).toBe(false);
  });

  it('exits profitably on a thin reserve quote before the remaining position would be blocked', () => {
    const { older } = comparisonPanels('smart-ten-forward');
    const start = older.timestamps.indexOf(Date.UTC(2026, 5, 9, 1));
    const candidate = studioCandidate(defaultStudioState(STUDIO_SMART_RECIPE));
    const replay = (quotePolicy: Review) =>
      replayQuantCandidate(
        older,
        { ...candidate, quotePolicy },
        start,
        start + 336,
        { ...snapshot.fees, slippagePercent: '0.5' },
        undefined,
        { impactLimit: 5n, exitDepthPercent: 43n, production: { grantHours: 336, quoteMinute: 0 } }
      );
    const previous = replay('smart-v21');
    const next = replay('smart-v22');
    expect(previous.trades).toBe(3);
    expect(previous.drawdownPercent).toBe('12.81');
    expect(next.fills.at(-1)).toMatchObject({
      side: 'sell',
      impactPercent: '4.84',
      roundTripNetXor: '0.004951224874968828',
    });
    expect(next.drawdownPercent).toBe('2.90');
  });
});
