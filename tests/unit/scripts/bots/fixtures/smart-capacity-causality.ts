/** Isolate TSX module loading and compare real first receipts on truncated and shocked scenarios. */
import assert from 'node:assert/strict';
import type { CapacityEvent } from '../../../../../scripts/bots/smart-capacity-rule';
import { withCapacityLedger } from '../../../../../scripts/bots/smart-capacity-ledger';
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

withCapacityLedger((run) => {
  const replay = (
    length: number,
    depth: bigint,
    inclusionMinutes: 0 | 60,
    more?: 'delay' | 'price' | 'stale' | 'fee' | 'queue'
  ) => {
    const panel = boundedMarket(recent, start - PRIOR, start + length);
    const events: CapacityEvent[] = [];
    const first = prior.timestamps.at(-1)!;
    // Set future disruptions only on hours beyond the first week.
    const byClose = new Map(
      panel.timestamps.slice(PRIOR + 168).map((t) => [t, { failed: true, inclusionMinutes: 60 as const }])
    );
    if (more === 'price') {
      panel.xorReserves = panel.xorReserves.slice();
      panel.closeUnits = panel.closeUnits.slice();
      for (let i = PRIOR + 168; i < panel.timestamps.length; i++) {
        panel.xorReserves[i] *= 2n;
        panel.closeUnits[i] = (panel.xorReserves[i] * 10n ** 36n) / panel.tokenReserves[i];
      }
    }
    const result = run(panel, candidate, PRIOR, PRIOR + length, rates, undefined, {
      capacity: true,
      observeCapacity: (e) => events.push(e),
      impactLimit,
      exitDepthPercent: depth,
      production: {
        grantHours: HOURS,
        quoteMinute: 0,
        inclusionMinutes,
        ...(more === 'delay' && { byClose }),
        ...(more === 'stale' && { byClose: new Map([[first, { stale: true }]]) }),
        ...(more === 'fee' && { byClose: new Map([[first, { feeCodec: 10n ** 18n }]]) }),
        ...(more === 'queue' && { preQuoteCompetitors: 1 as const }),
      },
    });
    return { ...result, events };
  };
  const initial = replay(1, 100n, 0);
  assert.equal(initial.events.length, 1);
  assert.equal(initial.events[0].lagMs, 0);
  assert.equal(initial.fills[0].side, 'buy');
  assert.deepEqual(replay(1, 14n, 0).fills, initial.fills);
  const pending = replay(1, 14n, 60);
  assert.deepEqual(pending.events, initial.events);
  assert.equal(pending.pendingSwap, true);
  assert.equal(pending.fills.length, 0);
  assert.deepEqual(replay(1, 100n, 0, 'stale').events, []);
  assert.deepEqual(replay(1, 100n, 0, 'fee').fills, []);
  const queued = replay(1, 100n, 0, 'queue');
  assert.deepEqual(queued.events, initial.events);
  if (queued.fills.length) assert.equal(queued.fills[0].input, initial.fills[0].input);
  for (const depth of [14n, 50n, 100n]) {
    for (const lag of [0, 60] as const) {
      const short = replay(168, depth, lag);
      assert.deepEqual(short.events[0], initial.events[0]);
      const cutoff = recent.timestamps[start + 167];
      for (const more of [undefined, 'delay', 'price'] as const) {
        const full = replay(HOURS, depth, lag, more);
        assert.deepEqual(
          full.events.filter((e) => e.at <= cutoff),
          short.events
        );
        assert.deepEqual(
          full.fills.filter((f) => f.timestamp <= cutoff),
          short.fills
        );
        assert.deepEqual(
          full.failedFills?.filter((f) => f.timestamp <= cutoff),
          short.failedFills
        );
        assert.equal(full.fills[0].input, initial.fills[0].input);
        assert(full.events.slice(1).every((e) => e.lagMs === lag * 60000 || (more === 'delay' && e.at > cutoff)));
      }
    }
  }
});
