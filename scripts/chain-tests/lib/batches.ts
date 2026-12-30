/** Test d: the batches of the plan and what each of them should do. Pure, no chain access. */
import { formatAmount } from './amounts';
import type { AccountState, Outcome } from './blocks';
import { planFee, type Exchange } from './fee';
import { REFUSED, type Refusal } from './rpc';
import { unchanged } from './sales';
import { equal, holds, type Check } from './verdict';

export const BATCH_KINDS = ['batch', 'batchAll', 'forceBatch'] as const;
export type BatchKind = (typeof BATCH_KINDS)[number];

export type BatchShape = 'two-swaps' | 'one-swap' | 'nested-swap' | 'swap-and-transfer' | 'nested-two-swaps';

export interface BatchCase {
  shape: BatchShape;
  /** Number in the plan. `null` for a case that the plan does not have. */
  plan: 1 | 2 | 3 | 4 | null;
  title: string;
  /** Result that the plan expects. */
  planResult: 'filtered' | 'works';
  /** Result that the source code of 4.8.15 suggests (`swap_count_and_depth` in `xor_fee_impls.rs`). */
  sourceResult: 'filtered' | 'works';
  swaps: number;
}

export const BATCH_CASES: readonly BatchCase[] = [
  {
    shape: 'two-swaps',
    plan: 1,
    title: 'a purchase and a sale',
    planResult: 'filtered',
    sourceResult: 'filtered',
    swaps: 2,
  },
  { shape: 'one-swap', plan: 2, title: 'one swap only', planResult: 'works', sourceResult: 'works', swaps: 1 },
  {
    // The filter reports no depth for a swap, only a count, so a single nested swap passes.
    shape: 'nested-swap',
    plan: 3,
    title: 'one swap inside a nested batch',
    planResult: 'filtered',
    sourceResult: 'works',
    swaps: 1,
  },
  {
    shape: 'swap-and-transfer',
    plan: 4,
    title: 'one swap and one transfer',
    planResult: 'works',
    sourceResult: 'works',
    swaps: 1,
  },
  {
    shape: 'nested-two-swaps',
    plan: null,
    title: 'a purchase and a sale inside a nested batch',
    planResult: 'filtered',
    sourceResult: 'filtered',
    swaps: 2,
  },
];

/** Lowest fee per swap in a batch that the plan expects: 1.496 XOR, a number rounded to three decimals. */
export const BATCH_FEE_PER_SWAP = 1_495_500_000_000_000_000n;
/** No batch with a swap may cost less than one flat swap fee: 0.100021 XOR. */
export const CHEAPEST_SWAP = 100_021_000_000_000_000n;

/**
 * What the batch did, read from its result and its events: `filtered` when the runtime refused it as a whole or one of
 * its calls, `works` when every swap was filled, otherwise `partly` or the error.
 */
export function batchResult(
  outcome: { success: boolean; error: string | null; exchanges: readonly Exchange[]; events: readonly string[] },
  swaps: number,
  innerErrors: readonly string[]
): string {
  const errors = [...(outcome.error ? [outcome.error] : []), ...innerErrors];
  if (errors.includes('system.CallFiltered')) return outcome.exchanges.length ? 'partly' : 'filtered';
  if (errors.length) return errors.join(', ');
  return outcome.success && outcome.exchanges.length === swaps ? 'works' : 'partly';
}

/** Said with every fee of a batch, because the number looks like a constant and is none. */
export const BATCH_FEE_BASIS =
  'Charged by weight, not the flat swap fee. The weight follows the route and the state of the pools, so this amount ' +
  'holds for this chain and this route only. Before the batch runs, the node takes the fee for the largest possible ' +
  'weight (the advance) and pays back what was not used. A filtered batch gets nothing back.';

/** The included batch did what the plan expects, and its fee is of the expected kind. */
export function batchChecks(
  { planResult, swaps }: Pick<BatchCase, 'planResult' | 'swaps'>,
  result: string,
  {
    exchanges,
    feeWithdrawn,
    bytes,
    balanceFee,
  }: Pick<Outcome, 'exchanges' | 'feeWithdrawn'> & {
    bytes: number;
    balanceFee: bigint;
  }
): Check[] {
  const works = planResult === 'works';
  return [
    equal('result', planResult, result),
    equal('swaps filled', works ? swaps : 0, exchanges.length),
    equal('fee in the event', [balanceFee], feeWithdrawn),
    works
      ? holds(
          'fee per swap',
          '1.496 XOR or more, rounded to three decimals',
          formatAmount(balanceFee / BigInt(swaps)),
          balanceFee >= BATCH_FEE_PER_SWAP * BigInt(swaps)
        )
      : holds(
          'charged by weight',
          `more than the flat fee of ${formatAmount(planFee(bytes))} XOR`,
          formatAmount(balanceFee),
          balanceFee > planFee(bytes)
        ),
  ];
}

/**
 * The two-swap batch from T with the plan's balance. The first check is the plan's expectation (included and charged).
 * The others say what the refusal costs: nothing.
 */
export const planBalanceChecks = (
  refusal: Refusal | null,
  advance: bigint,
  before: AccountState,
  after: AccountState
): Check[] => [
  equal('refusal', null, refusal),
  holds('advance', `more than the ${formatAmount(before.xor)} XOR of T`, formatAmount(advance), advance > before.xor),
  equal('error code of the refusal', REFUSED.invalid, refusal?.code ?? null),
  ...unchanged(before, after),
];

/** Whether a batch with a swap was cheaper than one ordinary swap, or a purchase and a sale were both filled. */
export const batchFalsifies = (
  { swaps }: Pick<BatchCase, 'swaps'>,
  { exchanges, balanceFee }: Pick<Outcome, 'exchanges'> & { balanceFee: bigint }
): { cheap: boolean; bothFilled: boolean } => ({
  cheap: balanceFee < CHEAPEST_SWAP,
  bothFilled: swaps === 2 && exchanges.length === 2,
});
