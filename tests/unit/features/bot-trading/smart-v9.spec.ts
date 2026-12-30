// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { fromCodec, toCodec } from '@/features/bot-trading/amounts';
import { impactBps } from '@/features/bot-trading/guarded-order';
import { prefixSums, replayQuantCandidate } from '@/features/bot-trading/quant-loop';
import { defaultStudioState, STUDIO_SMART_RECIPE, studioCandidate } from '@/features/bot-trading/quant-studio';
import {
  acceptsRecoveryBid,
  minimumExitOutput,
  quoteReference,
  quoteTermKeys,
  smartEntryQuote,
  superSmartOrder,
  usesDipRules,
  validBudgetOpening,
  validOpeningIncrease,
} from '@/features/bot-trading/quote-target';
import { comparisonPanels } from '../../../../scripts/bots/super-smart-compare';
import { smartIntrahour } from '../../../../scripts/bots/smart-intrahour';
import earliest from '../../../fixtures/bot-trading/xorDaiSmartTiming20261216.json';
import previous from '../../../fixtures/bot-trading/xorDaiSmartSix20261216.json';
import snapshot from '../../../fixtures/bot-trading/xorDaiSmartEight20261216.json';
import forward from '../../../fixtures/bot-trading/xorDaiSmartNine20261216.json';

vi.unmock('@/lib/substrate/sdk/assets/consts');
const { latest } = comparisonPanels('smart-eight');
const next = comparisonPanels('smart-nine-forward').latest;
const candidate = { ...studioCandidate(defaultStudioState(STUDIO_SMART_RECIPE)), quotePolicy: 'smart-v9' as const };
const X = 10n ** 18n,
  maximum = 3n * X,
  base = 2n * X,
  hour = 3_600_000;
const fee = BigInt(snapshot.fees.networkFeeCodec);
const ordinary = 1777777777777777777n,
  recovery = 2333333333333333333n;

/** Freeze the reference and quote budget at a completed signal close. */
function reference(i: number, gain?: bigint) {
  const net = (maximum * 994n) / 1000n,
    cash = 10n * X + (gain ?? 0n);
  return {
    ...quoteReference(latest.closeUnits.slice(i - 167, i + 1), candidate.rules, 'smart-v9', gain === undefined),
    budget: {
      cash,
      peak: cash,
      limitBps: 400n,
      costBps: 221n,
      impactBps: impactBps(net, latest.xorReserves[i] + net),
    },
  };
}

describe('Smart sizing under limited liquidity', () => {
  it('versions the reviewed size ladder without changing earlier approvals', () => {
    expect(usesDipRules('smart-v7')).toBe(false);
    for (const key of ['bots.studio.smartNineTarget', 'bots.studio.smartNineOpeningTarget']) {
      expect(quoteTermKeys('smart-v9')).toContain(key);
      expect(quoteTermKeys('smart-v8')).not.toContain(key);
    }
    expect(validBudgetOpening(ordinary, base, fee * 2n, 'smart-v9')).toBe(true);
    expect(validBudgetOpening(ordinary + 1n, base, fee * 2n, 'smart-v9')).toBe(false);
    expect(validBudgetOpening(ordinary, base, fee * 2n, 'smart-v8')).toBe(false);
    expect(validOpeningIncrease(recovery, maximum, fee * 2n, 'smart-v9')).toBe(true);
    expect(validOpeningIncrease(recovery + 1n, maximum, fee * 2n, 'smart-v9')).toBe(false);
    expect(validOpeningIncrease(recovery, maximum, fee * 2n, 'smart-v8')).toBe(false);
  });

  it('requires sustained, independent price support for a larger opening', () => {
    const size = (r: ReturnType<typeof reference>) => superSmartOrder(maximum, r, undefined, 2n * fee);
    expect(size(reference(779))).toBe(ordinary);
    expect(size(reference(918))).toBe(1925000000000000000n);
    expect(size(reference(673))).toBe((23n * X) / 10n);
    const flat = reference(673);
    flat.smart!.support!.sustained.halfDay = flat.smart!.support!.close - 1n;
    expect(size(flat)).toBe(ordinary);
    const early = reference(896);
    expect(size(early)).toBe(recovery);
    early.smart!.support!.events!.quartile = early.smart!.support!.close;
    expect(size(early)).toBe(ordinary);
    const quote = smartEntryQuote(
      reference(897),
      109 * hour,
      18,
      recovery,
      fee,
      fee,
      undefined,
      { numerator: 5n, denominator: 1000n },
      maximum
    );
    expect(quote.minimum).toBe(9337474948876686068n);
  });

  it.each([
    [260n, false, ordinary],
    [295n, true, (23n * X) / 10n],
  ] as const)(
    'keeps the smaller size when a larger recovery fails the depth stress at %s bps',
    (impactBps, mild, expected) => {
      const prices = Array.from(
        { length: 168 },
        (_, i) =>
          (BigInt(
            i < 118 ? 121 + (i % 2) : i < 130 ? 121 : mild ? (i < 144 ? 104 : i < 155 ? 108 : 100) : i < 155 ? 110 : 100
          ) *
            X *
            X) /
          100n
      );
      const r = {
        ...quoteReference(prices, candidate.rules, 'smart-v9', true),
        budget: { cash: 10n * X, peak: 10n * X, impactBps, limitBps: 400n, costBps: 221n },
      };
      expect(superSmartOrder(maximum, r, undefined, 2n * fee)).toBe(expected);
    }
  );

  it('requires full cost coverage at the sustained price after a delay spike', () => {
    const r = reference(779);
    r.regime!.delayBps = 1500n;
    r.regime!.tailBps = 1200n;
    const support = r.smart!.support!;
    const day = (support.close * 99n) / 100n;
    support.sustained.day = day;
    const threshold = ((ordinary + 2n * fee) * X * X + day - 1n) / day;
    const accepts = (output: bigint) =>
      acceptsRecoveryBid(r, 166 * hour, 18, ordinary, fee, fee, output, undefined, maximum);
    expect(accepts(threshold)).toBe(true);
    expect(accepts(threshold - 1n)).toBe(false);
  });

  it('keeps the proceeds-only fallback unless the enlarged repeat has independent coverage', () => {
    const gain = 1991100000000000000n;
    const r = reference(972, gain);
    expect(superSmartOrder(maximum, r, gain, fee * 2n)).toBe(maximum);
    const quote = 12954731965982194759n;
    expect(acceptsRecoveryBid(r, 34 * hour, 18, maximum, fee, fee, quote, gain, maximum)).toBe(true);
    r.smart!.support!.events!.quartile = r.smart!.support!.close;
    expect(superSmartOrder(maximum, r, gain, fee * 2n)).toBe(gain - 2n * fee);
    expect(acceptsRecoveryBid(r, 34 * hour, 18, maximum, fee, fee, quote, gain, maximum)).toBe(false);
  });

  it('credits only realized gains and still covers fees to the last unit', () => {
    const exit = (gain: bigint, age = 24, left = 60) =>
      minimumExitOutput(base, fee, fee, 'smart-v9', left * hour, age * hour, false, gain, false, maximum);
    const cost = base + 2n * fee;
    expect(exit(base / 200n)).toBe(cost);
    expect(exit(base / 200n - 1n)).toBe(cost + 1n);
    expect(exit(base / 100n)).toBe(cost);
    expect(exit(base / 100n, 23, 13)).toBe(cost + base / 40n);
    expect(exit(base / 100n, 17, 13)).toBeGreaterThan(cost + base / 40n);
    expect(exit(base / 100n, 23, 12)).toBe(cost);
  });

  it.each([1, 2] as const)('replays both endpoints with a %i-hour delay and fresh fee observations', (lagHours) => {
    for (const [market, sample] of [
      [latest, snapshot],
      [next, forward],
    ] as const) {
      const end = market.timestamps.length;
      const run = (days: number, exitDepthPercent = 100n) =>
        replayQuantCandidate(
          market,
          candidate,
          end - days * 24,
          end,
          { ...sample.fees, slippagePercent: '0.5' },
          undefined,
          { impactLimit: 4n, lagHours, exitDepthPercent, conservativeMarks: true }
        );
      const week = run(7),
        fortnight = run(14);
      expect([week.trades, week.drawdownPercent, week.equity.at(-1)!.value]).toEqual([
        6,
        '3.42',
        '10.115989168292658586',
      ]);
      expect([fortnight.trades, fortnight.drawdownPercent, fortnight.equity.at(-1)!.value]).toEqual([
        14,
        '3.56',
        '12.15550950782574432',
      ]);
      if (lagHours === 1) {
        expect(run(14, 15n).drawdownPercent).toBe('16.93');
        const severe = run(14, 14n);
        expect([severe.drawdownPercent, severe.xorBalance]).toEqual(['24.01', '8.393398001193220663']);
      }
    }
  });

  it.each([
    [15, 6],
    [30, 4],
    [45, 2],
  ] as const)('still takes fee-covered opportunities at a %i-minute delay', (minutes, swaps) => {
    const intrahour = smartIntrahour(minutes, earliest.quarter, previous.quarter, snapshot.quarter, forward.quarter);
    for (const market of [latest, next]) {
      const n = market.timestamps.length;
      const t = replayQuantCandidate(
        market,
        candidate,
        n - 168,
        n,
        { ...forward.fees, slippagePercent: '0.5' },
        undefined,
        { impactLimit: 4n, intrahour, conservativeMarks: true }
      );
      expect(t.trades).toBe(swaps);
      expect(t.xorBalance).toBeUndefined();
      expect(BigInt(toCodec(t.equity.at(-1)!.value, 18))).toBeGreaterThan(10n * X);
      expect(t.fills.filter((v) => v.roundTripNetXor?.startsWith('-'))).toHaveLength(0);
    }
  });

  // Keep the two close histories and their independently observed fees paired across all delays.
  const endpoints = [
    { market: latest, sample: snapshot },
    { market: next, sample: forward },
  ].map(({ market, sample }) => {
    const fees = { ...sample.fees, slippagePercent: '0.5' };
    const observed = BigInt(fees.networkFeeCodec);
    const feeLevels: (typeof fees)[] = [];
    for (let rate = 900n; rate <= 1100n; rate++) {
      const networkFeeXor = fromCodec(((observed * rate + 999n) / 1000n).toString(), 18);
      feeLevels.push({ ...fees, networkFeeXor, sellNetworkFeeXor: networkFeeXor });
    }
    return { market, prefix: prefixSums(market), feeLevels };
  });

  it.each([
    [15, 45],
    [30, 45],
    [45, 82],
    [60, 33],
    [120, 33],
  ] as const)(
    'charges both network fees and counts idle weeks across 201 fee levels at %i minutes',
    (minutes, expectedIdle) => {
      const intrahour =
        minutes === 60 || minutes === 120
          ? undefined
          : smartIntrahour(minutes, earliest.quarter, previous.quarter, snapshot.quarter, forward.quarter);
      const scenario = {
        impactLimit: 4n,
        conservativeMarks: true,
        intrahour,
        lagHours: minutes === 120 ? 2 : 1,
      } as const;
      for (const { market, prefix, feeLevels } of endpoints) {
        const n = market.timestamps.length;
        let idle = 0;
        for (const costs of feeLevels) {
          const t = replayQuantCandidate(market, candidate, n - 168, n, costs, prefix, scenario);
          if (!t.trades) idle++;
          expect(BigInt(toCodec(t.xorBalance ?? t.equity.at(-1)!.value, 18))).toBeGreaterThanOrEqual(10n * X);
        }
        expect(idle).toBe(expectedIdle);
      }
    },
    30000
  );
});
