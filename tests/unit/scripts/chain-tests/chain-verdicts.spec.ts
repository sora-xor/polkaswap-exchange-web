// @vitest-environment node
/** The decisions behind "as expected" and "deviates" in the local-chain tests a to d. No network. */
import type { ApiPromise } from '@polkadot/api';
import { expect, it } from 'vitest';
import { DAI, UNIT, XOR } from '../../../../scripts/chain-tests/lib/amounts';
import { batchChecks, batchFalsifies, planBalanceChecks } from '../../../../scripts/chain-tests/lib/batches';
import type { AccountState } from '../../../../scripts/chain-tests/lib/blocks';
import { mortalEra } from '../../../../scripts/chain-tests/lib/era';
import {
  changedWithoutInclusion,
  landedTooLate,
  lastChanceChecks,
  lateChecks,
  oneLaterChecks,
  untouched,
  type Trace,
} from '../../../../scripts/chain-tests/lib/expiry';
import { feeChecks, planDifference, planFee, PLAN_MULTIPLIER } from '../../../../scripts/chain-tests/lib/fee';
import {
  blockLimits,
  blockUse,
  fullness,
  ranBehind,
  share,
  weightFillers,
} from '../../../../scripts/chain-tests/lib/full-block';
import { edgeChecks, lostFunds, missedChecks, pushedPastLimit } from '../../../../scripts/chain-tests/lib/sales';
import { judge, type Check } from '../../../../scripts/chain-tests/lib/verdict';

const state: AccountState = { block: 1, hash: '0x1', xor: 1_000n, dai: 500n, nonce: 3 };
const refusal = (code: number, data: string) => ({ code, message: `${code}: Invalid`, data });
const wrong = (checks: Check[]) => checks.filter(({ ok }) => !ok).map(({ what }) => what);
const place = (block: number, index = 1) => ({ block, hash: `0x${block}`, index });

const era = mortalEra(64, 64);
const idle: Trace = { positions: [], before: state, after: state };
const badSignature = refusal(1010, 'Transaction has a bad signature');

it('accepts an untouched order only without inclusion and without any change', () => {
  expect(judge(untouched(idle))).toBe('as expected');
  expect(wrong(untouched({ ...idle, positions: [place(70)] }))).toEqual(['blocks that contain it']);
  expect(wrong(untouched({ ...idle, after: { ...state, xor: 999n } }))).toEqual(['XOR']);
  expect(wrong(untouched({ ...idle, after: { ...state, dai: 501n } }))).toEqual(['DAI']);
  expect(wrong(untouched({ ...idle, after: { ...state, nonce: 4 } }))).toEqual(['nonce']);
});

it('expects a bad signature for a late order', () => {
  // The node checks for its next block, so B + 64 as the best block is already late enough.
  for (const sentAt of [128, 129]) expect(judge(lateChecks(era, sentAt, badSignature, idle))).toBe('as expected');
  expect(wrong(lateChecks(era, 129, null, idle))).toEqual(['error code', 'reason']);
  expect(wrong(lateChecks(era, 129, refusal(1012, 'Transaction has a bad signature'), idle))).toEqual(['error code']);
  expect(wrong(lateChecks(era, 129, refusal(1010, 'ancient birth block'), idle))).toEqual(['reason']);
  // Sent one block too early, the node would call it ancient.
  expect(wrong(lateChecks(era, 127, badSignature, idle))).toEqual(['era check by the arithmetic']);
  expect(wrong(lateChecks(era, 129, badSignature, { ...idle, positions: [place(130)] }))).toHaveLength(1);
});

it('expects the third order in the last possible block, with one fee', () => {
  const swap = {
    success: true,
    bytes: 209,
    multiplier: PLAN_MULTIPLIER,
    balanceFee: planFee(209),
    feeWithdrawn: [planFee(209)],
  };
  const included: Trace = { ...idle, positions: [place(127)], after: { ...state, nonce: 4 } };
  expect(judge(lastChanceChecks(era, 126, included, swap))).toBe('as expected');
  expect(wrong(lastChanceChecks(era, 126, { ...included, positions: [place(128)] }, swap))).toHaveLength(1);
  expect(wrong(lastChanceChecks(era, 126, { ...included, positions: [place(127), place(128)] }, swap))).toHaveLength(1);
  expect(wrong(lastChanceChecks(era, 126, idle, undefined))).toEqual(['blocks that contain it', 'nonce']);
  expect(wrong(lastChanceChecks(era, 126, included, { ...swap, balanceFee: planFee(209) + 1n }))).toHaveLength(3);
  // At another height the situation was not produced, so nothing may be claimed.
  for (const sentAt of [125, 127]) expect(judge(lastChanceChecks(era, sentAt, included, swap))).toBe('not arranged');
});

it('judges the fourth order only when the last possible block was the best block', () => {
  expect(judge(oneLaterChecks(era, 127, idle))).toBe('as expected');
  expect(judge(oneLaterChecks(era, 127, { ...idle, positions: [place(128)] }))).toBe('deviates');
  for (const sentAt of [126, 128]) expect(judge(oneLaterChecks(era, sentAt, idle))).toBe('not arranged');
});

it('finds what would falsify test a', () => {
  const changed = { ...idle, after: { ...state, xor: 0n } };
  const traces = {
    idle,
    changed,
    last: { ...changed, positions: [place(127)] },
    late: { ...changed, positions: [place(128)] },
  };
  expect(landedTooLate(era, traces)).toEqual([{ role: 'late', block: 128 }]);
  expect(changedWithoutInclusion(traces)).toEqual(['changed']);
  expect([landedTooLate(era, { idle }), changedWithoutInclusion({ idle })]).toEqual([[], []]);
});

it('compares a fee with the plan, the source code and the event', () => {
  const swap = { success: true, bytes: 209, multiplier: PLAN_MULTIPLIER, balanceFee: 0n, feeWithdrawn: [0n] };
  const paid = (balanceFee: bigint) => ({ ...swap, balanceFee, feeWithdrawn: [balanceFee] });
  expect(judge(feeChecks(paid(planFee(209))))).toBe('as expected');
  expect(planDifference(paid(planFee(209)))).toBe(0n);
  expect(wrong(feeChecks(paid(planFee(209) + 1n)))).toHaveLength(2);
  expect(planDifference(paid(planFee(209) - 1n))).toBe(-1n);
  expect(wrong(feeChecks({ ...paid(planFee(209)), feeWithdrawn: [1n] }))).toEqual(['fee in the event']);
  expect(wrong(feeChecks({ ...paid(planFee(209)), success: false }))).toEqual(['swap succeeded']);
  expect(wrong(feeChecks(paid(planFee(209) + 1n), 1n))).toEqual([
    'fee by the source code, from the multiplier in force',
  ]);
  // A tip of one unit costs 142. That fits the source code and not the plan.
  expect(planDifference(paid(planFee(209) + 142n), 1n)).toBe(141n);
  expect(wrong(feeChecks(paid(planFee(209) + 142n), 1n))).toEqual(["fee by the plan's formula plus the tip"]);
});

const big = (value: bigint) => ({ toBigInt: () => value });
const time = (value: bigint) => ({ refTime: big(value) });
const limits = { bytes: 1_000, weight: 9_000n, weightEach: 8_000n, weightBase: 10n, weightTotal: 12_000n };
const fullBlockApi = (extrinsics: string[], normal: bigint): ApiPromise =>
  ({
    _rpcCore: { provider: { send: async () => ({ block: { extrinsics } }) } },
    consts: {
      system: {
        blockLength: { max: { normal: { toNumber: () => 1_000 } } },
        blockWeights: {
          maxBlock: time(12_000n),
          perClass: {
            normal: {
              baseExtrinsic: time(10n),
              maxExtrinsic: { unwrap: () => time(8_000n) },
              maxTotal: { unwrap: () => time(9_000n) },
            },
          },
        },
      },
    },
    at: async () => ({
      query: {
        system: { blockWeight: async () => ({ normal: time(normal), operational: time(1n), mandatory: time(2n) }) },
      },
    }),
  }) as unknown as ApiPromise;

it('reads how full a block is by bytes and by weight', async () => {
  const api = fullBlockApi(['0xaabb', `0x${'00'.repeat(988)}`], 405n);
  expect(blockLimits(api)).toEqual(limits);
  const use = await blockUse(api, '0x1');
  expect(use).toEqual({
    transactions: 2,
    bytes: 990,
    weight: { normal: 405n, operational: 1n, mandatory: 2n },
    limits,
  });
  expect(fullness(use)).toEqual({ bytes: 990, weight: 45, text: '99.0% full by bytes and 4.5% by weight' });
  expect([share(1, 3), share(2n, 3n), share(0, 5), share(5, 5)]).toEqual([333, 666, 0, 1_000]);
  expect(() => share(1, 0)).toThrow('No share');
});

it('leaves room for the swap in a block that is filled by weight', () => {
  const fillers = weightFillers(limits, 100n, 2, 30n);
  expect(fillers).toEqual([4_405n, 4_405n]);
  const used = fillers.reduce((sum, weight) => sum + weight + 30n + limits.weightBase, 0n);
  expect(used + 100n + limits.weightBase).toBe(limits.weight);
  expect(() => weightFillers(limits, 100n, 1, 0n)).toThrow('cannot fill');
  expect(() => weightFillers(limits, 9_000n, 2, 0n)).toThrow('cannot fill');
  expect(() => weightFillers(limits, 100n, 0, 0n)).toThrow('Not a number');
});

it('counts a block as full only when the fillers were there first', () => {
  const fillers = [place(5, 1), place(5, 2), place(5, 4)];
  expect(ranBehind(place(5, 3), fillers, 2)).toBe(true);
  expect(ranBehind(place(5, 3), fillers, 3)).toBe(false);
  expect(ranBehind(place(6, 3), fillers, 2)).toBe(false);
  expect(ranBehind(place(5, 3), [...fillers, place(6)], 2)).toBe(false);
  expect(ranBehind(place(5, 3), [...fillers, undefined], 2)).toBe(false);
  expect(ranBehind(undefined, fillers, 0)).toBe(false);
});

const swap = { who: 'T', assetIn: XOR, assetOut: DAI, amountIn: 1n, amountOut: 1n, sources: [] };
const batch = (count: number, balanceFee: bigint) => ({
  exchanges: Array<typeof swap>(count).fill(swap),
  bytes: 215,
  balanceFee,
  feeWithdrawn: [balanceFee],
});

it('compares a batch with the plan', () => {
  const works = { planResult: 'works', swaps: 1 } as const;
  const filtered = { planResult: 'filtered', swaps: 2 } as const;
  expect(judge(batchChecks(works, 'works', batch(1, 3n * UNIT)))).toBe('as expected');
  expect(judge(batchChecks(filtered, 'filtered', batch(0, 16n * UNIT)))).toBe('as expected');
  expect(wrong(batchChecks(works, 'works', batch(1, UNIT)))).toEqual(['fee per swap']);
  expect(wrong(batchChecks(filtered, 'filtered', batch(0, planFee(215))))).toEqual(['charged by weight']);
  expect(wrong(batchChecks({ ...filtered, swaps: 1 }, 'works', batch(1, 3n * UNIT)))).toEqual([
    'result',
    'swaps filled',
  ]);
  expect(wrong(batchChecks(works, 'works', { ...batch(1, 3n * UNIT), feeWithdrawn: [] }))).toEqual([
    'fee in the event',
  ]);
});

it('finds what would falsify test d', () => {
  expect(batchFalsifies({ swaps: 2 }, batch(2, UNIT))).toEqual({ cheap: false, bothFilled: true });
  expect(batchFalsifies({ swaps: 1 }, batch(1, UNIT / 10n))).toEqual({ cheap: true, bothFilled: false });
  expect(batchFalsifies({ swaps: 2 }, batch(0, 16n * UNIT))).toEqual({ cheap: false, bothFilled: false });
});

it('shows that a batch beyond the balance is refused and free', () => {
  const cannotPay = refusal(1010, 'Inability to pay some fees (e.g. account balance too low)');
  // The plan expected an inclusion, so its own check fails, and only that one.
  expect(wrong(planBalanceChecks(cannotPay, 1_001n, state, state))).toEqual(['refusal']);
  expect(wrong(planBalanceChecks(cannotPay, 1_000n, state, state))).toEqual(['refusal', 'advance']);
  expect(wrong(planBalanceChecks(cannotPay, 1_001n, state, { ...state, xor: 999n }))).toEqual(['refusal', 'XOR']);
  expect(wrong(planBalanceChecks(null, 1_001n, state, state))).toEqual(['error code of the refusal']);
});

it('compares the steps of test b with the plan', () => {
  const cannotPay = refusal(1010, 'Inability to pay some fees (e.g. account balance too low)');
  const poor = { ...state, xor: 0n };
  expect(judge(missedChecks(cannotPay, poor, poor))).toBe('as expected');
  expect(wrong(missedChecks(badSignature, poor, poor))).toEqual(['reason']);
  expect(wrong(missedChecks(null, state, state))).toEqual(['error code', 'reason', 'XOR of S before']);
  expect(wrong(missedChecks(cannotPay, poor, { ...poor, nonce: 4 }))).toEqual(['nonce']);

  expect(judge(pushedPastLimit(100n, 100n, 99n))).toBe('as expected');
  expect(wrong(pushedPastLimit(100n, 99n, 99n))).toEqual(["quote before P's block"]);
  expect(wrong(pushedPastLimit(100n, 100n, 100n))).toEqual(["quote after P's block"]);
  expect(judge(pushedPastLimit(100n, undefined, undefined))).toBe('deviates');

  const paid = (xor: bigint) => ({ ...state, xor, nonce: 4 });
  expect(judge(edgeChecks(-1n, cannotPay, state, state))).toBe('as expected');
  expect(wrong(edgeChecks(-1n, null, state, paid(0n)))).toEqual(['error code', 'XOR', 'nonce']);
  expect(judge(edgeChecks(0n, null, state, paid(0n)))).toBe('as expected');
  expect(judge(edgeChecks(1n, null, state, paid(1n)))).toBe('as expected');
  expect(wrong(edgeChecks(0n, cannotPay, state, state))).toEqual(['error code', 'XOR of S after', 'nonce']);
  expect(wrong(edgeChecks(0n, null, state, { ...paid(0n), dai: 499n }))).toEqual(['DAI']);

  expect(lostFunds(state, { ...state, xor: 2_000n })).toBe(false);
  expect(lostFunds(state, { ...state, xor: 999n })).toBe(true);
  expect(lostFunds(state, { ...state, dai: 499n })).toBe(true);
});
