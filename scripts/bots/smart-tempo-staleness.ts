/**
 * Retrospective only. The inclusion book is unavailable to the opening policy.
 * node --import tsx scripts/bots/smart-tempo-staleness.ts > NEW_FILE.json
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import type { QuantFailedFill } from '@/features/bot-trading/quant-loop';
import { staleInterval } from './smart-anchor-slippage';
import { quotedCredit } from './smart-cadence-audit';
import type { CadenceEvent } from './smart-cadence-rule';
import type { openingTempo } from './smart-tempo-comparison';
import { calendar, HOUR, HOURS, panelDigest, units, validationCandidate } from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';

type Openings = ReturnType<typeof openingTempo>;
type Start = Openings[number]['starts'][number];
type Trace = {
  startMs: number;
  phase: number;
  panel: 'older' | 'recent';
  scenario: string;
  arm: string;
  events: Pick<CadenceEvent, 'at' | 'action' | 'side' | 'fee' | 'input' | 'minimum'>[];
  decisions: { at: number; action: string; admitted: boolean; prior?: string }[];
  failed: Pick<QuantFailedFill, 'quotedAt' | 'timestamp' | 'side' | 'reason' | 'fee'>[];
  fills: { quotedAt?: number }[];
};
type Books = { timestamps: readonly number[]; xorReserves: readonly bigint[]; tokenReserves: readonly bigint[] };
type Terms = { rate: bigint; fee: bigint; low: bigint; high: bigint };

/** Identify the first submitted bid by quote time. A retry or a later failed trade cannot replace its receipt. */
export function firstBidStaleness(t: Trace, start: Start, books: Books, terms: Terms) {
  const { startUtc, phase, baseline, candidate } = start;
  assert(
    t.arm === 'tempo' && t.scenario === 'delay' && t.phase === phase && new Date(t.startMs).toISOString() === startUtc
  );
  assert.equal(baseline.outcome === 'idle', baseline.bid === null);
  const bid = t.events.find((e) => e.action === 'submit');
  if (!bid) {
    assert(candidate.outcome === 'idle' && !candidate.bid && !t.failed.length && !t.fills.length);
    return null;
  }
  const at = bid.at;
  assert(bid.side === 'buy' && at >= t.startMs && at < t.startMs + HOURS * HOUR);
  assert(candidate.bid && candidate.bid.at === at && units(candidate.bid.xor) === BigInt(bid.input));
  assert.equal(units(candidate.bid.minimumDai), BigInt(bid.minimum));
  const receipts = [...t.fills, ...t.failed];
  assert(receipts.every((f) => f.quotedAt !== undefined && f.quotedAt >= at));
  const first = t.failed.filter((f) => f.quotedAt === at);
  const success = t.fills.filter((f) => f.quotedAt === at);
  if (!first.length && !success.length) {
    assert(candidate.outcome === 'pending' && !receipts.length && at === t.startMs + (HOURS - 1) * HOUR);
    return null;
  }
  assert.equal(first.length + success.length, 1);
  if (success.length) {
    assert.equal(candidate.outcome, 'filled');
    return null;
  }
  const receipt = first[0];
  assert.equal(candidate.outcome, 'failed');
  assert(receipt.side === 'buy' && receipt.reason === 'slippage' && receipt.timestamp === at + HOUR);
  assert(receipt.timestamp < t.startMs + HOURS * HOUR);
  const { low, high, fee, rate } = terms;
  assert(fee > 0n && units(receipt.fee) === fee && BigInt(bid.fee) === fee, 'Unpaid or mismatched failure');
  const input = BigInt(bid.input);
  assert(low <= input && input <= high, 'Bid outside the economic interval');
  const i = books.timestamps.indexOf(at);
  assert(i > 0 && books.timestamps[i - 1] === at - HOUR && books.timestamps[i + 1] === receipt.timestamp);
  const book = (j: number) => ({ x: books.xorReserves[j], t: books.tokenReserves[j] });
  const quote = (b: ReturnType<typeof book>) => String(quotedCredit('buy', input, b.x, b.t, rate, 50n));
  const before = book(i),
    after = book(i + 1);
  const priorQuote = quote(book(i - 1)),
    minimum = quote(before),
    actualQuote = quote(after);
  const offer = t.decisions.find((d) => d.action === 'opening' && d.admitted);
  assert(offer && offer.at === at && offer.prior === priorQuote, 'Unexpected preceding quote');
  assert.equal(minimum, bid.minimum, 'Unexpected signed minimum');
  assert(BigInt(actualQuote) < BigInt(minimum), 'Inclusion would meet the minimum');
  return {
    startUtc,
    phase,
    quoteUtc: new Date(at).toISOString(),
    priorOutcome: baseline.outcome,
    priorIdle: baseline.outcome === 'idle',
    input: bid.input,
    low: String(low),
    high: String(high),
    priorQuote,
    minimum,
    actualQuote,
    allStale: staleInterval('buy', before, after, low, high, rate),
  };
}

type Row = NonNullable<ReturnType<typeof firstBidStaleness>>;

/** Overlapping starts may all refer to one adverse hour. Count distinct hours separately. */
export function groupStaleBids(rows: Row[]) {
  const counts = (group: Row[]) => ({
    failedFirst: group.length,
    priorIdle: group.filter((r) => r.priorIdle).length,
    allStale: group.filter((r) => r.allStale).length,
  });
  const hours = [...new Set(rows.map((r) => r.quoteUtc))].sort();
  const groups = hours.map((quoteUtc) => ({ quoteUtc, ...counts(rows.filter((r) => r.quoteUtc === quoteUtc)) }));
  return { ...counts(rows), quoteHours: hours.length, groups, rows };
}

/** Reconcile every accepted daily start with the arrival comparison, then bound failed opening sizes only. */
export function tempoStaleness() {
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const fees = smartTenForwardObservation().fees;
  const fee = units(fees.networkFeeXor);
  const terms = {
    fee,
    rate: units(fees.swapFeePercent),
    low: 5n * (fee + units(fees.sellNetworkFeeXor)),
    high: units(validationCandidate('smart-v22').amount),
  };
  const root = 'docs/reports/smart-tempo/';
  const { arrival }: { arrival: Openings } = JSON.parse(readFileSync(root + 'openings.json', 'utf8'));
  const traces: Trace[] = JSON.parse(readFileSync(root + 'fills.json', 'utf8'));
  const [daily, ...extra] = arrival.filter((r) => r.scenario === 'delay' && r.daily);
  assert(daily && !extra.length && daily.accepted === 117 && daily.starts.length === daily.accepted);
  const delayed = traces.filter((t) => t.scenario === 'delay');
  const byStart = new Map(delayed.map((t) => [new Date(t.startMs).toISOString(), t]));
  assert.equal(delayed.length, daily.accepted);
  assert.equal(byStart.size, daily.accepted);
  const rows: Row[] = [];
  for (const start of daily.starts) {
    const trace = byStart.get(start.startUtc);
    assert(trace && (trace.panel === 'older' || trace.panel === 'recent'));
    byStart.delete(start.startUtc);
    const market = panels[trace.panel];
    assert(calendar(market).some((g) => market.timestamps[g.index] === trace.startMs && g.phase === trace.phase));
    const row = firstBidStaleness(trace, start, market, terms);
    if (row) rows.push(row);
  }
  assert.equal(byStart.size, 0);
  const result = groupStaleBids(rows);
  assert.equal(
    result.failedFirst,
    Object.values(daily.transitions).reduce((n, r) => n + r.failed, 0)
  );
  assert.equal(result.priorIdle, daily.transitions.idle.failed);
  return { scenario: daily.scenario, daily: daily.daily, accepted: daily.accepted, ...result };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  process.stdout.write(JSON.stringify(tempoStaleness(), null, 2) + '\n');
}
