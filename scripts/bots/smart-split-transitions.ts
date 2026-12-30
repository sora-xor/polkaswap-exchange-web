/**
 * Keep the same hidden clock transitions as Next. Its simulator accepts an arbitrary
 * opening policy. Only return the metrics for the supplied Split arm and v22.
 */
import { nextTransitions } from './smart-next-transitions';
import type { OpportunityReplay } from './smart-opportunity-ledger';

/** Compare every hour of acceleration using receipts revealed to the account so far. */
export function splitTransitions(run: OpportunityReplay) {
  return nextTransitions(run).map(({ firstFast, opening, fastExits, missed, afterSwitch, deferredAfterSwitch }) => ({
    firstFast,
    fastExits: fastExits.opening,
    missed: missed.opening,
    afterSwitch: afterSwitch.opening,
    deferredAfterSwitch: deferredAfterSwitch.opening,
    ...opening,
  }));
}
