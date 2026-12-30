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
  smartPartialMinimum,
  superSmartOrder,
  validOpeningIncrease,
  validProceedsOrder,
} from '@/features/bot-trading/quote-target';
import { smartIntrahour } from '../../../../scripts/bots/smart-intrahour';
import earlier from '../../../fixtures/bot-trading/xorDaiSmartTiming20261216.json';
import { comparisonPanels } from '../../../../scripts/bots/super-smart-compare';
import latestHour from '../../../fixtures/bot-trading/xorDaiSmartSix20261216.json';

vi.unmock('@/lib/substrate/sdk/assets/consts');
const { latest } = comparisonPanels('smart-six');
const candidate = { ...studioCandidate(defaultStudioState(STUDIO_SMART_RECIPE)), quotePolicy: 'smart-v7' as const };
const fees = { ...latestHour.fees, slippagePercent: '0.5' };
const X = 10n ** 18n;
const maximum = 3n * X;
const base = 2n * X;
const order = (21n * X) / 10n;
const hour = 3600000;
const fee = BigInt(fees.networkFeeCodec);
type Policy = 'smart-v6' | 'smart-v7';

/** Use only the 168 closes available at the signal and the contemporary reserve. */
function opening(i: number, policy: Policy) {
  const net = (maximum * 994n) / 1000n;
  return {
    ...quoteReference(latest.closeUnits.slice(i - 167, i + 1), candidate.rules, policy, true),
    budget: {
      cash: 10n * X,
      peak: 10n * X,
      costBps: 221n,
      limitBps: 400n,
      impactBps: impactBps(net, latest.xorReserves[i] + net),
    },
  };
}

/** Compare exactly the same subsequent reserves, cost assumptions and exit shock. */
function replay(quotePolicy: Policy, days: number, exitDepthPercent = 100n) {
  const n = latest.timestamps.length;
  return replayQuantCandidate(latest, { ...candidate, quotePolicy }, n - days * 24, n, fees, undefined, {
    impactLimit: 4n,
    exitDepthPercent,
    conservativeMarks: true,
  });
}

describe('Smart recovery orders', () => {
  it('retains the v7 terms and size for saved reviews', () => {
    expect(candidate.quotePolicy).toBe('smart-v7');
    for (const term of ['bots.studio.smartSevenTarget', 'bots.studio.smartSevenOpeningTarget']) {
      expect(quoteTermKeys(candidate.quotePolicy)).toContain(term);
      expect(quoteTermKeys('smart-v6')).not.toContain(term);
    }
    for (const [p, size] of [
      ['smart-v6', (22n * X) / 10n],
      ['smart-v7', order],
    ] as const) {
      expect(validOpeningIncrease(size, maximum, fee * 2n, p)).toBe(true);
      expect(validOpeningIncrease(size + 1n, maximum, fee * 2n, p)).toBe(false);
      expect(validOpeningIncrease(size, maximum, fee * 2n, p === 'smart-v6' ? 'smart-v7' : 'smart-v6')).toBe(false);
    }
  });
  it('uses a smaller opening and needs agreement between hourly and run-weighted prices', () => {
    const s = opening(898, 'smart-v7');
    const size = (signal: ReturnType<typeof opening>) => superSmartOrder(maximum, signal, undefined, fee * 2n);
    const bid = () =>
      smartEntryQuote(s, 109 * hour, 18, order, fee, fee, undefined, { numerator: 5n, denominator: 1000n }, maximum)
        .minimum;
    expect(size(opening(898, 'smart-v6'))).toBe((24n * X) / 10n);
    expect(size(s)).toBe(order);
    const minimum = bid();
    expect(minimum).toBe(8449115996899252530n);
    s.smart!.support!.events!.quartile = (s.momentum!.recovery!.quartile * 102n) / 100n;
    expect(bid()).toBeGreaterThan(minimum);
    expect(size(s)).not.toBe(order);
    expect(size(opening(638, 'smart-v6'))).toBe((22n * X) / 10n);
    expect(size(opening(638, 'smart-v7'))).toBe(base);
  });
  it('replaces both legacy repeat screens only for a supported, lightly funded base purchase', () => {
    const i = 920;
    const gain = 6650726432897524n;
    const reference = (policy: Policy) => ({
      ...quoteReference(latest.closeUnits.slice(i - 167, i + 1), candidate.rules, policy, false),
      budget: { ...opening(i, policy).budget, cash: 10n * X + gain, peak: 10n * X + gain },
    });
    const r = reference('smart-v7');
    const paid = 8113013923397442614n;
    const bid = (signal: ReturnType<typeof reference>, left = 87 * hour, earned = gain) =>
      smartEntryQuote(signal, left, 18, base, fee, fee, earned, { numerator: 5n, denominator: 1000n }, maximum);
    const q = bid(r);
    expect(q.minimum).toBe(8089009002070931553n);
    expect(q.recovery).toBe(q.minimum);
    expect(q.minimum).toBeLessThan(paid);
    expect(acceptsRecoveryBid(r, 87 * hour, 18, base, fee, fee, paid, gain, maximum)).toBe(true);
    expect(bid(reference('smart-v6')).minimum).toBeGreaterThan(paid);
    for (const invalid of [
      { ...r, bufferPercent: 25n },
      { ...r, regime: { ...r.regime!, trendBps: -500n } },
      { ...r, regime: { ...r.regime!, tailBps: 1201n } },
      { ...r, regime: { ...r.regime!, delayBps: 301n } },
      { ...r, budget: { ...r.budget, impactBps: 301n } },
      { ...r, budget: { ...r.budget, costBps: 251n } },
    ])
      expect(bid(invalid).minimum).toBeGreaterThan(paid);
    for (const time of [72 * hour, 96 * hour + 1]) expect(bid(r, time).minimum).toBeGreaterThan(paid);
    expect(bid(r, 87 * hour, 0n).minimum).toBeGreaterThan(paid);
    expect(bid(r, 87 * hour, base / 10n).minimum).toBeGreaterThan(paid);
  });

  it('only grants the short opening target within both time boundaries and covers both fees', () => {
    const minimum = (age: number, start = 109 * hour, p: Policy = 'smart-v7') =>
      minimumExitOutput(order, fee, fee + 1n, p, start - age, age, true, 0n, false, maximum);
    const target = order + 2n * fee + 1n + order / 400n;
    expect(minimum(hour, 96 * hour + 1)).toBe(target);
    expect(minimum(6 * hour, 120 * hour)).toBe(target);
    expect(minimum(hour - 1)).toBeGreaterThan(target);
    expect(minimum(6 * hour + 1)).toBeGreaterThan(target);
    expect(minimum(hour, 96 * hour)).toBeGreaterThan(target);
    expect(minimum(hour, 120 * hour + 1)).toBeGreaterThan(target);
    expect(minimum(hour, 109 * hour, 'smart-v6')).toBeGreaterThan(target);
  });
  it('caps an early partial loss at the lower of one fee and one eighth of allocated principal', () => {
    const saleFee = X / 10n;
    const whole = order + 2n * saleFee + order / 400n;
    const partial = (input: bigint, age: number) =>
      smartPartialMinimum(whole, order, maximum, saleFee, saleFee, input, 20n, age);
    expect(partial(8n, hour)).toBe(880000000000000000n);
    expect(partial(5n, 6 * hour)).toBe(584375000000000000n);
    for (const age of [hour - 1, 6 * hour + 1, NaN]) expect(partial(5n, age)).toBe((whole - saleFee) / 4n + saleFee);
    expect(() => partial(20n, hour)).toThrow();
    expect(() => partial(0n, hour)).toThrow();
  });
  it('uses the exact amount earned after budgeting both fees on a late repeat', () => {
    const gain = 1991110007993431688n;
    const size = gain - 2n * fee;
    expect(validProceedsOrder(size, base, gain, 2n * fee, 'smart-v7')).toBe(true);
    expect(validProceedsOrder(size - 1n, base, gain, 2n * fee, 'smart-v7')).toBe(false);
    expect(validProceedsOrder(size + 1n, base, gain, 2n * fee, 'smart-v7')).toBe(false);
    expect(validProceedsOrder(size, base, gain, 2n * fee, 'smart-v6')).toBe(false);
    const t = replay('smart-v7', 14);
    expect(t.fills.at(-2)?.input).toBe('1.791068782814017036');
    expect([t.trades, t.equity.at(-1)?.value, t.drawdownPercent]).toEqual([14, '12.054006510577551031', '3.56']);
  });
  it('settles three profitable weekly purchases and accounts for the increased ordinary drawdown', () => {
    const t = replay('smart-v7', 7);
    expect([t.trades, t.equity.at(-1)?.value, t.drawdownPercent]).toEqual([6, '10.103567131265038786', '3.20']);
    expect(t.fills.filter((f) => f.side === 'buy').map((f) => f.smartBid)).toEqual([
      'recovery-range',
      'recovery-range',
      'recovery-range',
    ]);
    expect(t.fills.filter((f) => f.side === 'sell').map((f) => f.roundTripNetXor)).toEqual([
      '0.006650726432897524',
      '0.012264018651617531',
      '0.084652386180523731',
    ]);
  });
  it.each([
    [1n, 4, '10.092915580328552966'],
    [2n, 2, '10.008263194148029237'],
    [3n, 2, '10.006262781896235091'],
    [10n, 2, '9.720324285732883943'],
  ] as const)(
    'skips the fragile opening when fees rise by %s percent, including a losing week',
    (rise, trades, balance) => {
      const n = latest.timestamps.length;
      const networkFeeXor = fromCodec(((fee * (100n + rise) + 99n) / 100n).toString(), 18);
      const t = replayQuantCandidate(
        latest,
        candidate,
        n - 168,
        n,
        { ...fees, networkFeeXor, sellNetworkFeeXor: networkFeeXor },
        undefined,
        { impactLimit: 4n, conservativeMarks: true }
      );
      expect(t.fills[0].input).toBe('2');
      expect(t.trades).toBe(trades);
      expect(t.equity.at(-1)?.value).toBe(balance);
    }
  );

  it('records a partial exit as open inventory even when the drawdown improves', () => {
    const t = replay('smart-v7', 7, 15n);
    expect([t.trades, t.drawdownPercent, t.xorBalance]).toEqual([2, '14.69', '8.59791946249137704']);
    expect(t.fills.at(-1)?.roundTripNetXor).toBeUndefined();
    expect(replay('smart-v6', 7, 15n).drawdownPercent).toBe('21.01');
    expect(replay('smart-v7', 7, 25n).drawdownPercent).toBe('10.18');
  });
});

/** Stress the fee quote independently of pool prices and slippage, one tenth of a percent per step. */
describe('Smart sensitivity to a different network fee at review', () => {
  // All delays use the same closes and fee grid. Each policy still replays its own ledger.
  const prefix = prefixSums(latest);
  const control = { ...candidate, quotePolicy: 'smart-v6' as const };
  const feeLevels: (typeof fees)[] = [];
  for (let rate = 900n; rate <= 1100n; rate++) {
    const networkFeeXor = fromCodec(((fee * rate + 999n) / 1000n).toString(), 18);
    feeLevels.push({ ...fees, networkFeeXor, sellNetworkFeeXor: networkFeeXor });
  }

  it.each([
    [15, 44, 69, 42],
    [30, 44, 0, 0],
    [45, 0, 0, 0],
    [60, 54, 101, 42],
    [120, 0, 101, 42],
  ] as const)(
    'compares 201 fee levels at a %i-minute delay',
    (minutes, betterWeeks, betterFortnights, worseFortnights) => {
      const intrahour =
        minutes === 60 || minutes === 120 ? undefined : smartIntrahour(minutes, earlier.quarter, latestHour.quarter);
      const n = latest.timestamps.length;
      const scenario = {
        impactLimit: 4n,
        conservativeMarks: true,
        intrahour,
        lagHours: minutes === 120 ? 2 : 1,
      } as const;
      for (const days of [7, 14]) {
        const from = n - days * 24;
        const cash = (strategy: typeof control | typeof candidate, costs: typeof fees) => {
          const t = replayQuantCandidate(latest, strategy, from, n, costs, prefix, scenario);
          return BigInt(toCodec(t.xorBalance ?? t.equity.at(-1)!.value, 18));
        };
        let higher = 0,
          lower = 0,
          losses = 0,
          addedLosses = 0;
        for (const costs of feeLevels) {
          const previous = cash(control, costs);
          const current = cash(candidate, costs);
          if (current > previous) higher++;
          if (current < previous) lower++;
          if (current < 10n * X) {
            losses++;
            if (previous >= 10n * X) addedLosses++;
          }
        }
        expect([higher, lower, losses, addedLosses]).toEqual(
          days === 7 ? [betterWeeks, 0, 91, 0] : [betterFortnights, worseFortnights, 0, 0]
        );
      }
    },
    30000
  );
});
