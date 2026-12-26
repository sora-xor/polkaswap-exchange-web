/** A reconciled buy. The chain head timestamp precedes signing. No account or trade amount is retained. */
export interface BidObservation {
  headAt: number;
  includedAt: number;
  knownAt: number;
  failed: boolean;
}

/** Compare two chain timestamps. A late local read never increases the inclusion interval. */
export function observedBid(
  headAt: number,
  includedAt: number,
  knownAt: number,
  failed: boolean
): BidObservation | undefined {
  if (
    ![headAt, includedAt, knownAt].every(Number.isSafeInteger) ||
    headAt <= 0 ||
    includedAt < headAt ||
    knownAt < includedAt ||
    typeof failed !== 'boolean'
  )
    return;
  return { headAt, includedAt, knownAt, failed };
}
