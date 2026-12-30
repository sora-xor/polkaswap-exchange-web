/** Test b: when a sale without XOR counts as missed, dropped or blocked. Pure helpers, no chain access. */
import type { AccountState } from './blocks';
import { REFUSED, type Refusal } from './rpc';
import { equal, holds, type Check } from './verdict';

/** Nothing was charged and the nonce was not used. */
export function unchanged(before: AccountState, after: AccountState): Check[] {
  return [
    equal('XOR', before.xor, after.xor),
    equal('DAI', before.dai, after.dai),
    equal('nonce', before.nonce, after.nonce),
  ];
}

/** One try to submit the corrected sale after the first one was dropped. */
export interface CorrectionTry {
  /** Best block at the time. */
  block: number;
  /** Whether the node still listed the first order as waiting. */
  firstWaiting: boolean;
  refusal: Refusal | null;
}

/**
 * Whether a corrected sale was refused for the old order's sake: banned like the old one, or outranked although the
 * node no longer listed the old one.
 */
export const blockedByOld = ({ refusal, firstWaiting }: CorrectionTry): boolean =>
  refusal?.code === REFUSED.banned || (refusal?.code === REFUSED.priorityTooLow && !firstWaiting);

/** What a race between P's swap and S's sale produced. */
export type Race = 'met' | 'refused at once' | 'sale filled' | 'peer missed the block';

/**
 * The two orders met when the pool took the sale while block `n - 1` was the best block, P's swap is in block `n` and
 * the sale is in no block. Otherwise the attempt shows nothing about an order that becomes invalid while it waits.
 */
export function classifyRace(input: {
  saleRefused: boolean;
  saleSentAt: number;
  saleBlock: number | null;
  peerBlock: number | null;
}): Race {
  const { saleRefused, saleSentAt, saleBlock, peerBlock } = input;
  if (saleBlock !== null) return 'sale filled';
  if (saleRefused) return 'refused at once';
  return peerBlock === saleSentAt + 1 ? 'met' : 'peer missed the block';
}

/** Whether an account holds less XOR or DAI than before. The plan is falsified by it in steps 1, 3 and 5. */
export const lostFunds = (before: AccountState, after: AccountState): boolean =>
  after.xor < before.xor || after.dai < before.dai;

/** Step 1: refused at once because S cannot pay, and nothing was charged. */
export const missedChecks = (refusal: Refusal | null, before: AccountState, after: AccountState): Check[] => [
  equal('error code', REFUSED.invalid, refusal?.code ?? null),
  holds('reason', 'cannot pay', refusal?.data, /pay some fees/i.test(refusal?.data ?? '')),
  equal('XOR of S before', 0n, before.xor),
  ...unchanged(before, after),
];

/** Step 3: P's block pushed the quote from S's limit or above to below it. */
export const pushedPastLimit = (limit: bigint, parent: bigint | undefined, afterBlock: bigint | undefined): Check[] => [
  holds("quote before P's block", `at least S's limit of ${limit}`, parent, (parent ?? 0n) >= limit),
  holds("quote after P's block", `below S's limit of ${limit}`, afterBlock, (afterBlock ?? limit) < limit),
];

/** Step 7: `extra` base units above the fee. Below it S goes free, from exactly the fee on S pays it. */
export const edgeChecks = (
  extra: bigint,
  refusal: Refusal | null,
  before: AccountState,
  after: AccountState
): Check[] => [
  equal('error code', extra < 0n ? REFUSED.invalid : null, refusal?.code ?? null),
  ...(extra < 0n
    ? unchanged(before, after)
    : [
        equal('XOR of S after', extra, after.xor),
        equal('DAI', before.dai, after.dai),
        equal('nonce', before.nonce + 1, after.nonce),
      ]),
];
