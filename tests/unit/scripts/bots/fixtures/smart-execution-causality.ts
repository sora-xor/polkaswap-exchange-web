/** Isolate TSX module loading and compare real first receipts on truncated and shocked scenarios. */
import assert from 'node:assert/strict';
import { withExecutionLedger } from '../../../../../scripts/bots/smart-execution-ledger';
import { boundedMarket, HOURS, PRIOR, validationCandidate } from '../../../../../scripts/bots/smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from '../../../../../scripts/bots/super-smart-compare';
import { launchReview } from '../../../../../scripts/bots/super-smart-forward';

const { recent } = comparisonPanels('smart-ten-forward');
const start = recent.timestamps.length - HOURS;
const candidate = validationCandidate('smart-v22');
const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
const prior = boundedMarket(recent, start - PRIOR, start + 1);
const review = launchReview(prior, candidate, rates);
assert(review.impactLimit);
const impactLimit = BigInt(review.impactLimit);

withExecutionLedger((run) => {
  for (const executionArm of ['combined', 'recovery'] as const) {
    const replay = (length: number, depth: bigint, inclusionMinutes: 0 | 60) => {
      const panel = boundedMarket(recent, start - PRIOR, start + length);
      return run(panel, candidate, PRIOR, PRIOR + length, rates, undefined, {
        executionArm,
        impactLimit,
        exitDepthPercent: depth,
        production: { grantHours: HOURS, quoteMinute: 0, inclusionMinutes },
      });
    };
    const full = replay(HOURS, 100n, 0);
    assert.equal(full.fills[0]?.side, 'buy');
    assert.equal(full.fills[0].timestamp, prior.timestamps.at(-1));
    assert.deepEqual(replay(1, 100n, 0).fills, [full.fills[0]]);
    assert.deepEqual(replay(1, 14n, 0).fills, [full.fills[0]]);
    assert.equal(replay(1, 14n, 60).pendingSwap, true);
    assert.equal(replay(1, 14n, 60).fills.length, 0);
    for (const depth of [14n, 50n, 100n]) {
      for (const lag of [0, 60] as const) {
        const replayed = replay(HOURS, depth, lag);
        const short = replay(168, depth, lag);
        assert.equal(replayed.fills[0]?.input, full.fills[0].input);
        const cutoff = recent.timestamps[start + 167];
        assert.deepEqual(
          short.fills,
          replayed.fills.filter((f) => f.timestamp <= cutoff)
        );
        assert.deepEqual(
          short.failedFills,
          replayed.failedFills?.filter((f) => f.timestamp <= cutoff)
        );
      }
    }
  }
});
