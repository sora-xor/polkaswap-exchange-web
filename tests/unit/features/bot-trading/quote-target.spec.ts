// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  acceptsRecoveryBid,
  adaptiveRepeats,
  bidImpactLimit,
  hasVariableOpening,
  isAdaptivePolicy,
  isDynamicPolicy,
  isMomentumPolicy,
  isQuietPolicy,
  isReboundPolicy,
  isRecoveryPolicy,
  isReservePolicy,
  isSessionPolicy,
  minimumEntryOutput,
  minimumExitOutput,
  openingLimit,
  quotePhase,
  quoteTargetWindow,
  quoteReference,
  requiresLowImpact,
  quoteTerms,
  quoteTermsKey,
  smartEntryQuote,
  superSmartExitTrend,
  superSmartBase,
  superSmartMaximum,
  superSmartOrder,
  superSmartExpandedOrder,
  xorTargetReached,
  type QuotePolicy,
} from '@/features/bot-trading/quote-target';
import type { StrategyRules } from '@/features/bot-trading/strategy-rules';

const XOR = 10n ** 18n;
const PRICE = 10n ** 36n;

describe('minimum outputs for XOR paper quotes', () => {
  it('uses a required below-average condition as the anchor', () => {
    const rule: StrategyRules = {
      version: 1,
      entry: { operator: 'all', conditions: [{ kind: 'deviation', window: 48, direction: 'below', threshold: '-10' }] },
      exit: null,
    };
    expect(quoteTargetWindow(rule)).toBe(48);
    expect(() => quoteTargetWindow({ ...rule, entry: { ...rule.entry, operator: 'any' } })).toThrow(
      'bots.errors.strategy'
    );
    expect(() =>
      quoteTargetWindow({
        ...rule,
        entry: { operator: 'all', conditions: [{ kind: 'trend', window: 24, direction: 'below' }] },
      })
    ).toThrow('bots.errors.strategy');
  });
  const range: StrategyRules = {
    version: 1,
    entry: { operator: 'all', conditions: [{ kind: 'deviation', window: 96, direction: 'below', threshold: '50' }] },
    exit: null,
  };

  describe('Smart', () => {
    const hour = 3_600_000;
    const rules: StrategyRules = {
      ...range,
      entry: { operator: 'all', conditions: [{ kind: 'deviation', window: 168, direction: 'below', threshold: '50' }] },
    };
    const flat = Array<bigint>(168).fill(100n * PRICE);

    it('keeps all shared sale and loss terms visible with the switching rule', () => {
      const t = (key: string) => key;
      expect(quoteTerms(t, 'smart')).toBe('bots.studio.smartTarget bots.studio.recoveryTarget');
      expect(quoteTerms(t, 'quiet-range')).toBe('bots.studio.reboundTarget');
      expect(quotePhase('smart', 12 * hour)).toBe('exit-only');
      expect(minimumExitOutput(100n, 4n, 5n, 'smart', 6 * hour)).toBe(84n);
    });

    it('discloses the pullback terms only for current Smart with the shared exposure limits', () => {
      expect(quoteTerms((key) => key, 'super-smart-orbit')).toBe(
        'bots.studio.orbitTarget bots.studio.orbitRisk bots.studio.superSmartTarget bots.studio.smartTarget bots.studio.orbitRecoveryTarget'
      );
      expect(quoteTerms((key) => key, 'super-smart-curve')).toContain('bots.studio.dynamicRecoveryTarget');
    });

    it('discloses the Super Smart screen together with all shared settlement risks', () => {
      expect(quoteTerms((key) => key, 'super-smart')).toBe(
        'bots.studio.superSmartTarget bots.studio.smartTarget bots.studio.recoveryTarget'
      );
      expect(quotePhase('super-smart', 12 * hour)).toBe('exit-only');
      expect(minimumExitOutput(100n, 4n, 5n, 'super-smart', 6 * hour)).toBe(84n);
    });

    it('rounds Dynamic permissions down, reconstructs a canonical base and never borrows to expand', () => {
      expect(superSmartMaximum(5n)).toBe(7n);
      expect(superSmartBase(7n)).toBe(5n);
      for (const invalid of [0n, -1n, 2n, 1n << 128n]) expect(() => superSmartBase(invalid)).toThrow();
      expect(() => superSmartMaximum((1n << 127n) | (1n << 126n))).toThrow();
      expect(superSmartExpandedOrder(300n, 61n)).toBe(200n);
      expect(superSmartExpandedOrder(300n, 62n)).toBe(246n);
      expect(superSmartExpandedOrder(300n, 134n)).toBe(300n);
      expect(superSmartExpandedOrder(300n, -12n)).toBe(200n);
      expect(bidImpactLimit('super-smart-flex', 200n, 20n)).toBe(85);
      expect(quoteTerms((key) => key, 'super-smart-flex')).toBe(
        'bots.studio.dynamicTarget bots.studio.superSmartTarget bots.studio.smartTarget bots.studio.dynamicRecoveryTarget'
      );
    });

    it('requires a sustained 20% premium and rejects a crash or an extreme historical high', () => {
      const prices = [...flat].fill(120n * PRICE, 151, 153);
      const policy = 'super-smart-flex';
      const opening = quoteReference(prices, rules, policy, true);
      expect(superSmartOrder(300n, opening)).toBe(200n);
      expect(() => superSmartOrder(300n, opening, 80n)).toThrow();
      const repeat = quoteReference(prices, rules, policy, false);
      expect(superSmartOrder(300n, repeat, 80n)).toBe(260n);
      expect(superSmartOrder(300n, { ...repeat, bufferPercent: 25n }, 100n)).toBe(200n);
      expect(superSmartOrder(300n, { ...repeat, bufferPercent: 25n }, 99n)).toBe(274n);
      for (const path of [
        [...prices].fill(120n * PRICE - 1n, 151, 152),
        [...prices].fill(200n * PRICE, 0, 1),
        [...prices].fill(150n * PRICE, 119, 120),
      ])
        expect(superSmartOrder(300n, quoteReference(path, rules, policy, false), 80n)).toBe(200n);
    });

    it('uses actual principal on the 12 to 24 hour Dynamic exit and preserves lower sale thresholds', () => {
      const target = (age: number, left = 144, maximum = 300n) =>
        minimumExitOutput(260n, 7n, 4n, 'super-smart-flex', left * hour, age, false, 80n, false, maximum);
      expect(target(12 * hour - 1)).toBe(303n);
      expect(target(12 * hour)).toBe(277n);
      expect(target(24 * hour)).toBe(277n);
      expect(target(24 * hour + 1)).toBe(303n);
      expect(target(12 * hour, 144, 390n)).toBe(303n);
      expect(target(12 * hour, 12)).toBe(271n);
      expect(target(12 * hour, 6)).toBe(206n);
    });

    describe('Dynamic risk and time remaining', () => {
      const policy = 'super-smart-pulse';

      it('changes the reviewed repeat schedule only between half and three fifths of base profit', () => {
        expect(hasVariableOpening(policy)).toBe(true);
        expect(hasVariableOpening('super-smart-edge')).toBe(true);
        expect(hasVariableOpening('super-smart-shield')).toBe(false);
        expect(hasVariableOpening('unknown')).toBe(false);
        expect(quoteTermsKey(policy)).toBe('bots.studio.edgeTarget');
        const order = (gain: bigint, fees = 2400n) => superSmartExpandedOrder(30000n, gain, policy, fees);
        expect(order(10000n)).toBe(26000n);
        expect(order(10001n)).toBe(26001n);
        expect(order(11000n)).toBe(27000n);
        expect(order(11209n)).toBe(27120n);
        expect(order(12000n)).toBe(27200n);
        expect(order(11000n, 2401n)).toBe(28250n);
        expect(order(50000n)).toBe(30000n);
        expect(superSmartExpandedOrder(30000n, 11000n, 'super-smart-edge', 2400n)).toBe(26600n);
        expect(superSmartOrder(30000n, quoteReference(flat, rules, policy, false), 11000n, 2400n)).toBe(27000n);
        // A single higher close cannot justify releasing the additional gain.
        const spike = [...flat.slice(1), 101n * PRICE];
        expect(superSmartOrder(30000n, quoteReference(spike, rules, policy, false), 11000n, 2400n)).toBe(20000n);
      });

      it('waits only on active opening markets and keeps repeat trend evidence separate', () => {
        const trend = (peak: bigint, last: bigint) =>
          superSmartExitTrend([...flat.slice(-23), peak * PRICE, last * PRICE], true);
        expect(superSmartExitTrend(flat, true)).toBe(false);
        expect(trend(101n, 100n)).toBe(true);
        expect(trend(110n, 100n)).toBe(true);
        expect(trend(111n, 100n)).toBe(false);
        expect(trend(120n, 109n)).toBe(false);
        expect(trend(120n, 110n)).toBe(true);
        expect(trend(151n, 150n)).toBe(false);
        expect(superSmartExitTrend([...flat.slice(-24), 101n * PRICE])).toBe(false);
        expect(superSmartExitTrend(flat.slice(-24), true)).toBe(false);
      });

      it('retains the final two settlement hours, including a one-unit fee boundary', () => {
        const ask = (age: number, left: number, fee = 1200n, confirmed = true) =>
          minimumExitOutput(20000n, 1200n, fee, policy, left, age, true, 0n, confirmed, 30000n);
        expect(ask(96 * hour, 6 * hour)).toBe(22400n);
        expect(ask(96 * hour - 1, 6 * hour)).toBe(17400n);
        expect(ask(96 * hour, 2 * hour + 1)).toBe(22400n);
        expect(ask(96 * hour, 2 * hour)).toBe(17400n);
        expect(ask(96 * hour, 3 * hour, 1201n)).toBe(17401n);
        expect(ask(96 * hour, 3 * hour, 1200n, false)).toBe(17400n);
        expect(
          minimumExitOutput(20000n, 1200n, 1200n, 'super-smart-edge', 3 * hour, 96 * hour, true, 0n, true, 30000n)
        ).toBe(17400n);
      });

      it('takes 3% on a supported base repeat inside its four-day window without raising earlier break-even exits', () => {
        const ask = (left: number, gain = 7000n, age = 24 * hour, rising = true) =>
          minimumExitOutput(20000n, 1000n, 1000n, policy, left, age, false, gain, rising, 30000n);
        expect(ask(72 * hour)).toBe(22600n);
        expect(ask(72 * hour + 1)).toBe(24400n);
        expect(ask(72 * hour, 6999n)).toBe(24400n);
        expect(ask(72 * hour, 10000n)).toBe(24400n);
        expect(ask(72 * hour, 7000n, 24 * hour - 1)).toBe(24400n);
        expect(ask(72 * hour, 7000n, 24 * hour, false)).toBe(24400n);
        expect(ask(36 * hour)).toBe(22000n);
      });
    });

    describe('Dynamic paper openings and repeat risk', () => {
      const policy = 'super-smart-edge';
      const supported = [...Array.from({ length: 144 }, (_, i) => (i % 2 ? 120n : 125n) * PRICE), ...flat.slice(-24)];

      it('reserves opening capital only for a quiet discount supported by distinct observations', () => {
        const proposal = (prices: bigint[], fee = 2400n) =>
          superSmartOrder(30000n, quoteReference(prices, rules, policy, true), undefined, fee);
        expect(proposal(supported)).toBe(23000n);
        expect(proposal(supported, 2401n)).toBe(20000n);
        expect(proposal([...supported].fill(120n * PRICE, 0, 144))).toBe(20000n);
        expect(proposal([...supported].fill(200n * PRICE, 0, 1))).toBe(20000n);
        expect(proposal([...supported].fill(120n * PRICE, 153, 155))).toBe(20000n);
        expect(openingLimit(30001n, 0n)).toBe(23001n);
        expect(openingLimit(3n * XOR + 1n, 0n)).toBe(2n * XOR + 1n);
        expect(() => openingLimit(30000n, -1n)).toThrow('bots.errors.quote');
        expect(requiresLowImpact(policy, 30000n, 23000n, true)).toBe(true);
        expect(requiresLowImpact(policy, 30000n, 23000n, false)).toBe(false);
        expect(requiresLowImpact(policy, 30000n, 20000n, true)).toBe(false);
        expect(requiresLowImpact('super-smart-shield', 30000n, 23000n, true)).toBe(false);
      });

      it('retains two fifths of realized gains and respects the reserve and both size caps', () => {
        const order = (gain: bigint, fees = 2400n) => superSmartExpandedOrder(30000n, gain, policy, fees);
        expect(order(5882n)).toBe(20000n);
        expect(order(5883n)).toBe(23529n);
        expect(order(10001n)).toBe(26000n);
        expect(order(10001n, 2401n)).toBe(27500n);
        expect(order(16015n)).toBe(29000n);
        expect(order(16016n)).toBe(29001n);
        expect(order(50000n)).toBe(30000n);
      });

      it('leaves six hours for settlement when the bank falls one unit short', () => {
        const ref = quoteReference(flat, rules, policy, false);
        const admitted = (left: number, gain: bigint) =>
          acceptsRecoveryBid(ref, left, 18, 20000n, 1000n, 1000n, 252n, gain);
        expect(admitted(126 * hour + 1, 4999n)).toBe(true);
        expect(admitted(126 * hour, 4999n)).toBe(false);
        expect(admitted(126 * hour, 5000n)).toBe(true);
        expect(admitted(120 * hour, 5000n)).toBe(false);
      });

      it('requires two-day support in the last 26 hours and rejects a stale peak on a volatile repeat', () => {
        const ref = { ...quoteReference(flat, rules, policy, false), bufferPercent: 10n };
        const quote = (left: number) =>
          smartEntryQuote(ref, left, 18, 20000n, 1000n, 1000n, 5000n, undefined, 30000n).minimum;
        expect(quote(26 * hour)).toBe(250n);
        expect(quote(26 * hour + 1)).toBeLessThan(250n);
        const volatile = {
          ...quoteReference([...flat].fill(200n * PRICE, 0, 1), rules, policy, false),
          bufferPercent: 25n,
        };
        const admitted = (left: number) => acceptsRecoveryBid(volatile, left, 18, 20000n, 1000n, 1000n, 300n, 6000n);
        expect(admitted(26 * hour + 1)).toBe(true);
        expect(admitted(26 * hour)).toBe(false);
      });
    });

    describe('guarded Dynamic paper sessions', () => {
      const policy = 'super-smart-shield';

      it('keeps reviewed versions separate and caps the increase from settled gains at each boundary', () => {
        expect(isAdaptivePolicy(policy)).toBe(true);
        expect(isAdaptivePolicy('super-smart-adaptive')).toBe(true);
        expect(isAdaptivePolicy('super-smart-flex')).toBe(false);
        expect(quoteTermsKey(policy)).toBe('bots.studio.shieldTarget');
        const order = (gain: bigint, fees = 2000n) => superSmartExpandedOrder(30000n, gain, policy, fees);
        // A quarter of the proposed order must already have been earned.
        expect(order(5999n)).toBe(20000n);
        expect(order(6000n)).toBe(24000n);
        expect(order(8000n)).toBe(25333n);
        expect(order(8001n)).toBe(25334n);
        expect(order(10000n, 2400n)).toBe(27333n);
        expect(order(10000n, 2401n)).toBe(27500n);
        expect(order(16015n)).toBe(29000n);
        expect(order(16016n)).toBe(29001n);
        expect(order(50000n)).toBe(30000n);
        expect(() => superSmartExpandedOrder(30000n, 6000n, policy)).toThrow('bots.errors.quote');
      });

      it('requires sustained support on separate days and applies the late floor to competing repeat bids', () => {
        const prices = [...flat].fill(165n * PRICE, 0, 2).fill(135n * PRICE, 100, 104);
        const bid = (prices: bigint[], remaining: number) =>
          smartEntryQuote(
            quoteReference(prices, rules, policy, false),
            remaining,
            18,
            20000n,
            1000n,
            1000n,
            6000n,
            undefined,
            30000n
          );
        // Ceiling of 140% of 22000 / 165. The two-day minimum is lower.
        expect(bid(prices, 72 * hour + 1).minimum).toBe(187n);
        expect(bid(prices, 72 * hour).minimum).toBe(220n);
        expect(bid([...prices].fill(100n * PRICE, 101, 104), 73 * hour).minimum).toBe(220n);
        expect(bid(flat, 24 * hour + 1).minimum).toBe(240n);
        expect(bid(flat, 24 * hour)).toMatchObject({ minimum: 244n, recovery: 240n });
      });

      it('keeps a recent position at break-even until the last two hours without restricting older exits', () => {
        const sale = (age: number, left: number, fee = 1500n) =>
          minimumExitOutput(20000n, 1500n, fee, policy, left, age, false, 4500n, false, 30000n);
        expect(sale(36 * hour - 1, 6 * hour)).toBe(23000n);
        expect(sale(36 * hour, 6 * hour)).toBe(18000n);
        expect(sale(18 * hour, 2 * hour + 1)).toBe(23000n);
        expect(sale(18 * hour, 2 * hour)).toBe(18000n);
        expect(sale(18 * hour, 6 * hour, 1501n)).toBe(18001n);
        expect(sale(24 * hour, 120 * hour)).toBe(23600n);
        expect(sale(24 * hour - 1, 120 * hour)).toBe(25400n);
        expect(
          minimumExitOutput(
            20000n,
            1500n,
            1500n,
            'super-smart-adaptive',
            6 * hour,
            18 * hour,
            false,
            4500n,
            false,
            30000n
          )
        ).toBe(18000n);
      });
    });

    describe('previous Adaptive paper sessions', () => {
      const policy = 'super-smart-adaptive';
      const cap = 3n * XOR;
      const feeBudget = (24n * XOR) / 100n;

      it('checks the reviewed fees against the starting order before sizing', () => {
        expect(isDynamicPolicy(policy)).toBe(true);
        expect(isDynamicPolicy('super-smart')).toBe(false);
        expect(quoteTerms((key) => key, policy)).toBe(
          'bots.studio.adaptiveTarget bots.studio.superSmartTarget bots.studio.smartTarget bots.studio.dynamicRecoveryTarget'
        );
        expect(adaptiveRepeats(policy, cap, feeBudget)).toBe(true);
        expect(adaptiveRepeats(policy, cap, feeBudget + 1n)).toBe(false);
        expect(adaptiveRepeats(policy, cap + 1n, 0n)).toBe(false);
        expect(adaptiveRepeats('super-smart-flex', cap, 0n)).toBe(false);
        for (const fees of [undefined, -1n])
          expect(() => adaptiveRepeats(policy, cap, fees)).toThrow('bots.errors.quote');
        expect(superSmartExpandedOrder(cap, XOR + 1n, policy, feeBudget)).toBe((27n * XOR) / 10n);
        expect(superSmartExpandedOrder(cap, XOR + 1n, policy, feeBudget + 1n)).toBe((275n * XOR) / 100n);
        expect(superSmartExpandedOrder(cap, 2n * XOR, policy, feeBudget)).toBe((29n * XOR) / 10n);
      });

      it('avoids a larger order on a volatile day without sustained support or banked gains', () => {
        const burst = [...flat].fill(115n * PRICE, 150, 152);
        const signal = quoteReference(burst, rules, policy, false);
        expect(superSmartOrder(cap, signal, XOR, feeBudget)).toBe((27n * XOR) / 10n);
        burst[150]--;
        const fleeting = quoteReference(burst, rules, policy, false);
        expect(superSmartOrder(cap, fleeting, XOR, feeBudget)).toBe(2n * XOR);
        expect(superSmartOrder(cap, fleeting, 2n * XOR, feeBudget)).toBe((29n * XOR) / 10n);
      });

      it('rounds both quiet pullback floors up and expires the additional bid at 48 hours', () => {
        const path = [...flat];
        path[8] = 150n * PRICE;
        path[143] = 110n * PRICE;
        const signal = quoteReference(path, rules, policy, false);
        const bid = (left: number) => smartEntryQuote(signal, left, 18, 26300n, 1000n, 1000n, 9000n, undefined, 30000n);
        expect(bid(48 * hour + 1)).toEqual({ minimum: 258n, recovery: 227n, primary: 'recovery-swing' });
        expect(bid(48 * hour).minimum).toBe(313n);
        path[143] = 105n * PRICE;
        const shallow = quoteReference(path, rules, policy, false);
        expect(smartEntryQuote(shallow, 49 * hour, 18, 26300n, 1000n, 1000n, 9000n, undefined, 30000n).minimum).toBe(
          287n
        );
        expect(() => smartEntryQuote(signal, 49 * hour, 18, 26300n, 1000n, 1000n, 9000n)).toThrow(
          'bots.errors.strategy'
        );
        path[119] = 150n * PRICE;
        const crash = quoteReference(path, rules, policy, false);
        expect(superSmartOrder(30000n, crash, 9000n, 2000n)).toBe(20000n);
        expect(smartEntryQuote(crash, 49 * hour, 18, 20000n, 1000n, 1000n, 9000n, undefined, 30000n).minimum).toBe(
          264n
        );
      });

      it('preserves settlement and break-even and applies the lower targets only on enlarged lots', () => {
        const sell = (age: number, remaining = 144, gain = 9000n, principal = 26301n) =>
          minimumExitOutput(principal, 1000n, 1000n, policy, remaining * hour, age, false, gain, false, 30000n);
        expect(sell(12 * hour - 1)).toBe(31458n);
        expect(sell(12 * hour)).toBe(28696n);
        expect(sell(24 * hour)).toBe(28696n);
        expect(sell(24 * hour + 1)).toBe(31458n);
        expect(sell(48 * hour, 144, 11000n)).toBe(29617n);
        expect(sell(12 * hour, 96, 14000n)).toBe(28301n);
        expect(sell(12 * hour, 144, 9000n, 20000n)).toBe(24400n);
        expect(sell(12 * hour, 6)).toBe(21726n);
      });
    });

    /** Only the first count comparisons rise by 11%. Finish in a wide daily range. */
    function moves(count: number, last = 111n * PRICE): bigint[] {
      const prices = [...flat].fill(111n * PRICE, 24, 24 + count);
      if (count) prices[23 + count] = last;
      prices[167] = 80n * PRICE;
      return prices;
    }

    /** Use the effective buy and sell quotes. Zero prior gain is a repeat purchase. */
    function guarded(prices: bigint[], fees: bigint, gain?: bigint) {
      const ref = quoteReference(prices, rules, 'super-smart', gain === undefined);
      return smartEntryQuote(ref, 130 * hour, 18, 10000n, 300n, fees - 300n, gain).minimum;
    }

    it('applies the extra floor only beyond 12% on openings or below 25% banked on repeats', () => {
      const prices = moves(0);
      expect(guarded(prices, 1200n)).toBe(122n);
      expect(guarded(prices, 1201n)).toBe(152n);
      expect(guarded(prices, 1000n, 2499n)).toBe(143n);
      expect(guarded(prices, 1000n, 2500n)).toBe(120n);
      expect(guarded(prices, 800n, -1n)).toBe(138n);
      expect(guarded(flat, 1201n)).toBe(128n);
    });

    it('needs 15 of 144 completed moves at the exact hurdle and checks both repeat scenarios', () => {
      expect(guarded(moves(14), 1000n, 0n)).toBe(129n);
      expect(guarded(moves(15, 111n * PRICE - 1n), 1000n, 0n)).toBe(129n);
      expect(guarded(moves(15), 1000n, 0n)).toBe(121n);
      expect(guarded(moves(15), 1000n, 1800n)).toBe(120n);
      const prices = moves(0).fill(112n * PRICE, 96, 104);
      const ref = quoteReference(prices, range, 'super-smart', false);
      expect(ref.smart?.support).toEqual({
        start: 100n * PRICE,
        end: 112n * PRICE,
        close: 80n * PRICE,
        median: 100n * PRICE,
        lowerQuartile: 100n * PRICE,
        sustained: { halfDay: 100n * PRICE, day: 100n * PRICE, second: 100n * PRICE, recovered: false, crash: false },
      });
      expect(quoteReference(prices.slice(-96), range, 'super-smart', false)).toEqual(ref);
    });

    it('selects lower ranks on flat, ascending and descending minimum-length histories', () => {
      const ascending = Array.from({ length: 96 }, (_, i) => PRICE + BigInt(i));
      const constant = Array<bigint>(96).fill(PRICE);
      const support = (prices: bigint[]) => quoteReference(prices, range, 'smart-v22').smart?.support;
      expect(support(constant)).toMatchObject({ start: PRICE, end: PRICE, lowerQuartile: PRICE, median: PRICE });
      expect(support(ascending)).toMatchObject({
        lowerQuartile: ascending[23],
        median: ascending[83],
        events: { median: ascending[47], quartile: ascending[71] },
      });
      expect(support([...ascending].reverse())).toMatchObject({
        lowerQuartile: ascending[23],
        median: ascending[11],
        events: { median: ascending[47], quartile: ascending[71] },
      });
      expect(() => support(ascending.slice(1))).toThrow('bots.errors.history');
    });

    it('matches full sorts for all quartiles and tied or one-unit daily moves at every lookback', () => {
      for (let window = 96; window <= 192; window++) {
        const anchor: StrategyRules = {
          ...rules,
          entry: { operator: 'all', conditions: [{ kind: 'deviation', window, direction: 'below', threshold: '50' }] },
        };
        // Repeating daily prices tie at different levels. Perturb some closes by one exact unit.
        const prices = Array.from(
          { length: window },
          (_, i) => BigInt(100 + (i % 24)) * PRICE + BigInt(window % 2 === 1 && i % 7 === 0)
        );
        const moves = prices.slice(24).map((end, i) => ({ start: prices[i], end }));
        moves.sort((a, b) => {
          const difference = a.end * b.start - b.end * a.start;
          return difference > 0n ? -1 : difference < 0n ? 1 : 0;
        });
        const sorted = [...prices].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
        const day = prices.slice(-24).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
        expect(quoteReference(prices, anchor, 'smart-v22').smart?.support, String(window)).toMatchObject({
          ...moves[Math.ceil(moves.length / 10) - 1],
          lowerQuartile: sorted[Math.floor((window - 1) / 4)],
          median: day[11],
          events: {
            median: sorted[Math.floor((window - 1) / 2)],
            quartile: sorted[Math.floor(((window - 1) * 3) / 4)],
          },
        });
      }
    });

    it('rejects a missing or inconsistent Super Smart signal before screening a quote', () => {
      const ref = quoteReference(flat, rules, 'super-smart', true);
      const mark = ref.smart!.support!;
      const incomplete = { ...mark };
      Reflect.deleteProperty(incomplete, 'sustained');
      const events = { median: 80n * PRICE, quartile: 90n * PRICE, falling: false };
      for (const support of [
        undefined,
        { ...mark, start: 0n },
        { ...mark, close: mark.close + 1n },
        { ...mark, median: 0n },
        { ...mark, lowerQuartile: mark.close + 1n },
        incomplete,
        { ...mark, sustained: { ...mark.sustained, halfDay: 0n } },
        { ...mark, sustained: { ...mark.sustained, day: mark.sustained.halfDay - 1n } },
        { ...mark, sustained: { ...mark.sustained, second: mark.close + 1n } },
        { ...mark, sustained: { ...mark.sustained, crash: true, recovered: true } },
        { ...mark, events: { ...events, median: 0n } },
        { ...mark, events: { ...events, median: 91n * PRICE } },
        { ...mark, events: { ...events, quartile: 101n * PRICE } },
      ]) {
        const changed = { ...ref, smart: { ...ref.smart!, support } };
        expect(() => smartEntryQuote(changed, 140 * hour, 18, 10000n, 300n, 500n)).toThrow('bots.errors.strategy');
      }
    });

    it('keeps pairs inside complete days, counts tied days and excludes the leading partial day', () => {
      const prices = flat.slice(-100);
      const custom: StrategyRules = {
        ...rules,
        entry: {
          operator: 'all',
          conditions: [{ kind: 'deviation', window: 100, direction: 'below', threshold: '50' }],
        },
      };
      const sample = () => quoteReference(prices, custom, 'super-smart', true).smart!.support!.sustained;
      prices.fill(220n * PRICE, 0, 4);
      prices.fill(200n * PRICE, 27, 29); // The two closes belong to different days.
      prices.fill(120n * PRICE, 54, 56);
      prices.fill(120n * PRICE, 86, 88);
      prices[95] = 180n * PRICE;
      expect(sample()).toEqual({
        halfDay: 100n * PRICE,
        day: 120n * PRICE,
        second: 120n * PRICE,
        recovered: true,
        crash: false,
      });
      prices[54] = 100n * PRICE;
      expect(sample().second).toBe(100n * PRICE);
      prices[75] += 1n;
      expect(sample().recovered).toBe(false);
      prices[75] -= 1n;
      prices[51] += 1n;
      expect(sample().recovered).toBe(false);
    });

    it('requires two sustained peaks for the early opening and respects the existing fee band', () => {
      const prices = flat.map((v, i) => (i < 72 && i % 2 ? 101n * PRICE : v));
      prices.fill(160n * PRICE, 102, 104);
      prices.fill(160n * PRICE, 132, 134);
      const bid = (fees: bigint, left = 121 * hour) =>
        smartEntryQuote(quoteReference(prices, rules, 'super-smart', true), left, 18, 10000n, 300n, fees - 300n);
      expect(bid(900n).minimum).toBe(124n);
      expect(bid(901n).minimum).toBe(110n);
      expect(bid(2499n).minimum).toBe(125n);
      expect(bid(2500n).minimum).toBe(140n);
      expect(bid(1000n, 120 * hour).minimum).toBe(125n);
      expect(bid(1000n, 120 * hour + 1).minimum).toBe(110n);
      prices[103] = 100n * PRICE;
      expect(bid(1000n).minimum).toBe(125n);
    });

    it('limits a volatile low-fee opening when the high lasted just one close', () => {
      const prices = [...flat];
      prices[12] = 160n * PRICE;
      prices[167] = 125n * PRICE;
      expect(guarded(prices, 899n)).toBe(104n);
      expect(guarded(prices, 900n)).toBe(94n);
      prices[166] = prices[167];
      expect(guarded(prices, 899n)).toBe(94n);
    });

    it('requires a recent sustained recovery after a 30% decline for repeats and expensive openings', () => {
      const prices = [...flat].fill(70n * PRICE, 144);
      expect(guarded(prices, 1200n)).toBe(127n);
      expect(guarded(prices, 1201n)).toBe(175n);
      expect(guarded(prices, 1000n, 3500n)).toBe(172n);
      prices[167] += 1n;
      expect(guarded(prices, 1000n, 3500n)).toBe(125n);
    });

    it('counts one vote per contiguous price run and still compares exactly 48 hours of wall time', () => {
      const prices = [...flat];
      for (let i = 0; i < 22; i++) prices[i] = (110n + BigInt(i % 2)) * PRICE;
      const sample = () => quoteReference(prices, rules, 'super-smart').smart!.support!;
      expect(sample().events).toBeUndefined();
      prices[22] = 110n * PRICE;
      // Twelve runs at 110, eleven at 111 and one 145-hour plateau at 100.
      expect(sample()).toMatchObject({
        median: 100n * PRICE,
        events: { median: 110n * PRICE, quartile: 111n * PRICE, falling: false },
      });
      prices[118] += 1n;
      expect(sample().events?.falling).toBe(false);
      prices[119] += 1n;
      expect(sample().events?.falling).toBe(true);
      expect(quoteReference(prices, range, 'super-smart').smart!.support!.events).toBeUndefined();
      expect(quoteReference(prices, rules, 'smart').smart!.support).toBeUndefined();
    });

    it('bounds the event-supported quiet opening by time, both fees and the hourly quartile', () => {
      // Avoid the compact and steady alternatives, which have their own lower thresholds.
      const prices = flat.map((price, i) => (i < 30 ? (134n + BigInt(i % 2)) * PRICE : price));
      prices[96] = 105n * PRICE;
      prices[144] = 101n * PRICE;
      prices[150] = 94n * PRICE;
      const ref = quoteReference(prices, rules, 'super-smart', true);
      expect(ref.bufferPercent).toBe(0n);
      const bid = (fees: bigint, left = 120 * hour + 1) => smartEntryQuote(ref, left, 18, 10000n, 300n, fees - 300n);
      expect(bid(900n).minimum).toBe(109n);
      expect(bid(901n).minimum).toBe(105n);
      expect(bid(1000n, 120 * hour).minimum).toBe(110n);
      expect(bid(1000n)).toEqual({ primary: 'recovery-range', minimum: 105n, recovery: 105n });
      expect(bid(2499n).minimum).toBe(120n);
      expect(bid(2500n).minimum).toBe(125n);
    });

    it('uses the event median only after earning 60% and retains the hourly floor', () => {
      const prices = flat.map((price, i) => (i < 30 ? (108n + BigInt(i % 2)) * PRICE : price));
      const ref = quoteReference(prices, rules, 'super-smart');
      const bid = (gain: bigint, left = 72 * hour) => smartEntryQuote(ref, left, 18, 10000n, 500n, 500n, gain);
      expect(bid(5999n).minimum).toBe(115n);
      expect(bid(6000n).minimum).toBe(112n);
      expect(bid(6000n, 48 * hour).minimum).toBe(125n);
      expect(bid(6000n, 48 * hour + 1).minimum).toBe(112n);
    });

    it('requires 5% at the event quartile on falling late repeats even when the hourly quartile covers costs', () => {
      const prices = [...flat].fill(120n * PRICE, 0, 84);
      for (let i = 84; i < 108; i++) prices[i] = (89n + BigInt(i % 2)) * PRICE;
      const bid = () =>
        smartEntryQuote(quoteReference(prices, rules, 'super-smart'), 48 * hour, 18, 10000n, 500n, 500n, 6000n);
      expect(bid().minimum).toBe(120n);
      prices[119] += 1n;
      expect(bid().minimum).toBe(128n);
    });

    it('only discounts a repeat with a quarter of the order settled, using the weaker of the close and lower quartile', () => {
      const bid = (prices: bigint[], gain: bigint, fees: bigint, ms = 72 * hour) =>
        smartEntryQuote(quoteReference(prices, rules, 'super-smart'), ms, 18, 10000n, 300n, fees - 300n, gain);
      expect(bid(flat, 2499n, 1000n).minimum).toBe(125n);
      expect(bid(flat, 2500n, 1000n)).toEqual({ minimum: 115n, recovery: 115n, primary: 'recovery-range' });
      expect(bid(flat, 2500n, 1200n).minimum).toBe(117n);
      expect(bid(flat, 2500n, 1201n).minimum).toBe(128n);
      expect(bid(flat, 2500n, 1000n, 48 * hour).minimum).toBe(125n);
      expect(bid(flat, 2500n, 1000n, 48 * hour + 1).minimum).toBe(115n);
      const lower = [...flat].fill(99n * PRICE, 0, 42);
      expect(bid(lower, 2500n, 1000n).minimum).toBe(117n);
      expect(bid([...flat.slice(0, -1), 99n * PRICE], 2500n, 1000n).minimum).toBe(117n);
      expect(bid([...flat.slice(0, -1), 100n * PRICE - 1n], 2500n, 1000n).minimum).toBe(116n);
    });

    it('requires a full 15% at the lower daily median with more than four days left', () => {
      const prices = [...flat].fill(120n * PRICE, -24);
      prices[96] = 120n * PRICE;
      const ref = quoteReference(prices, rules, 'super-smart');
      const bid = (left: number) => smartEntryQuote(ref, left, 18, 10000n, 500n, 500n, 2500n).minimum;
      expect(bid(96 * hour + 1)).toBe(105n);
      expect(bid(96 * hour)).toBe(110n);
      prices.fill(100n * PRICE, -24, -12);
      expect(quoteReference(prices, rules, 'super-smart').smart?.support?.median).toBe(100n * PRICE);
    });

    it('checks both slippage haircuts and exact fee units on the extra quiet bid, then tightens the daily floor', () => {
      const prices = [...flat].fill(110n * PRICE, 0, 84);
      const ref = quoteReference(prices, rules, 'super-smart');
      const bid = (rate?: bigint, gain = 6000n, left = 72 * hour, fees = 1000n) =>
        smartEntryQuote(
          ref,
          left,
          18,
          10000n,
          500n,
          fees - 500n,
          gain,
          rate === undefined ? undefined : { numerator: rate, denominator: 10000n }
        ).minimum;
      expect(bid()).toBe(114n);
      expect(bid(50n)).toBe(106n);
      expect(bid(50n, 5999n)).toBe(114n);
      expect(bid(51n)).toBe(114n);
      expect(bid(-1n)).toBe(114n);
      expect(bid(10000n)).toBe(114n);
      expect(bid(0n, 6000n, 96 * hour, 1100n)).toBe(107n);
      expect(bid(0n, 6000n, 96 * hour, 1101n)).toBe(115n);
      expect(bid(50n, 6000n, 48 * hour)).toBe(120n);
    });

    it('blocks even a profitable Super Smart repeat in a wide daily range during the last day', () => {
      const prices = [...flat.slice(0, -1), 150n * PRICE];
      const allows = (policy: 'smart' | 'super-smart', left: number) =>
        acceptsRecoveryBid(quoteReference(prices, rules, policy), left, 18, 10000n, 500n, 500n, 120n, 6000n);
      expect(allows('super-smart', 24 * hour + 1)).toBe(true);
      expect(allows('super-smart', 24 * hour)).toBe(false);
      expect(allows('smart', 24 * hour)).toBe(true);
    });

    it('requires both shorter windows to agree and switches them off at five days remaining', () => {
      // The older high is in the upper quartile over 120 and 144 hours, but not over 168.
      const prices = flat.map((price, i) => (i >= 48 && i < 86 ? 130n * PRICE : price));
      const ref = quoteReference(prices, rules, 'smart', true);
      expect(ref.price36).toBe(100n * PRICE);
      expect(ref.smart?.quiet.price36).toBe(130n * PRICE);
      expect(ref.smart?.momentum.price36).toBe(130n * PRICE);
      const left = 120 * hour;
      const bid = (ms: number) => smartEntryQuote(ref, ms, 18, 10000n, 500n, 500n);
      const { minimum, recovery } = bid(left + 1);
      expect(minimum).toBeLessThan(recovery);
      expect(bid(left).minimum).toBe(bid(left).recovery);
      for (const member of ['quiet', 'momentum'] as const) {
        const other = quoteReference(flat, rules, 'smart', true);
        const changed = { ...ref, smart: { ...ref.smart!, [member]: other.smart![member] } };
        expect(smartEntryQuote(changed, left + 1, 18, 10000n, 500n, 500n).minimum).toBe(recovery);
      }
      expect(quoteReference(prices, range, 'smart', true)).toEqual(
        quoteReference(prices.slice(-96), range, 'smart', true)
      );
    });

    it('uses the actual fee on each side and the exact settled balance on a repeat', () => {
      const remainingMs = 72 * hour;
      const reference = quoteReference(flat, rules, 'smart', false);
      const bid = (sellFee: bigint, settledGain = 6000n) =>
        minimumEntryOutput(
          reference.price36,
          18,
          10000n,
          300n,
          sellFee,
          reference.bufferPercent,
          { policy: 'smart', remainingMs, settledGain },
          { reference, remainingMs }
        );
      expect(bid(500n)).toBe(114n);
      expect(bid(501n)).toBe(124n);
      expect(bid(500n, 5999n)).toBe(124n);
      expect(bidImpactLimit('smart', 10000n, 1200n)).toBe(95);
      expect(bidImpactLimit('smart', 10000n, 1200n, 999n)).toBe(90);
      expect(bidImpactLimit('smart', 10000n, 1200n, 1000n)).toBe(95);
      expect(bidImpactLimit('smart', 10000n, 1201n, 1000n)).toBe(90);
      expect(bidImpactLimit('recovery-swing', 10000n, 1201n, -1n)).toBe(95);
    });

    it('rejects missing, mismatched and reused member signals', () => {
      const ref = quoteReference(flat, rules, 'smart', true);
      const quote = (r: typeof ref, gain?: bigint) => smartEntryQuote(r, 140 * hour, 18, 10000n, 300n, 500n, gain);
      expect(() => quote({ ...ref, smart: undefined })).toThrow('bots.errors.strategy');
      expect(() => quote({ ...ref, smart: { ...ref.smart!, quiet: ref.smart!.momentum } })).toThrow(
        'bots.errors.strategy'
      );
      expect(() => quote({ ...ref, smart: { ...ref.smart!, momentum: ref } })).toThrow('bots.errors.strategy');
      expect(() => quote(ref, 0n)).toThrow('bots.errors.strategy');
      expect(() => quote(quoteReference(flat, rules, 'smart', false))).toThrow('bots.errors.strategy');
    });
  });

  describe.each(['recovery-range', 'recovery-swing'] as const)('%s', (policy) => {
    const hour = 3_600_000;
    const closes = () => Array<bigint>(96).fill(100n * PRICE);
    const signal = (p: bigint[], first = true) => quoteReference(p, range, policy, first);
    const metadata = (p: bigint[]) => signal(p).momentum!.recovery!;

    /** Price a 10,000-unit order separately from the veto on the actual quoted output. */
    function bid(p: bigint[], remainingMs: number, settledGain?: bigint, fees = 900n): bigint {
      const reference = signal(p, settledGain === undefined);
      return minimumEntryOutput(
        reference.price36,
        18,
        10000n,
        fees / 2n,
        fees - fees / 2n,
        reference.bufferPercent,
        settledGain === undefined ? undefined : { policy, remainingMs, settledGain },
        { reference, remainingMs }
      );
    }

    it('uses the recovery terms and tightens the first bid in the final day', () => {
      expect(isRecoveryPolicy(policy)).toBe(true);
      expect(isRecoveryPolicy('quiet-range')).toBe(false);
      expect(isQuietPolicy(policy)).toBe(true);
      expect(quoteTermsKey(policy)).toBe('bots.studio.recoveryTarget');
      expect(quotePhase(policy, 12 * hour + 1, true)).toBe('regular');
      expect(quotePhase(policy, 12 * hour, true)).toBe('exit-only');
      const p = closes();
      expect(bid(p, 24 * hour)).toBe(124n);
      p[0] = 125n * PRICE;
      expect(signal(p).bufferPercent).toBe(0n);
      expect(bid(p, 24 * hour + 1)).toBe(109n);
      expect(bid(p, 24 * hour)).toBe(119n);
    });

    it('checks the actual bid at both window prices after allowing for fees and token precision', () => {
      const p = closes();
      const ref = signal(p);
      expect(ref.momentum?.rebound).toBe(policy);
      expect(ref.momentum?.recovery).toMatchObject({ quartile: p[0], high: p[0], day: p[0] });
      expect(signal(p, false).momentum?.recovery).toEqual(metadata(p));
      const check = (output: bigint, left = 120 * hour, gain?: bigint, fee = 1n) =>
        acceptsRecoveryBid(ref, left, 6, 10000n * XOR, fee * XOR, 400n * XOR, output, gain);
      expect(check(123999999n)).toBe(true);
      expect(check(124000000n)).toBe(false);
      expect(check(124000000n, 120 * hour + 1)).toBe(true);
      expect(check(124000000n, 120 * hour, 0n, 600n)).toBe(true);
      expect(check(148999999n, 120 * hour, 0n)).toBe(false);
      expect(check(149000000n, 120 * hour, 0n)).toBe(true);
      expect(check(149000000n, 0)).toBe(false);
      expect(check(0n)).toBe(false);
      const evidence = metadata(p);
      for (const recovery of [
        undefined,
        { ...evidence, quartile: 0n },
        { ...evidence, day: 0n },
        { ...evidence, high: evidence.day - 1n },
        { ...evidence, quartile: evidence.high + 1n },
        { ...evidence, steady: 'false' as unknown as boolean },
      ]) {
        const invalid = { ...ref, momentum: { ...ref.momentum!, recovery } };
        expect(acceptsRecoveryBid(invalid, 121 * hour, 18, 10000n, 1n, 2n, 200n)).toBe(false);
      }
    });

    it('checks compact ranges and a rising close independently at the 48 and 24 hour boundaries', () => {
      const p = closes();
      p[90] = 108n * PRICE;
      expect(metadata(p).compact).toBe(true);
      expect(metadata(p).rising).toBeFalsy();
      expect(bid(p, 48 * hour + 1)).toBe(96n);
      expect(bid(p, 48 * hour)).toBe(124n);
      p[24]++;
      expect(metadata(p).compact).toBeFalsy();
      p[24]--;
      p[50] = 112n * PRICE;
      expect(metadata(p).compact).toBeFalsy();
      p[50] = p[90];
      p[95] = 106n * PRICE;
      expect(metadata(p).rising).toBe(true);
      expect(bid(p, 24 * hour + 1, undefined, 1200n)).toBe(99n);
      expect(bid(p, 24 * hour + 1, undefined, 1201n)).toBe(128n);
      expect(bid(p, 24 * hour)).toBe(124n);
      for (const index of [50, 90]) {
        const missed = [...p];
        missed[index]++;
        expect(metadata(missed).rising).toBeFalsy();
      }
      p[90] = p[50] = p[95] = 101n * PRICE;
      expect(metadata(p).rising).toBe(true);
      for (const index of [48, 72]) {
        const missed = [...p];
        missed[index]++;
        expect(metadata(missed).rising).toBeFalsy();
      }
    });

    it('applies distinct peak and quartile requirements after a surge or a steady day', () => {
      const p = closes();
      expect(metadata(p).surge).toBeFalsy();
      p[0] = 165n * PRICE;
      p[72] = 104n * PRICE;
      p[95] = 103n * PRICE;
      expect(metadata(p).surge).toBe(true);
      expect(bid(p, 120 * hour + 1)).toBe(97n);
      expect(bid(p, 120 * hour)).toBe(100n);
      p[0] = 200n * PRICE;
      expect(bid(p, 120 * hour + 1)).toBe(94n);
      p[95]--;
      expect(metadata(p).surge).toBeFalsy();
      p[72] = p[95] = 105n * PRICE;
      expect(metadata(p).surge).toBeFalsy();

      const flat = closes();
      flat[0] = 112n * PRICE;
      flat[49] = 88n * PRICE;
      expect(metadata(flat).steady).toBe(true);
      expect(bid(flat, 120 * hour + 1)).toBe(107n);
      expect(bid(flat, 120 * hour)).toBe(109n);
      flat[0] = 125n * PRICE;
      expect(bid(flat, 120 * hour + 1)).toBe(104n);
      flat[48]++;
      expect(metadata(flat).steady).toBeFalsy();
    });

    it('requires a full doubling, a 15% two-day drop and a close in the bottom quarter for a dip', () => {
      const p = closes();
      p[0] = 200n * PRICE;
      p[48] = 120n * PRICE;
      p[90] = 129n * PRICE;
      p[95] = 102n * PRICE;
      expect(metadata(p).dip).toBe(true);
      expect(bid(p, 120 * hour + 1)).toBe(109n);
      expect(bid(p, 120 * hour)).toBe(119n);
      p.fill(120n * PRICE, 1, 36);
      expect(bid(p, 120 * hour + 1)).toBe(100n);
      expect(bid(p, 120 * hour + 1, undefined, 1200n)).toBe(103n);
      expect(bid(p, 120 * hour + 1, undefined, 1201n)).toBe(123n);
      for (const i of [0, 48]) {
        const missed = [...p];
        missed[i]--;
        expect(metadata(missed).dip).toBeFalsy();
      }
      for (const high of [120n, 150n]) {
        p[90] = high * PRICE;
        expect(metadata(p).dip).toBeFalsy();
      }
      p[90] = 132n * PRICE;
      p[48] = 128n * PRICE;
      p[95] = 108n * PRICE;
      expect(metadata(p).dip).toBe(true);
      p[95]++;
      expect(metadata(p).dip).toBeFalsy();
    });

    it('limits wide-day discounts by time, fees and settled gains, with a separate late veto', () => {
      const p = closes();
      p[90] = 150n * PRICE;
      const ref = signal(p, false);
      expect(ref.bufferPercent).toBe(25n);
      const check = (left: number, gain?: bigint) => acceptsRecoveryBid(ref, left, 18, 10000n, 1n, 2n, 200n, gain);
      expect(check(48 * hour, 999n)).toBe(false);
      expect(check(48 * hour + 1, 999n)).toBe(true);
      expect(check(48 * hour, 1000n)).toBe(true);
      expect(check(48 * hour)).toBe(true);
      expect(bid(p, 96 * hour + 1, 2000n, 1500n)).toBe(140n);
      expect(bid(p, 96 * hour + 1, 1999n, 1501n)).toBe(141n);
      expect(bid(p, 96 * hour + 1, 2000n, 1501n)).toBe(134n);
      expect(bid(p, 96 * hour, 2499n)).toBe(134n);
      expect(bid(p, 96 * hour, 2500n)).toBe(129n);
      expect(bid(p, 96 * hour, 5999n)).toBe(129n);
      expect(bid(p, 96 * hour, 6000n)).toBe(134n);
    });

    it('reduces the combined quiet repeat requirement only in the middle of a profitable session', () => {
      const p = closes();
      expect(bid(p, 72 * hour, 1500n)).toBe(124n);
      expect(bid(p, 72 * hour, 6000n)).toBe(policy === 'recovery-swing' ? 114n : 124n);
      p[0] = 120n * PRICE;
      expect(bid(p, 48 * hour, 0n)).toBe(139n);
      expect(bid(p, 48 * hour + 1, 0n)).toBe(124n);
      expect(bid(p, 96 * hour, -1n)).toBe(140n);
      expect(bid(p, 96 * hour, 1000n)).toBe(114n);
      expect(bid(p, 96 * hour + 1, 1000n)).toBe(109n);
    });

    it('requires 25% early on first and low-gain lots and keeps the normal settlement floor', () => {
      const early = 6 * hour - 1;
      const exit = (age: number, gain?: bigint, left = 24 * hour + 1) =>
        minimumExitOutput(100n, 1n, 2n, policy, left, age, gain === undefined, gain);
      expect(minimumExitOutput(101n, 1n, 2n, policy)).toBe(130n);
      expect(exit(early)).toBe(128n);
      expect(exit(early, 29n)).toBe(128n);
      expect(exit(early, 30n)).toBe(115n);
      expect(exit(6 * hour)).toBe(113n);
      expect(exit(6 * hour, 29n)).toBe(115n);
      expect(exit(early, undefined, 24 * hour)).toBe(113n);
      expect(exit(early, 29n, 24 * hour)).toBe(115n);
      expect(exit(18 * hour)).toBe(103n);
      expect(exit(early, 0n, 6 * hour)).toBe(78n);
    });
  });

  const reboundPolicies = ['rebound-range', 'rebound-swing', 'quiet-range', 'quiet-swing'] as const;
  describe.each(reboundPolicies)('%s', (policy) => {
    const quiet = policy.startsWith('quiet-');
    const hour = 3_600_000;
    const cutoff = (policy === 'rebound-range' ? 72 : 48) * hour;
    const closes = () => Array<bigint>(96).fill(100n * PRICE);
    const signal = (prices: bigint[], first = true) => quoteReference(prices, range, policy, first);

    /** Price the same frozen reference at different execution times and settled gains. */
    function bid(prices: bigint[], remainingMs: number, order = 10000n, gain?: bigint, fees = 900n): bigint {
      const reference = signal(prices, gain === undefined);
      return minimumEntryOutput(
        reference.price36,
        18,
        order,
        fees / 2n,
        fees - fees / 2n,
        reference.bufferPercent,
        gain === undefined ? undefined : { policy, remainingMs, settledGain: gain },
        { reference, remainingMs }
      );
    }

    it('requires both quiet-day changes and both quarter-range positions for the early bid', () => {
      expect(isReboundPolicy(policy)).toBe(true);
      expect(isQuietPolicy(policy)).toBe(quiet);
      expect(isReboundPolicy('momentum-swing')).toBe(false);
      expect(isSessionPolicy(policy)).toBe(true);
      expect(quoteTermsKey(policy)).toBe('bots.studio.reboundTarget');
      const p = closes();
      p[72] = p[95] = 101n * PRICE;
      p[90] = 104n * PRICE;
      expect(signal(p).momentum).toMatchObject({ rebound: policy, firstHigh: p[90], quartile: 100n * PRICE });
      expect(bid(p, cutoff + 1)).toBe(100n);
      expect(bid(p, cutoff)).toBe(124n);
      expect(bid(p, cutoff + 1, 10000n, undefined, 1200n)).toBe(102n);
      expect(bid(p, cutoff + 1, 10000n, undefined, 1201n)).toBe(128n);
      for (const index of [48, 72, 50, 90]) {
        const missed = [...p];
        missed[index] = (index === 50 ? p[90] : p[index]) + 1n;
        expect(signal(missed).momentum?.firstHigh).toBeUndefined();
      }
      p.fill(80n * PRICE, 0, 72);
      // The lower full-window quartile now requires ceil(9400 / 80) tokens.
      expect(bid(p, cutoff + 1)).toBe(118n);
    });

    it('checks the full range for first bids and the two-day range for a break-even alternative', () => {
      const p = closes();
      p[0] = 136n * PRICE - 1n;
      for (const high of [112n, 120n]) {
        p[95] = high * PRICE;
        expect(signal(p).momentum?.blocked).toBe(true);
        expect(signal(p, false).momentum?.blocked).toBeFalsy();
      }
      p[95]++;
      expect(signal(p).momentum?.blocked).toBeFalsy();
      p[0]++;
      p[95] = 115n * PRICE - 1n;
      expect(signal(p).momentum?.blocked).toBeFalsy();
      expect(signal(p).bufferPercent).toBe(6n);
      p[95]++;
      expect(signal(p).bufferPercent).toBe(5n);
      p[95] = 112n * PRICE;
      p[48] = 140n * PRICE - 1n;
      expect(signal(p).momentum?.breakEven).toBeFalsy();
      expect(signal(p).bufferPercent).toBe(6n);
      p[48]++;
      expect(signal(p).momentum?.breakEven).toBe(true);
      expect(bid(p, cutoff + 1, 11200n)).toBe(109n);
      expect(bid(p, cutoff, 11200n)).toBe(114n);
    });

    it('limits the wider-day alternative to the required three-day change and upper quarter below a 36% range', () => {
      const p = closes();
      p[90] = 132n * PRICE;
      p[95] = 124n * PRICE;
      expect(signal(p).momentum?.firstHigh).toBe(p[90]);
      expect(bid(p, cutoff + 1)).toBe(94n);
      p[95]--;
      expect(signal(p).momentum?.firstHigh).toBeUndefined();
      p[24] = 125n * PRICE;
      p[95] = quiet ? p[24] : (p[24] * 103n) / 100n;
      expect(signal(p).momentum?.firstHigh).toBe(p[90]);
      p[95]--;
      expect(signal(p).momentum?.firstHigh).toBeUndefined();
      p[95] = 136n * PRICE - 1n;
      expect(signal(p).momentum?.firstHigh).toBe(p[95]);
      p[95]++;
      expect(signal(p).momentum?.firstHigh).toBeUndefined();
    });

    it('combines prior gains with a rising 36-hour high bid only outside the final four days', () => {
      const p = closes();
      p[65] = 120n * PRICE;
      p[95] = 103n * PRICE;
      const early = 96 * hour + 1;
      expect(signal(p, false).momentum?.rising).toBe(true);
      // A 9% cost provision and 10% cushion require 14280 / 120 units once the banked gain reaches 20%.
      expect(bid(p, early, 12000n, 2399n)).toBe(120n);
      expect(bid(p, early, 12000n, 2400n)).toBe(119n);
      expect(bid(p, early, 12000n, 7199n)).toBe(119n);
      expect(bid(p, early, 12000n, 7200n)).toBe(115n);
      expect(bid(p, early - 1, 12000n, 2400n)).toBe(149n);
      expect(bid(p, early - 1, 12000n, 7200n)).toBe(policy.endsWith('-swing') ? 137n : 149n);
      p[95]--;
      expect(signal(p, false).momentum?.rising).toBeFalsy();
      expect(bid(p, early, 12000n, 2400n)).toBe(149n);
    });

    it('rounds the entry provision up and uses actual fees for the lower repeat sale target', () => {
      const flat = Array<bigint>(96).fill(PRICE);
      expect(bid(flat, cutoff, 101n, undefined, 5n)).toBe(127n);
      expect(bid(flat, cutoff, 101n, undefined, 11n)).toBe(128n);
      const exit = (age: number, gain: bigint, left = 48 * hour) =>
        minimumExitOutput(100n, 1n, 2n, policy, left, age, false, gain);
      expect(exit(24 * hour - 1, 19n)).toBe(115n);
      expect(exit(24 * hour, 19n)).toBe(106n);
      expect(exit(24 * hour, 20n)).toBe(115n);
      expect(exit(60 * hour, 19n)).toBe(106n);
      expect(exit(24 * hour, 19n, 36 * hour)).toBe(103n);
      expect(exit(24 * hour, 19n, 6 * hour)).toBe(78n);
      expect(minimumExitOutput(101n, 2n, 3n, policy, 48 * hour, 24 * hour, false, 20n)).toBe(110n);
    });

    if (!quiet) return;

    it('applies the earlier cutoff only to the first Range purchase', () => {
      const limit = (policy === 'quiet-range' ? 24 : 12) * hour;
      expect(quotePhase(policy, limit + 1, true)).toBe('regular');
      expect(quotePhase(policy, limit, true)).toBe('exit-only');
      expect(quotePhase(policy, 12 * hour + 1)).toBe('regular');
      expect(quotePhase(policy, 12 * hour, false)).toBe('exit-only');
      expect(quotePhase(policy, 6 * hour, true)).toBe('settle');
    });

    it('allows a flat day while enforcing both tight ranges, the fee cap and the quartile floor', () => {
      const p = closes();
      expect(signal(p).momentum?.tightHigh).toBe(p[95]);
      expect(signal(p, false).momentum?.tightHigh).toBeUndefined();
      expect(bid(p, cutoff)).toBe(124n);
      expect(bid(p, cutoff + 1, 10000n, undefined, 1200n)).toBe(106n);
      expect(bid(p, cutoff + 1, 10000n, undefined, 1201n)).toBe(128n);
      for (const [i, high] of [
        [72, 105n],
        [48, 112n],
      ] as const) {
        p[i] = high * PRICE - 1n;
        expect(signal(p).momentum?.tightHigh).toBeDefined();
        p[i]++;
        expect(signal(p).momentum?.tightHigh).toBeUndefined();
        p[i] = 100n * PRICE;
      }
      p.fill(90n * PRICE, 0, 72);
      expect(bid(p, cutoff + 1)).toBe(110n); // (10900 - 1000) / 90
    });

    it('checks the two-day high independently after a 5% rise and keeps the quartile floor', () => {
      const p = closes().fill(105n * PRICE);
      p[24] = p[49] = 100n * PRICE;
      p[48] = 115n * PRICE;
      expect(signal(p).momentum?.high48).toBe(p[48]);
      expect(signal(p, false).momentum?.high48).toBeUndefined();
      expect(bid(p, cutoff + 1)).toBe(100n);
      expect(bid(p, cutoff)).toBe(119n);
      p[48] = 130n * PRICE;
      expect(bid(p, cutoff + 1)).toBe(90n);
      p[24]++;
      expect(signal(p).momentum?.high48).toBeUndefined();
    });

    it('requires zero regular cushion and a 5% fall for the early full-window peak', () => {
      const p = closes().fill(95n * PRICE);
      p[0] = 120n * PRICE;
      p[24] = 100n * PRICE;
      p[48] = 84n * PRICE;
      expect(signal(p).momentum?.peak).toBe(p[0]);
      expect(signal(p, false).momentum?.peak).toBeUndefined();
      expect(bid(p, 96 * hour)).toBe(115n);
      expect(bid(p, 96 * hour + 1)).toBe(110n); // ceil((10900 - 500) / 95)
      p.fill(108n * PRICE, 0, 24);
      p[25] = 119n * PRICE;
      expect(bid(p, 96 * hour + 1)).toBe(100n); // (10900 + 1000) / 119
      p[24]--;
      expect(signal(p).momentum?.peak).toBeUndefined();
      p[24]++;
      p[48] = 107n * PRICE;
      expect(signal(p).momentum?.peak).toBeUndefined();
    });

    it('prices the pullback at the last close and applies the 6% regular floor even after alternatives', () => {
      // The last 24 closes have an upper quartile of 72 and a closing price of 90.
      const p = closes().fill(72n * PRICE);
      p[95] = 90n * PRICE;
      p[24] = 100n * PRICE;
      const repeat = (left: number, gain: bigint) => bid(p, left, 9000n, gain, 810n);
      expect(signal(p).momentum?.pullback).toBeUndefined();
      expect(signal(p, false).momentum?.pullback).toBe(p[95]);
      expect(repeat(120 * hour + 1, -1n)).toBe(149n);
      expect(repeat(120 * hour + 1, 0n)).toBe(139n);
      expect(repeat(120 * hour, 449n)).toBe(144n);
      expect(repeat(120 * hour, 450n)).toBe(134n);
      expect(repeat(24 * hour, 2250n)).toBe(149n);
      expect(repeat(24 * hour + 1, 2249n)).toBe(115n);
      expect(repeat(24 * hour + 1, 2250n)).toBe(114n);
      expect(repeat(97 * hour, 5399n)).toBe(114n);
      expect(repeat(97 * hour, 5400n)).toBe(149n);
      p[24]--;
      expect(signal(p, false).momentum?.pullback).toBeUndefined();
    });

    it('rejects invalid alternative prices and inconsistent execution clocks', () => {
      const reference = signal(closes(), false);
      const reentry = { policy, remainingMs: 72 * hour, settledGain: 10n };
      const price = (pullback: bigint, remainingMs = reentry.remainingMs) =>
        minimumEntryOutput(reference.price36, 18, 100n, 2n, 3n, reference.bufferPercent, reentry, {
          reference: { ...reference, momentum: { ...reference.momentum!, pullback } },
          remainingMs,
        });
      expect(() => price(0n)).toThrow('bots.errors.history');
      expect(() => price(PRICE, 72 * hour - 1)).toThrow('bots.errors.session');
    });
  });

  it.each(['momentum-range', 'momentum-swing'] as const)('prices %s at the fee, time and gain boundaries', (policy) => {
    expect(isMomentumPolicy(policy)).toBe(true);
    expect(quoteTermsKey(policy)).toBe('bots.studio.momentumTarget');
    const hour = 3_600_000;
    const prices = Array<bigint>(96).fill(100n * PRICE);
    prices[95] = 104n * PRICE;
    const reference = quoteReference(prices, range, policy, true);
    const entry = (fee: bigint, left: number) =>
      minimumEntryOutput(reference.price36, 18, 10000n, 600n, fee, reference.bufferPercent, undefined, {
        reference,
        remainingMs: left,
      });
    // The normal bid asks 127 units. A 6% shortfall on the order is allowed at the daily high.
    expect(entry(600n, 96 * hour + 1)).toBe(102n);
    expect(entry(601n, 96 * hour + 1)).toBe(128n);
    expect(entry(600n, 96 * hour)).toBe(127n);
    expect(() => entry(600n, 0)).toThrow('bots.errors.session');
    expect(() =>
      minimumEntryOutput(PRICE, 18, 100n, 1n, 1n, 5n, undefined, {
        reference: { price36: PRICE, bufferPercent: 5n },
        remainingMs: hour,
      })
    ).toThrow('bots.errors.strategy');
    const exit = (age: number, left: number, first: boolean, bank = 0n) =>
      minimumExitOutput(100n, 2n, 3n, policy, left, age, first, bank);
    expect(exit(18 * hour - 1, 48 * hour, true)).toBe(115n);
    expect(exit(18 * hour, 48 * hour, true)).toBe(105n);
    expect(exit(24 * hour - 1, 36 * hour, false)).toBe(117n);
    expect(exit(24 * hour, 36 * hour, false)).toBe(105n);
    expect(exit(0, 12 * hour, false)).toBe(105n);
    expect(exit(0, 6 * hour, false)).toBe(80n);
    expect(exit(48 * hour, 100 * hour, false, 59n)).toBe(117n);
    expect(exit(48 * hour, 100 * hour, false, 60n)).toBe(110n);
    expect(exit(60 * hour, 100 * hour, false)).toBe(110n);
  });

  it('requires a rising close and refuses a flat day even after a three-day rise', () => {
    const p = Array<bigint>(96).fill(100n * PRICE);
    const signal = (policy: QuotePolicy) => quoteReference(p, range, policy, true).momentum;
    p[95] = 102n * PRICE;
    expect(signal('momentum-range')?.firstHigh).toBe(p[95]);
    expect(signal('momentum-swing')?.firstHigh).toBeUndefined();
    p[95]--;
    expect(signal('momentum-range')?.firstHigh).toBeUndefined();
    p.fill(104n * PRICE, 72);
    expect(signal('momentum-swing')?.firstHigh).toBeUndefined();
    p[72] = 100n * PRICE;
    p[95] = 110n * PRICE;
    expect(signal('momentum-range')?.firstHigh).toBeUndefined();
    expect(signal('momentum-swing')?.quartile).toBe(100n * PRICE);
    p[95] = 140n * PRICE;
    p[0] = 140n * PRICE;
    expect(signal('momentum-range')?.firstHigh).toBeUndefined();
    expect(signal('momentum-swing')?.firstHigh).toBe(p[95]);
    p[95] = 150n * PRICE;
    expect(signal('momentum-swing')?.firstHigh).toBeUndefined();
  });

  it.each(['reserve-range', 'reserve-swing'] as const)('checks %s at exact entry and exit boundaries', (policy) => {
    const hour = 3_600_000;
    expect(isReservePolicy(policy)).toBe(true);
    expect(isSessionPolicy(policy)).toBe(true);
    expect(quoteTermsKey(policy)).toBe('bots.studio.reserveTarget');
    const entry = (settledGain: bigint, remainingMs = 96 * hour) =>
      minimumEntryOutput(PRICE, 18, 101n, 2n, 3n, 5n, { policy, remainingMs, settledGain });
    expect(entry(0n, 96 * hour + 1)).toBe(112n);
    expect(entry(0n)).toBe(137n);
    expect(entry(-5n)).toBe(142n);
    expect(entry(30n)).toBe(112n);
    expect(() => entry(0n, 0)).toThrow('bots.errors.session');
    const exit = (first: boolean, age: number, remaining = 36 * hour + 1) =>
      minimumExitOutput(201n, 2n, 3n, policy, remaining, age, first);
    expect(exit(true, 96 * hour - 1)).toBe(227n);
    expect(exit(true, 96 * hour)).toBe(206n);
    expect(exit(false, 60 * hour - 1)).toBe(231n);
    expect(exit(false, 60 * hour)).toBe(217n);
    expect(exit(false, 1, 36 * hour)).toBe(206n);
    expect(exit(true, 96 * hour, 36 * hour)).toBe(206n);
    expect(exit(true, 1, 6 * hour + 1)).toBe(206n);
    expect(exit(true, 1, 6 * hour)).toBe(156n);
    expect(() => exit(false, 1, 0)).toThrow('bots.errors.session');
  });

  it('requires travel inside the last day and treats the reserve swing peak as a first-fill exception', () => {
    const prices = Array<bigint>(96).fill(100n * PRICE);
    const high = 120n * PRICE;
    const ref = (policy: QuotePolicy = 'reserve-range', first = true) => quoteReference(prices, range, policy, first);
    prices[71] = high;
    prices[95] = high;
    expect(ref()).toEqual({ price36: high, bufferPercent: 5n });
    prices.fill(high, 89);
    expect(ref().bufferPercent).toBe(4n);
    prices[95] = 100n * PRICE + 1n;
    expect(ref().bufferPercent).toBe(5n);
    prices[95]--;
    expect(ref().bufferPercent).toBe(2n);
    expect(ref('reserve-range', false).bufferPercent).toBe(5n);
    prices[95] = high + 1n;
    expect(ref()).toEqual({ price36: high, bufferPercent: 10n });
    expect(ref('reserve-swing')).toEqual({ price36: high + 1n, bufferPercent: 8n });
    expect(ref('reserve-swing', false)).toEqual(ref());
    prices[0] = high + 2n;
    expect(ref('reserve-swing')).toEqual(ref());
    prices[95] = 150n * PRICE;
    expect(ref('reserve-swing').bufferPercent).toBe(25n);
  });

  it.each(['session-pulse', 'session-swing'] as const)('switches %s at exact time and fee boundaries', (policy) => {
    const hour = 3_600_000;
    expect(isSessionPolicy(policy)).toBe(true);
    expect(quoteTermsKey(policy)).toBe('bots.studio.sessionTarget');
    expect(quotePhase(policy, 12 * hour + 1)).toBe('regular');
    expect(quotePhase(policy, 12 * hour)).toBe('exit-only');
    expect(quotePhase(policy, 6 * hour + 1)).toBe('exit-only');
    expect(quotePhase(policy, 6 * hour)).toBe('settle');
    expect(minimumExitOutput(101n, 2n, 3n, policy)).toBe(119n);
    expect(minimumExitOutput(101n, 2n, 3n, policy, 7 * hour, 60 * hour - 1)).toBe(119n);
    expect(minimumExitOutput(101n, 2n, 3n, policy, 7 * hour, 60 * hour)).toBe(112n);
    expect(minimumExitOutput(101n, 2n, 3n, policy, 6 * hour, 1)).toBe(81n);
    for (const invalid of [0, -1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => quotePhase(policy, invalid)).toThrow('bots.errors.session');
      expect(quotePhase('swing-return', invalid)).toBe('regular');
      expect(minimumExitOutput(101n, 2n, 3n, policy, 7 * hour, invalid)).toBe(119n);
    }
  });

  it('uses the first pulse purchase only on moderate daily ranges and checks a fresh peak over the entire lookback', () => {
    const prices = Array<bigint>(96).fill(100n * PRICE);
    const pulse = (first = true) => quoteReference(prices, range, 'session-pulse', first);
    const swing = () => quoteReference(prices, range, 'session-swing');
    expect(pulse()).toEqual({ price36: 100n * PRICE, bufferPercent: 15n });
    prices[84] = 112n * PRICE;
    expect(pulse()).toEqual({ price36: prices[84], bufferPercent: 2n });
    expect(pulse(false).bufferPercent).toBe(5n);
    prices[84] = 120n * PRICE;
    expect(pulse().bufferPercent).toBe(2n);
    prices[84]++;
    expect(pulse()).toEqual({ price36: 100n * PRICE, bufferPercent: 10n });
    expect(swing()).toEqual({ price36: prices[84], bufferPercent: 5n });
    prices[0] = prices[84] + 1n;
    expect(swing().bufferPercent).toBe(10n);
    prices[0] = 100n * PRICE;
    prices[83] = prices[84] + 1n;
    expect(swing().bufferPercent).toBe(10n);
    prices[95] = 150n * PRICE;
    expect(swing()).toEqual({ price36: 100n * PRICE, bufferPercent: 25n });
    expect(pulse()).toEqual(swing());
  });

  it('uses exactly the trailing window and keeps a buffer on flat or weak paths', () => {
    const closes = Array<bigint>(96).fill(100n * PRICE);
    const ref = (data: bigint[]) => quoteReference(data, range, 'range-switch');
    expect(ref([10_000n * PRICE, ...closes])).toEqual({ price36: 100n * PRICE, bufferPercent: 5n });
    // 2 up and 3 down is exactly 40%, including the move 72 hours ago.
    closes[23] = 98n * PRICE;
    closes[95] = 97n * PRICE;
    expect(ref(closes).bufferPercent).toBe(5n);
    closes[23] -= 1n;
    expect(ref(closes)).toEqual({ price36: (9595n * PRICE - 1n) / 96n, bufferPercent: 0n });
    expect(quoteReference(closes, range, 'active-range')).toEqual({ price36: 100n * PRICE, bufferPercent: 0n });
    const ranked = Array.from({ length: 96 }, (_, i) => BigInt(1095 - i) * PRICE);
    expect(quoteReference(ranked, range, 'active-range').price36).toBe(1071n * PRICE);
    expect(ranked[0]).toBe(1095n * PRICE);
  });

  it('switches on the exact 15% boundary and uses the lower median unless the five-hour change is positive', () => {
    const day = Array.from({ length: 24 }, (_, i) => BigInt(1000 + i * 5) * PRICE);
    day[23] = 1150n * PRICE - 1n;
    const closes = [...Array<bigint>(72).fill(1000n * PRICE), ...day];
    expect(quoteReference(closes, range, 'range-switch').bufferPercent).toBe(0n);
    closes[95]++;
    expect(quoteReference(closes, range, 'range-switch')).toEqual({ price36: 1085n * PRICE, bufferPercent: 15n });
    [closes[90], closes[95]] = [closes[95], closes[90]];
    expect(quoteReference(closes, range, 'range-switch')).toEqual({ price36: 1055n * PRICE, bufferPercent: 15n });
    expect(quoteReference(closes, range, 'active-range')).toEqual({ price36: 1085n * PRICE, bufferPercent: 15n });
  });

  it.each(['swing-return', 'swing-premium'] as const)('changes %s bids at exact daily boundaries', (policy) => {
    const closes = [...Array<bigint>(72).fill(140n * PRICE), ...Array<bigint>(24).fill(100n * PRICE)];
    const ref = () => quoteReference(closes, range, policy);
    closes[92] = 112n * PRICE - 1n;
    expect(ref()).toEqual({ price36: 140n * PRICE, bufferPercent: 15n });
    closes[92]++;
    expect(ref()).toEqual({ price36: 100n * PRICE, bufferPercent: 15n });
    closes[92] = 150n * PRICE - 1n;
    expect(ref().bufferPercent).toBe(15n);
    closes[92]++;
    expect(ref().bufferPercent).toBe(policy === 'swing-premium' ? 20n : 15n);
    expect(xorTargetReached(policy, 10n, 20n)).toBe(false);
  });

  it('waives the cushion on a rebound or a lower high only in the recent half of the window', () => {
    const closes = Array<bigint>(96).fill(100n * PRICE);
    const ref = () => quoteReference([900n * PRICE, ...closes], range, 'swing-return');
    expect(ref().bufferPercent).toBe(15n);
    closes[95] = 110n * PRICE - 1n;
    expect(ref().bufferPercent).toBe(15n);
    closes[95]++;
    expect(ref().bufferPercent).toBe(0n);
    closes.fill(85n * PRICE);
    closes[47] = 100n * PRICE - 1n;
    expect(ref().bufferPercent).toBe(15n);
    closes[47]++;
    expect(ref().bufferPercent).toBe(0n);
    closes[48] = 100n * PRICE;
    expect(ref().bufferPercent).toBe(15n);
  });

  it.each([['constructor'], ['toString'], [['swing-premium']]])(
    'rejects invalid persisted policies %j without coercion',
    (raw) => {
      const policy = raw as QuotePolicy;
      expect(() => quoteTargetWindow(range, policy)).toThrow('bots.errors.strategy');
      expect(() => minimumExitOutput(1n, 0n, 0n, policy)).toThrow('bots.errors.strategy');
    }
  );

  it('rejects missing data, invalid policies and incompatible conditions before pricing', () => {
    const unknown = 'unknown' as QuotePolicy;
    const closes = Array<bigint>(95).fill(PRICE);
    expect(() => quoteReference(closes, range, 'range-switch')).toThrow('bots.errors.history');
    expect(() => quoteReference([0n, ...closes], range, 'active-range')).toThrow('bots.errors.history');
    expect(() => quoteTargetWindow(range, unknown)).toThrow('bots.errors.strategy');
    expect(() => minimumExitOutput(1n, 0n, 0n, unknown)).toThrow('bots.errors.strategy');
    expect(() => minimumEntryOutput(PRICE, 18, 1n, 0n, 0n, -1n)).toThrow('bots.errors.amount');
    expect(() => quoteTargetWindow({ ...range, exit: range.entry }, 'active-range')).toThrow('bots.errors.strategy');
    expect(() => quoteTargetWindow(range)).toThrow('bots.errors.strategy');
    for (const window of [95, 193]) {
      expect(() =>
        quoteTargetWindow(
          { ...range, entry: { operator: 'all', conditions: [{ ...range.entry.conditions[0], window }] } },
          'range-switch'
        )
      ).toThrow('bots.errors.strategy');
    }
  });

  it('compares the cash target without rounding the gain down to a fractional unit', () => {
    expect(xorTargetReached('active-range', 11n, 12n)).toBe(false);
    expect(xorTargetReached('active-range', 11n, 13n)).toBe(true);
    expect(xorTargetReached('range-switch', 10n, 11n)).toBe(false);
  });

  it('shows matching terms for the saved policy and rounds the net target up', () => {
    expect(quoteTermsKey()).toBe('bots.studio.quoteTarget');
    expect(quoteTermsKey('swing-return')).toBe('bots.studio.swingReturnTarget');
    expect(quoteTermsKey('swing-premium')).toBe('bots.studio.swingPremiumTarget');
    expect(minimumExitOutput(101n, 1n, 2n, 'swing-return')).toBe(107n);
    expect(minimumExitOutput(101n, 1n, 2n, 'swing-premium')).toBe(113n);
    expect(quoteTermsKey('range-switch')).toBe('bots.studio.rangeSwitchTarget');
    expect(quoteTermsKey('active-range')).toBe('bots.studio.activeRangeTarget');
    expect(minimumExitOutput(19n, 1n, 3n, 'range-switch')).toBe(25n);
    expect(minimumExitOutput(19n, 1n, 3n, 'active-range')).toBe(24n);
    expect(minimumEntryOutput(PRICE, 18, 19n, 1n, 3n, 0n)).toBe(23n);
    expect(minimumEntryOutput(PRICE, 18, 19n, 1n, 3n, 15n)).toBe(26n);
  });

  it('converts a signal mean to token units and rounds every minimum up', () => {
    expect(minimumEntryOutput(PRICE / 4n, 6, 2n * XOR, XOR / 10n, XOR / 5n)).toBe(10_000_000n);
    expect(minimumEntryOutput(PRICE / 4n, 6, 2n * XOR, XOR / 10n + 1n, XOR / 5n)).toBe(10_000_001n);
    expect(minimumEntryOutput(PRICE, 18, 11n, 1n, 2n)).toBe(16n);
    expect(minimumExitOutput(2n * XOR, XOR / 10n, XOR / 5n)).toBe((24n * XOR) / 10n);
    expect(minimumExitOutput(21n, 1n, 2n)).toBe(26n);
  });
  it('checks the full 24-hour rise and the latest 24-close range without rounding either boundary', () => {
    const prices = [100n * PRICE, ...Array<bigint>(23).fill(105n * PRICE), 105n * PRICE];
    prices[1] = (315n * PRICE) / 2n;
    // The oldest point anchors the rise but does not count toward the range.
    expect(superSmartExitTrend(prices)).toBe(true);
    expect(superSmartExitTrend(prices.slice(1))).toBe(false);
    expect(superSmartExitTrend([prices[0] + 1n, ...prices.slice(1)])).toBe(false);
    expect(superSmartExitTrend([prices[0], prices[1] + 1n, ...prices.slice(2)])).toBe(false);
    expect(superSmartExitTrend([prices[0], 0n, ...prices.slice(2)])).toBe(false);
  });

  it('caps eligible Super Smart repeat sales at 5% after fees without raising lower floors', () => {
    const h = 3_600_000;
    const minimum = (gain: bigint, age = 12 * h, left = 100 * h) =>
      minimumExitOutput(100n, 4n, 5n, 'super-smart', left, age, false, gain, true);
    expect(minimum(0n)).toBe(114n);
    expect(minimum(29n)).toBe(114n);
    expect(minimum(-1n)).toBe(121n);
    expect(minimum(30n)).toBe(121n);
    expect(minimum(0n, 12 * h - 1)).toBe(121n);
    expect(minimum(0n, 24 * h)).toBe(112n);
    expect(minimum(0n, 12 * h, 12 * h)).toBe(109n);
    expect(minimum(0n, 12 * h, 6 * h)).toBe(84n);
    expect(minimumExitOutput(100n, 4n, 5n, 'super-smart', 100 * h, 12 * h, true, 0n, true)).toBe(119n);
    expect(minimumExitOutput(100n, 4n, 5n, 'super-smart', 100 * h, 12 * h, false, 0n)).toBe(121n);
    expect(minimumExitOutput(100n, 4n, 5n, 'smart', 100 * h, 12 * h, false, 0n, true)).toBe(121n);
  });

  it('rejects invalid prices, precision, missing principal and negative fees', () => {
    expect(() => minimumEntryOutput(0n, 18, 1n, 0n, 0n)).toThrow('bots.errors.amount');
    expect(() => minimumEntryOutput(PRICE, 37, 1n, 0n, 0n)).toThrow('bots.errors.amount');
    expect(() => minimumExitOutput(0n, 0n, 0n)).toThrow('bots.errors.amount');
    expect(() => minimumExitOutput(1n, 0n, -1n)).toThrow('bots.errors.amount');
  });
});
