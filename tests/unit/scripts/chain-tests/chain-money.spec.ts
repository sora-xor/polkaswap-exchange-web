// @vitest-environment node
/** Amounts, fee formula and era arithmetic of the local-chain tests. */
import { expect, it } from 'vitest';
import {
  DAI,
  ETH,
  formatAmount,
  parseAmount,
  scaleAmount,
  UNIT,
  XOR,
} from '../../../../scripts/chain-tests/lib/amounts';
import { birthAt, eraCheck, mortalEra, nextInPhase } from '../../../../scripts/chain-tests/lib/era';
import {
  CALIBRATION,
  DEFAULT_MULTIPLIER,
  feeFromBalances,
  MAINNET_MULTIPLIER,
  multiplyFixed,
  PLAN_MULTIPLIER,
  planFee,
  swapFee,
} from '../../../../scripts/chain-tests/lib/fee';

it('reads and writes amounts without rounding', () => {
  expect(parseAmount('10')).toBe(10n * UNIT);
  expect(parseAmount('0.000000000000000001')).toBe(1n);
  expect(parseAmount('123456789012345678901234567890.5')).toBe(123456789012345678901234567890500000000000000000n);
  for (const text of ['', '-1', '1e3', '.5', '1.', '0.0000000000000000001', '1,5', ' 1'])
    expect(() => parseAmount(text)).toThrow('Not an exact amount');
  expect(formatAmount(CALIBRATION.fee)).toBe('0.100020612589707326');
  expect(formatAmount(10n * UNIT)).toBe('10');
  expect(formatAmount(0n)).toBe('0');
  expect(formatAmount(-1n)).toBe('-0.000000000000000001');
});

it('scales amounts down to a whole base unit', () => {
  expect(scaleAmount(101n, 95n, 100n)).toBe(95n);
  expect(scaleAmount(0n, 1n, 2n)).toBe(0n);
  expect(() => scaleAmount(1n, 1n, 0n)).toThrow();
  expect(() => scaleAmount(-1n, 1n, 2n)).toThrow();
});

it('computes the fee of the plan to the last base unit', () => {
  expect(swapFee({ multiplier: PLAN_MULTIPLIER, bytes: 208 })).toBe(100_020_612_589_707_326n);
  expect(swapFee({ multiplier: PLAN_MULTIPLIER, bytes: 215 })).toBe(100_021_312_589_707_326n);
  for (const bytes of [1, 208, 209, 300, 100_000])
    expect(planFee(bytes)).toBe(swapFee({ multiplier: PLAN_MULTIPLIER, bytes }));
});

it('gives the same fee for the multiplier of mainnet, because both round down to the same integer', () => {
  expect(MAINNET_MULTIPLIER - PLAN_MULTIPLIER).toBe(278n);
  expect(swapFee({ multiplier: MAINNET_MULTIPLIER, bytes: 208 })).toBe(CALIBRATION.fee);
  // Not true for any amount. With a tip of 0.01 XOR the products are …3231.36 and …3228.58.
  const tip = 10n ** 16n;
  expect(multiplyFixed(MAINNET_MULTIPLIER, tip) - multiplyFixed(PLAN_MULTIPLIER, tip)).toBe(3n);
});

it('charges 420 XOR plus the length on a chain without a set multiplier', () => {
  expect(swapFee({ multiplier: DEFAULT_MULTIPLIER, bytes: 208 })).toBe(420n * UNIT + 20_800_000_000_000n);
});

it('multiplies a tip and rounds it on its own', () => {
  const plain = swapFee({ multiplier: PLAN_MULTIPLIER, bytes: 209 });
  expect(swapFee({ multiplier: PLAN_MULTIPLIER, bytes: 209, tip: 1n }) - plain).toBe(142n);
  expect(swapFee({ multiplier: PLAN_MULTIPLIER, bytes: 209, tip: 2n }) - plain).toBe(285n);
  expect(() => swapFee({ multiplier: PLAN_MULTIPLIER, bytes: 0 })).toThrow();
  expect(() => swapFee({ multiplier: PLAN_MULTIPLIER, bytes: 1.5 })).toThrow();
  expect(() => swapFee({ multiplier: PLAN_MULTIPLIER, bytes: 209, tip: -1n })).toThrow();
});

it('finds the fee in the balance of the account', () => {
  const swap = { who: 'T', assetIn: XOR, assetOut: DAI, amountIn: 500n, amountOut: 9n, sources: [] };
  const back = { who: 'T', assetIn: DAI, assetOut: XOR, amountIn: 9n, amountOut: 450n, sources: [] };
  const other = { ...swap, who: 'P', amountIn: 7_000n };
  const hop = { ...swap, assetIn: DAI, assetOut: ETH };
  expect(feeFromBalances({ who: 'T', xorBefore: 1_000n, xorAfter: 400n, exchanges: [swap, other] })).toBe(100n);
  expect(feeFromBalances({ who: 'T', xorBefore: 0n, xorAfter: 350n, exchanges: [back] })).toBe(100n);
  expect(feeFromBalances({ who: 'T', xorBefore: 1_000n, xorAfter: 850n, exchanges: [swap, back] })).toBe(100n);
  expect(feeFromBalances({ who: 'T', xorBefore: 1_000n, xorAfter: 900n, exchanges: [hop] })).toBe(100n);
  expect(feeFromBalances({ who: 'T', xorBefore: 1_000n, xorAfter: 870n, exchanges: [], sent: 30n })).toBe(100n);
});

it('allows 63 blocks after the birth block for the era of the app', () => {
  for (const birth of [0, 1, 63, 64, 1_000, 28_834_335]) {
    const era = mortalEra(birth, 64);
    expect(era).toEqual({ period: 64, phase: birth % 64, birth, lastBlock: birth + 63 });
    for (let block = birth + 1; block <= birth + 63; block++) expect(eraCheck(era, block)).toBe('valid');
    expect(eraCheck(era, birth + 64)).toBe('ancient');
    expect(eraCheck(era, birth + 65)).toBe('other-birth');
    expect(eraCheck(era, birth + 80)).toBe('other-birth');
  }
});

it('finds the next block of a wanted phase', () => {
  expect(nextInPhase(21, 63, 64)).toBe(63);
  expect(nextInPhase(21, 0, 64)).toBe(64);
  expect(nextInPhase(64, 0, 64)).toBe(64);
  expect(nextInPhase(63, 63, 64)).toBe(63);
  expect(nextInPhase(64, 63, 64)).toBe(127);
  expect(nextInPhase(65, 0, 64)).toBe(128);
  for (const phase of [-1, 64, 0.5]) expect(() => nextInPhase(1, phase, 64)).toThrow('Not a phase');
});

it('rounds an era like the runtime', () => {
  expect(mortalEra(100, 5).period).toBe(8);
  expect(mortalEra(100, 1).period).toBe(4);
  expect(mortalEra(100, 1_000_000).period).toBe(65_536);
  // From 8,192 blocks on, the phase is stored in steps.
  expect(mortalEra(10_001, 8_192)).toMatchObject({ phase: 1_808, birth: 10_000 });
  expect(birthAt({ period: 64, phase: 10 }, 5)).toBe(10);
  expect(() => mortalEra(-1, 64)).toThrow();
  expect(() => mortalEra(1, 0)).toThrow();
});
