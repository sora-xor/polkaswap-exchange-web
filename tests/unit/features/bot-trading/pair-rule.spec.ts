import { describe, expect, it } from 'vitest';
import {
  PAIR_EXIT_BPS,
  PAIR_HOUR_MS,
  PAIR_IMPACT_BPS,
  PAIR_MARGIN_BPS,
  PAIR_POOL_SHARE_BPS,
  PAIR_SLOW_QUOTE_MS,
  PAIR_WINDOW,
  decidePair,
  fitsPairMinimum,
  pairAverage,
  pairBuy,
  pairBuyLifetimeMs,
  pairExitCap,
  pairDipLevel,
  pairDipEndMs,
  usesPairQuietAdvance,
  usesPairBalancedDip,
  usesPairQuietRecovery,
  usesPairConfirmedEntry,
  usesPairRebound,
  usesPairFloorBreak,
  usesPairNarrowWatch,
  usesPairTurn,
  usesPairFlatRetest,
  canWatchPairDip,
  pairResumedSale,
  usesPairRetryChecks,
  usesPairSupport,
  pairSaleConfirmMs,
  waitForPairReentry,
  pairDipHours,
  pairDipRange,
  pairWatchEndMs,
  pairWatchStartMs,
  allowsWatchedSale,
  pairExtensionMinimum,
  pairFeesAhead,
  waitForPairRetry,
  pairLevel,
  pairOrder,
  pairPoolAt,
  pairPrice,
  pairPurchaseLimit,
  pairRecovery,
  pairRoot,
  pairSaleImpact,
  pairSaleLimit,
  pairSell,
  pairTarget,
  paysForLot,
  planPairEntry,
  usesFreshPairSale,
  usesPairDeadline,
  watchesPairSale,
  type PairPool,
} from '@/features/bot-trading/pair-rule';

const XOR = 10n ** 18n;
const costs = { buyFee: XOR / 10n, sellFee: XOR / 10n, slippageBps: 50n };
/** The XOR/DAI pool of September 2026, in rounded reserves. */
const pool: PairPool = { xor: 80n * XOR, token: 430n * XOR };
/** An average that is `percent` above the pool's price now. */
const above = (percent: bigint, base = pool) => (pairPrice(base) * (100n + percent)) / 100n;

describe('Smart pair rule', () => {
  describe('Smart v28', () => {
    const policy = 'pair-v28';
    const quote = { xor: 80n * XOR, token: 320n * XOR };
    const close = pairPrice(quote);

    it('preserves flat retests and only shortens the initial stable-floor window on new reviews', () => {
      expect(['pair-v26', 'pair-v27', policy, 'unknown'].map(usesPairFlatRetest)).toEqual([false, true, true, false]);
      const closes = [
        ...Array.from({ length: 24 }, (_, i) => (i % 2 ? 115n : 125n)),
        ...Array<bigint>(12).fill(115n),
        ...Array<bigint>(6).fill(112n),
        ...Array<bigint>(5).fill(108n),
        100n,
      ];
      for (const hours of [193, 216, 217])
        expect(pairLevel(closes, policy, false, hours)?.sizing.quoteCheck).toMatchObject({
          waitForMs: 120000,
          lifetime: 180000,
          minimumHours: 192,
          extended: true,
        });
      expect(pairLevel(closes, policy, false, 192)?.price).toBe(116n);
      expect(pairLevel(closes, policy, false, 193, true)?.price).toBe(116n);
      expect(pairLevel(closes, policy, false, 193, false, 0, undefined, true)?.price).toBe(116n);
      expect(pairLevel(closes, 'pair-v27', false, 216)?.price).toBe(116n);
      expect(pairLevel(closes, 'pair-v27', false, 217)?.sizing.quoteCheck?.minimumHours).toBe(216);
    });

    it.each([
      ['pair-v27', 353n, 424n, 565n],
      [policy, 400n, 480n, 636n],
    ] as const)(
      'caps %s pullbacks, discounted first retests and confirmed rising repeats independently',
      (version, pullback, first, rising) => {
        const shallow = pairDipLevel(
          {
            kind: 'pullback',
            average: above(12n, quote),
            close: above(4n, quote),
            high: above(23n, quote),
            low: (close * 97n) / 100n,
          },
          quote,
          3000000,
          version
        )!;
        const range = {
          kind: 'retest',
          close: above(6n, quote),
          average: above(10n, quote),
          high: above(25n, quote),
          low: (close * 96n) / 100n,
        } as const;
        const discounted = pairDipLevel(range, quote, 240000, version)!;
        const repeat = {
          ...range,
          close,
          average: above(5n, quote),
          risingTarget: above(40n, quote),
          repeatOnly: true,
        } as const;
        const confirmed = pairDipLevel(repeat, quote, 240000, version, true)!;
        expect(pairDipLevel(repeat, quote, 240000, version, false)).toBeUndefined();
        for (const [level, amount] of [
          [shallow, pullback],
          [discounted, first],
          [confirmed, rising],
        ] as const) {
          const entry = planPairEntry(quote, level.price, 8n * XOR, costs, level.sizing)!;
          expect(entry.order).toBe(amount * 10n ** 16n);
          expect(entry.recovered).toBeGreaterThanOrEqual(pairTarget(entry.order, costs.buyFee));
          expect(planPairEntry(quote, level.price, 8n * XOR, costs, { ...level.sizing, maxTokens: 1n })).toBeNull();
        }
        const below = pairDipLevel({ ...range, average: range.average - 1n }, quote, 240000, version)!;
        expect(planPairEntry(quote, below.price, 8n * XOR, costs, below.sizing)?.order).toBe(424n * 10n ** 16n);
        const nearMean = { ...shallow.sizing, basePrice: range.average - 1n };
        expect(planPairEntry(quote, shallow.price, 8n * XOR, costs, nearMean)?.order).toBe(353n * 10n ** 16n);
      }
    );
  });

  describe('Smart v27', () => {
    const policy = 'pair-v27';
    const flat = (n: number, p: bigint) => Array<bigint>(n).fill(p);
    const alternating = (n: number, a: bigint, b: bigint) => Array.from({ length: n }, (_, i) => (i % 2 ? a : b));

    it('keeps the versioned confirmation and the first recovery window separate from retries', () => {
      expect(['pair-v25', 'pair-v26', policy, 'unknown'].map(usesPairTurn)).toEqual([false, true, true, false]);
      const closes = [
        ...alternating(24, 180n, 150n),
        ...flat(12, 145n),
        ...flat(6, 120n),
        ...flat(3, 115n),
        95n,
        98n,
        100n,
      ];
      for (const hours of [61, 72, 96])
        expect(pairLevel(closes, policy, false, hours)?.sizing.quoteCheck).toMatchObject({
          confirmedTurn: true,
          minimumHours: 60,
          waitForMs: 120000,
          lifetime: 180000,
        });
      for (const hours of [60, 97])
        expect(pairLevel(closes, policy, false, hours)?.sizing.quoteCheck?.confirmedTurn).toBeUndefined();
      expect(
        pairLevel(closes, policy, false, 72, false, 0, undefined, true)?.sizing.quoteCheck?.confirmedTurn
      ).toBeUndefined();
      expect(pairLevel(closes, 'pair-v26', false, 72)?.sizing.quoteCheck?.confirmedTurn).toBeUndefined();
    });

    it('limits a late flat retest to a first purchase in an active rising range', () => {
      const closes = [...alternating(24, 94n, 106n), ...flat(12, 100n), ...flat(9, 108n), 115n, 100n, 100n];
      expect(pairLevel(closes, policy, false, 61)).toMatchObject({
        sizing: {
          partialRecovery: true,
          quoteCheck: { flatRetest: true, limitRise: true, extended: false, lifetime: 180000, minimumHours: 60 },
        },
      });
      expect(pairLevel(closes, policy, false, 60)).toBeUndefined();
      expect(pairLevel(closes, 'pair-v26', false, 61)).toBeUndefined();
      expect(pairLevel(closes, policy, false, 61, true)?.sizing.quoteCheck?.flatRetest).toBeUndefined();
      expect(
        pairLevel(closes, policy, false, 61, false, 0, undefined, true)?.sizing.quoteCheck?.flatRetest
      ).toBeUndefined();
      expect(
        pairLevel([...flat(24, 100n), ...closes.slice(24)], policy, false, 61)?.sizing.quoteCheck?.flatRetest
      ).toBeUndefined();
    });

    it('allows a deeper pullback at the range cap only at a 20% mean premium', () => {
      const quote = { xor: 120n * XOR, token: 480n * XOR };
      const price = pairPrice(quote);
      const range = {
        kind: 'pullback',
        average: (price * 120n) / 100n,
        high: (price * 125n) / 100n,
        low: (price * 99n) / 100n,
        close: (price * 104n) / 100n,
      } as const;
      for (const [version, amount] of [
        ['pair-v26', 512n],
        [policy, 692n],
      ] as const) {
        const level = pairDipLevel(range, quote, 3000000, version, true)!;
        expect(planPairEntry(quote, level.price, 8n * XOR, costs, level.sizing)?.order).toBe(amount * 10n ** 16n);
      }
      expect(
        pairDipLevel({ ...range, average: range.average - 1n }, quote, 3000000, policy, true)?.sizing.quoteCheck
          ?.supportedRange
      ).toBeUndefined();
    });

    it('uses a quiet plateau only when the target stays inside the traded range', () => {
      const closes = [...flat(24, 11500n), ...flat(11, 13300n), ...flat(12, 11600n), 10000n];
      expect(pairLevel(closes, 'pair-v26', false, 120)?.sizing.quoteCheck?.supportedDip).toBe(false);
      expect(pairLevel(closes, policy, false, 190)?.sizing.quoteCheck?.supportedDip).toBe(false);
      for (const value of [11541n, 11542n, 11600n, 11658n, 11659n]) {
        const window = [...closes];
        window[43] = value;
        expect(pairLevel(window, policy, false, 120)?.sizing.quoteCheck?.supportedDip).toBe(
          value >= 11542n && value <= 11658n
        );
      }
      const crash = [...flat(24, 118n), ...flat(17, 125n), ...flat(6, 135n), 100n];
      expect(pairLevel(crash, policy, false, 120)?.sizing.quoteCheck?.supportedDip).toBe(false);
    });

    it('reassesses a sharp plateau breakout only on a young first lot with time to recover', () => {
      const closes = [
        ...alternating(24, 100n, 80n),
        ...flat(12, 85n),
        ...flat(5, 90n),
        80n,
        97n,
        98n,
        97n,
        97n,
        97n,
        100n,
      ];
      expect(pairLevel(closes, policy, true, 72, false, 5)).toBeUndefined();
      expect(pairLevel(closes, 'pair-v26', true, 72, false, 5)?.price).toBe(93n);
      expect(pairLevel(closes, policy, true, 72, false, 6)?.price).toBe(93n);
      expect(pairLevel(closes, policy, true, 48, false, 5)?.price).toBe(89n);
      closes[44] = 96n;
      expect(pairLevel(closes, policy, true, 72, false, 5)).toBeDefined();
    });

    it('preserves the last day for exits and limits the extension to young repeat lots', () => {
      const closes = [...alternating(24, 80n, 98n), ...flat(17, 100n), ...flat(6, 95n), 99n];
      for (const left of [25, 48, 49]) expect(pairLevel(closes, policy, true, left, true, 23)).toBeUndefined();
      expect(pairLevel(closes, policy, true, 24, true, 23)?.price).toBe(93n);
      expect(pairLevel(closes, policy, true, 48, true, 24)?.price).toBe(93n);
      expect(pairLevel(closes, 'pair-v26', true, 48, true, 23)?.price).toBe(93n);
    });
  });

  describe('Smart v26', () => {
    const policy = 'pair-v26';
    const flat = (n: number, p: bigint) => Array<bigint>(n).fill(p);
    const alternating = (n: number, a: bigint, b: bigint) => Array.from({ length: n }, (_, i) => (i % 2 ? a : b));

    it('checks the fee-adjusted minimum at the pool share boundary without weakening the ordinary floor', () => {
      expect(['pair-v24', 'pair-v25', policy].map(usesPairNarrowWatch)).toEqual([false, true, true]);
      const depth = { xor: 17n * XOR, token: 30n * XOR };
      const minimum = (204n * XOR) / 100n;
      expect(fitsPairMinimum(depth, minimum)).toBe(true);
      expect(fitsPairMinimum({ ...depth, xor: depth.xor - 1n }, minimum)).toBe(false);
      expect(fitsPairMinimum(depth, 0n)).toBe(false);
      expect(fitsPairMinimum(pool, 8n * XOR + 1n)).toBe(false);
    });

    it('avoids a first volatile decline in limited depth without blocking a deeper pool', () => {
      const closes = [...alternating(24, 180n, 125n), ...flat(12, 135n), ...flat(6, 130n), ...flat(5, 110n), 100n];
      const shallow = { xor: 30n * XOR, token: 30n * XOR };
      expect(pairLevel(closes, policy, false, 288, false, 0, shallow)).toBeUndefined();
      expect(pairLevel(closes, 'pair-v25', false, 288, false, 0, shallow)?.price).toBe(180n);
      expect(pairLevel(closes, policy, false, 288, false, 0, { ...shallow, xor: 40n * XOR })?.price).toBe(180n);
    });

    it('waits for the mean on a young recovery after two equal lows', () => {
      const closes = [...alternating(24, 150n, 115n), ...flat(19, 100n), 75n, 75n, 80n, 90n, 100n];
      expect(pairLevel(closes, policy, true, 288, false, 3)?.price).toBe(114n);
      expect(pairLevel(closes, policy, true, 288, false, 6)?.price).toBe(100n);
      expect(pairLevel(closes, 'pair-v25', true, 288, false, 3)?.price).toBe(100n);
    });

    it('requires two small advances after a crash before targeting a partial recovery on day four', () => {
      const closes = [
        ...alternating(24, 180n, 150n),
        ...flat(12, 145n),
        ...flat(6, 120n),
        ...flat(3, 115n),
        95n,
        98n,
        100n,
      ];
      for (const remaining of [73, 96])
        expect(pairLevel(closes, policy, false, remaining)).toMatchObject({
          price: 129n,
          sizing: {
            partialRecovery: true,
            quoteCheck: { minimumHours: 72, waitForMs: 120000, lifetime: 180000, limitRise: true, extended: false },
          },
        });
      for (const remaining of [72, 97]) expect(pairLevel(closes, policy, false, remaining)?.price).toBe(191n);
      expect(pairLevel(closes, 'pair-v25', false, 73)?.price).toBe(191n);
    });

    it('skips a steep new low and a weakening volatile plateau late in a run', () => {
      const floor = [...Array.from({ length: 24 }, (_, i) => 152n + BigInt(i)), ...flat(23, 150n), 100n];
      expect(pairLevel(floor, policy, false, 144)).toBeUndefined();
      expect(pairLevel(floor, policy, false, 145)?.price).toBe(201n);
      expect(pairLevel(floor, 'pair-v25', false, 144)?.price).toBe(169n);
      const volatile = [...alternating(24, 148n, 120n), ...flat(12, 130n), 86n, ...flat(10, 122n), 100n];
      expect(pairLevel(volatile, policy, false, 72)).toBeUndefined();
      expect(pairLevel(volatile, 'pair-v25', false, 72)?.price).toBe(134n);
    });

    it('takes a third rising close near the mean on a mature first lot near expiry', () => {
      const closes = [...alternating(24, 90n, 100n), ...flat(20, 98n), 96n, 97n, 98n, 100n];
      expect(pairLevel(closes, policy, true, 36, false, 49)?.price).toBe(100n);
      expect(pairLevel(closes, 'pair-v25', true, 36, false, 49)?.price).toBe(96n);
    });

    it('confines the extra wait in a contained recovery to day two of a first position', () => {
      const closes = [...alternating(24, 80n, 98n), ...flat(17, 100n), ...flat(6, 95n), 99n];
      for (const held of [24, 47]) expect(pairLevel(closes, policy, true, 49, false, held)).toBeUndefined();
      for (const held of [23, 48]) expect(pairLevel(closes, policy, true, 49, false, held)?.price).toBe(96n);
      expect(pairLevel(closes, policy, true, 49, true, 24)?.price).toBe(96n);
      expect(pairLevel(closes, policy, true, 48, false, 24)?.price).toBe(93n);
      expect(pairLevel(closes, 'pair-v25', true, 49, false, 24)?.price).toBe(96n);
    });

    it('drops the premium on a week-old first lot after a breakout or in the final twelve hours', () => {
      const start = [...alternating(24, 89n, 90n), ...flat(11, 94n)];
      const closes = [...start, ...alternating(13, 98n, 99n)];
      const breakout = [...start, ...alternating(7, 98n, 99n), 94n, ...flat(5, 99n)];
      expect(pairLevel(closes, policy, true, 13, false, 168)?.price).toBe(100n);
      expect(pairLevel(closes, policy, true, 12, false, 168)?.price).toBe(92n);
      expect(pairLevel(closes, policy, true, 49, false, 167)?.price).toBe(92n);
      expect(pairLevel(closes, policy, true, 49, true, 168)?.price).toBe(92n);
      expect(pairLevel(breakout, policy, true, 49, false, 168)?.price).toBe(92n);
      expect(pairLevel(closes, 'pair-v25', true, 49, false, 168)?.price).toBe(92n);
    });
  });

  describe('Smart v25', () => {
    const policy = 'pair-v25';
    const flat = (n: number, p: bigint) => Array<bigint>(n).fill(p);
    const alternating = (n: number, a: bigint, b: bigint) => Array.from({ length: n }, (_, i) => (i % 2 ? a : b));

    it('keeps the prior mean as the sizing basis after six flat highs', () => {
      expect(['pair-v23', 'pair-v24', policy].map(usesPairFloorBreak)).toEqual([false, true, true]);
      const closes = [...flat(24, 1160n), 1080n, ...flat(16, 1160n), ...flat(6, 1175n), 1000n];
      expect(pairLevel(closes, policy, false, 132)).toMatchObject({
        price: 1251n,
        sizing: { basePrice: 1156n, partialRecovery: true, quoteCheck: { minimumHours: 96 } },
      });
      expect(pairLevel(closes, 'pair-v24', false, 132)?.price).toBe(1211n);
      expect(pairLevel(closes, policy, false, 96)?.price).not.toBe(1251n);
      expect(pairLevel(closes, policy, false, 132, true)?.price).not.toBe(1251n);
    });

    it('requires confirmation of a deep first drop from a quiet plateau with over nine days left', () => {
      const closes = [...flat(24, 140n), ...flat(6, 150n), ...flat(3, 135n), ...flat(14, 150n), 100n];
      expect(pairLevel(closes, policy, false, 217)).toMatchObject({
        price: 185n,
        sizing: { basePrice: 143n, quoteCheck: { waitForMs: 120000, limitRise: true } },
      });
      expect(pairLevel(closes, policy, false, 216)?.sizing.quoteCheck?.waitForMs).toBeUndefined();
      expect(pairLevel(closes, 'pair-v24', false, 217)?.sizing.quoteCheck?.waitForMs).toBeUndefined();
    });

    it('limits the retry on a pullback to a single failed fee and the minimum order', () => {
      const closes = [
        ...alternating(24, 180n, 150n),
        ...flat(12, 135n),
        88n,
        ...flat(5, 101n),
        ...flat(4, 107n),
        108n,
        100n,
      ];
      const level = pairLevel(closes, policy, false, 49, false, 0, undefined, true);
      expect(level).toMatchObject({
        price: 180n,
        sizing: {
          basePrice: 141n,
          quoteCheck: {
            waitForMs: 120000,
            controlledRetry: true,
            coverRetry: true,
            minimumOnly: true,
            tryFeeMinimum: true,
          },
        },
      });
      expect(waitForPairRetry(closes, 1n, 1n, level)).toBe(false);
      expect(waitForPairRetry(closes, 2n, 1n, level)).toBe(true);
      expect(waitForPairRetry([], 1n, 1n, level)).toBe(true);
      expect(
        pairLevel(closes, policy, false, 48, false, 0, undefined, true)?.sizing.quoteCheck?.controlledRetry
      ).toBeUndefined();
    });

    it('only extends the narrow watch on a first dip from at least the average', () => {
      const range = pairDipRange([1000n, 918n, ...flat(46, 1000n)], policy)!;
      expect(range.kind).toBe('narrow');
      expect(pairDipHours(policy, range, false)).toBe(48);
      expect(pairDipHours('pair-v24', range, false)).toBe(72);
      expect(pairDipHours(policy, range, true)).toBe(72);
      expect(pairDipHours(policy, { ...range, close: range.average - 1n }, false)).toBe(72);
      expect(pairDipLevel(range, { xor: 905n, token: 10n ** 36n }, 3000000, policy)?.price).toBe(1104n);
    });

    it('requires a recent high and over a week for the stronger uptick projection', () => {
      const closes = [...flat(29, 119n), ...alternating(12, 104n, 116n), ...flat(5, 116n), 100n, 101n];
      expect(pairLevel(closes, policy, false, 216)).toMatchObject({
        price: 149n,
        sizing: { basePrice: 115n, quoteCheck: { supportedRange: true } },
      });
      expect(pairLevel(closes, 'pair-v24', false, 216)?.price).toBe(140n);
      expect(pairLevel(closes, policy, false, 168)?.price).toBe(140n);
    });

    it('applies distinct fee allowances to a confirmed rebound, high and discounted retest', () => {
      const unit = 10n ** 34n;
      const pool = { xor: 90n * XOR, token: 100n * XOR };
      const check = { close: 90n * unit, extended: true, limitRise: true, supportedDip: true };
      for (const [extra, old, updated] of [
        [{ supportedRange: true, rebound: true }, 600n, 675n],
        [{ minimumHours: 36 }, 450n, 525n],
        [{ discountedRetest: true, supportedPullback: true }, 480n, 525n],
        [{ supportedPullback: true }, 480n, 480n],
      ] as const) {
        for (const [version, amount] of [
          ['pair-v24', old],
          [policy, updated],
        ] as const) {
          const plan = planPairEntry(pool, 140n * unit, 8n * XOR, costs, {
            policy: version,
            basePrice: 95n * unit,
            quoteCheck: { ...check, ...extra },
          });
          expect(plan?.order).toBe(amount * 10n ** 16n);
        }
      }
      const range = { kind: 'retest', low: 90n, close: 100n, average: 105n, high: 120n } as const;
      const price = { xor: 95n, token: 10n ** 36n };
      expect(pairDipLevel(range, price, 240000, policy, true)?.sizing.quoteCheck?.discountedRetest).toBe(true);
      const quiet = { ...range, kind: 'pullback', repeatOnly: true, average: 110n } as const;
      expect(pairDipLevel(quiet, price, 3100000, policy, true)?.sizing.quoteCheck?.supportedRange).toBe(true);
      expect(pairDipLevel(quiet, price, 3100000, 'pair-v24', true)?.sizing.quoteCheck?.supportedRange).toBeUndefined();
    });

    it('waits at most six hours for a lower daily high during a volatile recovery', () => {
      const closes = [...alternating(23, 116n, 104n), ...flat(20, 100n), 110n, ...flat(4, 100n)].map((p) => p * 100n);
      expect(pairLevel(closes, policy, true, 49, true, 5)?.price).toBe(11000n);
      expect(pairLevel(closes, 'pair-v24', true, 49, true, 5)?.price).toBe(10487n);
      expect(pairLevel(closes, policy, true, 48, true, 5)?.price).toBe(10487n);
      expect(pairLevel(closes, policy, true, 49, true, 6)?.price).toBe(10487n);
    });
  });

  describe('Smart v24', () => {
    const flat = (n: number, p: bigint) => Array<bigint>(n).fill(p);
    const alternating = (n: number, a: bigint, b: bigint) => Array.from({ length: n }, (_, i) => (i % 2 ? a : b));
    const quote = (xor: bigint) => ({ xor, token: 10n ** 36n });

    it('reserves a small rebound in a rising market for the first paid retry', () => {
      expect(['pair-v22', 'pair-v23', 'pair-v24'].map(usesPairRebound)).toEqual([false, true, true]);
      const closes = [
        ...alternating(24, 120n, 101n),
        ...flat(12, 110n),
        ...flat(6, 146n),
        160n,
        140n,
        140n,
        140n,
        116n,
        100n,
      ];
      const range = pairDipRange(closes, 'pair-v24')!;
      expect(range).toMatchObject({ kind: 'retest', retryOnly: true, risingRetry: true });
      expect(pairDipRange(closes, 'pair-v23')).toBeUndefined();
      expect(pairLevel(closes, 'pair-v24', false, 100, false, 0, undefined, true)).toBeUndefined();
      expect(pairDipHours('pair-v24', range, false)).toBe(48);
      expect(canWatchPairDip('pair-v23', range, false, true)).toBe(false);
      expect(canWatchPairDip('pair-v24', range, true, true)).toBe(false);
      expect(canWatchPairDip('pair-v24', range, false, false)).toBe(false);
      expect(canWatchPairDip('pair-v24', { ...range, retryOnly: undefined }, false, true)).toBe(false);
      const level = (n: bigint) => pairDipLevel(range, quote(n), 294000, 'pair-v24', false, true);
      expect(level(100n)).toBeUndefined();
      expect(level(101n)).toMatchObject({ price: 152n, sizing: { basePrice: 117n, quoteCheck: { coverRetry: true } } });
      expect(level(103n)?.price).toBe(152n);
      expect(level(104n)).toBeUndefined();
    });

    it('requires a second discount after an extended rise and caps a first reversal at the minimum', () => {
      const prices = [...flat(41, 70n), 101n, 104n, 107n, 110n, 112n, 119n, 100n];
      const range = pairDipRange(prices, 'pair-v24')!;
      expect(range).toMatchObject({ kind: 'retest', reversal: true });
      expect(canWatchPairDip('pair-v23', range, false, false)).toBe(false);
      expect(canWatchPairDip('pair-v24', range, true, false)).toBe(false);
      expect(canWatchPairDip('pair-v24', range, false, true)).toBe(false);
      const retest = (n: bigint) => pairDipLevel(range, quote(n), 240000, 'pair-v24');
      expect(retest(96n)).toBeUndefined();
      expect(retest(95n)?.sizing.quoteCheck?.minimumOnly).toBe(true);
      expect(retest(90n)?.price).toBe(97n);
      expect(retest(89n)).toBeUndefined();
    });

    it('confirms a floor break during the first five days and rechecks a flat sale after a week', () => {
      const closes = [...alternating(24, 125n, 115n), ...flat(12, 115n), ...flat(6, 112n), ...flat(5, 108n), 100n];
      expect(pairLevel(closes, 'pair-v24', false, 217)).toMatchObject({
        price: 150n,
        sizing: {
          basePrice: 116n,
          quoteCheck: { lifetime: 180000, minimumHours: 216, waitForMs: 120000, supportedDip: true },
        },
      });
      expect(pairLevel(closes, 'pair-v24', false, 216)?.price).toBe(116n);
      expect(pairLevel(closes, 'pair-v24', false, 217, true)?.price).toBe(116n);
      expect(pairLevel(closes, 'pair-v24', false, 217, false, 0, undefined, true)?.price).toBe(116n);
      expect(pairLevel(closes, 'pair-v23', false, 217)?.price).toBe(116n);
      expect(pairSaleConfirmMs('pair-v24', 168, 100n, 100n)).toBe(120000);
      expect(pairSaleConfirmMs('pair-v23', 168, 100n, 100n)).toBe(0);
      expect(pairSaleConfirmMs('pair-v24', 167, 100n, 100n)).toBe(0);
      expect(pairSaleConfirmMs('pair-v24', 168, 101n, 100n)).toBe(0);
    });

    it('holds late first entries to the ordinary mean and protects a retreat on the last day', () => {
      const drop = [...flat(46, 175n), 170n, 100n];
      expect(pairLevel(drop, 'pair-v24', false, 36)).toMatchObject({
        price: 173n,
        sizing: { partialRecovery: true, quoteCheck: { lifetime: 180000, minimumHours: 24 } },
      });
      expect(pairLevel(drop, 'pair-v24', false, 24)).toBeUndefined();
      expect(pairLevel(drop, 'pair-v24', false, 36, true)).toBeUndefined();
      expect(pairLevel(drop, 'pair-v23', false, 36)).toBeUndefined();
      const retreat = [...flat(23, 125n), 55n, ...alternating(21, 140n, 120n), 120n, 110n, 100n];
      expect(pairLevel(retreat, 'pair-v24', true, 15, false, 23)?.price).toBe(100n);
      expect(pairLevel(retreat, 'pair-v23', true, 15, false, 23)?.price).toBe(124n);
      expect(pairLevel(retreat, 'pair-v24', true, 15, false, 24)?.price).toBe(124n);
    });

    it('waits for a young repeat only while the correction has time to recover', () => {
      const prices = [100n, 115n, 100n, 115n, 100n, 115n, 100n, ...flat(35, 100n), 120n, 125n, 140n, 136n, 135n, 135n];
      expect(pairLevel(prices, 'pair-v24', true, 25, true, 15)).toBeUndefined();
      const resumed = [...prices.slice(0, -1), 136n];
      expect(pairLevel(resumed, 'pair-v24', true, 25, true, 15)?.price).toBe(104n);
      expect(pairLevel(prices, 'pair-v23', true, 25, true, 15)?.price).toBe(104n);
      expect(pairLevel(prices, 'pair-v24', true, 24, true, 15)?.price).toBe(104n);
      expect(pairLevel(prices, 'pair-v24', true, 25, true, 24)?.price).toBe(104n);
    });

    it('uses the pre-breakout floor for a supported repeat within the fee allowance', () => {
      const prices = [...alternating(28, 99n, 85n), ...flat(17, 95n), 78n, 84n, 100n].map((p) => p * 10n ** 34n);
      const pool = { xor: 90n * XOR, token: 100n * XOR };
      for (const [policy, amount] of [
        ['pair-v23', 447n],
        ['pair-v24', 480n],
        ['pair-v25', 480n],
        ['pair-v26', 600n],
        ['pair-v27', 600n],
        ['pair-v28', 600n],
      ] as const) {
        const range = pairDipRange(prices, policy)!;
        const level = pairDipLevel(range, pool, 3100000, policy, true)!;
        expect(planPairEntry(pool, level.price, 8n * XOR, costs, level.sizing)?.order).toBe(amount * 10n ** 16n);
        expect(pairDipLevel(range, pool, 3100000, policy)?.sizing.quoteCheck?.supportedPullback).toBeUndefined();
      }
      const range = { kind: 'retest', low: 90n, close: 100n, average: 105n, high: 120n } as const;
      expect(pairDipLevel(range, quote(95n), 240000, 'pair-v24', true)?.sizing.quoteCheck?.supportedPullback).toBe(
        true
      );
      expect(
        pairDipLevel(range, quote(96n), 240000, 'pair-v24', true)?.sizing.quoteCheck?.supportedPullback
      ).toBeUndefined();
      expect(
        pairDipLevel(range, quote(95n), 240000, 'pair-v23', true)?.sizing.quoteCheck?.supportedPullback
      ).toBeUndefined();
    });
  });

  describe('Smart v23', () => {
    const flat = (n: number, p: bigint) => Array<bigint>(n).fill(p);

    it('requires a first rebound from a broken floor and limits the order to the fee-balanced size', () => {
      expect(['pair-v21', 'pair-v22', 'pair-v23'].map(usesPairConfirmedEntry)).toEqual([false, true, true]);
      const closes = [
        ...flat(24, 123n),
        ...Array.from({ length: 12 }, (_, i) => (i % 2 ? 144n : 130n)),
        ...flat(6, 132n),
        ...flat(4, 125n),
        124n,
        100n,
      ].map((p) => p * 10n ** 34n);
      const range = pairDipRange(closes, 'pair-v23')!;
      expect(range).toMatchObject({ kind: 'retest', firstBounce: true });
      expect(pairLevel(closes, 'pair-v23', false, 210)).toBeUndefined();
      expect(pairLevel(closes, 'pair-v22', false, 210)).toBeDefined();
      expect(pairDipHours('pair-v23', range, false)).toBe(168);
      expect(canWatchPairDip('pair-v22', range, false, false)).toBe(false);
      expect(canWatchPairDip('pair-v23', range, true, false)).toBe(false);
      expect(canWatchPairDip('pair-v23', range, false, true)).toBe(false);
      const quote = (n: bigint) => ({ xor: (n * XOR) / 2n, token: 50n * XOR });
      const signal = (n: bigint, age = 180000) => pairDipLevel(range, quote(n), age, 'pair-v23');
      expect(signal(109n)).toBeUndefined();
      expect(signal(116n)).toBeUndefined();
      expect(signal(110n, 179999)).toBeUndefined();
      expect(signal(115n, 600000)).toBeUndefined();
      expect(signal(115n)?.sizing.partialRecovery).toBe(true);
      const level = signal(110n)!;
      expect(planPairEntry(quote(110n), level.price, 8n * XOR, costs, level.sizing)?.order).toBe((234n * XOR) / 100n);
      expect(
        planPairEntry(
          quote(110n),
          level.price,
          8n * XOR,
          { ...costs, buyFee: XOR / 5n, sellFee: XOR / 5n },
          level.sizing
        )
      ).toBeNull();
    });

    it('requires a live retest within half a percent in the last two to four days', () => {
      const closes = [...flat(34, 100n), ...flat(12, 117n), 100n, 101n].map((p) => p * 10n ** 34n);
      const level = pairLevel(closes, 'pair-v23', false, 96, true)!;
      const range = level.watch!;
      expect(range).toMatchObject({ kind: 'retest', repeatOnly: true, risingTarget: level.price });
      expect(pairLevel(closes, 'pair-v23', false, 97, true)?.watch).toBeUndefined();
      expect(pairLevel(closes, 'pair-v23', false, 48, true)).toBeUndefined();
      expect(pairLevel(closes, 'pair-v22', false, 96, true)?.watch).toBeUndefined();
      const quote = (n: bigint) => pairDipLevel(range, { xor: 101n * n, token: 1000000n }, 240000, 'pair-v23', true);
      expect(quote(9949n)).toBeUndefined();
      expect(quote(9950n)?.price).toBe(level.price);
      expect(quote(10050n)?.price).toBe(level.price);
      expect(quote(10051n)).toBeUndefined();
      expect(canWatchPairDip('pair-v23', range, false, false)).toBe(false);
    });

    it('uses the lower repeat projection when the six-hour mean supports an initial dip', () => {
      const w = [...flat(24, 112n), ...flat(17, 98n), 92n, ...flat(4, 101n), 100n, 100n];
      const range = pairDipRange(w, 'pair-v23')!;
      expect(range).toMatchObject({ kind: 'support', quietSupport: true });
      expect(pairDipRange(w, 'pair-v22')?.repeatOnly).toBe(true);
      const quote = { xor: 93n, token: 10n ** 36n };
      expect(pairDipLevel(range, quote, 3100000, 'pair-v23')?.price).toBe(113n);
      expect(pairDipLevel(range, quote, 3100000, 'pair-v22')).toBeUndefined();
    });

    it('uses the supported range allowance only on a deep repeat after a quiet decline', () => {
      const w = [...flat(46, 120n), 104n, 100n].map((p) => p * 10n ** 34n);
      const quote = { xor: 96n * XOR, token: 100n * XOR };
      const range = pairDipRange(w, 'pair-v23')!;
      for (const [policy, hundredths] of [
        ['pair-v22', 492n],
        ['pair-v23', 619n],
      ] as const) {
        const dip = pairDipLevel(range, quote, 3000000, policy, true)!;
        expect(planPairEntry(quote, dip.price, 8n * XOR, costs, dip.sizing)?.order).toBe((hundredths * XOR) / 100n);
      }
    });

    it('waits on a second drop after a slow sale and a flat quote after a sharp fall', () => {
      const w = [...flat(24, 180n), ...flat(22, 150n), 130n, 100n];
      const pause = (h: number, age: number) => waitForPairReentry(w, PAIR_HOUR_MS + age, 1n, 10n, h, 'pair-v23');
      expect(pause(120, 300000)).toBe(true);
      expect(pause(121, 300000)).toBe(false);
      expect(pause(120, 299999)).toBe(false);
      expect(waitForPairReentry(w, PAIR_HOUR_MS + 300000, 1n, 10n, 120, 'pair-v22')).toBe(false);
      const flatBreak = [...flat(35, 964n), ...flat(11, 1130n), 1000n, 1000n].map((p) => p * XOR);
      expect(pairLevel(flatBreak, 'pair-v23', false, 120, true)).toBeUndefined();
      expect(pairLevel(flatBreak, 'pair-v23', false, 121, true)).toBeDefined();
      expect(pairLevel(flatBreak, 'pair-v22', false, 120, true)).toBeDefined();
    });

    it('tests a second reversal like an opening dip only above a recent low with a week left', () => {
      const closes = [
        ...flat(24, 112n),
        ...Array.from({ length: 10 }, (_, i) => (i % 2 ? 105n : 118n)),
        ...flat(5, 109n),
        90n,
        110n,
        110n,
        111n,
        111n,
        113n,
        109n,
        112n,
        100n,
      ].map((p) => p * XOR);
      const repeat = pairLevel(closes, 'pair-v23', false, 210, true, 0, pool);
      expect(repeat?.price).toBe(pairLevel(closes, 'pair-v23', false, 210, false, 0, pool)?.price);
      expect(repeat?.price).toBeGreaterThan(pairLevel(closes, 'pair-v22', false, 210, true, 0, pool)!.price);
      expect(pairLevel(closes, 'pair-v23', false, 168, true, 0, pool)?.price).toBe(
        pairLevel(closes, 'pair-v22', false, 168, true, 0, pool)?.price
      );
    });

    it('takes a stalled early recovery and a mature retreat above the mean', () => {
      const stall = [
        ...Array.from({ length: 14 }, (_, i) => (i % 2 ? 105n : 93n)),
        ...flat(28, 100n),
        80n,
        99n,
        99n,
        99n,
        101n,
        101n,
      ];
      expect(pairLevel(stall, 'pair-v23', true, 217, false, 3)?.price).toBe(101n);
      expect(pairLevel(stall, 'pair-v23', true, 216, false, 3)?.price).not.toBe(101n);
      expect(pairLevel(stall, 'pair-v22', true, 217, false, 3)?.price).not.toBe(101n);
      const retreat = [...flat(46, 85n), 115n, 100n];
      expect(pairLevel(retreat, 'pair-v23', true, 60, false, 96)?.price).toBe(100n);
      expect(pairLevel(retreat, 'pair-v23', true, 60, false, 95)?.price).not.toBe(100n);
    });

    it('ends the premium a day before expiry on mature lots and twelve hours before expiry on young repeats', () => {
      const repeat = [...flat(46, 100n), 94n, 105n];
      const high = [...flat(24, 90n), ...flat(24, 100n)];
      expect(pairLevel(repeat, 'pair-v23', true, 13, true, 13)?.price).toBe(107n);
      expect(pairLevel(repeat, 'pair-v23', true, 12, true, 13)?.price).toBe(99n);
      expect(pairLevel(high, 'pair-v23', true, 25, false, 96)?.price).toBe(101n);
      expect(pairLevel(high, 'pair-v23', true, 24, false, 96)?.price).toBe(95n);
      expect(pairLevel(high, 'pair-v23', true, 25, false, 95)?.price).toBe(95n);
    });
  });

  describe('Smart v22', () => {
    const flat = (n: number, p: bigint) => Array<bigint>(n).fill(p);

    it('preserves gap recovery and confines the new rebound retry to a paid failure', () => {
      expect(['pair-v20', 'pair-v21', 'pair-v22'].map(usesPairQuietRecovery)).toEqual([false, true, true]);
      const closes = [
        ...Array.from({ length: 24 }, (_, i) => (i % 2 ? 204n : 162n)),
        ...flat(12, 160n),
        ...flat(10, 136n),
        128n,
        100n,
      ];
      const range = pairDipRange(closes, 'pair-v22')!;
      expect(range).toMatchObject({ kind: 'retest', retryOnly: true });
      expect(canWatchPairDip('pair-v22', range, false, false)).toBe(false);
      expect(canWatchPairDip('pair-v22', range, true, true)).toBe(false);
      expect(canWatchPairDip('pair-v21', range, false, true)).toBe(false);
      const quote = (p: bigint, age = 180000) =>
        pairDipLevel(range, { xor: p, token: 10n ** 36n }, age, 'pair-v22', false, true);
      expect(quote(103n)?.sizing.quoteCheck).toMatchObject({ coverRetry: true, minimumOnly: true });
      expect(quote(103n, 179999)).toBeUndefined();
      expect(quote(103n, 600000)).toBeUndefined();
      expect(quote(101n)).toBeUndefined();
      expect(quote(106n)).toBeUndefined();
    });

    it('skips a fresh low on a second decline and a late break below a twelve-hour plateau', () => {
      const declining = [
        ...flat(3, 1120n),
        1166n,
        ...flat(9, 1074n),
        ...flat(17, 1160n),
        1097n,
        1021n,
        1036n,
        1033n,
        1029n,
        ...flat(11, 1028n),
        1022n,
        1000n,
      ].map((p) => p * XOR);
      expect(pairLevel(declining, 'pair-v21', false, 164, true)).toBeDefined();
      expect(pairLevel(declining, 'pair-v22', false, 164, true)).toBeUndefined();
      const plateau = [...flat(24, 110n), ...flat(11, 115n), ...flat(12, 122n), 100n];
      expect(pairLevel(plateau, 'pair-v22', false, 120)).toBeUndefined();
      expect(pairLevel(plateau, 'pair-v22', false, 121)).toBeDefined();
      expect(pairLevel(plateau, 'pair-v21', false, 120)).toBeDefined();
    });

    it('caps first pullbacks at the fee minimum and distinguishes rising and fading ranges', () => {
      const rising = [
        ...Array.from({ length: 24 }, (_, i) => (i % 2 ? 80n : 120n)),
        ...flat(12, 102n),
        ...flat(6, 105n),
        108n,
        109n,
        110n,
        110n,
        115n,
        100n,
      ].map((p) => p * XOR);
      const fading = [
        80n,
        ...flat(23, 114n),
        ...flat(12, 128n),
        ...flat(6, 120n),
        118n,
        117n,
        116n,
        112n,
        115n,
        100n,
      ].map((p) => p * XOR);
      expect(pairLevel(rising, 'pair-v22', false, 313)?.sizing.quoteCheck).toMatchObject({
        minimumHours: 312,
        minimumOnly: true,
        lifetime: 180000,
      });
      expect(pairLevel(rising, 'pair-v22', false, 312)?.sizing.quoteCheck?.minimumOnly).toBeUndefined();
      expect(pairLevel(fading, 'pair-v22', false, 200)?.sizing.quoteCheck).toMatchObject({
        minimumOnly: true,
        waitForMs: 180000,
        lifetime: 300000,
      });
      expect(pairLevel(fading, 'pair-v22', false, 168)?.sizing.quoteCheck?.minimumOnly).toBeUndefined();
    });

    it('waits five minutes to confirm a break of a repeated low and requires time for a late quote', () => {
      const w = [...flat(24, 130n), ...flat(21, 145n), 125n, 125n, 100n];
      expect(pairLevel(w, 'pair-v22', false, 97, true)).toMatchObject({
        price: 145n,
        sizing: { quoteCheck: { waitForMs: 300000, lifetime: 600001 } },
      });
      expect(pairLevel(w, 'pair-v22', false, 96, true)?.sizing.quoteCheck?.waitForMs).toBeUndefined();
      expect(pairLevel(w, 'pair-v21', false, 144, true)).toBeUndefined();
    });

    it('requires support at both ends of a rising range and preserves the late quote deadline', () => {
      const w = [...flat(34, 100n), ...flat(12, 117n), 100n, 101n].map((p) => p * XOR);
      const repeat = (h: number) => pairLevel(w, 'pair-v22', false, h, true);
      expect(repeat(97)).toMatchObject({
        price: (117n * 117n * XOR) / 101n,
        sizing: { quoteCheck: { lifetime: 600000, supportedRange: true } },
      });
      expect(repeat(96)?.sizing.quoteCheck?.lifetime).toBe(180000);
      expect(repeat(48)).toBeUndefined();
      expect(repeat(145)).toBeUndefined();
      expect(pairLevel(w, 'pair-v21', false, 97, true)).toBeUndefined();
      const weak = [...w.slice(0, -1), 101n * XOR - 1n];
      expect(pairLevel(weak, 'pair-v22', false, 97, true)).toBeUndefined();
      const supported = [...flat(24, 101n), ...flat(12, 117n), ...flat(6, 101n), ...flat(5, 99n), 100n];
      expect(pairLevel(supported, 'pair-v22', false, 144, true)?.sizing.quoteCheck?.supportedRange).toBe(true);
      expect(pairLevel(supported, 'pair-v21', false, 144, true)?.sizing.quoteCheck?.supportedRange).toBeUndefined();
      supported[44] = 98n;
      expect(pairLevel(supported, 'pair-v22', false, 144, true)?.sizing.quoteCheck?.supportedRange).toBeUndefined();
    });

    it('can exit a fresh first purchase on a sharp reversal inside the last four days', () => {
      const w = [...Array.from({ length: 36 }, (_, i) => (i % 2 ? 120n : 136n)), ...flat(10, 85n), 70n, 100n];
      expect(pairLevel(w, 'pair-v22', true, 96, false, 5)?.price).toBe(100n);
      expect(pairLevel(w, 'pair-v22', true, 97, false, 5)?.price).toBe(122n);
      expect(pairLevel(w, 'pair-v22', true, 96, false, 6)?.price).toBe(122n);
      expect(pairLevel(w, 'pair-v21', true, 96, false, 5)?.price).toBe(122n);
    });

    it('pauses at the second identical high only for a young repeat with time to sell', () => {
      const w = [...flat(46, 100n), 115n, 115n].map((p) => p * XOR);
      const sale = (remaining: number, held: number) => pairLevel(w, 'pair-v22', true, remaining, true, held);
      expect(sale(144, 15)).toBeUndefined();
      expect(sale(145, 15)).toBeDefined();
      expect(sale(60, 24)).toBeDefined();
      expect(sale(1, 15)).toBeDefined();
      expect(pairLevel(w, 'pair-v21', true, 60, true, 15)).toBeDefined();
    });
  });

  describe('Smart v21', () => {
    const flat = (n: number, p: bigint) => Array<bigint>(n).fill(p);

    it('confirms a break from a quiet plateau and enforces the extended fee floor', () => {
      const closes = [...flat(31, 1200n), 1300n, ...flat(15, 1200n), 1000n];
      expect(['pair-v19', 'pair-v20', 'pair-v21'].map(usesPairBalancedDip)).toEqual([false, true, true]);
      const check = pairLevel(closes, 'pair-v21', false, 193)?.sizing.quoteCheck;
      expect(check).toMatchObject({ extended: true, waitForMs: 120000, lifetime: 180000 });
      expect(pairLevel(closes, 'pair-v20', false, 193)?.sizing.quoteCheck?.extended).toBe(false);
      expect(pairLevel(closes, 'pair-v21', false, 168)?.sizing.quoteCheck?.waitForMs).toBeUndefined();
    });

    it('limits a small rebound off a new low to the fee minimum with four to nine days left', () => {
      const closes = [
        ...Array.from({ length: 24 }, (_, i) => (i % 2 ? 112n : 140n)),
        ...flat(12, 120n),
        ...flat(9, 129n),
        118n,
        99n,
        100n,
      ];
      for (const hours of [97, 193, 216]) {
        expect(pairLevel(closes, 'pair-v21', false, hours)).toMatchObject({
          price: 140n,
          sizing: {
            basePrice: 123n,
            quoteCheck: { extended: true, minimumOnly: true, limitRise: true, minimumHours: 96 },
          },
        });
      }
      for (const hours of [96, 217]) expect(pairLevel(closes, 'pair-v21', false, hours)).toBeUndefined();
      expect(pairLevel(closes, 'pair-v20', false, 193)).toBeUndefined();
    });

    it('can sell a week-old opening on a quiet recovery while keeping the normal profit check', () => {
      const closes = [...flat(24, 104n), ...flat(12, 103n), ...flat(12, 100n)];
      expect(pairLevel(closes, 'pair-v21', true, 193, false, 168)?.price).toBe(100n);
      expect(pairLevel(closes, 'pair-v21', true, 193, false, 167)?.price).toBe(103n);
      expect(pairLevel(closes, 'pair-v20', true, 193, false, 168)?.price).toBe(103n);
    });

    it('waits for a live discount after two falls in a weakening range only on a repeat', () => {
      const base = pairPrice(pool);
      const closes = [...flat(46, 120n), 108n, 100n].map((p) => (p * base) / 100n);
      const range = pairDipRange(closes, 'pair-v21')!;
      const quote = pairPoolAt(pool, (base * 97n) / 100n);
      expect(range).toMatchObject({ repeatOnly: true, kind: 'pullback' });
      expect(pairLevel(closes, 'pair-v21', false, 73, true)).toBeUndefined();
      expect(pairDipLevel(range, quote, 52 * 60000, 'pair-v21', true)).toBeDefined();
      expect(pairDipLevel(range, quote, 52 * 60000, 'pair-v21', false)).toBeUndefined();
      expect(pairDipLevel(range, quote, 52 * 60000, 'pair-v20', true)).toBeUndefined();
      expect(pairDipLevel(range, quote, 49 * 60000, 'pair-v21', true)).toBeUndefined();
    });

    it('rechecks quiet repeat recoveries on days three and four without extending the wait near expiry', () => {
      const weak = [...flat(24, 90n), ...flat(18, 110n), ...flat(6, 95n)];
      for (const held of [48, 95]) expect(pairLevel(weak, 'pair-v21', true, 49, true, held)).toBeUndefined();
      expect(pairLevel(weak, 'pair-v21', true, 49, true, 47)?.price).toBe(98n);
      expect(pairLevel(weak, 'pair-v21', true, 49, true, 96)?.price).toBe(95n);
      expect(pairLevel(weak, 'pair-v21', true, 48, true, 48)?.price).toBe(98n);
      const strong = [...flat(12, 82n), ...flat(12, 88n), ...flat(12, 95n), ...flat(9, 94n), ...flat(3, 100n)];
      expect(pairLevel(strong, 'pair-v21', true, 49, true, 95)?.price).toBe(101n);
      expect(pairLevel(strong, 'pair-v21', true, 49, true, 96)?.price).toBe(90n);
      expect(pairLevel(strong, 'pair-v20', true, 49, true, 95)?.price).toBe(90n);
    });

    it('requires two stable closes and minimum proceeds on the weaker one when settling after a gap', () => {
      const price = pairPrice(pool);
      const lot = { principal: 3n * XOR, tokens: 21n * XOR, buyFee: costs.buyFee };
      const resume = (prior: bigint, failedFees = 0n) =>
        pairResumedSale('pair-v21', prior, price, pool, { ...lot, failedFees }, costs);
      expect(resume((price * 110n) / 100n)?.price).toBe(price);
      expect(resume((price * 110n) / 100n + 1n)).toBeUndefined();
      expect(resume(0n)).toBeUndefined();
      expect(resume(price, XOR)).toBeUndefined();
      expect(resume((price * 95n) / 100n)?.price).toBe((price * 95n) / 100n);
      expect(pairResumedSale('pair-v20', price, price, pool, lot, costs)).toBeUndefined();
    });
  });

  describe('Smart v20', () => {
    const flat = (count: number, price: bigint) => Array<bigint>(count).fill(price);
    const swings = (lo: bigint, hi: bigint) => Array.from({ length: 24 }, (_, i) => (i % 2 ? hi : lo));

    it('retains quiet advance timing for v19 and gates the longer hold by volatility, age and time left', () => {
      expect(['pair-v18', 'pair-v19', 'pair-v20'].map(usesPairQuietAdvance)).toEqual([false, true, true]);
      const closes = [...swings(85n, 90n), ...flat(12, 85n), ...flat(6, 112n), ...flat(6, 110n)];
      expect(pairLevel(closes, 'pair-v20', true, 217, true, 23)).toBeUndefined();
      expect(pairLevel(closes, 'pair-v20', true, 217, true, 24)?.price).toBe(92n);
      expect(pairLevel(closes, 'pair-v20', true, 48, true, 23)?.price).toBe(92n);
      expect(pairLevel(closes, 'pair-v19', true, 217, true, 23)?.price).toBe(92n);
    });

    it('requires a broad advance and four days held to ask for a premium in a moving market', () => {
      const closes = [...swings(86n, 85n), ...swings(104n, 105n).slice(0, 23), 110n];
      expect(pairLevel(closes, 'pair-v20', true, 130, false, 95)?.price).toBe(99n);
      expect(pairLevel(closes, 'pair-v20', true, 130, false, 96)?.price).toBe(112n);
      expect(pairLevel(closes, 'pair-v19', true, 130, false, 96)?.price).toBe(99n);
    });

    it('requires nine full days left before extending a repeat from a flat close', () => {
      const closes = [...flat(20, 98n), ...flat(25, 112n), ...flat(3, 100n)];
      expect(pairLevel(closes, 'pair-v20', false, 217, true)).toMatchObject({
        price: 125n,
        sizing: { basePrice: 105n, quoteCheck: { extended: true, minimumHours: 216 } },
      });
      expect(pairLevel(closes, 'pair-v20', false, 216, true)).toBeUndefined();
      expect(pairLevel(closes, 'pair-v19', false, 217, true)).toBeUndefined();
    });

    it('requires six supporting closes for an extension on the second leg down', () => {
      const closes = [...flat(46, 120n), 108n, 100n];
      expect(pairLevel(closes, 'pair-v20', false, 73, true)).toMatchObject({
        price: 120n,
        sizing: { basePrice: 119n, quoteCheck: { extended: true, minimumHours: 72 } },
      });
      expect(pairLevel(closes, 'pair-v20', false, 72, true)?.sizing.quoteCheck?.extended).toBeFalsy();
      expect(pairLevel(closes, 'pair-v19', false, 73, true)?.price).toBe(119n);
    });

    it('rechecks a steep break of volatile support on a fresh tick for both first and repeat orders', () => {
      const closes = [...swings(130n, 175n), ...flat(12, 160n), ...flat(10, 140n), 130n, 100n];
      for (const repeat of [false, true]) {
        const hours = repeat ? 96 : 168;
        expect(pairLevel(closes, 'pair-v20', false, hours + 1, repeat)?.sizing.quoteCheck?.waitForMs).toBe(120000);
        expect(pairLevel(closes, 'pair-v20', false, hours, repeat)?.sizing.quoteCheck?.waitForMs).toBeUndefined();
        expect(pairLevel(closes, 'pair-v19', false, hours + 1, repeat)?.sizing.quoteCheck?.waitForMs).toBeUndefined();
      }
    });

    it('uses the fee minimum for an initial drop through repeated closes near support', () => {
      const closes = [...swings(98n, 170n), ...flat(12, 110n), ...flat(6, 150n), ...flat(5, 112n), 100n];
      expect(pairLevel(closes, 'pair-v20', false, 169)).toMatchObject({
        price: 165n,
        sizing: { quoteCheck: { extended: true, minimumOnly: true, minimumHours: 168, lifetime: 180000 } },
      });
      expect(pairLevel(closes, 'pair-v20', false, 168)?.sizing.quoteCheck?.minimumOnly).toBeUndefined();
      expect(pairLevel(closes, 'pair-v19', false, 169)?.price).toBe(127n);
    });

    it('prices a retry against paid fees without storing them on the reusable level', () => {
      const closes = [...swings(85n, 120n), ...flat(12, 115n), ...flat(6, 106n), ...flat(5, 112n), 100n].map(
        (p) => p * (pairPrice(pool) / 100n)
      );
      const level = pairLevel(closes, 'pair-v20', false, 97, false, 0, undefined, true)!;
      expect(level.sizing.quoteCheck).toMatchObject({ coverRetry: true, minimumHours: 96, minimumOnly: true });
      expect(pairLevel(closes, 'pair-v20', false, 97)?.sizing.quoteCheck?.coverRetry).toBeUndefined();
      expect(
        pairLevel(closes, 'pair-v20', false, 96, false, 0, undefined, true)?.sizing.quoteCheck?.coverRetry
      ).toBeUndefined();
      expect(planPairEntry(pool, level.price, 20n * XOR, costs, level.sizing)).toBeNull();
      for (const failedBuyFees of [0n, -1n, XOR])
        expect(planPairEntry(pool, level.price, 20n * XOR, costs, { ...level.sizing, failedBuyFees })).toBeNull();
      const plan = planPairEntry(pool, level.price, 20n * XOR, costs, { ...level.sizing, failedBuyFees: XOR / 10n })!;
      expect(plan.order).toBe((203n * XOR) / 100n);
      expect(plan.recovered).toBeGreaterThanOrEqual(pairTarget(plan.order, costs.buyFee, XOR / 10n));
      expect(level.sizing.failedBuyFees).toBeUndefined();
    });

    it('limits balanced ranges to a late, discounted first quote with twice the normal fee minimum', () => {
      const price = pairPrice(pool);
      const closes = [
        ...flat(24, 99n),
        89n,
        109n,
        ...flat(10, 101n),
        ...flat(6, 99n),
        ...flat(4, 101n),
        102n,
        100n,
      ].map((p) => (p * price) / 100n);
      const range = pairDipRange(closes, 'pair-v20')!;
      expect(range.kind).toBe('balanced');
      expect(pairDipRange(closes, 'pair-v19')).toBeUndefined();
      const quote = (n: bigint) => pairPoolAt(pool, (price * n) / 100n);
      const age = 52 * 60000;
      const level = pairDipLevel(range, quote(94n), age, 'pair-v20')!;
      expect(level.sizing.quoteCheck?.tightFees).toBe(true);
      expect(planPairEntry(quote(94n), level.price, 20n * XOR, costs, level.sizing)?.order).toBe((417n * XOR) / 100n);
      expect(
        planPairEntry(
          quote(94n),
          level.price,
          20n * XOR,
          { ...costs, buyFee: XOR / 8n, sellFee: XOR / 8n },
          level.sizing
        )
      ).toBeNull();
      for (const n of [84n, 96n]) expect(pairDipLevel(range, quote(n), age)).toBeUndefined();
      expect(pairDipLevel(range, quote(94n), 49 * 60000)).toBeUndefined();
      expect(pairDipLevel(range, quote(94n), age, 'pair-v19')).toBeUndefined();
      expect(pairDipLevel(range, quote(94n), age, 'pair-v20', true)).toBeUndefined();
    });
  });

  describe('Smart v19', () => {
    const flat = (count: number, price: bigint) => Array<bigint>(count).fill(price);
    const alternating = (lo: bigint, hi: bigint) => Array.from({ length: 24 }, (_, i) => (i % 2 ? hi : lo));

    it('limits a volatile first entry to the fee minimum with more than a week to recover', () => {
      const closes = [...alternating(88n, 150n), ...flat(12, 116n), ...flat(6, 140n), ...flat(4, 118n), 128n, 100n];
      expect(pairLevel(closes, 'pair-v19', false, 169)).toMatchObject({
        price: 150n,
        sizing: { quoteCheck: { minimumOnly: true, tryFeeMinimum: true, lifetime: 180000, minimumHours: 168 } },
      });
      expect(pairLevel(closes, 'pair-v19', false, 168)?.sizing.quoteCheck?.tryFeeMinimum).toBeUndefined();
      expect(pairLevel(closes, 'pair-v19', false, 169, true)?.sizing.quoteCheck?.tryFeeMinimum).toBeUndefined();
      expect(pairLevel(closes, 'pair-v18', false, 169)?.sizing.quoteCheck?.tryFeeMinimum).toBeUndefined();
    });

    it('uses only the ordinary mean on a deeply discounted repeat with improving short-term prices', () => {
      const prices = [
        ...alternating(17500n, 19500n),
        ...flat(12, 11000n),
        ...flat(6, 8200n),
        ...flat(4, 13000n),
        13500n,
        10000n,
      ];
      expect(pairLevel(prices, 'pair-v19', false, 240, true)).toMatchObject({
        price: 14597n,
        sizing: {
          quoteCheck: { close: 10000n, lifetime: 180000, extended: false, limitRise: true, supportedDip: false },
        },
      });
      expect(pairLevel(prices, 'pair-v18', false, 240, true)).toBeUndefined();
      expect(pairLevel(prices, 'pair-v19', false, 48, true)).toBeUndefined();
    });

    it('requires a second valuation after a new low breaks two unchanged above-average closes', () => {
      const closes = [
        ...alternating(11000n, 12200n),
        ...flat(10, 11700n),
        ...flat(4, 10200n),
        ...flat(9, 11500n),
        10000n,
      ];
      expect(pairLevel(closes, 'pair-v19', false, 240)?.sizing.quoteCheck?.waitForMs).toBe(120000);
      expect(pairLevel(closes, 'pair-v19', false, 96)?.sizing.quoteCheck?.waitForMs).toBeUndefined();
      expect(pairLevel(closes, 'pair-v18', false, 240)?.sizing.quoteCheck?.waitForMs).toBeUndefined();
    });

    it('requires a live 5–15% discount with reduced sizing on a plateau below the two-day mean', () => {
      const base = pairPrice(pool);
      const closes = [...flat(24, 111n), 84n, ...flat(11, 95n), ...flat(6, 97n), ...flat(4, 99n), 100n, 100n].map(
        (p) => (p * base) / 100n
      );
      const range = pairDipRange(closes, 'pair-v19')!;
      expect(range.kind).toBe('plateau');
      expect(pairDipRange(closes, 'pair-v18')).toMatchObject({ kind: 'support', repeatOnly: true });
      const quote = (pct: bigint) => pairPoolAt(pool, (pct * base) / 100n);
      const at = 52 * 60000;
      expect(pairDipLevel(range, quote(87n), at)?.sizing.quoteCheck).toMatchObject({
        supportedDip: false,
        limitRise: true,
      });
      expect(pairDipLevel(range, quote(87n), 50 * 60000 - 1)).toBeUndefined();
      expect(pairDipLevel(range, quote(84n), at)).toBeUndefined();
      expect(pairDipLevel(range, quote(96n), at)).toBeUndefined();
    });

    it('defers a repeat sale on a quiet rise only in the first six hours and outside the exit window', () => {
      const closes = [...flat(24, 9000n), ...flat(18, 11000n), ...flat(5, 10000n), 12000n];
      expect(pairLevel(closes, 'pair-v19', true, 49, true, 5)).toBeUndefined();
      expect(pairLevel(closes, 'pair-v19', true, 49, true, 6)).toBeDefined();
      expect(pairLevel(closes, 'pair-v19', true, 48, true, 5)).toBeDefined();
      expect(pairLevel(closes, 'pair-v19', true, 49, false, 5)).toBeDefined();
      expect(pairLevel(closes, 'pair-v18', true, 49, true, 5)).toBeDefined();
    });

    it('asks for a further one percent on a quiet advance only for lots younger than two days', () => {
      const closes = [...flat(24, 9000n), ...flat(20, 9600n), ...flat(4, 10000n)];
      expect(pairLevel(closes, 'pair-v19', true, 49, false, 47)?.price).toBe(10100n);
      expect(pairLevel(closes, 'pair-v19', true, 49, false, 48)?.price).toBe(9333n);
      expect(pairLevel(closes, 'pair-v18', true, 49, false, 47)?.price).toBe(9333n);
    });

    it('takes a recovery within one percent of the mean after an isolated dip', () => {
      const closes = [...flat(46, 10000n), 7800n, 10000n];
      expect(pairLevel(closes, 'pair-v19', true, 240, false, 1)?.price).toBe(9977n);
    });

    it('allows five minutes to recheck a two to five percent rise on day two only', () => {
      expect(pairSaleConfirmMs('pair-v19', 24, 102n, 100n)).toBe(300000);
      expect(pairSaleConfirmMs('pair-v19', 47, 105n, 100n)).toBe(300000);
      for (const age of [23, 48]) expect(pairSaleConfirmMs('pair-v19', age, 102n, 100n)).toBe(0);
      for (const price of [101n, 106n]) expect(pairSaleConfirmMs('pair-v19', 24, price, 100n)).toBe(0);
      expect(pairSaleConfirmMs('pair-v18', 24, 102n, 100n)).toBe(0);
    });
  });

  describe('Smart v18', () => {
    it('requires a rising close and recovery time for a repeat in a declining narrow range', () => {
      const prices = [
        ...Array<bigint>(24).fill(10000n),
        ...Array<bigint>(12).fill(11700n),
        ...Array<bigint>(6).fill(10100n),
        ...Array<bigint>(5).fill(9900n),
        10000n,
      ];
      expect(pairLevel(prices, 'pair-v17', false, 200, true)).toBeUndefined();
      expect(pairLevel(prices, 'pair-v18', false, 96, true)).toBeUndefined();
      expect(pairLevel(prices, 'pair-v18', false, 97, true)).toMatchObject({
        price: 13555n,
        sizing: { quoteCheck: { rebound: true, minimumHours: 96, limitRise: true, extended: true } },
      });
      prices[46] = 10000n;
      expect(pairLevel(prices, 'pair-v18', false, 97, true)?.sizing.quoteCheck?.rebound).toBeUndefined();
    });

    it('waits a valuation tick on the first pullback without extending its expiry', () => {
      const prices = [
        ...Array<bigint>(24).fill(120n),
        ...Array<bigint>(17).fill(110n),
        ...Array<bigint>(6).fill(126n),
        100n,
      ];
      expect(pairLevel(prices, 'pair-v18', false, 200)?.sizing.quoteCheck).toMatchObject({
        lifetime: 180000,
        waitForMs: 120000,
      });
      expect(pairLevel(prices, 'pair-v17', false, 200)?.sizing.quoteCheck?.waitForMs).toBeUndefined();
    });

    it('delays a volatile plunge and skips a paid retry', () => {
      const prices = [
        ...Array.from({ length: 24 }, (_, i) => (i % 2 ? 195n : 165n)),
        ...Array<bigint>(23).fill(125n),
        100n,
      ];
      expect(pairLevel(prices, 'pair-v18', false, 200)?.sizing.quoteCheck?.waitForMs).toBe(120000);
      expect(pairLevel(prices, 'pair-v18', false, 200, false, 0, undefined, true)).toBeUndefined();
      expect(pairLevel(prices, 'pair-v17', false, 200, false, 0, undefined, true)).toBeDefined();
      prices[26] = 80n;
      expect(pairLevel(prices, 'pair-v18', false, 200)).toBeUndefined();
    });

    it('limits a narrow retry to the fee minimum while six days remain', () => {
      const prices = [
        ...Array.from({ length: 24 }, (_, i) => (i % 2 ? 165n : 132n)),
        ...Array<bigint>(20).fill(120n),
        91n,
        97n,
        99n,
        100n,
      ];
      expect(pairLevel(prices, 'pair-v18', false, 145, false, 0, undefined, true)?.sizing.quoteCheck).toMatchObject({
        lifetime: 180000,
        minimumHours: 144,
        minimumOnly: true,
        tryFeeMinimum: true,
        limitRise: true,
      });
      expect(pairLevel(prices, 'pair-v18', false, 145)?.sizing.quoteCheck?.minimumOnly).toBeUndefined();
      expect(
        pairLevel(prices, 'pair-v18', false, 144, false, 0, undefined, true)?.sizing.quoteCheck?.minimumOnly
      ).toBeUndefined();
    });

    it('asks for a further one percent at a stable high only outside the final two days', () => {
      const prices = [...Array<bigint>(34).fill(88n), ...Array<bigint>(14).fill(100n)];
      expect(pairLevel(prices, 'pair-v18', true, 49)?.price).toBe(101n);
      expect(pairLevel(prices, 'pair-v18', true, 48)).toEqual({
        ...pairLevel(prices, 'pair-v17', true, 48),
        sizing: { policy: 'pair-v18' },
      });
      expect(pairLevel(prices, 'pair-v17', true, 49)!.price).toBeLessThanOrEqual(100n);
    });
  });

  describe('Smart v17', () => {
    it('keeps v16 support checks and monitors a possible hour crossing only in the last ten minutes', () => {
      expect(usesPairSupport('pair-v15')).toBe(false);
      for (const policy of ['pair-v16', 'pair-v17'] as const) expect(usesPairSupport(policy)).toBe(true);
      for (const at of [PAIR_HOUR_MS, PAIR_HOUR_MS + 59_999]) {
        expect(watchesPairSale('pair-v16', at)).toBe(false);
        expect(watchesPairSale('pair-v17', at)).toBe(true);
        expect(pairWatchStartMs('pair-v17', at)).toBe(50 * 60_000);
      }
      expect(watchesPairSale('pair-v17', PAIR_HOUR_MS + 60_000)).toBe(false);
      expect(watchesPairSale('pair-v17', 0)).toBe(false);
      expect(pairWatchStartMs('pair-v17', PAIR_HOUR_MS + 300_000)).toBe(600_000);
    });
    it('waits for a second tick only after a sharp advance on a mature watched lot', () => {
      expect(pairSaleConfirmMs('pair-v17', 48, 120n, 100n)).toBe(120_000);
      expect(pairSaleConfirmMs('pair-v17', 47, 120n, 100n)).toBe(0);
      expect(pairSaleConfirmMs('pair-v17', 48, 119n, 100n)).toBe(0);
      expect(pairSaleConfirmMs('pair-v16', 48, 120n, 100n)).toBe(0);
      expect(pairSaleConfirmMs('pair-v17', 48, 120n)).toBe(0);
    });
    it('checks the realized cash cushion only after a late sale in a falling market', () => {
      const falling = [
        ...Array.from({ length: 24 }, (_, i) => (i % 2 ? 135n : 165n)),
        ...Array<bigint>(23).fill(120n),
        100n,
      ];
      const settled = PAIR_HOUR_MS + 300_000;
      const budget = 10n * XOR;
      const cushion = (3n * XOR) / 10n;
      expect(waitForPairReentry(falling, settled - 1, 0n, budget, 120)).toBe(false);
      expect(waitForPairReentry(falling, settled + 600_000, 0n, budget, 120)).toBe(false);
      expect(waitForPairReentry(falling, settled, cushion - 1n, budget, 120)).toBe(true);
      expect(waitForPairReentry(falling, settled, cushion, budget, 120)).toBe(false);
      expect(
        waitForPairReentry(
          falling.map((p) => (p === 165n ? 135n : p)),
          settled,
          cushion,
          budget,
          120
        )
      ).toBe(true);
      expect(waitForPairReentry([...falling, 110n], settled, 0n, budget, 120)).toBe(false);
    });
  });
  describe('Smart v16', () => {
    const prices = (values: bigint[]) => values.map((p) => (p * pairPrice(pool)) / 100n);
    const quote = (p: bigint) => pairPoolAt(pool, (p * pairPrice(pool)) / 100n);

    it('reserves a rebound after a sharp fall for a paid first-buy retry with over four days left', () => {
      const closes = [...Array<bigint>(24).fill(110n), ...Array<bigint>(22).fill(130n), 92n, 100n];
      expect(usesPairRetryChecks('pair-v14')).toBe(false);
      for (const policy of ['pair-v15', 'pair-v16'] as const) {
        expect(usesPairRetryChecks(policy)).toBe(true);
        expect(pairLevel(closes, policy, false, 97)).toBeUndefined();
      }
      expect(pairLevel(closes, 'pair-v15', false, 97, false, 0, undefined, true)).toBeUndefined();
      expect(pairLevel(closes, 'pair-v16', false, 96, false, 0, undefined, true)).toBeUndefined();
      expect(pairLevel(closes, 'pair-v16', false, 97, true, 0, undefined, true)).toBeUndefined();
      expect(pairLevel(closes, 'pair-v16', false, 97, false, 0, undefined, true)).toMatchObject({
        price: 153n,
        sizing: { quoteCheck: { retry: true, minimumHours: 96, lifetime: 180000, limitRise: true } },
      });
    });

    it('requires six steady intervals and over six days for a gradual recovery', () => {
      const closes = [
        ...Array<bigint>(24).fill(1350n),
        ...Array<bigint>(17).fill(1100n),
        994n,
        995n,
        996n,
        997n,
        998n,
        999n,
        1000n,
      ];
      expect(pairLevel(closes, 'pair-v15', false, 145)).toBeUndefined();
      expect(pairLevel(closes, 'pair-v16', false, 144)).toBeUndefined();
      expect(pairLevel(closes, 'pair-v16', false, 145)?.price).toBe(1350n);
      closes[43] = 998n;
      expect(pairLevel(closes, 'pair-v16', false, 145)).toBeUndefined();
    });

    it('waits five minutes after a volatile rebound and never buys a break below the low', () => {
      const closes = prices([
        ...Array.from({ length: 20 }, (_, i) => (i % 2 ? 95n : 115n)),
        ...Array<bigint>(26).fill(99n),
        88n,
        100n,
      ]);
      const range = pairDipRange(closes)!;
      expect(range).toMatchObject({ kind: 'retest', rebound: true });
      expect(pairDipRange(closes, 'pair-v15')).toBeUndefined();
      expect(pairDipLevel(range, quote(93n), 299999)).toBeUndefined();
      expect(pairDipLevel(range, quote(93n), 300000)?.sizing.quoteCheck?.supportedDip).toBe(true);
      expect(pairDipLevel(range, quote(87n), 300000)).toBeUndefined();
      expect(pairDipLevel(range, quote(93n), 600000)).toBeUndefined();
      expect(pairDipLevel(range, quote(93n), 300000, 'pair-v15')).toBeUndefined();
    });

    it('limits a volatile test just below the low to the fee minimum and still checks spendable funds', () => {
      const closes = prices([
        ...Array.from({ length: 22 }, (_, i) => (i % 2 ? 131n : 98n)),
        ...Array<bigint>(22).fill(111n),
        92n,
        100n,
        99n,
        100n,
      ]);
      expect(pairDipRange(closes, 'pair-v15')).toBeUndefined();
      const range = pairDipRange(closes)!;
      expect(range.kind).toBe('narrow');
      const q = quote(91n);
      const { price, sizing } = pairDipLevel(range, q, 3500000)!;
      const minimum = pairExtensionMinimum(costs.buyFee, costs.sellFee);
      expect(minimum).toBe((203n * XOR) / 100n);
      expect(planPairEntry(q, price, 8n * XOR, costs, sizing)?.order).toBe(minimum);
      expect(planPairEntry(q, price, minimum - 1n, costs, sizing)).toBeNull();
      expect(pairDipLevel(range, quote(89n), 3500000)).toBeUndefined();
    });

    it('checks both sides of quiet support and lowers the assumed recovery on repeat buys', () => {
      const closes = prices([...Array<bigint>(24).fill(111n), 90n, ...Array<bigint>(21).fill(102n), 100n, 100n]);
      expect(pairDipRange(closes, 'pair-v15')).toBeUndefined();
      const range = pairDipRange(closes)!;
      expect(range.kind).toBe('support');
      expect(pairDipEndMs(range.kind)).toBe(3570000);
      expect(pairDipLevel(range, quote(91n), 2999999)).toBeUndefined();
      expect(pairDipLevel(range, quote(91n), 3570000)).toBeUndefined();
      expect(pairDipLevel(range, quote(92n), 3000000)).toBeUndefined();
      expect(pairDipLevel(range, quote(88n), 3000000)).toBeUndefined();
      expect(pairDipLevel(range, quote(91n), 3000000, 'pair-v15')).toBeUndefined();
      const first = pairDipLevel(range, quote(91n), 3000000)!;
      const repeat = pairDipLevel(range, quote(91n), 3000000, 'pair-v16', true)!;
      expect(first.sizing.quoteCheck?.shallowPullback).toBe(true);
      expect(repeat.price).toBe((range.high * 101n) / 100n);
      expect(repeat.price).toBeLessThan(first.price);
      const stronger = pairDipRange(
        prices([...Array<bigint>(24).fill(111n), 90n, ...Array<bigint>(21).fill(98n), 100n, 100n])
      )!;
      expect(stronger.repeatOnly).toBe(true);
      expect(pairDipLevel(stronger, quote(91n), 3000000)).toBeUndefined();
      expect(pairDipLevel(stronger, quote(91n), 3000000, 'pair-v16', true)).toBeDefined();
    });
  });

  describe('Smart v15', () => {
    it('pauses retries on a volatile downtrend after a rebound or two fees, and resumes as it settles', () => {
      const prices = [
        ...Array.from({ length: 24 }, (_, i) => (i % 2 ? 90n : 150n)),
        ...Array<bigint>(23).fill(110n),
        100n,
      ];
      expect(waitForPairRetry(prices, 0n, 10n)).toBe(false);
      expect(waitForPairRetry(prices, 10n, 10n)).toBe(true);
      const nearerLow = prices.map((p) => (p === 90n ? 91n : p));
      expect(waitForPairRetry(nearerLow, 19n, 10n)).toBe(false);
      expect(waitForPairRetry(nearerLow, 20n, 10n)).toBe(true);
      expect(waitForPairRetry([...prices, ...Array<bigint>(48).fill(100n)], 20n, 10n)).toBe(false);
    });

    it('waits through consecutive steep drops when the mean leaves little recovery room', () => {
      const prices = [...Array.from({ length: 45 }, (_, i) => (i % 2 ? 112n : 100n)), 132n, 115n, 100n];
      expect(pairLevel(prices, 'pair-v14', false, 300)).toBeDefined();
      expect(pairLevel(prices, 'pair-v15', false, 300)).toBeUndefined();
    });

    it('waits for confirmation of a fresh low in a volatile range dominated by unchanged quotes', () => {
      const prices = [
        ...Array.from({ length: 8 }, (_, i) => (i % 2 ? 140n : 120n)),
        ...Array<bigint>(16).fill(135n),
        ...Array<bigint>(23).fill(120n),
        100n,
      ];
      expect(pairLevel(prices, 'pair-v14', false, 300)).toBeDefined();
      expect(pairLevel(prices, 'pair-v15', false, 300)).toBeUndefined();
    });

    it('requires a prior round trip and enough discount to take a pullback in the third-to-last day', () => {
      const range = { kind: 'pullback' as const, close: 100n, average: 110n, high: 125n, low: 90n };
      expect(pairDipHours('pair-v15', range, true)).toBe(48);
      expect(pairDipHours('pair-v15', { ...range, average: 109n }, true)).toBe(72);
      expect(pairDipHours('pair-v15', { ...range, kind: 'narrow' }, true)).toBe(72);
      expect(pairDipHours('pair-v15', range, false)).toBe(72);
      expect(pairDipHours('pair-v14', range, true)).toBe(72);
    });

    const flat = (length: number, price: bigint) => Array<bigint>(length).fill(price);
    const alternating = (length: number, low: bigint, high: bigint) =>
      Array.from({ length }, (_, i) => (i % 2 ? low : high));
    const pricesAtPool = (prices: bigint[]) => prices.map((value) => (value * pairPrice(pool)) / 100n);

    it('waits for a fresh retest after two declines near the mean and refuses a break below support', () => {
      const prices = pricesAtPool([...alternating(45, 85n, 116n), 110n, 104n, 100n]);
      expect(pairDipRange(prices, 'pair-v14')).toBeUndefined();
      expect(pairLevel(prices, 'pair-v15', false, 200)).toBeUndefined();
      const range = pairDipRange(prices, 'pair-v15')!;
      expect(range).toMatchObject({ kind: 'retest', falling: true });
      const dip = (percent: bigint, age = 180_000) =>
        pairDipLevel(range, pairPoolAt(pool, (pairPrice(pool) * percent) / 100n), age, 'pair-v15');
      expect(dip(87n)?.sizing.quoteCheck).toMatchObject({ minimumHours: 72, supportedDip: true });
      expect(dip(84n)).toBeUndefined();
      expect(dip(87n, 179_999)).toBeUndefined();
      expect(dip(87n, 600_000)).toBeUndefined();
    });

    it('requires a first purchase with over six days remaining after a quiet double low', () => {
      const prices = pricesAtPool([...flat(24, 150n), ...flat(12, 125n), ...flat(6, 110n), ...flat(5, 98n), 100n]);
      expect(pairLevel(prices, 'pair-v14', false, 145)).toBeUndefined();
      expect(pairLevel(prices, 'pair-v15', false, 145, true)).toBeUndefined();
      expect(pairLevel(prices, 'pair-v15', false, 144)).toBeUndefined();
      const level = pairLevel(prices, 'pair-v15', false, 145)!;
      expect(level.price).toBe(prices[0]);
      expect(level.sizing.quoteCheck).toMatchObject({ minimumHours: 144, lifetime: 180_000, supportedDip: false });
    });

    it('sizes a small uptick after a drop at the low and preserves the six-day cutoff', () => {
      const prices = pricesAtPool([...alternating(24, 118n, 108n), ...flat(22, 111n), 99n, 100n]);
      expect(pairLevel(prices, 'pair-v14', false, 145)).toBeUndefined();
      expect(pairLevel(prices, 'pair-v15', false, 144)).toBeUndefined();
      const level = pairLevel(prices, 'pair-v15', false, 145)!;
      expect(level.sizing.quoteCheck).toMatchObject({ minimumHours: 144, lifetime: 180_000, supportedDip: true });
      expect(planPairEntry(pool, level.price, 8n * XOR, costs, level.sizing)?.order).toBe(3_530_000_000_000_000_000n);
    });

    it('requires a rising half-day mean to bring a repeated high into the first-purchase window', () => {
      const prices = pricesAtPool([...alternating(24, 145n, 108n), ...flat(12, 80n), ...flat(11, 115n), 100n]);
      expect(pairLevel(prices, 'pair-v14', false, 60)).toBeUndefined();
      expect(pairLevel(prices, 'pair-v15', false, 60, true)).toBeUndefined();
      expect(pairLevel(prices, 'pair-v15', false, 48)).toBeUndefined();
      expect(pairLevel(prices, 'pair-v15', false, 49)?.sizing.quoteCheck).toMatchObject({
        minimumHours: 48,
        lifetime: 120_000,
        limitRise: true,
      });
    });

    it.each([
      ['stalled rebound', [...flat(36, 140n), ...flat(9, 90n), ...flat(3, 100n)]],
      ['fading rally', [...alternating(20, 70n, 110n), ...flat(16, 102n), ...flat(10, 108n), 110n, 100n]],
    ] as const)('requires the full after-fee margin even on a %s', (_, sequence) => {
      const prices = pricesAtPool([...sequence]);
      const exit = pairLevel(prices, 'pair-v15', true, 200)!;
      expect(pairLevel(prices, 'pair-v14', true, 200)!.price).toBeGreaterThan(exit.price);
      expect(exit.price).toBe(pairPrice(pool));
      const lot = { principal: XOR, tokens: 7n * XOR, buyFee: costs.buyFee };
      expect(decidePair(pool, exit.price, lot, 0n, costs)?.side).toBe('sell');
      expect(decidePair(pool, exit.price, { ...lot, failedFees: costs.buyFee }, 0n, costs)).toBeNull();
    });

    it('checks the 12% pool share at the first base unit that admits a 1 XOR order', () => {
      const minimumReserve = 8_333_333_333_333_333_334n;
      expect(fitsPairMinimum({ ...pool, xor: minimumReserve - 1n })).toBe(false);
      expect(fitsPairMinimum({ ...pool, xor: minimumReserve })).toBe(true);
      expect(fitsPairMinimum({ ...pool, xor: 0n })).toBe(false);
    });

    it('raises the fee cap only on supported 72-hour dips and preserves the rising range cap', () => {
      const order = (
        policy: 'pair-v14' | 'pair-v15',
        minimumHours: number,
        supportedDip = true,
        supportedRange = false
      ) =>
        planPairEntry(pool, above(40n), 8n * XOR, costs, {
          policy,
          basePrice: above(8n),
          quoteCheck: {
            close: pairPrice(pool),
            limitRise: true,
            extended: true,
            minimumHours,
            supportedDip,
            supportedRange,
          },
        })?.order;
      expect(order('pair-v14', 72)).toBe(3_530_000_000_000_000_000n);
      expect(order('pair-v15', 72)).toBe(4_240_000_000_000_000_000n);
      expect(order('pair-v15', 96)).toBe(order('pair-v14', 96));
      expect(order('pair-v15', 72, false)).toBe(3_110_000_000_000_000_000n);
      expect(order('pair-v15', 72, true, true)).toBe(5_650_000_000_000_000_000n);
    });

    it('keeps the smaller order for shallow pullbacks even with three days left to recover', () => {
      const close = (pairPrice(pool) * 103n) / 100n;
      const range = { kind: 'pullback' as const, close, low: above(-10n), high: above(15n), average: above(4n) };
      const order = (policy: 'pair-v14' | 'pair-v15') => {
        const level = pairDipLevel(range, pool, 55 * 60_000, policy)!;
        return planPairEntry(pool, level.price, 8n * XOR, costs, level.sizing)?.order;
      };
      expect(order('pair-v15')).toBe(3_530_000_000_000_000_000n);
      expect(order('pair-v15')).toBe(order('pair-v14'));
    });

    it('waits on a 5% reversal below the mean after a rise in a volatile range', () => {
      const history = Array.from({ length: 45 }, (_, i) => (i % 2 ? 140n : 100n));
      const prices = [...history, 110n, 120n, 114n];
      expect(pairLevel(prices, 'pair-v14', true, 49)?.price).toBe(pairAverage(prices));
      expect(pairLevel(prices, 'pair-v15', true, 49)).toBeUndefined();
      expect(pairLevel(prices, 'pair-v15', true, 48)?.price).toBe(pairAverage(prices));
      expect(pairLevel([...history, 110n, 120n, 115n], 'pair-v15', true, 49)).toBeDefined();
      expect(pairLevel([...history, 120n, 120n, 114n], 'pair-v15', true, 49)).toBeDefined();
    });
  });

  describe('Smart v14', () => {
    const scale = 10n ** 34n;
    const minute = 60_000;
    const at = (price: bigint) => ({ xor: price * XOR, token: 100n * XOR });
    const hours = (count: number, price: bigint) => Array<bigint>(count).fill(price * scale);
    const swings = (count: number, first: bigint, second: bigint) =>
      Array.from({ length: count }, (_, i) => (i % 2 ? second : first) * scale);

    it('preserves the fresh monitored sale deadline only on approved versions', () => {
      for (const policy of ['pair-v13', 'pair-v14', 'pair-v15'] as const) {
        expect(usesFreshPairSale(policy)).toBe(true);
        expect(pairWatchEndMs(policy)).toBe(PAIR_HOUR_MS);
        expect(allowsWatchedSale(policy, PAIR_HOUR_MS - 1, 100n * scale, at(130n))).toBe(true);
        expect(allowsWatchedSale(policy, PAIR_HOUR_MS - 1, 100n * scale, at(131n))).toBe(false);
      }
      for (const policy of [undefined, 'pair-v12', 'pair-v10-slow', 'unreviewed'])
        expect(usesFreshPairSale(policy)).toBe(false);
    });

    it('limits a volatile retest to minute three through just before minute ten', () => {
      const prices = [...swings(47, 135n, 80n), 100n * scale];
      const range = pairDipRange(prices)!;
      expect(range.kind).toBe('retest');
      expect(pairDipRange(prices, 'pair-v13')).toBeUndefined();
      expect(pairDipLevel(range, at(90n), 3 * minute - 1)).toBeUndefined();
      expect(pairDipLevel(range, at(90n), 3 * minute, 'pair-v14')?.sizing).toMatchObject({
        policy: 'pair-v14',
        quoteCheck: { extended: true, supportedDip: true, minimumHours: 72 },
      });
      expect(pairDipLevel(range, at(98n), 10 * minute - 1)).toBeDefined();
      expect(pairDipLevel(range, at(98n), 10 * minute)).toBeUndefined();
      for (const price of [89n, 99n]) expect(pairDipLevel(range, at(price), 5 * minute)).toBeUndefined();
      expect(pairDipLevel(range, at(95n), 5 * minute, 'pair-v13')).toBeUndefined();
    });

    it('waits for a small late pullback after a quiet low starts recovering', () => {
      const prices = [...hours(46, 115n), 99n * scale, 100n * scale];
      const range = pairDipRange(prices)!;
      expect(range.kind).toBe('pullback');
      expect(pairDipRange(prices, 'pair-v13')).toBeUndefined();
      expect(pairDipRange([...hours(46, 115n), ...hours(2, 100n)])).toBeUndefined();
      expect(pairDipLevel(range, at(95n), 50 * minute - 1)).toBeUndefined();
      for (const price of [95n, 98n])
        expect(pairDipLevel(range, at(price), 50 * minute)?.sizing.quoteCheck?.supportedDip).toBe(true);
      for (const price of [94n, 99n]) expect(pairDipLevel(range, at(price), 50 * minute)).toBeUndefined();
      const narrow = pairDipRange([101n * scale, ...hours(47, 111n)])!;
      expect(pairDipLevel(narrow, at(100n), 50 * minute, 'pair-v19')?.sizing.quoteCheck?.supportedDip).toBe(false);
      expect(pairDipLevel(narrow, at(100n), 50 * minute, 'pair-v20')?.sizing.quoteCheck?.supportedDip).toBe(true);
    });

    it('allows a 15% retracement only after an advance from 85% of the close or lower', () => {
      const breakout = (previous: bigint) =>
        pairDipRange([...swings(45, 100n, 94n), 80n * scale, previous * scale, 100n * scale])!;
      const range = breakout(85n);
      expect(range.kind).toBe('breakout');
      expect(pairDipLevel(range, at(85n), 20 * minute)).toBeDefined();
      expect(pairDipLevel(range, at(84n), 20 * minute)).toBeUndefined();
      expect(pairDipLevel(range, at(85n), 20 * minute, 'pair-v13')).toBeUndefined();
      expect(pairDipLevel(breakout(86n), at(89n), 20 * minute)).toBeUndefined();
      expect(pairDipLevel(breakout(86n), at(90n), 20 * minute)).toBeDefined();
    });

    it('permits only a first discounted purchase above the last 24 hours', () => {
      const prices = [...hours(24, 125n), ...hours(12, 115n), ...hours(6, 120n), ...hours(5, 115n), 100n * scale];
      expect(pairLevel(prices, 'pair-v14', false, 25)).toMatchObject({
        price: pairAverage(prices),
        sizing: { quoteCheck: { minimumHours: 24, lifetime: PAIR_SLOW_QUOTE_MS, extended: false, limitRise: true } },
      });
      expect(pairLevel(prices, 'pair-v14', false, 24)).toBeUndefined();
      expect(pairLevel(prices, 'pair-v14', false, 48, true)).toBeUndefined();
      expect(pairLevel(prices, 'pair-v13', false, 48)).toBeUndefined();
      expect(pairLevel([...prices.slice(0, -1), 110n * scale], 'pair-v14', false, 25)).toBeUndefined();
    });

    it('limits a rebound after two identical highs by the observed high and 130% of the mean', () => {
      for (const high of [130n, 150n]) {
        const prices = [...swings(45, 80n, high), ...hours(2, 110n), 100n * scale];
        const mean = pairAverage(prices)!;
        expect(pairLevel(prices, 'pair-v14', false, 73)).toMatchObject({
          price: high === 130n ? high * scale : (mean * 130n) / 100n,
          sizing: {
            basePrice: mean,
            quoteCheck: { minimumHours: 72, lifetime: 120_000, limitRise: true, supportedDip: true },
          },
        });
        expect(pairLevel(prices, 'pair-v14', false, 72)?.price).toBe(mean);
        expect(pairLevel(prices, 'pair-v13', false, 73)?.price).toBe(mean);
      }
    });

    it('waits through either direction of rapid reversal until the exit-only period', () => {
      for (const turn of [
        [100n, 120n, 108n],
        [125n, 100n, 110n],
      ]) {
        const prices = [...swings(45, 100n, 140n), ...turn.map((p) => p * scale)];
        expect(pairLevel(prices, 'pair-v14', true, 49)).toBeUndefined();
        expect(pairLevel(prices, 'pair-v13', true, 49)).toBeDefined();
        expect(pairLevel(prices, 'pair-v14', true, 48)?.price).toBe(pairAverage(prices));
      }
    });

    it('takes a two-step rally below the mean after heavy swings', () => {
      const prices = [...swings(36, 125n, 155n), ...hours(10, 90n), 95n * scale, 100n * scale];
      expect(pairLevel(prices, 'pair-v14', true, 100)?.price).toBe(100n * scale);
      expect(pairLevel(prices, 'pair-v13', true, 100)?.price).toBeGreaterThan(100n * scale);
    });

    it('keeps the smaller size on an unconfirmed break of a quiet declining range', () => {
      const prices = [
        ...hours(15, 116n),
        ...hours(3, 104n),
        ...hours(5, 118n),
        ...hours(9, 132n),
        ...hours(7, 121n),
        ...hours(8, 116n),
        100n * scale,
      ];
      const pair = { xor: 40n * XOR, token: 40n * XOR };
      const order = (policy: 'pair-v13' | 'pair-v14' | 'pair-v15') => {
        const { price, sizing } = pairLevel(prices, policy, false, 220)!;
        return planPairEntry(pair, price, 8n * XOR, costs, sizing)?.order;
      };
      expect(order('pair-v13')).toBe(2_200_000_000_000_000_000n);
      expect(order('pair-v14')).toBe(2_200_000_000_000_000_000n);
      expect(order('pair-v15')).toBe(2_200_000_000_000_000_000n);
      expect(
        pairLevel([...prices.slice(0, -1), 99n * scale], 'pair-v14', false, 220)?.sizing.quoteCheck?.supportedDip
      ).toBe(false);
    });
  });

  describe('Smart v13', () => {
    const scale = 10n ** 34n;
    const at = (p: bigint) => ({ xor: p * XOR, token: 100n * XOR });
    it('requires a below-average retracement after a volatile advance, preserving v12 ranges', () => {
      const prices = [...Array.from({ length: 46 }, (_, i) => (i % 2 ? 100n : 94n)), 80n, 100n].map((v) => v * scale);
      const range = pairDipRange(prices, 'pair-v13')!;
      expect(range.kind).toBe('breakout');
      expect(pairDipRange(prices, 'pair-v12')).toBeUndefined();
      for (const pct of [90n, 95n])
        expect(pairDipLevel(range, at(pct), 20 * 60_000, 'pair-v13')?.sizing.policy).toBe('pair-v13');
      for (const pct of [89n, 96n]) expect(pairDipLevel(range, at(pct), 20 * 60_000, 'pair-v13')).toBeUndefined();
      expect(pairDipLevel(range, at(93n), 20 * 60_000 - 1, 'pair-v13')).toBeUndefined();
      expect(pairDipLevel(range, at(93n), 20 * 60_000, 'pair-v12')).toBeUndefined();
      expect(pairDipLevel({ ...range, average: 93n * scale }, at(93n), 20 * 60_000, 'pair-v13')).toBeUndefined();
    });

    it('requires a rising series of means and a repeated high for a late plateau dip', () => {
      const prices = [
        ...Array<bigint>(24).fill(85n),
        ...Array<bigint>(12).fill(90n),
        ...Array<bigint>(6).fill(95n),
        ...Array<bigint>(6).fill(100n),
      ].map((x) => x * scale);
      const range = pairDipRange(prices, 'pair-v13')!;
      expect(range.kind).toBe('plateau');
      expect(pairDipLevel(range, at(87n), 49 * 60_000, 'pair-v13')).toBeUndefined();
      expect(pairDipLevel(range, at(87n), 50 * 60_000, 'pair-v13')?.sizing.quoteCheck?.extended).toBe(true);
      expect(pairDipLevel(range, at(84n), 50 * 60_000, 'pair-v13')).toBeUndefined();
      expect(pairDipRange(prices, 'pair-v12')).toBeUndefined();
    });

    it('caps an observed recovery where a minimum purchase still fits the planned sale depth', () => {
      const prices = [...Array.from({ length: 46 }, (_, i) => (i % 2 ? 175n : 110n)), 96n, 100n].map((p) => p * scale);
      const thin = { xor: (842n * XOR) / 100n, token: (842n * XOR) / 100n };
      const old = pairLevel(prices, 'pair-v12', false, 120, false, 0, thin)!;
      const level = pairLevel(prices, 'pair-v13', false, 120, false, 0, thin)!;
      expect(old.price).toBe(175n * scale);
      expect(level.price).toBeLessThan(old.price);
      expect(pairExitCap(thin, old.price)).toBeLessThan(XOR);
      expect(pairExitCap(thin, level.price)).toBeGreaterThanOrEqual(XOR);
      expect(planPairEntry(thin, level.price, 8n * XOR, costs, level.sizing)?.order).toBe(XOR);
    });

    it('requires time and repeated highs to use a sharp break in a small pool', () => {
      const prices = [...Array<bigint>(24).fill(125n), ...Array<bigint>(23).fill(135n), 100n].map((p) => p * scale);
      const thin = { xor: 20n * XOR, token: 20n * XOR };
      const level = pairLevel(prices, 'pair-v13', false, 97, false, 0, thin)!;
      expect(level.price).toBe(135n * scale);
      expect(level.sizing.quoteCheck).toMatchObject({
        minimumHours: 96,
        lifetime: 120_000,
        limitRise: true,
        extended: false,
      });
      expect(pairLevel(prices, 'pair-v13', false, 96, false, 0, thin)?.sizing.quoteCheck?.minimumHours).not.toBe(96);
      expect(pairLevel(prices, 'pair-v13', false, 97, true, 0, thin)?.sizing.quoteCheck?.minimumHours).not.toBe(96);
      expect(pairLevel(prices, 'pair-v12', false, 97, false, 0, thin)?.sizing.quoteCheck?.minimumHours).not.toBe(96);
    });

    it('takes a large rally near expiry only for a mature position in a shallow pool', () => {
      const prices = [...Array<bigint>(47).fill(100n), 130n].map((p) => p * scale);
      const thin = { xor: 11n * XOR, token: 11n * XOR };
      const now = prices.at(-1)!;
      expect(pairLevel(prices, 'pair-v13', true, 96, false, 96, thin)?.price).toBe(now);
      expect(pairLevel(prices, 'pair-v13', true, 96, false, 95, thin)?.price).not.toBe(now);
      expect(pairLevel(prices, 'pair-v13', true, 96, false, 96, pool)?.price).not.toBe(now);
      expect(pairLevel(prices, 'pair-v12', true, 96, false, 96, thin)?.price).not.toBe(now);
    });

    it('accepts a monitored sale through the final second with a bounded price jump', () => {
      const late = PAIR_HOUR_MS - 1;
      expect(pairWatchStartMs('pair-v13')).toBe(600_000);
      expect(pairWatchEndMs('pair-v13')).toBe(PAIR_HOUR_MS);
      expect(allowsWatchedSale('pair-v13', late, pairPrice(pool), pairPoolAt(pool, above(29n)))).toBe(true);
      expect(allowsWatchedSale('pair-v13', late, pairPrice(pool), pairPoolAt(pool, above(31n)))).toBe(false);
      expect(allowsWatchedSale('pair-v13', late + 1, pairPrice(pool), pool)).toBe(false);
      expect(allowsWatchedSale('pair-v12', late, pairPrice(pool), pool)).toBe(false);
    });
  });
  describe('Smart v12', () => {
    const scale = 10n ** 34n;
    const minute = 60_000;
    const at = (value: bigint) => ({ xor: value * XOR, token: 100n * XOR });
    it('watches only a recovered range and rejects a deeper break, early quotes and late proposals', () => {
      const prices = [101n, ...Array<bigint>(47).fill(111n)].map((p) => p * scale);
      expect(pairDipRange(prices.slice(1))).toBeUndefined();
      expect(pairDipRange([99n * scale, ...prices.slice(1)])).toBeUndefined();
      const range = pairDipRange(prices)!;
      expect(range.kind).toBe('narrow');
      expect(pairDipLevel(range, at(100n), 50 * minute, 'pair-v13')).toMatchObject({
        price: (111n * 111n * scale) / 100n,
        sizing: { policy: 'pair-v13', quoteCheck: { extended: true, limitRise: true, minimumHours: 72 } },
      });
      for (const p of [98n, 99n, 101n, 103n]) expect(pairDipLevel(range, at(p), 50 * minute)).toBeUndefined();
      for (const age of [NaN, 50 * minute - 1, 59 * minute]) expect(pairDipLevel(range, at(100n), age)).toBeUndefined();
    });
    it('accepts only a two to five percent pullback near the mean on a strengthening day', () => {
      const prices = [
        80n,
        ...Array<bigint>(23).fill(99n),
        ...Array<bigint>(12).fill(97n),
        120n,
        ...Array<bigint>(5).fill(110n),
        ...Array<bigint>(5).fill(105n),
        100n,
      ].map((p) => p * scale);
      const range = pairDipRange(prices)!;
      expect(range.kind).toBe('pullback');
      for (const p of [95n, 98n])
        expect(pairDipLevel(range, at(p), 51 * minute)?.price).toBe((range.average * 130n) / 100n);
      for (const p of [94n, 99n]) expect(pairDipLevel(range, at(p), 51 * minute)).toBeUndefined();
    });
    it('keeps the v11 five-second boundary and requires ten seconds for new watched exits', () => {
      expect(pairWatchStartMs('pair-v12')).toBe(10 * minute);
      expect(pairWatchStartMs('pair-v11')).toBe(5 * minute);
      expect(allowsWatchedSale('pair-v12', 59 * minute - 1, 100n * scale, at(111n))).toBe(true);
      expect(allowsWatchedSale('pair-v12', 59 * minute, 100n * scale, at(111n))).toBe(false);
      expect(allowsWatchedSale('pair-v12', 59 * minute, 100n * scale, at(110n))).toBe(true);
      expect(allowsWatchedSale('pair-v11', 59 * minute, 100n * scale, at(111n))).toBe(true);
      expect(pairWatchEndMs('pair-v11')).toBe(PAIR_HOUR_MS - 5000);
      expect(pairWatchEndMs('pair-v12')).toBe(PAIR_HOUR_MS - 10000);
      expect(watchesPairSale('pair-v12', PAIR_HOUR_MS + 300000)).toBe(true);
    });
    it('avoids chasing a third rise in a volatile decline unless a deep discount remains', () => {
      const prices = (high: bigint) =>
        [
          ...Array.from({ length: 24 }, (_, i) => (i % 2 ? 125n : high)),
          ...Array<bigint>(12).fill(114n),
          ...Array<bigint>(6).fill(105n),
          96n,
          96n,
          85n,
          90n,
          95n,
          100n,
        ].map((p) => p * scale);
      expect(pairLevel(prices(135n), 'pair-v11', false, 120, true)).toBeDefined();
      expect(pairLevel(prices(135n), 'pair-v12', false, 120, true)).toBeUndefined();
      expect(pairLevel(prices(155n), 'pair-v12', false, 120, true)).toBeDefined();
    });
    it('avoids stagnant lows and range breakdowns even when a recovery looks large', () => {
      const quiet = [...Array<bigint>(12).fill(115n), ...Array<bigint>(12).fill(105n), ...Array<bigint>(24).fill(100n)];
      const crash = [
        ...Array<bigint>(24).fill(165n),
        ...Array<bigint>(12).fill(145n),
        ...Array<bigint>(11).fill(125n),
        100n,
      ];
      for (const values of [quiet, crash]) {
        const prices = values.map((p) => p * scale);
        expect(pairLevel(prices, 'pair-v12', false, 240)).toBeUndefined();
      }
    });
  });
  describe('Smart v11', () => {
    it('enables live sale checks only after a confirmed late purchase under the new approval', () => {
      const threshold = PAIR_HOUR_MS + 300_000;
      expect(watchesPairSale('pair-v11', threshold)).toBe(true);
      for (const t of [undefined, NaN, Infinity, threshold - 1, threshold + 0.5, 2 * PAIR_HOUR_MS])
        expect(watchesPairSale('pair-v11', t)).toBe(false);
      for (const policy of ['pair-v10', 'pair-v10-slow', 'pair-v9', 'unknown'])
        expect(watchesPairSale(policy, threshold)).toBe(false);
    });

    it('only tests the fee minimum for a prompt two-hour drop within the other caps', () => {
      const prices = [
        ...Array.from({ length: 24 }, (_, i) => (i % 2 ? 160n : 130n)),
        ...Array<bigint>(21).fill(116n),
        117n,
        105n,
        100n,
      ].map((v) => v * 10n ** 34n);
      const pair = { xor: 21n * XOR, token: 21n * XOR };
      const level = pairLevel(prices, 'pair-v11', false, 200)!;
      expect(level.sizing.quoteCheck).toMatchObject({
        lifetime: 120000,
        limitRise: true,
        tryFeeMinimum: true,
        extended: true,
      });
      const floor = pairExtensionMinimum(costs.buyFee, costs.sellFee);
      expect(planPairEntry(pair, level.price, 8n * XOR, costs, level.sizing)?.order).toBe(floor);
      expect(planPairEntry(pair, level.price, floor - 1n, costs, level.sizing)).toBeNull();
    });

    it('uses an observed high only after a modest uptick in a small pool with time to sell', () => {
      const prices = [...Array.from({ length: 46 }, (_, i) => (i % 2 ? 175n : 110n)), 96n, 100n].map(
        (v) => v * 10n ** 34n
      );
      const pair = { xor: 11n * XOR, token: 11n * XOR };
      const level = pairLevel(prices, 'pair-v11', false, 97, false, 0, pair)!;
      expect(level.price).toBe(175n * 10n ** 34n);
      expect(level.sizing.quoteCheck).toMatchObject({ minimumHours: 96, extended: false, limitRise: true });
      for (const r of [
        pairLevel(prices, 'pair-v11', false, 96, false, 0, pair),
        pairLevel(prices, 'pair-v11', false, 97, false, 0, pool),
        pairLevel(prices, 'pair-v10', false, 97, false, 0, pair),
      ])
        expect(r?.sizing.quoteCheck?.minimumHours).not.toBe(96);
    });

    it('skips a late repeat after a plateau breaks and the rebound fades', () => {
      const prices = [
        ...Array<bigint>(24).fill(115n),
        ...Array<bigint>(12).fill(105n),
        ...Array<bigint>(9).fill(122n),
        113n,
        113n,
        100n,
      ].map((v) => v * 10n ** 34n);
      expect(pairLevel(prices, 'pair-v10', false, 144, true)).toBeDefined();
      expect(pairLevel(prices, 'pair-v11', false, 144, true)).toBeUndefined();
      expect(pairLevel(prices, 'pair-v11', false, 145, true)).toBeDefined();
    });

    it('requires a prompt quote when three equal closes end a quiet slide', () => {
      const prices = [
        ...Array<bigint>(32).fill(116n),
        ...Array<bigint>(6).fill(104n),
        ...Array<bigint>(10).fill(100n),
      ].map((v) => v * 10n ** 34n);
      const level = pairLevel(prices, 'pair-v11', false, 96)!;
      expect(level.sizing.quoteCheck).toMatchObject({ lifetime: 120000, limitRise: true });
      expect(pairLevel(prices, 'pair-v11', false, 97)?.price).not.toBe(level.price);
    });

    it('allows a sharp rally in a wide range to sell below the mean while keeping the minimum proceeds', () => {
      const scaled = (xs: bigint[]) => xs.map((v) => v * 10n ** 34n);
      const prices = scaled([
        ...Array.from({ length: 36 }, (_, i) => (i % 2 ? 240n : 100n)),
        ...Array<bigint>(11).fill(90n),
        120n,
      ]);
      expect(pairAverage(prices)).toBeGreaterThan(prices[47]);
      const level = pairLevel(prices, 'pair-v11', true, 200)!;
      expect(level.price).toBe(prices[47]);
      expect(pairLevel(prices, 'pair-v10', true, 200)?.price).not.toBe(level.price);
      const quote = { xor: 120n * XOR, token: 100n * XOR };
      const lot = { tokens: 4n * XOR, principal: 4n * XOR, buyFee: costs.buyFee, failedFees: 0n };
      expect(decidePair(quote, level.price, lot, 0n, costs)?.side).toBe('sell');
      expect(decidePair(quote, level.price, { ...lot, failedFees: XOR }, 0n, costs)).toBeNull();
    });
  });
  describe('Smart v10', () => {
    const hours = (n: number, value: bigint) => Array<bigint>(n).fill(value);
    const scaled = (prices: bigint[]) => prices.map((x) => x * 10n ** 34n);
    const quote = { xor: 100n * XOR, token: 100n * XOR };

    it('keeps deadline checks on both new policies and saved v9 approvals only', () => {
      for (const name of ['pair-v9', 'pair-v10', 'pair-v10-slow', 'pair-v11'])
        expect(usesPairDeadline(name)).toBe(true);
      for (const name of ['pair-v8', 'pair-v10-other', undefined]) expect(usesPairDeadline(name)).toBe(false);
    });

    it('requires two rising closes and more than three days to buy a volatile rebound promptly', () => {
      const prices = scaled([
        ...Array.from({ length: 24 }, (_, i) => (i % 2 ? 125n : 145n)),
        ...hours(12, 114n),
        ...hours(6, 105n),
        ...hours(3, 96n),
        90n,
        95n,
        100n,
      ]);
      expect(pairLevel(prices, 'pair-v9', false, 73, true)).toBeUndefined();
      expect(pairLevel(prices, 'pair-v10-slow', false, 73, true)).toBeUndefined();
      expect(pairLevel(prices, 'pair-v10', false, 72, true)).toBeUndefined();
      const level = pairLevel(prices, 'pair-v10', false, 73, true)!;
      expect(level.price).toBe((pairAverage(prices)! * 130n) / 100n);
      expect(level.sizing.quoteCheck?.extended).toBe(true);
      expect(pairBuyLifetimeMs(level.sizing, quote)).toBe(120_000);
    });

    it('raises only the size allowance of a supported rising range and retains the approved cap', () => {
      const prices = scaled([92n, 92n, 88n, ...hours(31, 101n), ...hours(14, 100n)]);
      for (const [policy, expected] of [
        ['pair-v9', 347n],
        ['pair-v10', 628n],
      ] as const) {
        const { price, sizing } = pairLevel(prices, policy, false, 100)!;
        const entry = planPairEntry(quote, price, 8n * XOR, costs, sizing)!;
        expect(entry.order).toBe((expected * XOR) / 100n);
        expect(entry.recovered).toBeGreaterThanOrEqual(pairTarget(entry.order, costs.buyFee));
        expect(planPairEntry(quote, price, 3n * XOR, costs, sizing)?.order).toBe(3n * XOR);
      }
    });

    it('limits the slow profile to the fee-balanced size starting at a 30% drop', () => {
      const prior = Array.from({ length: 46 }, (_, i) => BigInt((i % 2 ? 170 : 190) - i));
      const previous = (100n * 10n ** 36n) / 70n;
      for (const [price, order] of [
        [previous, 800n],
        [previous + 1n, 316n],
      ] as const) {
        const prices = [...scaled(prior), price, 10n ** 36n];
        const level = pairLevel(prices, 'pair-v10-slow', false, 200)!;
        expect(planPairEntry(quote, level.price, 8n * XOR, costs, level.sizing)?.order).toBe((order * XOR) / 100n);
      }
    });

    it('applies slow-fill checks before the first submission even with a fresh quote', () => {
      const start = [...hours(24, 100n), ...hours(12, 114n), ...hours(6, 100n), ...hours(4, 114n)];
      const falling = scaled([...start, 114n, 100n]);
      expect(pairLevel(falling, 'pair-v10', false, 97)).toBeDefined();
      expect(pairLevel(falling, 'pair-v10-slow', false, 97)).toBeUndefined();
      const steady = scaled([...start, 100n, 100n]);
      expect(pairLevel(steady, 'pair-v10-slow', false, 96)).toBeUndefined();
      const { price, sizing } = pairLevel(steady, 'pair-v10-slow', false, 97)!;
      expect(pairBuyLifetimeMs(sizing, quote)).toBe(600001);
      expect(planPairEntry(quote, price, 8n * XOR, costs, sizing)).not.toBeNull();
      expect(planPairEntry({ ...quote, xor: quote.xor + XOR / 2n + 1n }, price, 8n * XOR, costs, sizing)).toBeNull();
    });
  });

  describe('Smart v9', () => {
    const hours = (n: number, price: bigint) => Array<bigint>(n).fill(price);
    const scaled = (values: bigint[]) => values.map((value) => value * 10n ** 34n);
    const quote = { xor: 100n * XOR, token: 100n * XOR };

    it('allows a settled rise on the first or a later trade within the existing recovery ceiling', () => {
      const prices = scaled([92n, 92n, 88n, ...hours(31, 101n), ...hours(14, 100n)]);
      for (const repeat of [false, true]) {
        expect(pairLevel(prices, 'pair-v8', false, 49, repeat)).toBeUndefined();
        const level = pairLevel(prices, 'pair-v9', false, 49, repeat)!;
        expect(level.price).toBe((pairAverage(prices)! * 130n) / 100n);
        expect(level.sizing.quoteCheck?.extended).toBe(true);
        expect(pairBuyLifetimeMs(level.sizing, quote)).toBe(180_000);
        expect(pairLevel(prices, 'pair-v9', false, 48, repeat)).toBeUndefined();
      }
    });

    it('accepts slower quotes only with time to recover and at most 0.5% upward drift', () => {
      const prices = scaled([...hours(24, 100n), ...hours(12, 114n), ...hours(6, 100n), ...hours(5, 114n), 100n]);
      const sizing = pairLevel(prices, 'pair-v9', false, 97)!.sizing;
      const limit = quote.xor + XOR / 2n;
      expect(pairBuyLifetimeMs(sizing, { ...quote, xor: limit })).toBe(600_001);
      expect(pairBuyLifetimeMs(sizing, { ...quote, xor: limit + 1n })).toBe(PAIR_SLOW_QUOTE_MS);
      expect(pairBuyLifetimeMs(pairLevel(prices, 'pair-v9', false, 96)!.sizing, quote)).toBe(PAIR_SLOW_QUOTE_MS);
      expect(pairBuyLifetimeMs({ policy: 'pair-v9' }, quote)).toBe(0);
      expect(pairBuyLifetimeMs({ policy: 'pair-v8' }, quote)).toBe(PAIR_HOUR_MS);
    });

    it('limits a new two-drop recovery to two minutes and keeps the crash veto', () => {
      const prices = scaled([...hours(24, 100n), ...hours(21, 104n), 130n, 115n, 100n]);
      const level = pairLevel(prices, 'pair-v9', false, 97)!;
      expect(level.sizing.quoteCheck?.extended).toBe(true);
      expect(pairBuyLifetimeMs(level.sizing, quote)).toBe(120_000);
      expect(pairLevel([...hours(45, 155n), 160n, 144n, 104n], 'pair-v9', false, 200)).toBeUndefined();
    });

    it('stops waiting for a further rise in quiet and volatile pools at their respective cutoffs', () => {
      const quiet = scaled([...hours(46, 100n), 95n, 120n]);
      const volatile = scaled([
        ...Array.from({ length: 24 }, (_, i) => (i % 2 ? 100n : 80n)),
        ...hours(12, 108n),
        ...hours(6, 115n),
        ...hours(6, 120n),
      ]);
      for (const [prices, cutoff] of [
        [quiet, 96],
        [volatile, 48],
      ] as const) {
        expect(pairLevel(prices, 'pair-v9', true, cutoff + 1)).toBeUndefined();
        expect(pairLevel(prices, 'pair-v9', true, cutoff)?.price).toBe(pairAverage(prices));
      }
    });
  });

  describe('Smart v8', () => {
    const hours = (n: number, price: bigint) => Array<bigint>(n).fill(price);
    const level = (prices: bigint[], remaining = 169, repeat = false) =>
      pairLevel(prices, 'pair-v8', false, remaining, repeat);

    it('rejects a second plunge at the inclusive two-hour loss limit', () => {
      const crash = [...hours(45, 155n), 160n, 144n, 104n];
      expect(pairLevel(crash, 'pair-v7', false, 200)?.price).toBe(198n);
      expect(level(crash, 200)).toBeUndefined();
      expect(level([...crash.slice(0, -1), 105n], 200)).toBeDefined();
    });

    it('can enter once on a break from six quiet hours or after twelve flat hours', () => {
      const rangeBreak = [...hours(24, 115n), ...hours(23, 114n), 100n];
      const pause = [...hours(35, 114n), ...hours(13, 100n)];
      expect(level(rangeBreak, 49)?.price).toBe(132n);
      expect(level(rangeBreak, 48)).toBeUndefined();
      expect(level(rangeBreak, 49, true)?.price).toBe(117n);
      expect(level(pause, 49)?.price).toBe(129n);
      expect(level(pause, 49, true)).toBeUndefined();
      expect(level([...hours(36, 114n), ...hours(12, 100n)], 49)).toBeUndefined();
    });

    it('extends a supported retest and reserves new breaks from the high for the first week', () => {
      const flat = [...hours(24, 101n), ...hours(18, 114n), ...hours(6, 100n)];
      const rising = [...hours(24, 110n), ...hours(22, 116n), 130n, 100n];
      const tight = [...hours(24, 120n), ...hours(22, 111n), 113n, 100n];
      const rebound = [100n, ...hours(23, 132n), ...hours(12, 103n), ...hours(11, 114n), 100n];
      expect(level(flat)?.price).toBe(129n);
      expect(level(flat, 169, true)).toBeUndefined();
      expect(level(rising)).toMatchObject({ price: 145n, sizing: { basePrice: 112n } });
      expect(level(rising, 168)?.price).toBe(120n);
      expect(level(tight)?.price).toBe(141n);
      expect(level(tight, 168)?.price).toBe(115n);
      expect(level(rebound, 96)?.price).toBe(147n);
      expect(level(rebound, 97, true)?.price).toBe(119n);
      expect(level(rebound, 96, true)).toBeUndefined();
      expect(() => level([...flat, 0n])).toThrow('bots.errors.history');
    });

    it('rejects drift beyond 50 bps at the quote without relaxing the receipt or blocking a sale', () => {
      const prices = [...hours(35, 114n), ...hours(13, 100n)].map((n) => n * 10n ** 34n);
      const { price, sizing } = level(prices)!;
      expect(sizing.quoteCheck).toEqual({ close: 10n ** 36n, limitRise: true, supportedDip: false, extended: true });
      const token = 100n * XOR;
      const plan = (xor: bigint) => planPairEntry({ xor, token }, price, 8n * XOR, costs, sizing);
      const boundary = XOR / 2n;
      for (const direction of [-1n, 1n]) {
        const xor = token + direction * boundary;
        const entry = plan(xor)!;
        expect(entry.minimumTokens).toBe((pairBuy({ xor, token }, entry.order) * 995n) / 1000n);
        expect(entry.recovered).toBeGreaterThanOrEqual(pairTarget(entry.order, costs.buyFee));
        expect(plan(xor + direction)).toBeNull();
      }
      expect(planPairEntry({ xor: token, token }, price, 8n * XOR, costs, { policy: 'pair-v8' })).toBeNull();
      const lot = { principal: XOR, tokens: 2n * XOR, buyFee: costs.buyFee, failedFees: 0n };
      expect(decidePair({ xor: token * 2n, token }, price, lot, 0n, costs, sizing)?.side).toBe('sell');
    });

    it('limits fee exposure on extra projections even when the token allowance forces a smaller order', () => {
      const prices = [...hours(35, 114n), ...hours(13, 100n)].map((n) => n * 10n ** 34n);
      const { price, sizing } = level(prices)!;
      const p = { xor: 100n * XOR, token: 100n * XOR };
      const floor = (203n * XOR) / 100n;
      expect(pairExtensionMinimum(0n, 0n)).toBe(XOR);
      expect(pairExtensionMinimum(costs.buyFee, costs.sellFee)).toBe(floor);
      expect(pairExtensionMinimum(costs.buyFee, costs.sellFee + 1n)).toBe(floor + XOR / 100n);
      expect(() => pairExtensionMinimum(-1n, costs.sellFee)).toThrow('bots.errors.policy');
      const plan = (limit: bigint) => planPairEntry(p, price, 8n * XOR, costs, { ...sizing, maxTokens: limit });
      expect(plan(pairBuy(p, floor))?.order).toBe(floor);
      expect(plan(pairBuy(p, floor) - 1n)).toBeNull();
      expect(planPairEntry(p, price, floor - 1n, costs, sizing)).toBeNull();
    });

    it('only increases the fee-based size cap for a supported dip near the prior high', () => {
      const prices = [...hours(24, 100n), ...hours(12, 114n), ...hours(6, 100n), ...hours(5, 114n), 100n].map(
        (n) => n * 10n ** 34n
      );
      const { price, sizing } = level(prices)!;
      expect(sizing.quoteCheck?.supportedDip).toBe(true);
      const p = { xor: 120n * XOR, token: 120n * XOR };
      const entry = planPairEntry(p, price, 8n * XOR, costs, sizing)!;
      expect(entry.order).toBe((433n * XOR) / 100n);
      expect(entry.order * 10000n).toBeLessThanOrEqual(p.xor * PAIR_POOL_SHARE_BPS);
      expect(entry.order).toBeLessThanOrEqual(pairExitCap(p, price));
      const ordinary = planPairEntry(p, price, 8n * XOR, costs, {
        ...sizing,
        quoteCheck: { ...sizing.quoteCheck!, supportedDip: false },
      });
      expect(ordinary?.order).toBe((381n * XOR) / 100n);
    });

    it('can sell a jump out of a quiet range while retaining v7 breakout delays for saved bots', () => {
      const prices = [...hours(47, 100n), 120n];
      expect(pairLevel(prices, 'pair-v7', true, 200)).toBeUndefined();
      expect(pairLevel(prices, 'pair-v8', true, 200)?.price).toBe(100n);
      expect(pairLevel([...hours(45, 100n), 98n, 100n, 120n], 'pair-v8', true, 200)).toBeUndefined();
    });

    it('only waits on volatile new highs above the corresponding time and price cutoffs', () => {
      const rising = [...Array.from({ length: 22 }, () => [95n, 105n]).flat(), 104n, 100n, 106n];
      for (const [last, hoursLeft] of [
        [110n, 96],
        [112n, 48],
      ] as const) {
        const prices = [...rising, last];
        expect(pairLevel(prices, 'pair-v8', true, hoursLeft + 1)).toBeUndefined();
        expect(pairLevel(prices, 'pair-v8', true, hoursLeft)?.price).toBe(102n);
        expect(pairLevel(prices, 'pair-v7', true, hoursLeft + 1)?.price).toBe(102n);
      }
    });
  });

  describe('Smart v7', () => {
    const hours = (n: number, price: bigint) => Array<bigint>(n).fill(price);

    it('waits for twelve non-declining hourly changes after two distinct drops in a tight range', () => {
      const prices = [...hours(12, 114n), 100n, ...hours(11, 114n), ...hours(11, 100n), ...hours(13, 103n)];
      const entry = { price: 135n, sizing: { policy: 'pair-v7', basePrice: 107n } };
      expect(pairLevel(prices, 'pair-v7', false, 169)).toEqual(entry);
      expect(pairLevel([1000n, ...prices], 'pair-v7', false, 169)).toEqual(entry);
      expect(pairLevel(prices, 'pair-v6', false, 169)).toBeUndefined();
      expect(pairLevel(prices, 'pair-v7', false, 169, true)).toBeUndefined();
      expect(pairLevel(prices, 'pair-v7', false, 168)).toBeUndefined();
      for (const [i, replacement] of [
        [12, 114n],
        [0, 116n],
        [35, 104n],
        [46, 104n],
        [47, 108n],
      ] as const) {
        const variant = prices.slice();
        variant[i] = replacement;
        expect(pairLevel(variant, 'pair-v7', false, 169)).toBeUndefined();
      }
    });

    it('uses the first week for swings or a retest from the high and keeps the ordinary size cap', () => {
      const retest = [...hours(24, 101n), ...hours(22, 108n), 110n, 100n];
      const swings = [
        ...hours(18, 113n),
        105n,
        113n,
        105n,
        113n,
        105n,
        113n,
        ...hours(18, 110n),
        ...hours(4, 107n),
        111n,
        100n,
      ];
      for (const [prices, average, projection] of [
        [retest, 104n, 124n],
        [swings, 110n, 132n],
      ] as const) {
        const entry = pairLevel(prices, 'pair-v7', false, 169)!;
        expect(entry).toEqual({ price: projection, sizing: { policy: 'pair-v7', basePrice: average } });
        expect(pairLevel(prices, 'pair-v7', false, 168)?.price).toBe(average);
        expect(pairLevel(prices, 'pair-v7', false, 169, true)?.price).toBe(average);
        expect(pairLevel(prices, 'pair-v6', false, 169)?.price).toBe(average);
      }
      const shallow = [...retest.slice(0, -2), 109n, 100n];
      expect(pairLevel(shallow, 'pair-v7', false, 169)).toEqual({ price: 104n, sizing: { policy: 'pair-v7' } });
    });

    it('skips a weak bounce that crashes and rejects stretched projections in a steady slide', () => {
      const crash = [104n, ...hours(23, 155n), ...hours(12, 145n), ...hours(6, 132n), ...hours(4, 120n), 130n, 100n];
      expect(pairLevel(crash, 'pair-v6', false, 300)?.price).toBe(150n);
      expect(pairLevel(crash, 'pair-v7', false, 300)).toBeUndefined();
      const slide = [
        ...hours(4, 110n),
        ...hours(20, 130n),
        ...hours(12, 124n),
        ...hours(6, 122n),
        ...hours(4, 121n),
        115n,
        100n,
      ];
      expect(pairLevel(slide, 'pair-v7', false, 169)?.price).toBe(130n);
      expect(pairLevel(slide, 'pair-v7', false, 169, true)).toBeUndefined();
      expect(pairLevel(slide, 'pair-v7', false, 168)).toBeUndefined();
      expect(pairLevel(slide, 'pair-v6', false, 168, true)?.price).toBe(130n);
    });

    it('stops repeat purchases on a fading rally in the final four days', () => {
      const rally = [...hours(24, 125n), ...hours(12, 98n), ...hours(10, 107n), 114n, 100n];
      expect(pairLevel(rally, 'pair-v7', false, 96, true)).toBeUndefined();
      expect(pairLevel(rally, 'pair-v7', false, 97, true)?.price).toBe(114n);
      expect(pairLevel(rally, 'pair-v7', false, 96, false)?.price).toBe(114n);
      expect(pairLevel(rally, 'pair-v6', false, 96, true)?.price).toBe(114n);
    });

    it('defers only the first upper-quartile downtick and never does so in the last two days', () => {
      const high = [...hours(45, 100n), 105n, 124n, 120n];
      expect(pairLevel(high, 'pair-v7', true, 49)).toBeUndefined();
      expect(pairLevel(high, 'pair-v6', true, 49)?.price).toBe(101n);
      for (const remaining of [48, 1, 0]) expect(pairLevel(high, 'pair-v7', true, remaining)?.price).toBe(101n);
      for (const next of [119n, 120n]) expect(pairLevel([...high, next], 'pair-v7', true, 49)).toBeDefined();
      const lower = [...hours(33, 90n), ...hours(14, 120n), 115n];
      expect(pairLevel(lower, 'pair-v7', true, 49)).toBeDefined();
    });
  });

  describe('Active v6', () => {
    const hours = (count: number, price: bigint) => Array<bigint>(count).fill(price);

    it('reserves a stable range break or accelerating dip for the first buy with time to recover', () => {
      const stable = [...hours(47, 1160n), 1000n];
      const rising = [...hours(45, 1000n), 1400n, 1200n, 1000n];
      for (const [closes, expected] of [
        [stable, 1345n],
        [rising, 1315n],
      ] as const) {
        expect(pairLevel(closes, 'pair-v6', false, 145)?.price).toBe(expected);
        const fallback = pairLevel(closes, 'pair-v5', false, 145)?.price;
        expect(fallback).toBeLessThan(expected);
        expect(pairLevel(closes, 'pair-v6', false, 145, true)?.price).toBe(fallback);
        expect(pairLevel(closes, 'pair-v6', false, 144)?.price).toBe(fallback);
      }
    });

    it('rejects a premium from an isolated low in a quiet decline and limits late rebounds a week out', () => {
      const quiet = [...hours(44, 1140n), 990n, 1150n, 1150n, 1000n];
      expect(pairLevel(quiet, 'pair-v5', false, 300)?.price).toBe(1322n);
      expect(pairLevel(quiet, 'pair-v6', false, 300)?.price).toBe(1172n);
      const fade = [...hours(24, 1060n), ...hours(22, 990n), 1000n, 900n];
      expect(pairLevel(fade, 'pair-v6', false, 169)?.price).toBe(1060n);
      expect(pairLevel(fade, 'pair-v6', false, 168)?.price).toBe(1023n);
    });

    it('needs more than four days for a flat confirmation or a shallow retest of the low', () => {
      const flat = [
        ...hours(18, 970n),
        ...hours(10, 1140n),
        ...hours(8, 1010n),
        ...hours(9, 1140n),
        990n,
        1000n,
        1000n,
      ];
      expect(pairLevel(flat, 'pair-v6', false, 97)?.price).toBe(1299n);
      expect(pairLevel(flat, 'pair-v6', false, 96)).toBeUndefined();
      expect(pairLevel(flat, 'pair-v5', false, 97)).toBeUndefined();
      expect(pairLevel([...flat, 1000n], 'pair-v6', false, 97)).toBeUndefined();
      const plunge = [...flat.slice(0, -3), 1190n, 1000n, 1000n];
      expect(pairLevel(plunge, 'pair-v6', false, 200)).toBeUndefined();
      const dip = [...hours(32, 1140n), ...hours(14, 1030n), 1023n, 1000n];
      expect(pairLevel(dip, 'pair-v6', false, 97)?.price).toBe(1256n);
      expect(pairLevel(dip, 'pair-v6', false, 96)?.price).toBe(1102n);
      expect(() => pairLevel([...dip, 0n], 'pair-v6', false, 97)).toThrow('bots.errors.history');
    });

    it('skips a second plunge and stops buying volatile declines with four days left', () => {
      const plunge = [...hours(24, 1190n), ...hours(21, 1340n), 1200n, 1190n, 970n];
      expect(pairLevel(plunge, 'pair-v5', false, 144)?.price).toBe(1349n);
      expect(pairLevel(plunge, 'pair-v6', false, 144)).toBeUndefined();
      expect(pairLevel(plunge, 'pair-v6', false, 145, true)).toBeUndefined();
      const choppy = [...hours(24, 1550n), ...Array.from({ length: 23 }, (_, i) => (i % 2 ? 1100n : 1200n)), 1000n];
      expect(pairLevel(choppy, 'pair-v6', false, 97)).toEqual({
        price: 1282n,
        sizing: { policy: 'pair-v6', partialRecovery: true },
      });
      expect(pairLevel(choppy, 'pair-v6', false, 96)).toBeUndefined();
    });

    it('avoids chasing a short bounce with the proceeds of an earlier sale', () => {
      const prices = [...hours(24, 1200n), ...hours(12, 1100n), ...hours(6, 950n), ...hours(5, 1100n), 900n];
      expect(pairLevel(prices, 'pair-v6', false, 200)?.price).toBe(1116n);
      expect(pairLevel(prices, 'pair-v6', false, 200, true)).toBeUndefined();
      expect(pairLevel(prices, 'pair-v5', false, 200, true)?.price).toBe(1116n);
    });

    it('can wait on a two-hour rebound or breakout but preserves the final sale opportunity', () => {
      const rebound = [...hours(24, 1090n), ...hours(12, 1040n), ...hours(10, 1000n), 1100n, 1150n];
      const breakout = [...hours(46, 950n), 1000n, 1200n];
      for (const closes of [rebound, breakout]) {
        const sale = pairLevel(closes, 'pair-v5', true, 2);
        expect(sale).toBeDefined();
        expect(pairLevel(closes, 'pair-v6', true, 2)).toBeUndefined();
        expect(pairLevel(closes, 'pair-v6', true, 1)?.price).toBe(sale!.price);
        expect(pairLevel([...closes, closes.at(-1)!], 'pair-v6', true, 2)).toBeDefined();
      }
    });
  });

  it('extends a supported drop only with more than six days left and never uses earlier history', () => {
    const closes = [918n, ...Array<bigint>(46).fill(1000n), 900n];
    const level = (hours: number) => pairLevel([1n, ...closes], 'pair-v5', false, hours);
    expect(level(145)).toEqual({ price: 1111n, sizing: { policy: 'pair-v5', basePrice: 996n } });
    expect(level(144)).toEqual(pairLevel(closes, 'pair-v5', false));
    expect(level(144)?.price).toBe(pairLevel(closes, 'pair-v4', false, 145)?.price);
    closes[0] = 919n;
    expect(level(145)).toEqual(level(144));
    closes[0] = 900n;
    closes[1] = 1100n;
    expect(level(145)).toEqual(level(144));
    expect(() => pairLevel([...closes, 0n], 'pair-v5', false, 200)).toThrow('bots.errors.history');
  });

  it('bounds even a very deep supported drop at 130% of the two-day mean', () => {
    const closes = [700n, ...Array<bigint>(46).fill(1000n), 700n];
    expect(pairLevel(closes, 'pair-v5', false, 336)?.price).toBe((987n * 130n) / 100n);
    expect(pairLevel(closes, 'pair-v4', false, 336)?.price).toBeLessThanOrEqual((987n * 115n) / 100n);
  });

  it('stops projecting a premium on a fading bounce with six days left', () => {
    const closes = [...Array<bigint>(24).fill(1060n), ...Array<bigint>(22).fill(990n), 1000n, 900n];
    expect(pairLevel(closes, 'pair-v5', false, 145)?.price).toBe(1060n);
    expect(pairLevel(closes, 'pair-v5', false, 144)).toEqual({ price: 1023n, sizing: { policy: 'pair-v5' } });
    expect(pairLevel(closes, 'pair-v4', false, 144)?.price).toBe(1060n);
  });

  it('requires a reachable recovery after a dip even if the one-day mean is still rising', () => {
    const closes = [
      ...Array<bigint>(24).fill(970n),
      ...Array<bigint>(12).fill(1030n),
      ...Array<bigint>(10).fill(1040n),
      900n,
      850n,
    ];
    expect(pairLevel(closes, 'pair-v4', false)?.price).toBe(995n);
    expect(pairLevel(closes, 'pair-v5', false, 300)).toEqual({ price: 950n, sizing: { policy: 'pair-v5' } });
  });

  it('limits a partial rebound in a steep slide to the unadjusted fee-based order', () => {
    const base = { xor: 120n * XOR, token: 480n * XOR };
    const closes = [
      ...Array<number>(24).fill(1500),
      ...Array<number>(12).fill(1160),
      ...Array<number>(11).fill(1100),
      975,
    ].map((n) => (pairPrice(base) * BigInt(n)) / 975n);
    const order = (policy: 'pair-v4' | 'pair-v5') => {
      const level = pairLevel(closes, policy, false, 300)!;
      expect(level.price).toBeLessThan(pairAverage(closes)!);
      return planPairEntry(base, level.price, 8n * XOR, costs, level.sizing)!.order;
    };
    expect(order('pair-v5')).toBe((346n * XOR) / 100n);
    expect(order('pair-v4')).toBeGreaterThan(order('pair-v5'));
  });

  it('allows a minimum-size trial without overriding the spendable balance, token cap or required margin', () => {
    const cheap = { ...costs, buyFee: XOR / 100n, sellFee: XOR / 100n };
    const sizing = { policy: 'pair-v5' as const, basePrice: pairPrice(pool) };
    const price = above(40n);
    expect(planPairEntry(pool, price, 8n * XOR, cheap, { ...sizing, policy: 'pair-v4' })).toBeNull();
    const entry = planPairEntry(pool, price, 8n * XOR, cheap, sizing)!;
    expect(entry.order).toBe(XOR);
    expect(entry.recovered).toBeGreaterThanOrEqual(pairTarget(XOR, cheap.buyFee));
    expect(planPairEntry(pool, price, XOR - 1n, cheap, sizing)).toBeNull();
    expect(planPairEntry(pool, price, XOR, cheap, { ...sizing, maxTokens: entry.minimumTokens })).toBeNull();
    expect(planPairEntry(pool, above(7n), XOR, cheap, sizing)).toBeNull();
  });

  it('defers only the first breakout from below the mean and keeps the last hour available for sale', () => {
    const closes = [...Array<bigint>(46).fill(110n), 100n, 115n];
    const sell = pairLevel(closes, 'pair-v4', true);
    expect(sell).toBeDefined();
    expect(pairLevel(closes, 'pair-v5', true, 2)).toBeUndefined();
    expect(pairLevel(closes, 'pair-v5', true, 1)?.price).toBe(sell!.price);
    expect(pairLevel(closes, 'pair-v5', true)?.price).toBe(sell!.price);
    expect(pairLevel([...closes, 115n], 'pair-v5', true, 2)).toBeDefined();
    closes[0] = 115n;
    expect(pairLevel(closes, 'pair-v5', true, 2)).toBeDefined();
  });

  it('distinguishes a pullback from a flat hour, a small change and a sharp drop', () => {
    const history = Array<bigint>(47).fill(1000n);
    const level = (price: bigint) => pairLevel([...history, price], 'pair-v4', false);
    expect(pairLevel(history, 'pair-v4', false)).toBeUndefined();
    expect(level(1000n)).toBeUndefined();
    expect(level(980n)).toBeUndefined();
    expect(level(979n)).toEqual({ price: 999n, sizing: { policy: 'pair-v4' } });
    expect(level(901n)?.price).toBe(997n);
    expect(level(900n)).toEqual({ price: 1040n, sizing: { policy: 'pair-v4', basePrice: 997n } });
    expect(() => level(0n)).toThrow('bots.errors.history');
  });

  it('caps a raised estimate at 115% and skips a hotter market without blocking a sale', () => {
    const closes = [
      ...Array<bigint>(24).fill(95n),
      ...Array<bigint>(12).fill(90n),
      ...Array<bigint>(11).fill(122n),
      98n,
    ];
    const original = [...closes];
    expect(pairLevel([9999n, ...closes], 'pair-v4', false)).toEqual({
      price: 115n,
      sizing: { policy: 'pair-v4', basePrice: 100n },
    });
    expect(closes).toEqual(original);
    closes[24] += 24n;
    expect(pairLevel(closes, 'pair-v4', false)).toBeUndefined();
    expect(pairLevel(closes, 'pair-v4', true)?.price).toBe(pairLevel(closes, 'pair-v3', true)?.price);
  });

  it('reduces a stale recovery estimate in a slide and filters a pullback that is still above recent prices', () => {
    const history = [...Array<bigint>(24).fill(140n), ...Array<bigint>(23).fill(100n), 90n];
    expect(pairAverage(history)).toBe(119n);
    expect(pairLevel(history, 'pair-v4', false)?.price).toBe(108n);
    history.fill(75n, 36, 46);
    expect(pairLevel(history, 'pair-v4', false)).toBeUndefined();
    history[47] = 95n;
    expect(pairLevel(history, 'pair-v4', false)?.price).toBe(pairAverage(history));
  });

  it('cuts the estimate during a six-hour plunge and declines a premium after a rally has turned', () => {
    const plunge = [...Array<bigint>(46).fill(130n), 106n, 100n];
    expect(pairLevel(plunge, 'pair-v4', false)?.price).toBe(112n);
    const turn = [
      ...Array<bigint>(24).fill(120n),
      ...Array<bigint>(12).fill(100n),
      ...Array<bigint>(6).fill(150n),
      ...Array<bigint>(4).fill(115n),
      120n,
      100n,
    ];
    expect(pairLevel(turn, 'pair-v4', false)?.price).toBe(117n);
    turn[46] = 140n;
    expect(pairLevel(turn, 'pair-v4', false)?.price).toBeGreaterThan(pairAverage(turn)!);
  });

  it('retains the ordinary size on deep dips and limits extra exposure to the fee-based size', () => {
    const base = { xor: 120n * XOR, token: 480n * XOR };
    const raised = above(35n, base);
    const plan = (basePrice: bigint) => planPairEntry(base, raised, 8n * XOR, costs, { policy: 'pair-v4', basePrice });
    expect(plan(above(5n, base))?.order).toBe((346n * XOR) / 100n);
    const ordinary = planPairEntry(base, above(25n, base), 8n * XOR, costs)!;
    const deep = plan(above(25n, base))!;
    expect(deep.order).toBe(ordinary.order);
    expect(deep.order).toBeGreaterThan((346n * XOR) / 100n);
    expect(deep.recovered).toBeGreaterThanOrEqual(pairTarget(deep.order, costs.buyFee));
  });

  it('uses the upper quartile only on supported dips, with no lookback beyond the last 48 hours', () => {
    const history = [...Array<bigint>(32).fill(100n), 120n, ...Array<bigint>(12).fill(130n), 70n, 80n];
    const closes = [1n, ...history, 95n];
    const original = [...closes];
    expect(pairLevel(history, 'pair-v3', false)).toBeUndefined();
    expect(pairLevel(closes, 'pair-v3', false)).toEqual({
      price: 120n,
      sizing: { policy: 'pair-v3', raisedRecovery: true },
    });
    expect(pairLevel(closes, 'pair-v3', true)?.price).toBe(111n);
    expect(closes).toEqual(original);
    const lower = [1n, ...history, 94n];
    expect(pairLevel(lower, 'pair-v3', false)?.price).toBe(pairAverage(lower));
    for (const policy of ['pair-v1', 'pair-v2'] as const)
      expect(pairLevel(closes, policy, false)?.price).toBe(pairAverage(closes));
    expect(() => pairLevel([...history, 0n], 'pair-v3', false)).toThrow('bots.errors.history');
  });

  it('ignores a brief spike and falls back to standard entries when the recent day is weaker', () => {
    const brief = [...Array<bigint>(35).fill(100n), ...Array<bigint>(12).fill(140n), 100n];
    expect(pairLevel(brief, 'pair-v3', false)?.price).toBe(110n);
    const day = [...Array<bigint>(8).fill(130n), ...Array<bigint>(16).fill(100n)];
    const even = [...day, ...day];
    expect(pairLevel(even, 'pair-v3', false)?.price).toBe(130n);
    const fading = [...even];
    fading[0] += 48n;
    expect(pairLevel(fading, 'pair-v3', false)).toEqual({ price: 111n, sizing: { policy: 'pair-v3' } });
  });

  it('moves the exit halfway to the 36th close in price order, at most 5% above the mean', () => {
    const closes = [...Array<bigint>(35).fill(95n), 105n, ...Array<bigint>(12).fill(115n)];
    expect(pairAverage(closes)).toBe(100n);
    expect(pairLevel(closes, 'pair-v3', true)?.price).toBe(102n);
    const wide = [...Array<bigint>(24).fill(80n), ...Array<bigint>(24).fill(120n)];
    expect(pairLevel(wide, 'pair-v3', true)?.price).toBe(105n);
    expect(pairLevel(wide, 'pair-v2', true)?.price).toBe(100n);
  });

  it('bounds exposure at the raised recovery price and keeps the full net target', () => {
    const base = { xor: 120n * XOR, token: 480n * XOR };
    const level = above(25n, base);
    const sizing = { policy: 'pair-v3', raisedRecovery: true } as const;
    const plan = planPairEntry(base, level, 8n * XOR, costs, sizing)!;
    expect(plan.order).toBe((346n * XOR) / 100n);
    expect(plan.recovered).toBeGreaterThanOrEqual(pairTarget(plan.order, costs.buyFee));
    expect(planPairEntry(base, level, 8n * XOR, costs, { policy: 'pair-v2' })!.order).toBeGreaterThan(plan.order);
    expect(planPairEntry(base, level, 8n * XOR, costs, { ...sizing, maxTokens: 1n })).toBeNull();
    expect(planPairEntry(base, level, 8n * XOR, { ...costs, sellFee: XOR }, sizing)).toBeNull();
  });

  it('takes exact integer square roots', () => {
    for (const value of [0n, 1n, 2n, 3n, 4n, 15n, 16n, 17n, 10n ** 36n, 10n ** 36n - 1n, (1n << 200n) + 12_345n]) {
      const root = pairRoot(value);
      expect(root * root <= value && (root + 1n) * (root + 1n) > value).toBe(true);
    }
    expect(() => pairRoot(-1n)).toThrow('bots.errors.amount');
  });

  it('averages only the last 48 closes and refuses a short or invalid history', () => {
    const closes = Array.from({ length: PAIR_WINDOW }, (_, index) => BigInt(index + 1));
    expect(pairAverage(closes.slice(1))).toBeUndefined();
    expect(pairAverage(closes)).toBe(24n);
    expect(pairAverage([10n ** 30n, ...closes])).toBe(24n);
    expect(() => pairAverage([...closes.slice(1), 0n])).toThrow('bots.errors.history');
  });

  it('charges the pool fee on the XOR side of both swaps and rounds against the bot', () => {
    const tokens = pairBuy(pool, 2n * XOR);
    const net = (2n * XOR * 9_940n) / 10_000n;
    expect(tokens).toBe((pool.token * net) / (pool.xor + net));
    const back = pairSell({ xor: pool.xor + net, token: pool.token - tokens }, tokens);
    // Reversing the swap at once returns the input less two pool fees.
    expect(back < (net * 9_941n) / 10_000n && back > (net * 9_939n) / 10_000n).toBe(true);
    expect([pairBuy(pool, 0n), pairSell(pool, 0n)]).toEqual([0n, 0n]);
    expect(() => pairBuy({ xor: 0n, token: 1n }, 1n)).toThrow('bots.errors.quote');
  });

  it('moves a pool to another price without changing its liquidity', () => {
    const moved = pairPoolAt(pool, above(44n));
    const drift = pairPrice(moved) - above(44n);
    expect((drift < 0n ? -drift : drift) * 10n ** 15n < above(44n)).toBe(true);
    const before = pool.xor * pool.token;
    const after = moved.xor * moved.token;
    expect((before > after ? before - after : after - before) * 10n ** 15n < before).toBe(true);
    // 1.44 is the square of 1.2, and the result is rounded down.
    expect(moved.xor <= 96n * XOR && moved.xor > 96n * XOR - 1_000n).toBe(true);
  });

  it('sizes the order that earns most, as a search over all sizes finds it', () => {
    for (const percent of [8n, 15n, 25n, 40n, 80n]) {
      const average = above(percent);
      const recovered = pairPoolAt(pool, average);
      const profit = (input: bigint) => pairSell(recovered, pairBuy(pool, input)) - input;
      const best = pairOrder(pool, average);
      const step = XOR / 100n;
      let searched = step;
      for (let input = step; input <= 40n * XOR; input += step) if (profit(input) > profit(searched)) searched = input;
      expect(best >= searched - step && best <= searched + step).toBe(true);
    }
  });

  it('grows the order with the dip and with the depth of the pool', () => {
    expect(pairOrder(pool, above(10n)) < pairOrder(pool, above(20n))).toBe(true);
    const deep = { xor: pool.xor * 3n, token: pool.token * 3n };
    const ratio = Number((pairOrder(deep, above(20n, deep)) * 1_000n) / pairOrder(pool, above(20n)));
    expect(ratio).toBeGreaterThanOrEqual(2_999);
    expect(ratio).toBeLessThanOrEqual(3_001);
  });

  it('asks for nothing at or above the average, or for a dip that only pays the pool fees', () => {
    expect(pairOrder(pool, pairPrice(pool))).toBe(0n);
    expect(pairOrder(pool, above(-5n))).toBe(0n);
    expect(pairOrder(pool, above(1n))).toBe(0n);
  });

  it('buys only when a return to the average pays for the whole round trip', () => {
    expect(planPairEntry(pool, above(10n), 8n * XOR, costs)).toBeNull();
    const plan = planPairEntry(pool, above(35n), 8n * XOR, costs)!;
    expect(plan.order % (XOR / 100n)).toBe(0n);
    expect(plan.recovered >= pairTarget(plan.order, costs.buyFee)).toBe(true);
    expect(plan.minimumTokens).toBe((pairBuy(pool, plan.order) * 9_950n) / 10_000n);
    expect(plan.recovered).toBe(pairRecovery(pool, above(35n), plan.minimumTokens, costs));
    // The same dip in a shallow pool cannot carry the fixed network fees.
    expect(planPairEntry({ xor: 20n * XOR, token: 100n * XOR }, undefined, 8n * XOR, costs)).toBeNull();
    const shallow = { xor: 20n * XOR, token: 100n * XOR };
    expect(planPairEntry(shallow, above(35n, shallow), 8n * XOR, costs)).toBeNull();
  });

  it('keeps every order within the spendable XOR and its share of the pool', () => {
    expect(planPairEntry(pool, above(60n), 3n * XOR, costs)!.order).toBe(3n * XOR);
    const huge = planPairEntry(pool, above(300n), 100n * XOR, costs)!;
    expect(huge.order <= (pool.xor * PAIR_POOL_SHARE_BPS) / 10_000n).toBe(true);
    expect(planPairEntry(pool, above(60n), XOR - 1n, costs)).toBeNull();
  });

  it('finds the smaller viable order when the original optimum misses the minimum gain', () => {
    const average = above(21n);
    expect(planPairEntry(pool, average, 8n * XOR, costs, { policy: 'pair-v1' })).toBeNull();
    const entry = planPairEntry(pool, average, 8n * XOR, costs)!;
    expect(entry).toEqual({
      order: 3_050_000_000_000_000_000n,
      minimumTokens: 15_621_899_166_222_057_358n,
      recovered: 3_244_508_544_838_247_287n,
    });
    const next = entry.order + XOR / 100n;
    const minimum = (pairBuy(pool, next) * 9_950n) / 10_000n;
    expect(pairRecovery(pool, average, minimum, costs)).toBeLessThan(pairTarget(next, costs.buyFee));
  });

  it('preserves viable orders and maximizes net proceeds when the token cap requires a smaller order', () => {
    const deep = { xor: 120n * XOR, token: 480n * XOR };
    const average = above(20n, deep);
    expect(pairSaleLimit(deep, 10n * XOR)).toBe(80n * XOR);
    expect(pairPurchaseLimit(80n * XOR)).toBe((784n * XOR) / 10n);
    const legacy = planPairEntry(deep, average, 8n * XOR, costs, { policy: 'pair-v1' });
    expect(legacy?.order).toBe((512n * XOR) / 100n);
    expect(planPairEntry(deep, average, 8n * XOR, costs)).toEqual(legacy);
    const maxTokens = pairBuy(deep, 5n * XOR);
    const plan = planPairEntry(deep, average, 8n * XOR, costs, { policy: 'pair-v2', maxTokens })!;
    expect(plan.order).toBe((482n * XOR) / 100n);
    for (let order = XOR; order <= 8n * XOR; order += XOR / 100n) {
      if (pairBuy(deep, order) > maxTokens) continue;
      const tokens = (pairBuy(deep, order) * 9_950n) / 10_000n;
      const recovered = pairRecovery(deep, average, tokens, costs);
      if (recovered >= pairTarget(order, costs.buyFee))
        expect(recovered - order).toBeLessThanOrEqual(plan.recovered - plan.order);
    }
    expect(planPairEntry(deep, above(150n, deep), 1_000n * XOR, costs)?.order).toBe(8n * XOR);
  });

  it('never buys more than the pool can take back at the average', () => {
    // 12% of a shallow pool is too much after a deep fall: at the average the pool holds far fewer tokens.
    const shallow = { xor: 60n * XOR, token: 300n * XOR };
    const average = above(200n, shallow);
    const back = pairPoolAt(shallow, average);
    const cap = pairExitCap(shallow, average);
    expect(pairSaleImpact(back, pairBuy(shallow, cap))).toBe(PAIR_EXIT_BPS);
    expect(pairSaleImpact(back, pairBuy(shallow, (cap * 101n) / 100n)) > PAIR_EXIT_BPS).toBe(true);
    expect(
      pairSaleImpact(back, pairBuy(shallow, (shallow.xor * PAIR_POOL_SHARE_BPS) / 10_000n)) > PAIR_IMPACT_BPS
    ).toBe(true);
    const { order, minimumTokens } = planPairEntry(shallow, average, 8n * XOR, costs)!;
    expect(order <= cap && order > cap - XOR / 100n).toBe(true);
    const lot = { tokens: minimumTokens, principal: order, buyFee: costs.buyFee };
    expect(decidePair(pairPoolAt(shallow, average + average / 10n ** 12n), average, lot, 0n, costs)?.side).toBe('sell');
    // Far above its average a pool asks for nothing, and the cap has no meaning there.
    expect(planPairEntry(pool, pairPrice(pool) / 100n, 8n * XOR, costs)).toBeNull();
    // An ordinary dip stays below that size.
    expect(pairExitCap(pool, above(35n)) > (pool.xor * PAIR_POOL_SHARE_BPS) / 10_000n).toBe(true);
  });

  it('keeps the fees of a sale and of one failed sale back before a purchase', () => {
    expect(pairFeesAhead({ buyFee: 3n, sellFee: 5n }, false)).toBe(13n);
    expect(pairFeesAhead({ buyFee: 3n, sellFee: 5n }, true)).toBe(5n);
  });

  it('refuses invalid costs instead of trading at a free or negative price', () => {
    for (const bad of [
      { ...costs, buyFee: -1n },
      { ...costs, sellFee: -1n },
      { ...costs, slippageBps: 10_000n },
    ])
      expect(() => planPairEntry(pool, above(35n), 8n * XOR, bad)).toThrow('bots.errors.policy');
  });

  it('accepts a sale only for a gain after every fee, including failed attempts', () => {
    const lot = { principal: 4n * XOR, buyFee: XOR / 10n };
    const target = pairTarget(lot.principal, lot.buyFee);
    expect(target).toBe((41n * XOR * (10_000n + PAIR_MARGIN_BPS)) / 100_000n);
    const output = target + costs.sellFee;
    expect(paysForLot(lot, output, costs.sellFee)).toBe(true);
    expect(paysForLot(lot, output - 1n, costs.sellFee)).toBe(false);
    const failed = { ...lot, failedFees: XOR / 5n };
    expect(paysForLot(failed, output, costs.sellFee)).toBe(false);
    expect(paysForLot(failed, output + (XOR * 206n) / 1_000n, costs.sellFee)).toBe(true);
    expect(() => pairTarget(0n, 1n)).toThrow('bots.errors.amount');
  });

  describe('decision', () => {
    const average = above(35n);
    const plan = planPairEntry(pool, average, 8n * XOR, costs)!;
    const lot = { tokens: plan.minimumTokens, principal: plan.order, buyFee: costs.buyFee };

    it('plans the same purchase as the sizing does, and none without spendable XOR or an average', () => {
      expect(decidePair(pool, average, null, 8n * XOR, costs)).toEqual({ side: 'buy', entry: plan });
      expect(decidePair(pool, average, null, 0n, costs)).toBeNull();
      expect(decidePair(pool, undefined, null, 8n * XOR, costs)).toBeNull();
    });

    it('sells the whole position at the average and holds it below', () => {
      const back = pairPoolAt(pool, average + average / 10n ** 12n);
      const sale = decidePair(back, average, lot, 0n, costs);
      expect(sale).toEqual({ side: 'sell', minimum: (pairSell(back, lot.tokens) * 9_950n) / 10_000n });
      expect(decidePair(pairPoolAt(pool, (average * 99n) / 100n), average, lot, 0n, costs)).toBeNull();
      expect(decidePair(back, undefined, lot, 0n, costs)).toBeNull();
      // The average can fall to the pool. That alone never sells at a loss.
      expect(decidePair(pool, pairPrice(pool), lot, 0n, costs)).toBeNull();
    });

    it('never buys again while it holds a position', () => {
      expect(decidePair(pool, average, lot, 8n * XOR, costs)).toBeNull();
    });

    it('waits when the pool has become too shallow for the sale', () => {
      const back = pairPoolAt(pool, above(80n));
      expect(decidePair(back, average, lot, 0n, costs)?.side).toBe('sell');
      const drained = { xor: back.xor / 6n, token: back.token / 6n };
      expect(pairSaleImpact(drained, lot.tokens) > PAIR_IMPACT_BPS).toBe(true);
      expect(decidePair(drained, average, { ...lot, principal: XOR / 10n }, 0n, costs)).toBeNull();
    });

    it('rounds the impact of a sale up and rejects an empty position', () => {
      expect(pairSaleImpact({ xor: 1n, token: 9n }, 1n)).toBe(1_000n);
      expect(pairSaleImpact({ xor: 1n, token: 10n }, 1n)).toBe(910n);
      expect(() => decidePair(pool, average, { ...lot, tokens: 0n }, 0n, costs)).toThrow('bots.errors.amount');
    });
  });
});
