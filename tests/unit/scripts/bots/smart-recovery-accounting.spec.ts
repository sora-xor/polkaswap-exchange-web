// @vitest-environment node
/** Audit the development archives without invoking any decision, replay, or scoring code. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import type { inventoryMetrics } from '../../../../scripts/bots/smart-recovery-inventory';
import type { recoveryAttribution } from '../../../../scripts/bots/smart-recovery-attribution';

type Trace = Parameters<typeof recoveryAttribution>[0][number];
type Metrics = ReturnType<typeof inventoryMetrics>;
const hour = 3_600_000;
const duration = 14 * 24 * hour;
const arms = ['control', 'opening', 'trapped', 'recovery'] as const;
const read = (study: string, name: string) => readFileSync('docs/reports/smart-' + study + '/' + name, 'utf8');
const table = (study: string, name: string) =>
  read(study, name)
    .trimEnd()
    .split('\n')
    .map((line) => line.split(','));
const units = (s: string) => BigInt(toCodec(s, 18));
const key = (start: string, phase: string, scenario: string, arm: string) => [start, phase, scenario, arm].join(',');
const [header, ...rows] = table('recovery', 'inventory.csv');
const inventory = new Map<string, Metrics>();
for (const row of rows) {
  assert.equal(row.length, header.length);
  const fields = row.slice(4).map((s, index) => {
    assert.match(s, /^(0|[1-9]\d*)$/);
    assert(Number.isSafeInteger(Number(s)));
    return [header[index + 4], Number(s)];
  });
  inventory.set(row.slice(0, 4).join(','), Object.fromEntries(fields) as Metrics);
}

/** Pair each purchase with the next complete disposal and allocate failures between disposals. */
function lots(trace: Trace) {
  const expiry = trace.startMs + duration;
  const sales = trace.fills.filter((f) => f.side === 'sell');
  let previous = trace.startMs - 1;
  return trace.fills
    .filter((f) => f.side === 'buy')
    .map((buy) => {
      assert(previous < buy.timestamp && buy.timestamp < expiry);
      const exit = sales.find((f) => !f.partial && f.timestamp > buy.timestamp);
      const end = exit?.timestamp ?? expiry;
      const fills = sales.filter((f) => f.timestamp > buy.timestamp && f.timestamp <= end);
      const failures = trace.failed.filter((f) => f.timestamp > previous && f.timestamp < end && units(f.fee) > 0n);
      const firstError = failures.find((f) => f.side === 'sell')?.timestamp;
      const split = fills.find((f) => f.partial)?.timestamp;
      const spent = units(buy.input) + units(buy.fee) + failures.reduce((s, f) => s + units(f.fee), 0n);
      const proceeds = fills.reduce((s, f) => s + units(f.output) - units(f.fee), 0n);
      const rest = units(buy.output) - fills.reduce((s, f) => s + units(f.input), 0n);
      assert.equal(rest, exit ? 0n : units(trace.heldDai!));
      if (firstError !== undefined) assert(firstError > buy.timestamp);
      previous = end;
      return {
        held: end - buy.timestamp,
        afterFailure: firstError === undefined ? 0 : end - firstError,
        splitAfterFailure: firstError === undefined || split === undefined ? 0 : end - Math.max(firstError, split),
        partialCount: fills.filter((f) => f.partial && firstError !== undefined && f.timestamp > firstError).length,
        recovered: !!exit && proceeds >= spent,
        loss: !!exit && proceeds < spent,
        open: !exit,
      };
    });
}

const traces = arms.flatMap((arm) => {
  const all: Trace[] = JSON.parse(read(arm === 'control' ? 'recovery' : arm, 'fills.json'));
  return all.filter((t) => t.arm === arm);
});

describe('Smart recovery archive accounting', () => {
  it('covers every accepted grant and depth exactly once in all four policies', () => {
    assert.deepEqual(header.slice(0, 4), ['startUtc', 'phase', 'scenario', 'arm']);
    assert.equal(new Set(header).size, header.length);
    assert.equal(inventory.size, rows.length);
    const remaining = new Set(inventory.keys());
    const aliases: Record<string, string> = {
      depth14: 'thin',
      depth25: 'quarter',
      depth50: 'half',
      depth100: 'direct',
    };
    for (const arm of arms) {
      const grants = table(arm === 'control' ? 'recovery' : arm, 'grants.csv')
        .slice(1)
        .filter((r) => r[4] === arm);
      assert.equal(grants.length, 3064);
      let accepted = 0,
        depth = 0;
      for (const row of grants) {
        const [start, , phase, scenario, , review] = row;
        const id = key(start, phase, scenario, arm);
        if (review !== 'accepted') {
          assert(!inventory.has(id), id);
          continue;
        }
        assert(remaining.delete(id), id);
        accepted++;
        if (scenario.startsWith('depth')) depth++;
        const m = inventory.get(id)!;
        if (aliases[scenario]) assert.deepEqual(m, inventory.get(key(start, phase, aliases[scenario], arm)), id);
        const fills = Number(row[10]);
        assert.equal(m.open, Number(row[12] === 'true'), id);
        assert.equal(m.pending, Number(row[14] === 'true'), id);
        assert.equal(m.failedBuys + m.failedSells, Number(row[13]), id);
        assert.equal(m.feeOnly, Number(!fills && m.failedBuys > 0), id);
        assert.equal(m.idle, Number(!fills && !m.pending && !m.feeOnly), id);
        if (!fills) {
          assert.equal(m.positions + m.failedSells, 0, id);
          assert.equal(row[6], row[7], id);
          assert.equal(row[6], m.feeOnly ? '-' + row[8] : '0', id);
        }
        assert.equal(m.positions, m.recovered + m.soldAtLoss + m.open, id);
        assert.equal(fills > 0, m.positions > 0, id);
        assert(fills >= 2 * m.positions - m.open, id);
        assert.equal(m.holdingMs > 0, m.positions > 0, id);
        assert(m.longestMs <= m.holdingMs && m.holdingMs <= Math.min(duration, m.positions * m.longestMs), id);
        assert(m.blockedMs + m.partialMs <= m.holdingMs && m.underwaterMs <= m.holdingMs, id);
        assert(m.recoveryMs <= m.holdingMs && m.postFailureRecoveryMs <= m.recoveryMs, id);
        assert.equal(m.episodes, m.postFailureRecovered + m.postFailureSoldAtLoss + m.unresolved, id);
        assert(m.episodes <= m.positions && m.episodes <= m.failedSells && m.unresolved <= m.open, id);
        assert(m.postFailureRecovered <= m.recovered && m.postFailureSoldAtLoss <= m.soldAtLoss, id);
        assert.equal(m.exposedMs > 0, m.failedSells > 0, id);
        assert(m.postFailureLongestMs <= m.longestMs && m.exposedMs <= m.holdingMs, id);
        assert(m.postFailureBlockedMs <= m.blockedMs && m.postFailurePartialMs <= m.partialMs, id);
        assert(m.postFailureBlockedMs + m.postFailurePartialMs <= m.exposedMs, id);
      }
      assert.deepEqual([accepted, depth], [117 * 10 + 20 + 91 * 10, 91 * 10]);
    }
    assert.equal(remaining.size, 0);
  });

  it('preserves the narrower post-failure clock from all three previous arms', () => {
    const remaining = new Set([...inventory.keys()].filter((k) => !k.endsWith(',recovery') && !k.includes(',depth')));
    const previous = table('trapped', 'durations.csv').slice(1);
    assert.equal(previous.length, 3570);
    for (const row of previous) {
      const id = row.slice(0, 4).join(',');
      assert(remaining.delete(id), id);
      const m = inventory.get(id)!;
      assert.deepEqual(
        [m.episodes, m.unresolved, m.exposedMs, m.postFailureBlockedMs, m.postFailurePartialMs, m.postFailureLongestMs],
        row.slice(4).map(Number),
        id
      );
    }
    assert.equal(remaining.size, 0);
  });

  it('rebuilds every primary named and intrahour holding and recovery interval from receipts', () => {
    const remaining = new Set([...inventory.keys()].filter((k) => k.split(',')[1] === '0' && !k.includes(',depth')));
    assert.equal(remaining.size, 4 * (10 * 10 + 20));
    for (const trace of traces) {
      const id = key(new Date(trace.startMs).toISOString(), '0', trace.scenario, trace.arm);
      assert(remaining.delete(id), id);
      const m = inventory.get(id)!;
      const positions = lots(trace);
      const held = positions.map((p) => p.held);
      const failed = positions.filter((p) => p.afterFailure > 0);
      const waits = failed.map((p) => p.afterFailure);
      assert.deepEqual(
        [m.positions, m.holdingMs, m.longestMs, m.open, m.recovered, m.soldAtLoss, m.recoveryMs],
        [
          positions.length,
          held.reduce((n, t) => n + t, 0),
          Math.max(0, ...held),
          positions.filter((p) => p.open).length,
          positions.filter((p) => p.recovered).length,
          positions.filter((p) => p.loss).length,
          positions.filter((p) => p.recovered).reduce((n, p) => n + p.held, 0),
        ],
        id
      );
      assert.deepEqual(
        [
          m.episodes,
          m.exposedMs,
          m.postFailureLongestMs,
          m.unresolved,
          m.postFailureRecovered,
          m.postFailureSoldAtLoss,
          m.postFailureRecoveryMs,
        ],
        [
          failed.length,
          waits.reduce((n, t) => n + t, 0),
          Math.max(0, ...waits),
          failed.filter((p) => p.open).length,
          failed.filter((p) => p.recovered).length,
          failed.filter((p) => p.loss).length,
          failed.filter((p) => p.recovered).reduce((n, p) => n + p.afterFailure, 0),
        ],
        id
      );
      assert.equal(m.failedBuys, trace.failed.filter((f) => f.side === 'buy' && units(f.fee) > 0n).length, id);
      assert.equal(m.failedSells, trace.failed.filter((f) => f.side === 'sell' && units(f.fee) > 0n).length, id);
    }
    assert.equal(remaining.size, 0);
  });

  it('accounts for every exposed delay hour including quotes below cost and exceptional hours', () => {
    const rows: ReturnType<typeof recoveryAttribution> = JSON.parse(read('recovery', 'attribution.json'));
    const expected = new Map(
      traces
        .filter((t) => t.arm !== 'opening' && ['delay', 'delayHalf'].includes(t.scenario))
        .map((t) => [key(new Date(t.startMs).toISOString(), '0', t.scenario, t.arm), t] as const)
    );
    assert.equal(expected.size, 60);
    for (const r of rows) {
      const id = key(r.startUtc, '0', r.scenario, r.arm);
      const trace = expected.get(id);
      assert(trace && expected.delete(id), id);
      assert.equal(trace.panel, r.panel, id);
      const m = inventory.get(id)!;
      const positions = lots(trace);
      assert.deepEqual(
        [r.episodes, r.unresolved, r.failures, r.hours * hour, r.actualFullSales],
        [m.episodes, m.unresolved, m.failedSells, m.exposedMs, m.postFailureRecovered + m.postFailureSoldAtLoss],
        id
      );
      assert.equal(
        r.splitHours * hour,
        positions.reduce((n, p) => n + p.splitAfterFailure, 0),
        id
      );
      assert.equal(
        r.actualPartialSales,
        positions.reduce((n, p) => n + p.partialCount, 0),
        id
      );
      assert.equal(r.hours, r.below.hours + r.covered.hours + r.noFullCapacity + r.splitHours + r.insufficientFees, id);
      for (const bucket of [r.below, r.covered]) {
        assert(
          Object.values(bucket).every((n) => Number.isSafeInteger(n) && n >= 0),
          id
        );
        assert.equal(
          bucket.hours,
          bucket.unavailableClock + bucket.stale + bucket.settlesBelow + bucket.settlesCovered,
          id
        );
        assert(bucket.actuallySold <= bucket.settlesBelow + bucket.settlesCovered, id);
      }
      assert.equal(r.covered.settlesBelow, 0, id);
      assert.equal(
        r.below.actuallySold + r.covered.actuallySold,
        r.actualFullSales - positions.filter((p) => !p.open && p.splitAfterFailure > 0).length,
        id
      );
    }
    assert.equal(expected.size, 0);
  });
});
