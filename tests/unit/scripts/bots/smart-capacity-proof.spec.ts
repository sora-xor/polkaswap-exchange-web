// @vitest-environment node
/** Synthetic counterexample search for the fee-inclusive static liquidity bound. */
import assert from 'node:assert/strict';
import { describe, expect, it, vi } from 'vitest';
import {
  capacityCeiling,
  minimumInventory,
  requiredInvariant,
  type CapacityCosts,
  type CapacityProbe,
} from '../../../../scripts/bots/smart-execution-capacity';

// These helpers have no market-data inputs beyond the synthetic reserves supplied below.
vi.mock('../../../../scripts/bots/super-smart-compare', () => ({}));
vi.mock('../../../../scripts/bots/smart-validation-replay', () => ({}));

const SCALE = 10n ** 20n;
const costs: CapacityCosts = {
  buyFee: 3n,
  sellFee: 5n,
  buyRate: 600000000000000000n,
  sellRate: 600000000000000018n,
  slip: 500000000000000000n,
};

/** Charge the smallest whole debit covering the exact proportional cost. */
function credit(value: bigint, rate: bigint) {
  return value - (value * rate + SCALE - 1n) / SCALE;
}

/** Forward simulation. Prior sales reduce the XOR available to every subsequent leg. */
function proceeds(x: bigint, y: bigint, pieces: readonly bigint[], retry: boolean, c: CapacityCosts) {
  let sold = 0n;
  let cash = -c.buyFee - (retry ? c.sellFee : 0n);
  for (const lot of pieces) {
    const token = y + sold;
    if (lot < 1n || 100n * lot > 5n * (token + lot)) return null;
    const reserve = (x * y) / token;
    const gross = (lot * reserve) / (token + lot);
    cash += credit(credit(gross, c.sellRate), c.slip) - c.sellFee;
    sold += lot;
  }
  return cash;
}

/** Enumerate every ordered, positive integer split of a position into the given number of sales. */
function* partitions(total: bigint, n: number): Generator<bigint[]> {
  if (n === 1) {
    yield [total];
    return;
  }
  for (let first = 1n; first <= total - BigInt(n - 1); first++) {
    for (const rest of partitions(total - first, n - 1)) yield [first, ...rest];
  }
}

/**
 * At exactly 5% impact the smallest starting token reserve per token cleared is
 * 19/1, 361/39 or 6859/1141. Forward-charge one combined gross receipt there
 * for the continuous relaxation. Per-slice rounding can only lower actual proceeds.
 */
function exhaustiveCeiling(p: CapacityProbe) {
  const { x, t, costs: c, remainingBps: depth } = p;
  const k = ((x * depth) / 10000n) * ((t * depth) / 10000n);
  const ratios = [
    [19n, 1n],
    [361n, 39n],
    [6859n, 1141n],
  ].slice(0, p.opening ? 3 : 1);
  let largest = 0n;
  for (let j = 12800n; j <= 25600n; j++) {
    const q = (j * p.base) / 25600n;
    if (q > p.preferred || q < 5n * (c.buyFee + c.sellFee)) continue;
    const input = credit(q, c.buyRate);
    const held = credit((input * t) / (x + input), c.slip);
    assert.equal(minimumInventory(q, p), held);
    if (!held) continue;
    for (const [i, [reserve, units]] of ratios.entries()) {
      const gross = (k * units * units) / (held * reserve * (reserve + units));
      const net = credit(credit(gross, c.sellRate), c.slip);
      const count = BigInt(i + 1) + (p.retry ? 1n : 0n);
      if (net >= q + c.buyFee + c.sellFee * count) largest = q;
    }
  }
  return largest;
}

describe('Smart capacity bound against independent integer execution', () => {
  it('never excludes a solvent split across small markets, with fee rounding, retries and depletion', () => {
    for (const n of [1, 2, 3] as const) {
      let feasible = 0,
        blocked = 0,
        unprofitable = 0;
      for (let held = BigInt(n); held <= 15n; held++) {
        for (const pieces of partitions(held, n)) {
          for (const y of [19n, 37n, 38n, 57n, 76n, 115n, 170n, 285n]) {
            for (const x of [31n, 739n, 7093n]) {
              for (const retry of [false, true]) {
                const q = proceeds(x, y, pieces, retry, costs);
                if (q === null) blocked++;
                else if (q <= 0n) unprofitable++;
                else {
                  feasible++;
                  // The largest break-even principal for this execution is the hardest case.
                  assert(requiredInvariant(q, held, n, retry, costs) <= x * y);
                }
              }
            }
          }
        }
      }
      expect(feasible).toBeGreaterThan(0);
      expect(blocked).toBeGreaterThan(0);
      expect(unprofitable).toBeGreaterThan(0);
    }
  });

  it('is tight on every exact impact boundary with nonzero network fees and a paid retry', () => {
    const exact = { ...costs, sellRate: costs.buyRate };
    for (const n of [1, 2, 3] as const) {
      const y = 19n ** BigInt(n);
      const x = 20n ** BigInt(n) * 1000000n;
      const lots = Array.from({ length: n }, (_, j) => 20n ** BigInt(j) * 19n ** BigInt(n - 1 - j));
      const held = lots.reduce((sum, lot) => sum + lot, 0n);
      const q = proceeds(x, y, lots, true, exact);
      assert(q && q > 0n);
      expect(requiredInvariant(q, held, n, true, exact)).toBe(x * y);
      expect(requiredInvariant(q + 1n, held, n, true, exact)).toBeGreaterThan(x * y);
      expect(proceeds(x, y - 1n, lots, true, exact)).toBeNull();
    }
  });

  it('cannot certify execution when the individual sales round down to zero', () => {
    const free = { buyFee: 0n, sellFee: 0n, buyRate: 0n, sellRate: 0n, slip: 0n };
    expect(requiredInvariant(1n, 3n, 3, false, free)).toBeLessThanOrEqual(7n * 20n);
    expect(proceeds(7n, 20n, [1n, 1n, 1n], false, free)).toBe(0n);
  });

  const p: CapacityProbe = {
    x: 896033n,
    t: 2018551n,
    base: 50207n,
    preferred: 48791n,
    costs: { ...costs, buyFee: 1031n, sellFee: 2161n },
    opening: false,
    retry: false,
    remainingBps: 7500n,
  };

  it('matches every grid step searched exhaustively for coarsely rounded, odd and large principals', () => {
    let capped = 0;
    for (const probe of [
      p,
      { ...p, remainingBps: 2391n, opening: true },
      { ...p, base: 177n, preferred: 146n, costs, x: 3099n, t: 8103n },
      {
        ...p,
        base: 2n * 10n ** 18n,
        preferred: 1180000000000000000n,
        x: 70n * 10n ** 18n,
        t: 295n * 10n ** 18n,
        remainingBps: 3200n,
        costs: { ...costs, buyFee: 100020612589707326n, sellFee: 100020612589707326n },
      },
      { ...p, t: 1n },
    ]) {
      for (const retry of [false, true]) {
        const input = { ...probe, retry };
        const expected = exhaustiveCeiling(input);
        expect(capacityCeiling(input)).toBe(expected);
        if (expected > 0n && expected < input.preferred) capped++;
      }
    }
    expect(capped).toBeGreaterThan(0);
  });

  it('cannot increase the ceiling when liquidity shrinks, a retry is charged or splitting is forbidden', () => {
    let previous = 0n;
    for (let remainingBps = 0n; remainingBps <= 10000n; remainingBps += 25n) {
      const input = { ...p, remainingBps };
      const repeat = capacityCeiling(input);
      const opening = capacityCeiling({ ...input, opening: true });
      const retry = capacityCeiling({ ...input, retry: true });
      expect(repeat).toBeGreaterThanOrEqual(previous);
      expect(repeat).toBeLessThanOrEqual(opening);
      expect(retry).toBeLessThanOrEqual(repeat);
      expect(opening).toBeLessThanOrEqual(input.preferred);
      previous = repeat;
    }
    expect(previous).toBeGreaterThan(0n);
  });
});
