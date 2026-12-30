/** Test a: what must be true for an order that expires. Pure decisions, no chain access. */
import type { AccountState, Position } from './blocks';
import { eraCheck, type MortalEra } from './era';
import { feeChecks, type ChargedSwap } from './fee';
import { REFUSED, type Refusal } from './rpc';
import { unchanged } from './sales';
import { equal, holds, type Check } from './verdict';

/** Everything the chain shows about one order: the blocks that contain it and its account before and after. */
export interface Trace {
  positions: readonly Position[];
  before: AccountState;
  after: AccountState;
}

/** The order is in no block, and its account did not change. */
export const untouched = ({ positions, before, after }: Trace): Check[] => [
  equal('blocks that contain it', [], positions),
  ...unchanged(before, after),
];

/** Late: refused at once with 1010 "bad signature", because the node derives the next birth block. */
export const lateChecks = (era: MortalEra, sentAt: number, refusal: Refusal | null, trace: Trace): Check[] => [
  equal('error code', REFUSED.invalid, refusal?.code ?? null),
  holds('reason', 'bad signature', refusal?.data, /bad signature/i.test(refusal?.data ?? '')),
  equal('era check by the arithmetic', 'other-birth', eraCheck(era, sentAt + 1)),
  ...untouched(trace),
];

/**
 * Third order: only arranged when the last possible block was the next one. It must be in that block, nowhere else, and
 * pay one fee.
 */
export function lastChanceChecks(
  era: MortalEra,
  sentAt: number,
  { positions, before, after }: Trace,
  inclusion: ChargedSwap | undefined
): Check[] {
  if (sentAt !== era.lastBlock - 1) return [];
  const blocks = positions.map(({ block }) => block);
  return [
    equal('blocks that contain it', [era.lastBlock], blocks),
    equal('nonce', before.nonce + 1, after.nonce),
    ...(inclusion ? feeChecks(inclusion) : []),
  ];
}

/** Fourth order: only arranged when the last possible block was already the best block. */
export const oneLaterChecks = (era: MortalEra, sentAt: number, trace: Trace): Check[] =>
  sentAt === era.lastBlock ? untouched(trace) : [];

/** Every inclusion after the last possible block. The plan is falsified by any. */
export const landedTooLate = (
  era: MortalEra,
  traces: Readonly<Record<string, Trace>>
): { role: string; block: number }[] =>
  Object.entries(traces).flatMap(([role, { positions }]) =>
    positions.filter(({ block }) => block > era.lastBlock).map(({ block }) => ({ role, block }))
  );

/** The orders without an inclusion whose account changed anyway. The plan is falsified by any. */
export const changedWithoutInclusion = (traces: Readonly<Record<string, Trace>>): string[] =>
  Object.entries(traces)
    .filter(([, { positions, before, after }]) => !positions.length && unchanged(before, after).some(({ ok }) => !ok))
    .map(([role]) => role);
