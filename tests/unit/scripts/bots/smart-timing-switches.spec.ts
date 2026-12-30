/** Synthetic tests of the independent switches in the timing attribution table. */
import { describe, expect, it, vi } from 'vitest';
import { arms, componentCap, componentOrder, type Arm } from '../../../../scripts/bots/smart-timing-switches';
import { componentStudy } from '../../../../scripts/bots/smart-timing-components';
import * as model from '../../../../scripts/bots/smart-recovery-model';
import type { RecoveryTerms } from '../../../../scripts/bots/smart-recovery-model';
const u = 10n ** 18n;
const terms: RecoveryTerms = {
  x: 99n * u,
  t: 100n * u,
  ceiling: (1175n * u) / 1000n,
  available: 2n * u,
  maximum: 3n * u,
  lotCap: 10n * u,
  opening: true,
  gain: 0n,
  limitBps: 400n,
  remainingMs: 24 * 3600000,
  costs: { buyFee: u / 10n, sellFee: u / 10n, buyRate: 0n, sellRate: 0n, slip: 0n },
};
const xs = Array<bigint>(503).fill(terms.x),
  ts = Array<bigint>(503).fill(terms.t);
describe('paired timing components', () => {
  it('separates a larger delayed receipt from an immediate loss of sale liquidity', () => {
    const x = xs.slice(),
      t = ts.slice();
    x[200] = 50n * u;
    t[201] = 80n * u;
    const cap = (arm: Arm) => componentCap(arm, terms, x, t);
    for (const a of ['nativeBoth', 'anchorBoth', 'costBoth', 'timing'] as const)
      expect(cap(a)).toBeLessThan(terms.ceiling);
    for (const a of ['nativeNow', 'anchorNow', 'costNow', 'ruleNow'] as const) expect(cap(a)).toBe(terms.ceiling);
    t[201] = 20n * u;
    expect(cap('nativeNow')).toBeLessThan(terms.ceiling);
    for (const a of ['opening', 'anchor', 'costNone', 'ruleNone'] as const) expect(cap(a)).toBe(terms.ceiling);
    expect(() => componentCap('other' as Arm, terms, x, t)).toThrow();
  });
  it('respects the exact available sizes and retains each economic veto on a flat market', () => {
    const order = (arm: Arm, cap: bigint) => componentOrder(arm, terms, [terms.ceiling, u], xs, ts, 0, 0, 10n * u, cap);
    for (const a of arms) {
      expect(order(a, u - 1n)).toBe(0n);
      expect(order(a, u)).toBe(['opening', 'nativeNow', 'nativeBoth'].includes(a) ? u : 0n);
    }
    expect(order('opening', terms.ceiling)).toBe(terms.ceiling);
    expect(() => componentOrder('opening', terms, [u, terms.ceiling], xs, ts, 0, 0, 10n * u, u)).toThrow();
  });
  it('attributes a veto to waiting only when a weak fast gain cannot pay for a stale bid', () => {
    const project = vi.spyOn(model, 'projectPosition').mockImplementation((t, _q, _path, lag) => ({
      net: lag ? -t.costs.buyFee : u / 100n,
      shortfall: lag ? t.costs.buyFee : 0n,
      area: 0n,
      hours: 1,
      failedBuys: lag,
      failedSells: 0,
      open: 0,
      recovered: lag ? 0 : 1,
    }));
    try {
      const pick = (arm: Arm) =>
        componentOrder(
          arm,
          { ...terms, available: terms.available - 1n },
          [terms.ceiling],
          xs,
          ts,
          0,
          0,
          10n * u,
          terms.ceiling
        );
      expect(pick('costNone')).toBe(terms.ceiling);
      expect(pick('ruleNone')).toBe(0n);
    } finally {
      project.mockRestore();
    }
  });
  it('will not overwrite an existing directory', () => {
    expect(() => componentStudy('.')).toThrow(/EEXIST/);
  });
  it('checks each bound and the next base unit by forward pricing across independent synthetic histories', () => {
    const scale = 10n ** 20n;
    let state = 891n;
    // Repeatable reserve sequences include one-hour drops, rebounds and non-integral fee products.
    const reserve = () => {
      state = (state * 48271n) % 2147483647n;
      return 50n * u + (state * 77n * u) / 2147483647n + state;
    };
    for (let j = 0; j < 32; j++) {
      const x = Array.from({ length: 503 }, reserve),
        t = Array.from({ length: 503 }, reserve);
      const buyRate = [0n, 6n * 10n ** 17n, 10n ** 18n + 17n, scale / 3n][j % 4];
      const quote = { ...terms, x: reserve(), t: reserve(), ceiling: 3n * u, costs: { ...terms.costs, buyRate } };
      const now = componentCap('nativeNow', quote, x, t);
      const both = componentCap('nativeBoth', quote, x, t);
      expect(both).toBeLessThanOrEqual(now);
      const passes = (input: bigint, delay: boolean) => {
        const afterFee = (input * (scale - buyRate)) / scale;
        const demand = (a: bigint, b: bigint) => 19n * ((b * afterFee) / (a + afterFee));
        const instant = demand(quote.x, quote.t);
        if (instant > quote.t / 2n) return false;
        for (let i = 0; i < 502; i++) {
          const one = (quote.t * t[i + 1]) / t[i];
          if (instant > one / 2n) return false;
          if (!delay) continue;
          const delivered = demand((quote.x * x[i + 1]) / x[i], one);
          if (delivered > one / 2n || (i < 501 && delivered > (quote.t * t[i + 2]) / t[i] / 2n)) return false;
        }
        return true;
      };
      for (const [limit, delay] of [
        [now, false],
        [both, true],
      ] as const) {
        expect(passes(limit, delay)).toBe(true);
        if (limit < quote.ceiling) expect(passes(limit + 1n, delay)).toBe(false);
      }
    }
  });
});
