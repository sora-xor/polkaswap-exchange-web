// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { stagedRiskTarget } from '@/features/bot-trading/frontier-order';
import { smartPartialMinimum, stagedSaleFees, stagedSaleInput } from '@/features/bot-trading/quote-target';

const hour = 3_600_000;
const policy = 'smart-v20';

describe('Smart v20 three-part sales', () => {
  it('rounds the early cushion and allocated cost up while charging the exact sale fee', () => {
    // A principal of 10,001 base units earns a 251-unit cushion before allocation.
    const minimum = (age: number, input = 4000n, whole = 14000n) =>
      smartPartialMinimum(whole, 10001n, 30000n, 845n, 790n, input, 10000n, age, policy);
    expect(minimum(hour)).toBe(5229n);
    expect(minimum(24 * hour - 1)).toBe(5229n);
    expect(minimum(24 * hour)).toBe(5129n);
    expect(minimum(hour, 5000n)).toBe(6213n);
    expect(minimum(hour, 4000n, 10790n)).toBe(4790n);
    expect(smartPartialMinimum(14000n, 10001n, 30000n, 845n, 790n, 4000n, 10000n, hour, 'smart-v19')).toBe(5129n);
  });

  it('tapers the higher-fee allowance down to whole basis points over the outer thirds', () => {
    const target = (age: number) => stagedRiskTarget(10000n, 850n, 10000n, 4250n, age, 'first', policy);
    expect(target(24 * hour - 1)).toBeUndefined();
    expect(target(24 * hour)).toBe(10350n);
    expect(target(28 * hour)).toBe(9900n);
    expect(target(32 * hour - 1)).toBe(9451n);
    expect(target(32 * hour)).toBe(9450n);
    expect(target(40 * hour)).toBe(9450n);
    expect(target(40 * hour + 1)).toBe(9451n);
    expect(target(44 * hour)).toBe(9900n);
    expect(target(48 * hour - 1)).toBe(10350n);
    expect(target(48 * hour)).toBe(10350n);
  });

  it('checks the purchase fee and the exact principal covered by the first slice', () => {
    const target = (fee: bigint, first: bigint, stage: 'first' | 'middle' | 'last' = 'first') =>
      stagedRiskTarget(10000n, fee, 10000n, first, 36 * hour, stage, policy);
    expect(target(825n, 4000n)).toBe(9325n);
    expect(target(826n, 4000n)).toBeUndefined();
    expect(target(850n, 4249n)).toBeUndefined();
    expect(target(850n, 4250n)).toBe(9450n);
    expect(target(851n, 4300n)).toBeUndefined();
    expect(target(850n, 5000n)).toBeUndefined();
    expect(target(850n, 4250n, 'middle')).toBeUndefined();
    expect(target(850n, 4250n, 'last')).toBeUndefined();
    expect(stagedRiskTarget(10000n, 850n, 10000n, 4250n, 36 * hour, 'first', 'smart-v19')).toBeUndefined();
  });

  it('keeps the original one-fee cap on allocated losses and charges the next sale fee in full', () => {
    expect(stagedRiskTarget(10000n, 300n, 10000n, 4250n, 36 * hour, 'first', policy)).toBe(9595n);
    expect(smartPartialMinimum(14000n, 10000n, 30000n, 850n, 625n, 4250n, 10000n, 36 * hour, policy)).toBe(4642n);
  });

  it('sizes the middle sale once from the remaining impact and preserves old reviews', () => {
    expect(stagedSaleInput(policy, 20800n, 500n, 1)).toBe(0n);
    expect(stagedSaleInput(policy, 20800n, 800n, 1)).toBe(9200n);
    expect(stagedSaleInput('smart-v19', 20800n, 800n, 1)).toBe(9568n);
    expect(stagedSaleInput(policy, 20800n, 801n, 1)).toBe(10400n);
    expect(stagedSaleInput(policy, 20800n, 800n, 2)).toBe(0n);
    expect(stagedSaleFees(policy, 20800n, 9200n, 1)).toBe(2n);
    expect(stagedSaleInput(policy, 2n, 800n, 1)).toBe(1n);
  });

  it('keeps the middle and final sales within 5% after depletion, including small integer lots', () => {
    for (const impact of [501n, 699n, 800n, 801n, 951n, 999n]) {
      for (const held of [2n, 3n, 5n, 7n, 19n, 81n, 10n ** 18n + 1n, 10n ** 36n - 1n]) {
        const middle = stagedSaleInput(policy, held, impact, 1);
        if (stagedSaleInput('smart-v19', held, impact, 1)) expect(middle).toBeGreaterThan(0n);
        if (!middle) continue;
        const scaledReserve = held * (10000n - impact);
        expect(19n * impact * middle).toBeLessThanOrEqual(scaledReserve);
        expect(19n * impact * (held - middle)).toBeLessThanOrEqual(scaledReserve + impact * middle);
      }
    }
  });
});
