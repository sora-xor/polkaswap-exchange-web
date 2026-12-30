/** Offline inventory accounting for single-position Smart XOR/DAI production-clock replays. */
import assert from 'node:assert/strict';
import { codec, toCodec } from '@/features/bot-trading/amounts';
import type { QuantReplay } from '@/features/bot-trading/quant-loop';

/**
 * Count all exposure from the purchase receipt and separately from the first paid failed exit.
 * Unfinished durations are lower bounds through the exclusive cutoff. Recovery requires a full
 * disposal covering the purchase, all swap fees embedded in outputs, and paid network fees.
 * Charge any failed purchases while flat to the next acquired lot. Times to recovery sum
 * only over recovered lots. A sale at a loss ends exposure without counting as recovery.
 */
export function inventoryMetrics(replay: QuantReplay, endExclusive: number) {
  assert(Number.isSafeInteger(endExclusive) && endExclusive > 0);
  const failures = replay.failedFills ?? [];
  assert.equal(replay.failedSwaps ?? failures.length, failures.length);
  assert.equal(replay.trades, replay.fills.length);
  const totals = {
    positions: 0,
    open: 0,
    holdingMs: 0,
    blockedMs: 0,
    partialMs: 0,
    underwaterMs: 0,
    longestMs: 0,
    recovered: 0,
    soldAtLoss: 0,
    recoveryMs: 0,
    failedBuys: 0,
    failedSells: 0,
    feeOnly: 0,
    idle: 0,
    pending: Number(!!replay.pendingSwap && (replay.equity.at(-1)?.timestamp ?? 0) < endExclusive),
    episodes: 0,
    unresolved: 0,
    exposedMs: 0,
    postFailureBlockedMs: 0,
    postFailurePartialMs: 0,
    postFailureLongestMs: 0,
    postFailureRecovered: 0,
    postFailureSoldAtLoss: 0,
    postFailureRecoveryMs: 0,
  };
  const receipts = [...replay.fills, ...failures]
    .filter((r) => {
      assert(Number.isSafeInteger(r.timestamp) && r.timestamp >= 0, 'Invalid receipt clock');
      if (r.timestamp < endExclusive) return true;
      if (r.quotedAt !== undefined && r.quotedAt < endExclusive) totals.pending = 1;
      return false;
    })
    .sort((a, b) => a.timestamp - b.timestamp);
  let cursor = 0;
  let opened: number | undefined;
  let failed: number | undefined;
  let held = 0n;
  let cost = 0n;
  for (const [i, point] of replay.equity.entries()) {
    const { timestamp, liquidation } = point;
    if (timestamp >= endExclusive) break;
    const next = Math.min(endExclusive, replay.equity[i + 1]?.timestamp ?? endExclusive);
    assert(Number.isSafeInteger(timestamp) && timestamp >= 0 && timestamp < next, 'Invalid equity clock');
    const r = receipts[cursor];
    assert(!r || r.timestamp >= timestamp, 'Missing receipt mark');
    if (r?.timestamp === timestamp) {
      cursor++;
      const quotedAt = r.quotedAt ?? timestamp;
      const decisionAt = r.decisionAt ?? quotedAt;
      assert(
        Number.isSafeInteger(decisionAt) &&
          Number.isSafeInteger(quotedAt) &&
          0 <= decisionAt &&
          decisionAt <= quotedAt &&
          quotedAt <= timestamp,
        'Invalid receipt clock'
      );
      const fee = BigInt(toCodec(r.fee, 18));
      cost += fee;
      if (r.side === 'buy') assert.equal(held, 0n, 'Overlapping positions');
      else assert(held > 0n, 'Sale without inventory');
      if ('reason' in r) {
        if (fee > 0n && r.side === 'buy') totals.failedBuys++;
        if (fee > 0n && r.side === 'sell') {
          totals.failedSells++;
          if (failed === undefined) {
            failed = timestamp;
            totals.episodes++;
          }
        }
      } else if (r.side === 'buy') {
        held = BigInt(toCodec(r.output, 18));
        const purchase = BigInt(toCodec(r.input, 18));
        assert(held > 0n && purchase > 0n, 'Empty purchase');
        cost += purchase;
        opened = timestamp;
        totals.positions++;
      } else {
        const sold = BigInt(toCodec(r.input, 18));
        held -= sold;
        assert(sold > 0n && held >= 0n, 'Invalid sale amount');
        assert.equal(!!r.partial, held > 0n, 'Inconsistent partial sale');
        cost -= BigInt(toCodec(r.output, 18));
        if (!held) {
          assert(opened !== undefined);
          if (cost > 0n) {
            totals.soldAtLoss++;
            if (failed !== undefined) totals.postFailureSoldAtLoss++;
          } else {
            totals.recovered++;
            totals.recoveryMs += timestamp - opened;
            if (failed !== undefined) {
              totals.postFailureRecovered++;
              totals.postFailureRecoveryMs += timestamp - failed;
            }
          }
          opened = failed = undefined;
          cost = 0n;
        }
      }
    }
    if (opened === undefined) {
      assert(!liquidation || codec(liquidation.heldDaiCodec) === 0n, 'Stale flat mark');
      continue;
    }
    const duration = next - timestamp;
    assert(duration <= 3_600_000, 'Missing hourly mark during exposure');
    assert(liquidation && codec(liquidation.heldDaiCodec) === held, 'Missing or stale inventory mark');
    const credit = codec(liquidation.creditedXorCodec);
    const lot = liquidation.quotedDaiCodec === undefined ? held : codec(liquidation.quotedDaiCodec);
    assert(lot > 0n && lot <= held && liquidation.status !== 'flat', 'Invalid liquidation lot');
    assert.equal(credit, liquidation.status === 'quoted' ? codec(liquidation.netXorCodec) : 0n, 'Invalid credit');
    const partial = credit > 0n && lot < held;
    totals.holdingMs += duration;
    totals.longestMs = Math.max(totals.longestMs, next - opened);
    if (!credit) totals.blockedMs += duration;
    if (partial) totals.partialMs += duration;
    if (credit < cost) totals.underwaterMs += duration;
    if (failed !== undefined) {
      totals.exposedMs += duration;
      totals.postFailureLongestMs = Math.max(totals.postFailureLongestMs, next - failed);
      if (!credit) totals.postFailureBlockedMs += duration;
      if (partial) totals.postFailurePartialMs += duration;
    }
  }
  assert.equal(cursor, receipts.length, 'Missing receipt mark');
  totals.open = Number(opened !== undefined);
  totals.unresolved = Number(failed !== undefined);
  totals.feeOnly = Number(!totals.positions && totals.failedBuys > 0);
  totals.idle = Number(!totals.positions && !totals.pending && !totals.feeOnly);
  return totals;
}
