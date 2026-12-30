/** Ex-post measurements for full, single-position Smart XOR/DAI production-clock replays. */
import assert from 'node:assert/strict';
import { codec, toCodec } from '@/features/bot-trading/amounts';
import type { QuantReplay } from '@/features/bot-trading/quant-loop';

/**
 * Measure time from the first paid sale failure to full disposal or the exclusive cutoff.
 * Repeated failures and partial sales keep the same episode open. Hold each post-receipt
 * or hourly mark until the next observation. Zero credit and positive partial credit are
 * disjoint subsets of exposure. The last unfinished duration is a censored lower bound.
 */
export function trappedMetrics(replay: QuantReplay, endExclusive: number) {
  assert(Number.isSafeInteger(endExclusive) && endExclusive > 0);
  const totals = { episodes: 0, unresolved: 0, exposedMs: 0, blockedMs: 0, partialMs: 0, longestMs: 0 };
  const failures = replay.failedFills ?? [];
  assert.equal(replay.failedSwaps ?? failures.length, failures.length);
  if (!failures.some((f) => f.side === 'sell' && f.timestamp < endExclusive)) return totals;

  const receipts = [...replay.fills, ...failures]
    .filter((r) => r.timestamp < endExclusive)
    .sort((a, b) => a.timestamp - b.timestamp);
  let cursor = 0;
  let held = 0n;
  let start: number | undefined;
  for (const [i, point] of replay.equity.entries()) {
    const { timestamp, liquidation } = point;
    if (timestamp >= endExclusive) break;
    const next = Math.min(endExclusive, replay.equity[i + 1]?.timestamp ?? endExclusive);
    assert(Number.isSafeInteger(timestamp) && timestamp >= 0 && timestamp < next, 'Invalid equity clock');
    const r = receipts[cursor];
    assert(!r || r.timestamp >= timestamp, 'Missing receipt mark');
    if (r?.timestamp === timestamp) {
      cursor++;
      if ('reason' in r) {
        if (r.side === 'sell' && start === undefined && BigInt(toCodec(r.fee, 18)) > 0n) {
          assert(held > 0n, 'Failed sale without inventory');
          start = timestamp;
          totals.episodes++;
        }
      } else if (r.side === 'buy') {
        assert.equal(held, 0n, 'Overlapping positions');
        held = BigInt(toCodec(r.output, 18));
      } else {
        held -= BigInt(toCodec(r.input, 18));
        assert(held >= 0n && !!r.partial === held > 0n, 'Inconsistent partial sale');
        if (!held) start = undefined;
      }
    }
    if (start === undefined) continue;
    const duration = next - timestamp;
    assert(duration <= 3_600_000, 'Missing hourly mark during exposure');
    assert(liquidation && codec(liquidation.heldDaiCodec) === held, 'Missing or stale inventory mark');
    totals.exposedMs += duration;
    totals.longestMs = Math.max(totals.longestMs, next - start);
    if (!codec(liquidation.creditedXorCodec)) totals.blockedMs += duration;
    else if (liquidation.quotedDaiCodec !== undefined && codec(liquidation.quotedDaiCodec) < held)
      totals.partialMs += duration;
  }
  assert.equal(cursor, receipts.length, 'Missing receipt mark');
  totals.unresolved = Number(start !== undefined);
  return totals;
}
