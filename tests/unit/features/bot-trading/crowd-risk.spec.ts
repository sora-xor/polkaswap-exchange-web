// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { crowdedOrder, fitsCrowdedExit } from '@/features/bot-trading/crowd-risk';
import { minimumExitOutput, usesLiquidityRules, validOpeningIncrease } from '@/features/bot-trading/quote-target';

const xor = 10n ** 18n;
const fee = xor / 10n;
const principal = 19n * fee;
const budget = { cash: 10n * xor, peak: 10n * xor, impactBps: 260n, costBps: 221n, limitBps: 400n };
const regime = { tailBps: 100n, trendBps: 0n, delayBps: 30n };

describe('Smart v11 exit capacity', () => {
  it('does not restore a larger v10 opening as v11', () => {
    for (const old of [(23n * xor) / 10n, (7n * xor) / 3n, (47n * xor) / 20n, (12n * xor) / 5n]) {
      expect(validOpeningIncrease(old, 3n * xor, 2n * fee, 'smart-v10')).toBe(true);
      expect(validOpeningIncrease(old, 3n * xor, 2n * fee, 'smart-v11')).toBe(false);
    }
  });
  it('changes a lightly funded repeat only at the approved age and gain thresholds', () => {
    const hour = 3600000;
    const amount = (15n * xor) / 8n;
    const cost = amount + 2n * fee;
    const target = (age: number, gain: bigint, policy: 'smart-v11' | 'smart-v10' = 'smart-v11') =>
      minimumExitOutput(amount, fee, fee, policy, 99 * hour, age, false, gain, false, 3n * xor);
    expect(target(18 * hour - 1, fee)).toBe(cost + (amount * 12n) / 100n);
    expect(target(18 * hour, amount / 10n - 1n)).toBe(cost + amount / 40n);
    expect(target(18 * hour, amount / 10n)).toBe(cost + (amount * 12n) / 100n);
    expect(target(24 * hour - 1, fee)).toBe(cost + amount / 40n);
    expect(target(24 * hour, amount / 4n - 1n)).toBe(cost);
    expect(target(24 * hour, amount / 4n)).toBe(cost + (amount * 12n) / 100n);
    expect(target(24 * hour, fee, 'smart-v10')).toBe(cost + (amount * 3n) / 100n);
  });
  it('restricts liquidity rules to the approved policy versions', () => {
    for (const policy of [
      'smart-v10',
      'smart-v11',
      'smart-v12',
      'smart-v13',
      'smart-v14',
      'smart-v15',
      'smart-v16',
      'smart-v17',
      'smart-v18',
      'smart-v19',
      'smart-v20',
      'smart-v21',
      'smart-v22',
    ])
      expect(usesLiquidityRules(policy)).toBe(true);
    for (const policy of ['smart-v9', 'smart-v23', undefined]) expect(usesLiquidityRules(policy)).toBe(false);
  });
  it('leaves 80% of peak in XOR and reserves one failed sale beyond the exit plan', () => {
    const fits = (order: bigint, remaining: bigint, opening = true) =>
      fitsCrowdedExit(order, fee, fee, budget, regime, 160n, opening, remaining);
    expect(fits(principal, 5n * fee)).toBe(true);
    expect(fits(principal + 1n, 5n * fee)).toBe(false);
    expect(fits(principal, 5n * fee - 1n)).toBe(false);
    expect(fits(principal, 3n * fee, false)).toBe(true);
    expect(fits(principal, 3n * fee - 1n, false)).toBe(false);
    expect(fitsCrowdedExit(principal, fee + 1n, fee - 1n, budget, regime, 160n, true)).toBe(false);
    expect(fitsCrowdedExit(principal, fee, fee + 1n, budget, regime, 160n, true, 5n * fee)).toBe(false);
  });
  it('rounds exposure up for the three-sale opening and single-sale repeat', () => {
    const fits = (impact: bigint, opening: boolean, limitBps = 400n) =>
      fitsCrowdedExit(principal, fee, fee, { ...budget, limitBps }, regime, impact, opening);
    expect(fits(197n, true)).toBe(true);
    expect(fits(198n, true)).toBe(false);
    expect(fits(198n, false)).toBe(true);
    expect(fits(202n, false)).toBe(false);
    expect(fits(160n, true, 300n)).toBe(false);
    expect(fits(160n, true, 501n)).toBe(false);
  });
  it('rejects unavailable inputs, an unaffordable shock or an impossible impact', () => {
    for (const impact of [-1n, 0n, 10000n, 10001n]) {
      expect(fitsCrowdedExit(principal, fee, fee, budget, regime, impact, true)).toBe(false);
      expect(fitsCrowdedExit(principal, fee, fee, { ...budget, impactBps: impact }, regime, 160n, true)).toBe(false);
    }
    for (const tailBps of [-1n, 2000n, 10001n]) {
      expect(fitsCrowdedExit(principal, fee, fee, budget, { ...regime, tailBps }, 160n, true)).toBe(false);
    }
    expect(fitsCrowdedExit(principal, fee, fee, undefined, regime, 160n, true)).toBe(false);
    expect(fitsCrowdedExit(principal, -1n, fee, budget, regime, 160n, true)).toBe(false);
    expect(fitsCrowdedExit(principal, fee, fee, budget, undefined, 160n, true)).toBe(false);
  });
  it('reduces size at the depth cliffs without enlarging the entry or ignoring fees', () => {
    const size = (impactBps: bigint, preferred = 2n * xor, fees = 2n * fee) =>
      crowdedOrder(preferred, 2n * xor, 3n * xor, fees, { ...budget, impactBps }, regime, true);
    expect(size(260n)).toBe((15n * xor) / 8n);
    expect(size(320n)).toBe((16n * xor) / 9n);
    expect(size(350n)).toBe((3n * xor) / 2n);
    expect(size(500n)).toBe(0n);
    expect(size(260n, 3n * xor + 1n)).toBe(0n);
    expect(size(260n, 2n * xor, 3n * fee)).toBe(0n);
    expect(size(260n, xor)).toBe(0n);
    expect(
      crowdedOrder(
        3n * xor,
        2n * xor,
        3n * xor,
        2n * fee,
        { ...budget, peak: 15n * xor, cash: 15n * xor },
        regime,
        true
      )
    ).toBe(2n * xor);
  });
});
