/**
 * Retrospective feasibility only. Never used for selection or sizing.
 * Run node --import tsx scripts/bots/smart-patience-openings.ts > NEW_FILE
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import type { QuantReplay } from '@/features/bot-trading/quant-loop';
import type { OpportunityEvent } from './smart-opportunity-rule';
import { withPatienceLedger } from './smart-patience-ledger';
import {
  boundedMarket,
  calendar,
  HOUR,
  HOURS,
  panelDigest,
  PRIOR,
  validationCandidate,
} from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';
import { launchReview } from './super-smart-forward';

interface Attempt {
  at: number;
  outcome: 'filled' | 'failed' | 'pending';
}
type Observe = (skipped: readonly number[]) => Attempt | undefined;
/**
 * Discard every previously seen first bid without paying or observing its receipt.
 * The strategy sees no lag or future-price feedback. Stop as soon as one possible
 * first fill exists. This supplies no actionable signal identifying such a quote.
 */
export function firstFillBound(start: number, observed: Observe) {
  const skipped: number[] = [];
  let laterFailures = 0;
  for (;;) {
    const next = observed([...skipped]);
    if (!next) return { laterFailures, possible: false, pending: false };
    const { at, outcome } = next;
    assert(Number.isSafeInteger(at) && at >= start && at < start + HOURS * HOUR && (at - start) % HOUR === 0);
    assert(!skipped.length || at > skipped.at(-1)!);
    if (outcome === 'filled') return { laterFailures, possible: true, pending: false };
    if (outcome === 'pending') {
      assert.equal(at, start + (HOURS - 1) * HOUR);
      return { laterFailures, possible: false, pending: true };
    }
    if (skipped.length) laterFailures++;
    skipped.push(at);
  }
}

type Trace = {
  startMs: number;
  phase: number;
  scenario: string;
  panel: string;
  events: OpportunityEvent[];
  fills: QuantReplay['fills'];
  failed: NonNullable<QuantReplay['failedFills']>;
};
/** Audit only starts with paid failures and no fills in both sale-depth scenarios. */
export function failedOpeningReport() {
  const bytes = readFileSync('docs/reports/smart-patience/fills.json');
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    '621cdba21668d74ffa3a10071507b0f0ae8869bbc6e488d2da9638d9c5913756'
  );
  const { patience }: { patience: Trace[] } = JSON.parse(bytes.toString('utf8'));
  const stalls = (name: string) => patience.filter((t) => t.scenario === name && !t.fills.length && t.failed.length);
  const rows = stalls('delay');
  assert.deepEqual(
    rows.map((t) => [t.startMs, t.events[0], t.failed]),
    stalls('delayHalf').map((t) => [t.startMs, t.events[0], t.failed])
  );
  const { older, recent } = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const strategy = validationCandidate('smart-v22');
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  return withPatienceLedger((run) =>
    rows.map((row) => {
      const { startMs, phase, panel } = row;
      assert(panel === 'older' || panel === 'recent');
      const market = panel === 'older' ? older : recent;
      const index = market.timestamps.indexOf(startMs);
      assert(calendar(market).some((r) => r.index === index && r.phase === phase));
      const review = launchReview(boundedMarket(market, index - PRIOR, index + 1), strategy, rates);
      assert(review.impactLimit && !review.rejection);
      const impactLimit = BigInt(review.impactLimit);
      const window = boundedMarket(market, index - PRIOR, index + HOURS);
      const result = firstFillBound(startMs, (skipped) => {
        const events: OpportunityEvent[] = [];
        const replay = run(window, strategy, PRIOR, PRIOR + HOURS, rates, undefined, {
          opportunity: true,
          impactLimit,
          conservativeMarks: true,
          exitDepthPercent: 100n,
          fillSlippageBps: 50n,
          production: {
            grantHours: HOURS,
            quoteMinute: 0,
            inclusionMinutes: 60,
            byClose: new Map(skipped.map((t) => [t, { skip: true }])),
          },
          observeOpportunity: (e) => events.push(e),
        });
        const first = events[0];
        if (!skipped.length) assert.equal(JSON.stringify(first), JSON.stringify(row.events[0]));
        if (!first) return;
        assert(
          first.side === 'buy' &&
            first.action === 'submit' &&
            'settled' in first &&
            first.settled === 0 &&
            first.lagMs === 0
        );
        const at = first.at;
        if (replay.fills[0]?.quotedAt === at) return { at, outcome: 'filled' };
        if (replay.failedFills?.[0]?.quotedAt === at) return { at, outcome: 'failed' };
        assert(replay.pendingSwap);
        return { at, outcome: 'pending' };
      });
      return { startUtc: new Date(startMs).toISOString(), phase, ...result };
    })
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  process.stdout.write(JSON.stringify(failedOpeningReport(), null, 2) + '\n');
}
