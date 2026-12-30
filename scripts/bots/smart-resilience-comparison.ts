/** Paired development outcomes and opening-bid attribution. Never used for order selection. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { codec, fromCodec, toCodec } from '@/features/bot-trading/amounts';
import type { QuantFailedFill, QuantFill } from '@/features/bot-trading/quant-loop';
import type { OpportunityEvent } from './smart-opportunity-rule';
import { patienceComparison } from './smart-patience-comparison';

type Archive = Record<'patience' | 'nativeNow' | 'anchorNow', string>;

/** Read only the pre-existing development ledgers. */
function archives(): Archive {
  const read = (file: string, digest: string) => {
    const csv = readFileSync('docs/reports/smart-' + file + '.csv', 'utf8');
    assert.equal(createHash('sha256').update(csv).digest('hex'), digest, 'Changed comparator ' + file);
    return csv;
  };
  return {
    patience: read('patience/grants', '8d104fef5c45cfd610f0a1d3f87c08b678f15ef310063ce1264307ac2a9febfd'),
    nativeNow: read('timing/components/nativeNow', 'f8f6f7854beac156acecf90ee4990271a881ecf901f36d9490729f5aa5b262d2'),
    anchorNow: read('timing/components/anchorNow', '0adaa38741e4b1e5595b37ebf45a3f1a6f470a8e0f0a9f6a301e88112610a1fb'),
  };
}

/** Validate names before translating only the arm column for the frozen paired scorer. */
function relabel(csv: string, from: string, to: string) {
  const lines = csv.trimEnd().split('\n');
  assert(lines.length > 1 && lines.length % 2 === 1, 'Expected paired grants');
  for (let i = 1; i < lines.length; i++) {
    const fields = lines[i].split(',');
    assert.equal(fields[4], i % 2 ? 'control' : from, 'Unexpected arm');
    if (i % 2 === 0) {
      fields[4] = to;
      lines[i] = fields.join(',');
    }
  }
  return lines.join('\n') + '\n';
}

/**
 * Reuse the original ten checks. The first two archive slots carry the 10,000-draw
 * block bootstrap. Retain exact paired control matching and the original v22 arm.
 */
export function resilienceComparison(csv: string, archive: Archive = archives()) {
  const current = relabel(csv, 'resilience', 'patience');
  const prior = relabel(archive.patience, 'patience', 'nativeNow');
  const controls = (raw: string) => raw.split('\n').filter((_, i) => i % 2 === 1);
  assert.deepEqual(controls(current), controls(prior), 'Different paired controls');
  const paired = patienceComparison(current, {
    nativeNow: prior,
    anchorNow: relabel(archive.nativeNow, 'nativeNow', 'anchorNow'),
    timing: relabel(archive.anchorNow, 'anchorNow', 'timing'),
  });
  return { patience: paired.nativeNow, nativeNow: paired.anchorNow, anchorNow: paired.timing, v22: paired.v22 };
}

const scenarios = ['direct', 'delay', 'delayHalf'] as const;
type Scenario = (typeof scenarios)[number];
const hour = 3_600_000;
type Trace = {
  panel: string;
  startMs: number;
  phase: number;
  scenario: string;
  arm: string;
  events?: readonly Pick<OpportunityEvent, 'at' | 'action' | 'side' | 'input' | 'minimum'>[];
  fills: readonly Pick<QuantFill, 'quotedAt' | 'timestamp' | 'side' | 'input' | 'output'>[];
  failed: readonly Pick<QuantFailedFill, 'quotedAt' | 'timestamp' | 'side'>[];
};
type Outcome = 'idle' | 'failed' | 'filled' | 'pending';

/** A failed first attempt and a later successful replacement must remain distinguishable. */
function opening(t: Trace) {
  const end = t.startMs + 336 * hour;
  assert(t.events, 'Expected order observations');
  const orders = t.events.filter((e) => e.action === 'submit');
  const receipts = [...t.fills, ...t.failed].sort((a, b) => a.timestamp - b.timestamp);
  assert(orders.length === receipts.length || orders.length === receipts.length + 1, 'Unmatched order');
  for (const [i, order] of orders.entries()) {
    assert(
      Number.isSafeInteger(order.at) &&
        order.at >= t.startMs &&
        order.at < end &&
        (!i || order.at > receipts[i - 1].timestamp)
    );
    const receipt = receipts[i];
    if (!receipt) continue;
    assert(
      receipt.quotedAt === order.at &&
        receipt.side === order.side &&
        receipt.timestamp === order.at + (t.scenario === 'direct' ? 0 : hour) &&
        receipt.timestamp < end
    );
    if ('input' in receipt) {
      assert.equal(toCodec(receipt.input, 18), order.input);
      assert(codec(toCodec(receipt.output, 18)) >= codec(order.minimum));
    }
  }
  const first = orders[0],
    fill = t.fills[0];
  if (orders.length > receipts.length)
    assert(t.scenario !== 'direct' && orders.at(-1)!.at === end - hour, 'Unexpected pending bid');
  if (first) assert(first.side === 'buy' && codec(first.input) > 0n && codec(first.minimum) > 0n);
  if (fill) assert(fill.side === 'buy');
  const outcome: Outcome = !first ? 'idle' : !receipts[0] ? 'pending' : 'input' in receipts[0] ? 'filled' : 'failed';
  const bid = first
    ? { at: first.at, xor: fromCodec(first.input, 18), minimumDai: fromCodec(first.minimum, 18) }
    : null;
  const purchase = fill ? { at: fill.timestamp, xor: fill.input, receivedDai: fill.output } : null;
  return { outcome, bid, purchase };
}
type Observed = ReturnType<typeof opening>;
type Start = { startUtc: string; phase: number; baseline: Observed; candidate: Observed };

/** Compare sizes and quote or receipt times only when both sides made the corresponding decision. */
function changes(starts: Start[], key: 'bid' | 'purchase') {
  const counts = {
    both: 0,
    gained: 0,
    lost: 0,
    neither: 0,
    earlier: 0,
    sameTime: 0,
    later: 0,
    smaller: 0,
    sameSize: 0,
    larger: 0,
  };
  for (const { baseline, candidate } of starts) {
    const b = baseline[key],
      c = candidate[key];
    if (!b || !c) {
      counts[b ? 'lost' : c ? 'gained' : 'neither']++;
      continue;
    }
    counts.both++;
    counts[c.at < b.at ? 'earlier' : c.at > b.at ? 'later' : 'sameTime']++;
    const change = codec(toCodec(c.xor, 18)) - codec(toCodec(b.xor, 18));
    counts[change < 0n ? 'smaller' : change > 0n ? 'larger' : 'sameSize']++;
  }
  return counts;
}

/** Match by start, rather than relying on either file's trace ordering. */
function byStart(traces: readonly Trace[], scenario: Scenario, arm: string) {
  const index = new Map<number, Trace>();
  for (const t of traces) {
    if (t.scenario !== scenario) continue;
    assert.equal(t.arm, arm);
    assert(
      t.panel &&
        Number.isSafeInteger(t.startMs) &&
        t.startMs >= 0 &&
        Number.isInteger(t.phase) &&
        t.phase >= 0 &&
        t.phase < 14
    );
    assert(!index.has(t.startMs), 'Duplicate start');
    index.set(t.startMs, t);
  }
  assert.equal(index.size, 117, 'Missing approved starts');
  return index;
}

/** Accepted sessions only. Rows map first-submission outcomes from patience to resilience. */
export function openingComparison(patience: readonly Trace[], resilience: readonly Trace[]) {
  return scenarios.flatMap((scenario) => {
    const before = byStart(patience, scenario, 'patience'),
      after = byStart(resilience, scenario, 'resilience');
    const paired = [...before]
      .sort(([a], [b]) => a - b)
      .map(([ms, t]) => {
        const other = after.get(ms);
        assert(other && other.panel === t.panel && other.phase === t.phase, 'Different start');
        return {
          startUtc: new Date(ms).toISOString(),
          phase: t.phase,
          baseline: opening(t),
          candidate: opening(other),
        };
      });
    return [false, true].map((daily) => {
      const starts = paired.filter((s) => daily || !s.phase);
      assert.equal(starts.length, daily ? 117 : 10);
      const counts = () => ({ idle: 0, failed: 0, filled: 0, pending: 0 });
      const transitions = { idle: counts(), failed: counts(), filled: counts(), pending: counts() };
      for (const r of starts) transitions[r.baseline.outcome][r.candidate.outcome]++;
      return {
        scenario,
        daily,
        accepted: starts.length,
        transitions,
        firstBid: changes(starts, 'bid'),
        firstFill: changes(starts, 'purchase'),
        starts,
      };
    });
  });
}
