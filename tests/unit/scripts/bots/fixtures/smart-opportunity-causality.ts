/** Check decisions at the same close with no future, a changed future, or an audit override. */
import assert from 'node:assert/strict';
import { withOpportunityLedger } from '../../../../../scripts/bots/smart-opportunity-ledger';
import type { OpportunityEvent } from '../../../../../scripts/bots/smart-opportunity-rule';
import {
  boundedMarket,
  calendar,
  HOUR,
  HOURS,
  PRIOR,
  validationCandidate,
} from '../../../../../scripts/bots/smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from '../../../../../scripts/bots/super-smart-compare';
import { launchReview } from '../../../../../scripts/bots/super-smart-forward';

const { older, recent } = comparisonPanels('smart-ten-forward');
const strategy = validationCandidate('smart-v22');
const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };

withOpportunityLedger((run) => {
  for (const market of [older, recent]) {
    const { index } = calendar(market).find((row) => !row.phase)!;
    const start = market.timestamps[index];
    const prior = boundedMarket(market, index - PRIOR, index + 1);
    const review = launchReview(prior, strategy, rates);
    assert(review.impactLimit);
    const impactLimit = BigInt(review.impactLimit);

    /** Change the hidden outcome at the decision and every book after it. */
    const replay = (hours: number, shockAt = Infinity, auditFlipAt?: number) => {
      const panel = boundedMarket(market, index - PRIOR, index + hours);
      const events: OpportunityEvent[] = [];
      if (Number.isFinite(shockAt)) {
        panel.xorReserves = panel.xorReserves.slice();
        panel.closeUnits = panel.closeUnits.slice();
        for (let i = PRIOR; i < panel.timestamps.length; i++) {
          if (panel.timestamps[i] <= shockAt) continue;
          panel.xorReserves[i] *= 2n;
          panel.closeUnits[i] = (panel.xorReserves[i] * 10n ** 36n) / panel.tokenReserves[i];
        }
      }
      const receipt = run(panel, strategy, PRIOR, PRIOR + hours, rates, undefined, {
        production: {
          grantHours: HOURS,
          quoteMinute: 0,
          inclusionMinutes: 60,
          ...(Number.isFinite(shockAt) && {
            byClose: new Map([[shockAt, { failed: true, inclusionMinutes: 0 as const }]]),
          }),
        },
        exitDepthPercent: 100n,
        impactLimit,
        conservativeMarks: true,
        fillSlippageBps: 50n,
        opportunity: true,
        auditFlipAt,
        observeOpportunity: (e) => events.push(e),
      });
      return { ...receipt, events };
    };
    const full = replay(HOURS);
    const sale = full.events.find((e) => e.score);
    assert(sale && sale.lagMs === HOUR);
    const wait = market === older;
    assert.equal(sale.action, wait ? 'wait' : 'submit');
    const before = full.events.filter((e) => e.at <= sale.at);
    const short = replay(1 + (sale.at - start) / HOUR);
    assert.deepEqual(short.events, before);
    assert.equal(!!short.pendingSwap, !wait);
    const shock = replay(HOURS, sale.at);
    assert.deepEqual(
      shock.events.filter((e) => e.at <= sale.at),
      before
    );
    assert.deepEqual(
      shock.fills.filter((f) => f.timestamp < sale.at),
      short.fills
    );
    const flip = replay(HOURS, Infinity, sale.at);
    assert.deepEqual(
      flip.events.filter((e) => e.at <= sale.at),
      [...before.slice(0, -1), { ...sale, action: wait ? 'submit' : 'wait' }]
    );
    assert.deepEqual(replay(HOURS).events, full.events);
    if (wait) {
      assert.equal(full.failedFills?.length, 2);
      assert.equal(flip.failedFills?.length, 1);
      assert.equal(flip.failedFills?.[0].quotedAt, sale.at);
      assert.equal(flip.events.find((e) => e.action === 'wait')?.at, start + 161 * HOUR);
    } else {
      assert.equal(full.fills[1].quotedAt, sale.at);
      assert(full.events.slice(before.length).every((e) => e.at > sale.at + HOUR));
      assert.equal(flip.events.filter((e) => e.action === 'wait').length, 1);
    }
  }
});
