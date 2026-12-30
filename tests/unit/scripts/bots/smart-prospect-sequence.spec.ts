// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { generator } from '../../../../scripts/bots/smart-fillprice-stats';
import { criticalT, moments } from '../../../../scripts/bots/smart-prospect-power';
import {
  type Design,
  type Rule,
  type Stream,
  dismissalEvidence,
  dismissalRule,
  fewestStarts,
  gainEvidence,
  gainRule,
  lowerLimit,
  perSession,
  ratio,
  upperLimit,
  verdict,
} from '../../../../scripts/bots/smart-prospect-sequence';

const ONE = 10n ** 18n;
const design: Design = {
  worstLoss: (30804n * ONE) / 10_000n,
  worthwhile: (36n * ONE) / 1000n,
  gainCap: ONE / 4n,
  alpha: 0.05,
  horizon: 52,
};
const [B, M, U] = [3.0804, 0.036, 0.25];
const repeat = <T>(x: T, n: number) => Array<T>(n).fill(x);

/** Share of simulated studies in which a rule fires at any look up to `looks`. */
function everFires(
  next: (random: () => number, i: number) => readonly (number | null)[],
  rule: () => Rule,
  looks: number,
  reps = 2000
) {
  let hits = 0;
  for (let rep = 0; rep < reps; rep++) {
    const random = generator(`sequence-spec/${rep}`),
      fires = rule();
    for (let i = 0; i < looks; i++)
      if (fires(next(random, i))) {
        hits++;
        break;
      }
  }
  return hits / reps;
}
/** Two standard errors above 5% with 2000 studies. A test that uses its whole error rate may touch 5%. */
const NOMINAL = 0.05 + 2 * Math.sqrt((0.05 * 0.95) / 2000);
/** The first published test: both sides cut at 0.25 XOR and averaged over four stakes. */
const cutBothSides = (): Rule => {
  const wealth = [1, 1, 1, 1];
  return ([d]) => {
    const x = Math.max(-1, Math.min(1, d! / U));
    return wealth.reduce((sum, _, k) => sum + (wealth[k] *= 1 + ((k + 1) / 4) * x), 0) / 4 >= 20;
  };
};

describe('gain test', () => {
  it('matches hand calculations and never cuts a value', () => {
    expect(gainEvidence([], B)).toBe(1);
    expect(gainEvidence([1, -0.5], 2)).toBeCloseTo(1.5 * 0.75, 12);
    expect(gainEvidence([5], 2)).toBeCloseTo(3.5, 12);
    expect(gainEvidence([-2, 100], 2)).toBe(0);
    expect(gainEvidence([1], 2, 0.5)).toBeCloseTo(3 / 2.5, 12);
    expect(() => gainEvidence([-2.001], 2)).toThrow('worst possible loss');
    expect(() => gainEvidence([NaN], 2)).toThrow();
  });

  it('gives the same answer start by start', () => {
    const values = repeat(0.3, 60),
      rule = gainRule(1, 0.05),
      first = values.findIndex((d) => rule([d])) + 1;
    expect(gainEvidence(values.slice(0, first), 1)).toBeGreaterThanOrEqual(20);
    expect(gainEvidence(values.slice(0, first - 1), 1)).toBeLessThan(20);
    expect(() => gainRule(1, 0.05)([-1.1])).toThrow('worst possible loss');
  });

  // Finding 8 of the independent verification: steady small gains and rare losses that cancel them exactly.
  it.each([
    [0.04, 0.05],
    [0.03, 0.036],
    [0.05, 0.06],
    [0.1, 0.1],
  ])('is not fooled by losses in a share %s of starts', { timeout: 60_000 }, (share, gain) => {
    const loss = (gain * (1 - share)) / share;
    const policy = (random: () => number) => [random() < share ? -loss : gain];
    expect(loss).toBeGreaterThan(U);
    expect(everFires(policy, cutBothSides, 57)).toBeGreaterThan(0.25);
    expect(everFires(policy, () => gainRule(B, 0.05), 57)).toBe(0);
    expect(everFires(policy, () => gainRule(B, 0.05), 2000)).toBeLessThan(NOMINAL);
  });

  it('keeps its error rate for the largest possible loss, drift and reactions', { timeout: 60_000 }, () => {
    const rule = () => gainRule(B, 0.05);
    const worst = (random: () => number) => [random() < M / (M + B) ? -B : M];
    expect(everFires(worst, rule, 2000)).toBeLessThan(NOMINAL);
    // Large swings, where the test is quick: the expected value is -1 for 20 starts, then +1 for 20.
    const drift = (random: () => number, i: number) => [(Math.floor(i / 20) % 2 ? 1 : -1) + (random() < 0.5 ? -2 : 2)];
    expect(everFires(drift, rule, 400)).toBeLessThan(NOMINAL);
    let last = 0,
      saved = 0;
    const reacts = (random: () => number, i: number) => {
      if (!i) last = saved = 0;
      // After a gain, spend all saved negative drift. The running average of the expected values stays <= 0.
      const mu = last > 0 ? Math.min(1, saved) : -0.3;
      saved -= mu;
      last = mu + (random() < 0.5 ? -2 : 2);
      return [last];
    };
    expect(everFires(reacts, rule, 400)).toBeLessThan(NOMINAL);
  });

  it('is slow, and no valid test can be much faster', () => {
    const steady = gainRule(B, 0.05);
    let n = 1;
    while (!steady([M])) n++;
    expect(n).toBe(258);
    expect(fewestStarts(M, B)).toBe(239);
    expect(fewestStarts(M, B, 1)).toBe(258);
    // Against the disguised policy the bound is sharp: it shows no loss in 239 starts with chance 1/16.
    expect(0.8 * (1 - M / (M + B)) ** 239).toBeLessThanOrEqual(0.05);
    expect(0.8 * (1 - M / (M + B)) ** 238).toBeGreaterThan(0.05);
  });

  it('is needed because a watched t-test breaks its error rate', () => {
    const critical = Array.from({ length: 81 }, (_, n) => (n > 1 ? criticalT(n - 1, 0.05) : Infinity));
    const tTest = (looks: (n: number) => boolean) => (): Rule => {
      const values: number[] = [];
      return ([d]) => {
        values.push(d!);
        if (values.length < 5 || !looks(values.length)) return false;
        const { n, mean, sd } = moments(values);
        return sd > 0 && (mean / sd) * Math.sqrt(n) >= critical[n];
      };
    };
    const noise = (random: () => number) => [0.8 * (random() + random() - 1)];
    const once = everFires(
      noise,
      tTest((n) => n === 80),
      80
    );
    expect(once).toBeGreaterThan(0.03);
    expect(once).toBeLessThan(0.07);
    expect(
      everFires(
        noise,
        tTest(() => true),
        80
      )
    ).toBeGreaterThan(0.15);
    // A fixed t-test is fooled by rare losses as well.
    const rare = (random: () => number) => [random() < 0.03 ? -1.164 : 0.036 + 0.001 * random()];
    expect(
      everFires(
        rare,
        tTest((n) => n === 38),
        38
      )
    ).toBeGreaterThan(0.2);
  });
});

describe('dismissal test', () => {
  it('counts losses in full and gains up to the cap', () => {
    const one = (y: number) => [0.25, 0.5, 0.75, 1].reduce((sum, s) => sum + 1 + s * y, 0) / 4;
    expect(dismissalEvidence([], M, U)).toBe(1);
    expect(dismissalEvidence([0], M, U)).toBeCloseTo(one(M / (U - M)), 12);
    expect(dismissalEvidence([-3], M, U)).toBeCloseTo(one((M + 3) / (U - M)), 12);
    expect(dismissalEvidence([9], M, U)).toBeCloseTo(one(-1), 12);
    expect(dismissalEvidence([9], M, U)).toBe(dismissalEvidence([U], M, U));
    expect(() => dismissalEvidence([0], U, U)).toThrow();
  });

  it('gives the same answer start by start, averaged over the books', () => {
    const rule = dismissalRule(M, U, 0.05),
      pairs = Array.from({ length: 40 }, (_, i) => [i % 3 ? -0.02 : 0.05, i % 2 ? 0 : 0.01]);
    const first = pairs.findIndex((p) => rule(p)) + 1;
    const average = (n: number) =>
      [0, 1].reduce(
        (sum, b) =>
          sum +
          dismissalEvidence(
            pairs.slice(0, n).map((p) => p[b]),
            M,
            U
          ),
        0
      ) / 2;
    expect(first).toBeGreaterThan(1);
    expect(average(first)).toBeGreaterThanOrEqual(20);
    expect(average(first - 1)).toBeLessThan(20);
  });

  // Finding 7: "20 in either book" has a bound of 10%, not 5%. The average has 5%.
  it.each([0, 0.9, 1])('is wrong in at most 5% of studies when books share %s', { timeout: 60_000 }, (shared) => {
    const p = (1 + M / U) / 2;
    const books = (random: () => number) => {
      const u = random(),
        v = random() < shared ? u : random();
      return [u, v].map((x) => (x < p ? U : -U));
    };
    expect(everFires(books, () => dismissalRule(M, U, 0.05), 400, 4000)).toBeLessThan(0.05);
  });

  it('fires more often than allowed when either book alone may trigger it', { timeout: 60_000 }, () => {
    const p = (1 + M / U) / 2;
    const books = (random: () => number) => [random() < p ? U : -U, random() < p ? U : -U];
    const either = (): Rule => {
      const rules = [dismissalRule(M, U, 0.05), dismissalRule(M, U, 0.05)];
      return (values) => rules.map((rule, i) => rule([values[i]])).some(Boolean);
    };
    const old = everFires(books, either, 400, 4000);
    expect(old).toBeGreaterThan(0.05);
    expect(old).toBeLessThan(0.1);
  });
});

// Finding 27: a start that is given up halfway must not leave the test.
describe('lost starts', () => {
  /** Two halves of a start. The operator sees the first one and gives the start up if they do not like it. */
  const halves = (random: () => number, mean: number, size: number) => {
    const half = () => mean / 2 + (random() < 0.5 ? -size : size);
    return [half(), half()];
  };

  it('take the worst value for each claim', () => {
    expect(gainEvidence([0.1, null, 3], B)).toBe(gainEvidence([0.1, -B, 3], B));
    expect(gainEvidence([null], B)).toBe(0);
    expect(dismissalEvidence([0, null], M, U)).toBe(dismissalEvidence([0, U], M, U));
    expect(gainRule(1, 0.05)([null])).toBe(false);
    expect(dismissalRule(M, U, 0.05)([null, null])).toBe(false);
    expect(lowerLimit([1, null], B, 0.05)).toBeCloseTo(-B, 6);
    expect(upperLimit([null], U, 0.05)).toBeCloseTo(U, 6);
  });

  it('cannot help a gain claim', { timeout: 60_000 }, () => {
    // Mean zero with large swings, so that the test could finish within the simulated looks.
    const study =
      (lost: (seen: number, whole: number) => readonly (number | null)[]) =>
      (random: () => number): readonly (number | null)[] => {
        const [first, rest] = halves(random, 0, 0.75);
        return lost(first, first + rest);
      };
    const rule = () => gainRule(B, 0.05);
    const skipped = study((seen, whole) => [seen < 0 ? 0 : whole]); // factor 1, as if it had not happened
    const counted = study((seen, whole) => [seen < 0 ? null : whole]);
    expect(everFires(skipped, rule, 100)).toBeGreaterThan(0.9);
    expect(everFires(counted, rule, 100)).toBeLessThan(0.05);
  });

  it('cannot help a dismissal, which a loss at the bound would do', { timeout: 60_000 }, () => {
    // Both books gain exactly the worthwhile amount. Starts that go well are given up.
    const study = (value: number | null) => (random: () => number) => {
      const [first, rest] = halves(random, M, 0.1);
      const result = first > 0 && random() < 0.1 ? value : first + rest;
      return [result, result];
    };
    const rule = () => dismissalRule(M, U, 0.05);
    expect(dismissalEvidence([-B, -B], M, U)).toBeGreaterThan(100);
    expect(everFires(study(-B), rule, 100)).toBeGreaterThan(0.5);
    expect(everFires(study(null), rule, 400)).toBeLessThan(0.05);
  });
});

describe('limits', () => {
  it('invert the evidence', () => {
    const values = [0.2, 0.5, -0.1, 0.4, 0.3, 0.6, 0.2, 0.1, 0.5, 0.4],
      mean = values.reduce((a, b) => a + b, 0) / values.length;
    const low = lowerLimit(values, 1, 0.05),
      high = upperLimit(values, 1, 0.05);
    expect(gainEvidence(values, 1, low - 1e-6)).toBeGreaterThanOrEqual(20);
    expect(gainEvidence(values, 1, low + 1e-6)).toBeLessThan(20);
    expect(dismissalEvidence(values, high + 1e-6, 1)).toBeGreaterThanOrEqual(20);
    expect(dismissalEvidence(values, high - 1e-6, 1)).toBeLessThan(20);
    expect(low).toBeLessThan(mean);
    expect(high).toBeGreaterThan(mean);
  });

  it('say nothing without data', () => {
    expect(lowerLimit([], B, 0.05)).toBeCloseTo(-B, 6);
    expect(upperLimit([], U, 0.05)).toBeCloseTo(U, 6);
  });
});

describe('values', () => {
  it('are exact totals per session', () => {
    expect(ratio(1n, 3n)).toBe(0.333333333333333);
    expect(perSession(64_970012930604921128n, 0n, 1800)).toBeCloseTo(0.0360944516, 10);
    expect(perSession(0n, 45n * ONE, 180)).toBe(-0.25);
    expect(() => perSession(1n, 0n, 0)).toThrow();
  });
});

describe('verdict', () => {
  const stream = (values: number[], against: Stream['against'] = 'comparator'): Stream => ({
    name: against,
    against,
    values,
  });

  it('claims a gain only when every stream has the evidence', () => {
    const [strong, weak] = [repeat(3, 5), repeat(0.3, 5)];
    expect(verdict([stream(strong), stream(strong, 'cash')], design)).toBe('better');
    expect(verdict([stream(strong), stream(weak, 'cash')], design)).toBe('continue');
    expect(verdict([stream(weak), stream(strong)], design)).toBe('continue');
  });

  it('stops when a loss exceeds the worst possible one', () => {
    expect(verdict([stream([3, 3, 3, 3, -3.09])], design)).toBe('bound broken');
    expect(verdict([stream([3]), stream([-3.09], 'cash')], design)).toBe('bound broken');
    // A loss just within the bound is still allowed, and one such start alone decides nothing.
    expect(verdict([stream([-3.08, 3])], design)).toBe('continue');
  });

  it('dismisses at 40 in one book or 20 in both, never on cash alone', () => {
    const none = (n: number) => repeat(0, n);
    const at = (n: number) => dismissalEvidence(none(n), M, U);
    expect([at(25) < 20, at(26) >= 20, at(30) < 40, at(31) >= 40]).toEqual([true, true, true, true]);
    expect(verdict([stream(none(26)), stream(none(26))], design)).toBe('dismissed');
    expect(verdict([stream(none(25)), stream(none(25))], design)).toBe('continue');
    const good = (n: number) => repeat(U, n);
    expect(verdict([stream(none(26)), stream(good(26))], design)).toBe('continue');
    expect(verdict([stream(none(30)), stream(good(30))], design)).toBe('continue');
    expect(verdict([stream(none(31)), stream(good(31))], design)).toBe('dismissed');
    expect(verdict([stream(good(32)), stream(none(32), 'cash')], design)).toBe('continue');
  });

  it('ends at the horizon and accepts nothing after it', () => {
    const mixed = Array.from({ length: 52 }, (_, i) => (i % 2 ? -0.05 : 0.15));
    expect(verdict([stream(mixed)], design)).toBe('horizon');
    expect(() => verdict([stream(repeat(0.1, 53))], design)).toThrow('horizon');
    expect(() => verdict([stream([0]), stream([0, 0], 'cash')], design)).toThrow('same starts');
    expect(() => verdict([stream([0], 'cash')], design)).toThrow('against the comparator');
    expect(() => verdict([stream([0])], { ...design, worthwhile: ONE })).toThrow('below the gain cap');
  });
});
