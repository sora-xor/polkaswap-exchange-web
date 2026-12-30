/** Isolate TSX module loading and compare real first receipts on truncated and shocked scenarios. */
import assert from 'node:assert/strict';
import type { CadenceEvent } from '../../../../../scripts/bots/smart-cadence-rule';
import { withCadenceLedger } from '../../../../../scripts/bots/smart-cadence-ledger';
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

withCadenceLedger((run) => {
  const replay = (
    length: number,
    depth: bigint,
    inclusionMinutes: 0 | 60,
    more?: 'delay' | 'price' | 'stale' | 'fee' | 'queue' | 'failed',
    minute: 0 | 45 = 0
  ) => {
    const panel = boundedMarket(recent, start - PRIOR, start + length);
    const events: CadenceEvent[] = [];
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
    const pools = new Map<number, readonly [bigint, bigint]>();
    // Hold the last completed book fixed within each hour of the synthetic clock test.
    for (let i = PRIOR; i < panel.timestamps.length; i++)
      pools.set(panel.timestamps[i] + 45 * 60000, [panel.xorReserves[i], panel.tokenReserves[i]]);
    const result = run(panel, candidate, PRIOR, PRIOR + length, rates, undefined, {
      cadence: true,
      observeCadence: (e) => events.push(e),
      impactLimit,
      exitDepthPercent: depth,
      production: {
        grantHours: HOURS,
        quoteMinute: minute,
        pools,
        ...(more === 'failed' && { byClose: new Map([[first, { failed: true }]]) }),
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
  assert(queued.events.length <= 1);
  if (queued.fills.length) assert.equal(queued.fills[0].input, initial.fills[0].input);
  const charged = replay(168, 100n, 60, 'failed');
  assert.deepEqual(charged.events, initial.events);
  assert.equal(charged.failedFills?.length, 1);
  assert.equal(charged.fills.length, 0);
  const pending45 = replay(2, 100n, 60, undefined, 45);
  const complete45 = replay(7, 100n, 60, undefined, 45);
  assert.equal(pending45.pendingSwap, true);
  assert.equal(pending45.events.length, 1);
  assert.equal(pending45.events[0].at, prior.timestamps.at(-1)! + 45 * 60000);
  assert.deepEqual(pending45.events, complete45.events.slice(0, 1));
  assert.equal(complete45.fills[0].timestamp, pending45.events[0].at + 3600000);
  assert(complete45.events.slice(1).every((e) => e.at > complete45.fills[0].timestamp));
  // A successful buy and the next sale have the same terms even if that
  // sale is still pending in the abbreviated prefix.
  const slow = replay(168, 100n, 60);
  const sale = slow.events.find((e) => e.side === 'sell' && e.action === 'submit');
  assert(sale && sale.lagMs === 3600000);
  const prefix = replay(1 + (sale.at - prior.timestamps.at(-1)!) / 3600000, 100n, 60);
  assert.equal(prefix.pendingSwap, true);
  assert.equal(prefix.events.at(-1)?.at, sale.at);
  assert.deepEqual(
    prefix.events,
    slow.events.filter((e) => e.at <= sale.at)
  );
  assert.deepEqual(
    prefix.failedFills,
    slow.failedFills?.filter((e) => e.timestamp <= sale.at)
  );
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
