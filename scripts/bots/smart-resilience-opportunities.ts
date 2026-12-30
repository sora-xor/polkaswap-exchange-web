/**
 * Hindsight bound for opening timing only. Never imported into the policy.
 * node --import tsx scripts/bots/smart-resilience-opportunities.ts > NEW_FILE
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { withResilienceLedger } from './smart-resilience-ledger';
import { saleAvailability } from './smart-patience-availability';
import {
  boundedMarket,
  calendar,
  HOUR,
  HOURS,
  panelDigest,
  PRIOR,
  units,
  validationCandidate,
} from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';
import { launchReview } from './super-smart-forward';
import type { OpportunityEvent } from './smart-opportunity-rule';

type Potential = { at: number; fills: boolean; full: boolean; half: boolean };

/** Skip an offer without a charge or a receipt until a profitable pair exists at both depths or no offers remain. */
export function traceOpportunities(start: number, observe: (skipped: readonly number[]) => Potential | undefined) {
  const attempts: Potential[] = [];
  let fill: number | undefined, full: number | undefined, half: number | undefined;
  while (full === undefined || half === undefined) {
    const next = observe(attempts.map((x) => x.at));
    if (!next) break;
    const { at, fills } = next;
    assert(Number.isSafeInteger(at) && at >= start && at < start + HOURS * HOUR && (at - start) % HOUR === 0);
    assert(!attempts.length || at > attempts.at(-1)!.at);
    assert(fills || (!next.full && !next.half));
    attempts.push(next);
    if (fills) fill ??= at;
    if (next.full) full ??= at;
    if (next.half) half ??= at;
  }
  return {
    first: attempts[0] ?? null,
    firstPossibleBuy: fill ?? null,
    firstPossibleFull: full ?? null,
    firstPossibleHalf: half ?? null,
    examined: attempts.length,
  };
}

/**
 * Nonnegative room is necessary for a replacement after paying for the old attempt.
 * The old fee is common to both spend limits and cancels. Return signed XOR base units.
 */
export function replacementRoom(principal: bigint, buyFee: bigint, sellFee: bigint) {
  assert(principal > 0n && buyFee > 0n && sellFee > 0n);
  return principal - buyFee - 5n * (buyFee + sellFee);
}

type Trace = {
  startMs: number;
  panel: string;
  phase: number;
  scenario: string;
  events: OpportunityEvent[];
  fills: { quotedAt?: number }[];
};
/**
 * Every skipped opening leaves the ledger flat. Actual delayed purchases must fit the recorded
 * minimum. Give an observer perfect timing for subsequent single sales, ignoring target premiums.
 */
export function opportunityBounds() {
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  const strategy = validationCandidate('smart-v22');
  const traces: Trace[] = JSON.parse(readFileSync('docs/reports/smart-resilience/fills.json', 'utf8'));
  const rows = traces.filter((r) => r.scenario === 'delay');
  assert.equal(new Set(rows.map((r) => r.startMs)).size, 117);
  assert.equal(rows.length, 117);
  return withResilienceLedger((run) =>
    rows.map((row) => {
      const { panel, startMs, phase } = row;
      assert(panel === 'older' || panel === 'recent');
      const m = panels[panel];
      const index = m.timestamps.indexOf(startMs);
      assert(calendar(m).some((g) => g.index === index && g.phase === phase));
      const review = launchReview(boundedMarket(m, index - PRIOR, index + 1), strategy, rates);
      assert(review.impactLimit && !review.rejection);
      const limit = BigInt(review.impactLimit);
      const market = boundedMarket(m, index - PRIOR, index + HOURS);
      const result = traceOpportunities(startMs, (skipped) => {
        const events: OpportunityEvent[] = [];
        const tape = run(market, strategy, PRIOR, PRIOR + HOURS, rates, undefined, {
          opportunity: true,
          impactLimit: limit,
          exitDepthPercent: 100n,
          fillSlippageBps: 50n,
          conservativeMarks: true,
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
        assert(first.action === 'submit' && first.side === 'buy' && !first.lagMs);
        const { at } = first;
        const purchase = tape.fills[0];
        if (purchase?.quotedAt !== at) {
          assert(tape.failedFills?.[0]?.quotedAt === at || tape.pendingSwap);
          return { at, fills: false, full: false, half: false };
        }
        assert(
          purchase.side === 'buy' && purchase.timestamp === at + HOUR && units(purchase.output) >= BigInt(first.minimum)
        );
        const begin = market.timestamps.indexOf(purchase.timestamp);
        assert(begin > PRIOR);
        const books = market.timestamps
          .slice(begin)
          .map((_, i) => ({ x: market.xorReserves[begin + i], t: market.tokenReserves[begin + i] }));
        const costs = {
          principal: units(purchase.input),
          buyFee: units(purchase.fee),
          saleFee: units(rates.sellNetworkFeeXor),
          saleRate: units(rates.sellSwapFeePercent),
        };
        const possible = (d: 1n | 2n) =>
          saleAvailability(books, units(purchase.output), costs, d).settledPositiveQuotes > 0;
        return { at, fills: true, full: possible(1n), half: possible(2n) };
      });
      if (result.first) assert.equal(result.first.fills, row.fills[0]?.quotedAt === result.first.at);
      const first = row.events[0];
      const room =
        first && !result.first?.fills
          ? replacementRoom(BigInt(first.input), units(rates.networkFeeXor), units(rates.sellNetworkFeeXor))
          : undefined;
      return {
        startUtc: new Date(startMs).toISOString(),
        phase,
        ...result,
        replacementRoomBaseUnits: room?.toString() ?? null,
      };
    })
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  process.stdout.write(JSON.stringify(opportunityBounds(), null, 2) + '\n');
}
