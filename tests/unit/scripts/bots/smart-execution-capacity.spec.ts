// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  capacityAudit,
  capacityCeiling,
  minimumInventory,
  requiredInvariant,
  type CapacityProbe,
} from '../../../../scripts/bots/smart-execution-capacity';

vi.unmock('@/lib/substrate/sdk/assets/consts');
const costs = { buyFee: 0n, sellFee: 0n, buyRate: 0n, sellRate: 0n, slip: 0n };
const p: CapacityProbe = {
  x: 1000000n,
  t: 4000000n,
  base: 25600n,
  preferred: 24000n,
  costs,
  remainingBps: 3500n,
  opening: false,
  retry: false,
};

describe('fee-inclusive Smart exit capacity', () => {
  it('matches the exact 5% single-sale boundary and a two-leg product boundary', () => {
    // At a 19:1 token reserve, 20 XOR pays exactly 1 XOR before fees.
    expect(requiredInvariant(1n, 1n, 1, false, costs)).toBe(380n);
    expect(requiredInvariant(1n, 1n, 1, true, { ...costs, sellFee: 1n })).toBe(1140n);
    // At 361 tokens and 400 XOR the two sales of 19 and 20 recover 39 XOR.
    expect(requiredInvariant(39n, 39n, 2, false, costs)).toBe(361n * 400n);
    expect(requiredInvariant(39n, 39n, 1, false, costs)).toBeGreaterThan(361n * 400n);
    expect(requiredInvariant(39n, 39n, 3, false, costs)).toBeLessThan(361n * 400n);
  });
  it('rounds up both reverse charges while preserving the last percentage digit', () => {
    expect(requiredInvariant(1n, 1n, 1, false, { ...costs, sellRate: 1n, slip: 1n })).toBe(1140n);
    expect(minimumInventory(100n, { ...p, x: 99n, t: 198n, costs: { ...costs, buyRate: 1n, slip: 1n } })).toBe(98n);
    expect(() => requiredInvariant(1n, 1n, 1, false, { ...costs, sellRate: 10n ** 20n })).toThrow();
  });
  it('finds the largest possible principal and rejects an economically impossible repeat', () => {
    const ceiling = capacityCeiling(p);
    expect(ceiling).toBeGreaterThan(p.base / 2n);
    expect(ceiling).toBeLessThan(p.preferred);
    const k = ((p.x * p.remainingBps) / 10000n) * ((p.t * p.remainingBps) / 10000n);
    expect(requiredInvariant(ceiling, minimumInventory(ceiling, p), 1, false, costs)).toBeLessThanOrEqual(k);
    expect(requiredInvariant(ceiling + 1n, minimumInventory(ceiling + 1n, p), 1, false, costs)).toBeGreaterThan(k);
    expect(capacityCeiling({ ...p, remainingBps: 0n })).toBe(0n);
    expect(capacityCeiling({ ...p, remainingBps: 1000n })).toBe(0n);
    expect(capacityCeiling({ ...p, opening: true })).toBe(p.preferred);
    expect(capacityCeiling({ ...p, costs: { ...costs, sellFee: 5000n } })).toBe(0n);
    expect(() => capacityCeiling({ ...p, remainingBps: 10001n })).toThrow();
  });
  it('reconstructs the exact signed inventory at all 19 archived v22 buys', () => {
    const csv = capacityAudit();
    expect(csv).toBe(readFileSync('docs/reports/smart-execution/capacity.csv', 'utf8'));
    expect(csv.trim().split('\n')).toHaveLength(191);
    const repeat = csv
      .trim()
      .split('\n')
      .slice(1)
      .map((r) => r.split(','))
      .filter((r) => r[2] !== '1' && r[4] === '14' && r[5] === 'false');
    expect(repeat).toHaveLength(9);
    expect(repeat.every((r) => r[6] === '0')).toBe(true);
  });
});
