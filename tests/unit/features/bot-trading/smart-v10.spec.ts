// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { fromCodec, toCodec } from '@/features/bot-trading/amounts';
import { impactBps } from '@/features/bot-trading/guarded-order';
import { replayQuantCandidate } from '@/features/bot-trading/quant-loop';
import { defaultStudioState, STUDIO_SMART_RECIPE, studioCandidate } from '@/features/bot-trading/quant-studio';
import {
  acceptsRecoveryBid,
  smartPartialMinimum,
  minimumExitOutput,
  quoteReference,
  quoteTermKeys,
  superSmartOrder,
  validBudgetOpening,
  isSmallRepeat,
  stagedSaleMinimum,
  superSmartExpandedOrder,
  usesCreditRules,
} from '@/features/bot-trading/quote-target';
import { comparisonPanels } from '../../../../scripts/bots/super-smart-compare';
import { smartIntrahour } from '../../../../scripts/bots/smart-intrahour';
import earliest from '../../../fixtures/bot-trading/xorDaiSmartTiming20261216.json';
import previous from '../../../fixtures/bot-trading/xorDaiSmartSix20261216.json';
import fourth from '../../../fixtures/bot-trading/xorDaiSmartEight20261216.json';
import snapshot from '../../../fixtures/bot-trading/xorDaiSmartNine20261216.json';
import forward from '../../../fixtures/bot-trading/xorDaiSmartTen20261216.json';

vi.unmock('@/lib/substrate/sdk/assets/consts');
const { latest, older } = comparisonPanels('smart-nine-forward');
const next = comparisonPanels('smart-ten-forward').latest;
const candidate = { ...studioCandidate(defaultStudioState(STUDIO_SMART_RECIPE)), quotePolicy: 'smart-v10' as const };
const X = 10n ** 18n,
  maximum = 3n * X,
  base = 2n * X,
  hour = 3_600_000;
const fee = BigInt(snapshot.fees.networkFeeCodec);
const reduced = (15n * base) / 16n,
  extra = base / 80n;

/** Build the information available at the signal close without its later fill. */
function reference(market: typeof latest, i: number, gain?: bigint, policy: 'smart-v9' | 'smart-v10' = 'smart-v10') {
  const net = (maximum * 994n) / 1000n,
    cash = 10n * X + (gain ?? 0n);
  return {
    ...quoteReference(market.closeUnits.slice(i - 167, i + 1), candidate.rules, policy, gain === undefined),
    budget: { cash, peak: cash, limitBps: 400n, costBps: 221n, impactBps: impactBps(net, market.xorReserves[i] + net) },
  };
}
describe('Smart liquidity and settled gains', () => {
  it('binds the additional terms and exact opening to new approvals', () => {
    expect(['smart-v8', 'smart-v9', 'smart-v10'].map(usesCreditRules)).toEqual([false, true, true]);
    expect(quoteTermKeys('smart-v10')).toContain('bots.studio.smartTenLiquidity');
    expect(quoteTermKeys('smart-v9')).not.toContain('bots.studio.smartTenLiquidity');
    expect(validBudgetOpening(reduced, base, fee * 2n, 'smart-v9')).toBe(false);
    expect([-1n, 0n, 1n].map((delta) => validBudgetOpening(reduced + delta, base, fee * 2n, 'smart-v10'))).toEqual([
      false,
      true,
      false,
    ]);
  });
  it('keeps the first split loss limit binding even when the whole sale is near expiry', () => {
    const order = (77n * base) / 80n,
      network = X / 10n;
    const split = (policy: 'smart-v9' | 'smart-v10', left: number) => {
      const gross = minimumExitOutput(
        order,
        network,
        network,
        policy,
        left * hour,
        30 * hour,
        true,
        0n,
        false,
        maximum
      );
      return smartPartialMinimum(gross, order, maximum, network, network, 2n, 3n, 30 * hour, policy);
    };
    expect(split('smart-v9', 2)).toBe(1129166666666666667n);
    expect(split('smart-v10', 2)).toBe((135n * X) / 100n);
    expect(split('smart-v10', 8)).toBe((135n * X) / 100n);
  });
  it('reverts to the smaller order when a falling market and thin reserves coincide', () => {
    const r = reference(older, 2635);
    expect(superSmartOrder(maximum, r, undefined, fee * 2n)).toBe((8n * base) / 9n);
    r.budget.impactBps = 300n;
    expect(superSmartOrder(maximum, r, undefined, fee * 2n)).toBe(reduced);
  });
  it('requires time and all three recovery estimates when the daily level no longer pays both fees', () => {
    const r = reference(latest, 636),
      output = 8421472423285823998n;
    const accepts = (left: number) =>
      acceptsRecoveryBid(r, left * hour, 18, reduced, fee, fee, output, undefined, maximum);
    expect(accepts(66)).toBe(true);
    expect(accepts(36)).toBe(false);
    const support = r.smart!.support!;
    r.smart = { ...r.smart!, support: { ...support, events: { ...support.events!, quartile: support.close } } };
    expect(accepts(66)).toBe(false);
    r.smart = { ...r.smart!, support: { ...support, sustained: { ...support.sustained, second: support.close } } };
    expect(accepts(66)).toBe(false);
  });
  it('only relaxes the final remainder after realized proceeds and never raises an earlier settlement target', () => {
    expect(stagedSaleMinimum(120n, 10n, 10n, 10n, 0n, 100n)).toBe(120n);
    expect(stagedSaleMinimum(120n, 6n, 3n, 10n, 45n, 100n)).toBe(39n);
    expect(stagedSaleMinimum(120n, 6n, 6n, 10n, 45n)).toBe(75n);
    expect(stagedSaleMinimum(120n, 6n, 6n, 10n, 45n, 100n)).toBe(55n);
    expect(stagedSaleMinimum(90n, 6n, 6n, 10n, 45n, 100n)).toBe(45n);
    expect(() => stagedSaleMinimum(120n, 6n, 6n, 10n, 45n, 0n)).toThrow('bots.errors.amount');
  });
  it('reserves sale capacity at the same price when liquidity deteriorates', () => {
    const r = reference(latest, 672);
    expect(superSmartOrder(maximum, reference(latest, 672, undefined, 'smart-v9'), undefined, 2n * fee)).toBe(
      (23n * base) / 20n
    );
    expect(superSmartOrder(maximum, r, undefined, 2n * fee)).toBe(reduced);
    r.budget.impactBps = 100n;
    expect(superSmartOrder(maximum, r, undefined, 2n * fee)).toBe((23n * base) / 20n);
  });
  it('retains a full base only for corroborated calm signals', () => {
    const r = reference(older, 3859);
    expect(superSmartOrder(maximum, r, undefined, 2n * fee)).toBe(base);
    expect(superSmartOrder(maximum, { ...r, regime: { ...r.regime!, delayBps: 151n } }, undefined, 2n * fee)).toBe(
      (8n * base) / 9n
    );
  });
  it('requires a banked increment and independent price support before increasing a repeat', () => {
    const gain = 31336782112134855n,
      r = reference(latest, 971, gain),
      order = base + extra;
    expect(isSmallRepeat('smart-v9', order, base, gain)).toBe(false);
    expect([-1n, 0n, 1n].map((d) => isSmallRepeat('smart-v10', order + d, base, gain))).toEqual([false, true, false]);
    expect([extra - 1n, extra, base / 20n].map((g) => isSmallRepeat('smart-v10', order, base, g))).toEqual([
      false,
      true,
      false,
    ]);
    expect(superSmartOrder(maximum, r, gain, fee * 2n)).toBe(order);
    const support = r.smart!.support!;
    r.smart = { ...r.smart!, support: { ...support, events: { ...support.events!, falling: true } } };
    expect(superSmartOrder(maximum, r, gain, fee * 2n)).toBe(base);
    expect(minimumExitOutput(order, fee, fee, 'smart-v10', 2 * hour, 48 * hour, false, extra, false, maximum)).toBe(
      order + 2n * fee - base / 4n
    );
    expect(minimumExitOutput(order, fee, fee, 'smart-v10', 16 * hour, 19 * hour, false, extra, false, maximum)).toBe(
      order + 2n * fee + (order + 39n) / 40n
    );
  });
  it('releases more of a funded gain only within the liquid impact band', () => {
    const gain = (2n * base) / 5n;
    expect(superSmartExpandedOrder(maximum, gain, 'smart-v10', fee * 2n, 300n)).toBe((26n * X) / 10n);
    expect(superSmartExpandedOrder(maximum, gain, 'smart-v10', fee * 2n, 301n)).toBe((248n * X) / 100n);
    expect(superSmartExpandedOrder(maximum, gain, 'smart-v9', fee * 2n, 300n)).toBe((248n * X) / 100n);
    const target = maximum + 2n * fee + maximum / 100n;
    expect(
      minimumExitOutput(maximum, fee, fee, 'smart-v10', 106 * hour, hour, false, maximum / 2n, false, maximum)
    ).toBe(target);
    expect(
      minimumExitOutput(maximum, fee, fee, 'smart-v10', 106 * hour, hour, false, maximum / 2n - 1n, false, maximum)
    ).toBeGreaterThan(target);
  });
  it('accounts for every swap and the unsold balance separately on both adjacent endpoints', () => {
    for (const [market, sample, thin] of [
      [latest, snapshot, '10.06755198499928788'],
      [next, forward, '10.061093321351720194'],
    ] as const) {
      const n = market.timestamps.length;
      const run = (days: number, exitDepthPercent = 100n) =>
        replayQuantCandidate(
          market,
          candidate,
          n - days * 24,
          n,
          { ...sample.fees, slippagePercent: '0.5' },
          undefined,
          { impactLimit: 4n, lagHours: 1, conservativeMarks: true, exitDepthPercent }
        );
      const week = run(7),
        fortnight = run(14),
        stressed = run(14, 14n);
      expect([week.trades, week.drawdownPercent, week.equity.at(-1)!.value]).toEqual([
        6,
        '3.42',
        '10.118472313817596792',
      ]);
      expect(week.fills.at(-2)!.input).toBe('2.025');
      expect([fortnight.trades, fortnight.drawdownPercent, fortnight.equity.at(-1)!.value]).toEqual([
        14,
        '3.58',
        '11.917041053472438589',
      ]);
      expect([stressed.trades, stressed.drawdownPercent, stressed.equity.at(-1)!.value, stressed.xorBalance]).toEqual([
        4,
        '19.76',
        thin,
        undefined,
      ]);
      expect(run(14, 10n).xorBalance).toBeDefined();
    }
  });
  it.each([
    [15, 45],
    [30, 45],
    [45, 82],
    [60, 0],
    [120, 0],
  ] as const)(
    'charges both network fees and counts idle weeks across 201 fee levels at %i minutes',
    (minutes, expectedIdle) => {
      const intrahour =
        minutes === 60 || minutes === 120
          ? undefined
          : smartIntrahour(
              minutes,
              earliest.quarter,
              previous.quarter,
              fourth.quarter,
              snapshot.quarter,
              forward.quarter
            );
      for (const [market, sample] of [
        [latest, snapshot],
        [next, forward],
      ] as const) {
        const n = market.timestamps.length;
        let idle = 0;
        for (let rate = 900n; rate <= 1100n; rate++) {
          const networkFeeXor = fromCodec(((BigInt(sample.fees.networkFeeCodec) * rate + 999n) / 1000n).toString(), 18);
          const t = replayQuantCandidate(
            market,
            candidate,
            n - 168,
            n,
            { ...sample.fees, slippagePercent: '0.5', networkFeeXor, sellNetworkFeeXor: networkFeeXor },
            undefined,
            { impactLimit: 4n, lagHours: minutes === 120 ? 2 : 1, intrahour, conservativeMarks: true }
          );
          if (!t.trades) idle++;
          expect(BigInt(toCodec(t.xorBalance ?? t.equity.at(-1)!.value, 18))).toBeGreaterThanOrEqual(10n * X);
        }
        expect(idle).toBe(expectedIdle);
      }
    },
    120_000
  );
});
