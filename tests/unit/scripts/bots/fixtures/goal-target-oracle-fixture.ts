/** Expected quotes for synthetic inputs only. The worker under test always runs its own replay. */
import type { createGoalTargetRuntimeQuoteAdapter } from '../../../../../scripts/bots/goal-target-runtime-quote';
import {
  assertGoalTargetRuntimeState,
  type GoalTargetRuntimeState,
} from '../../../../../scripts/bots/goal-target-runtime-state';

type Oracle = ReturnType<typeof createGoalTargetRuntimeQuoteAdapter>;
type Input = { state: GoalTargetRuntimeState; assetIn: string; assetOut: string; amountInCodec: string };

/**
 * Bind to one spec's synchronous binary oracle. Each fixture verifies its receipts first.
 * Match the entire verified state (including receipt times via receiptSha256), direction
 * and amount. Give every case its own mutable copy of the frozen expected estimate.
 */
export function createGoalTargetOracleFixture(oracle: Pick<Oracle, 'quote'>) {
  const estimates = new Map<string, ReturnType<Oracle['quote']>>();
  return (input: Input) => {
    assertGoalTargetRuntimeState(input.state);
    const key = JSON.stringify(input);
    let estimate = estimates.get(key);
    if (!estimate) {
      estimate = oracle.quote(input);
      estimates.set(key, estimate);
    }
    return structuredClone(estimate);
  };
}
