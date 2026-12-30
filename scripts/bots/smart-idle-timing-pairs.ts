/** Retrospective timing comparisons only. A signed miss or a pending
 * order prevents the reference group from being classified as idle. */
import assert from 'node:assert/strict';
import type { FirstProbe, firstTrial } from './smart-first-group-study';
import { HOUR, HOURS, units, xor } from './smart-validation-replay';

type Arm = ReturnType<typeof firstTrial>;
type Pair = { control: Arm['trial']; first: Arm; wait: Arm; model: Arm };
type Grant = Arm['trial']['replay']['outcomes'][number];

/** Match the actual proposal independently of forecasts, including the
 * rotating wallet, signal time, original size and executable reserves. */
function sameQuote(a?: FirstProbe, b?: FirstProbe) {
  const keys = ['at', 'wallet', 'action', 'input', 'minimum', 'fee', 'quoteX', 'quoteT'] as const;
  return !!a && !!b && keys.every((k) => a[k] === b[k]);
}

/** Use the first submission even when its receipt arrives out of order.
 * The next signal hour can start less than 60 minutes after the probe. */
function followup(grant: Grant, probes: FirstProbe[]) {
  const [quote, next] = probes;
  const order = grant.traces.toSorted((a, b) => a.quotedAt - b.quotedAt)[0];
  const expiry = grant.startMs + HOURS * HOUR;
  const hour = (at: number) => Math.floor((at - grant.startMs) / HOUR);
  if (!quote) return { kind: 'noProbe' } as const;
  const target = hour(quote.at) + 1;
  assert(!quote.added && !probes.slice(2).some((p) => p.added));
  assert.equal(!!next?.added, !!next && hour(next.at) === target);
  if (next?.added) assert(order?.quotedAt === next.at && order.wallet === next.wallet);
  if (!order) return { kind: 'unsigned', untilMs: expiry - quote.at } as const;
  assert(order.side === 'buy' && order.quotedAt >= quote.at && order.quotedAt < expiry);
  const elapsedMs = order.quotedAt - quote.at;
  const kind = next?.added ? 'replacement' : hour(order.quotedAt) <= target ? 'earlyOrdinary' : 'lateOrdinary';
  return { kind, elapsedMs, untilMs: elapsedMs } as const;
}

/** Compare complete group cash including later peer activity. Keep elapsed
 * time conditional on signing separate from time censored at expiry. */
export function timingPairs(pairs: readonly Pair[]) {
  const cash = (g: Grant) => g.rows.reduce((sum, w) => sum + units(w.cashXor), 0n);
  const rows = pairs.flatMap(({ control, first, wait, model }) => {
    const index = (arm: Arm) => {
      const { schedule, carry, outcomes } = arm.trial.replay;
      assert.deepEqual(schedule, control.replay.schedule);
      assert.equal(carry, control.replay.carry);
      const quotes = Map.groupBy(arm.probes, (p) => p.startMs);
      const grants = new Map(outcomes.map((g) => [g.startMs, g]));
      assert(grants.size === outcomes.length && outcomes.length === control.replay.outcomes.length);
      return (start: number) => {
        const grant = grants.get(start);
        assert(grant && grants.delete(start));
        return { grant, probes: quotes.get(start) ?? [], cash: cash(grant) };
      };
    };
    const nowAt = index(first),
      waitAt = index(wait),
      modelAt = index(model);
    return control.replay.outcomes.flatMap(({ startMs, traces, rows }) => {
      const a = nowAt(startMs),
        b = waitAt(startMs),
        m = modelAt(startMs);
      if (!rows[0].accepted || traces.length) return [];
      const now = a.probes[0],
        later = b.probes[0],
        choice = m.probes[0];
      const matched = sameQuote(now, later);
      return [
        {
          startMs,
          matched,
          withoutProbe: !now && !later,
          sameLag: matched && now.estimateMs === later.estimateMs,
          modelMatched: matched && sameQuote(now, choice),
          enter: !!choice?.added,
          first: a.cash,
          wait: b.cash,
          model: m.cash,
          ...followup(b.grant, b.probes),
        },
      ];
    });
  });
  const summary = (groups: typeof rows) => {
    const count = (f: (r: (typeof rows)[number]) => boolean) => groups.filter(f).length;
    const total = (key: 'first' | 'wait' | 'model') => groups.reduce((n, r) => n + r[key], 0n);
    const mean = (key: 'elapsedMs' | 'untilMs') => {
      const values = groups.flatMap((r) => (r[key] === undefined ? [] : [r[key]]));
      return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
    };
    return {
      groups: groups.length,
      matched: count((r) => r.matched),
      sameLag: count((r) => r.sameLag),
      modelMatched: count((r) => r.modelMatched),
      modelTookFirst: count((r) => r.modelMatched && r.enter),
      noWaitProbe: count((r) => r.kind === 'noProbe'),
      replacement: count((r) => r.kind === 'replacement'),
      earlyOrdinary: count((r) => r.kind === 'earlyOrdinary'),
      lateOrdinary: count((r) => r.kind === 'lateOrdinary'),
      unsigned: count((r) => r.kind === 'unsigned'),
      meanToOrderMs: mean('elapsedMs'),
      meanToOrderOrExpiryMs: mean('untilMs'),
      firstHigher: count((r) => r.first > r.wait),
      waitHigher: count((r) => r.wait > r.first),
      ties: count((r) => r.first === r.wait),
      firstXor: xor(total('first')),
      waitXor: xor(total('wait')),
      modelXor: xor(total('model')),
      waitMinusFirstXor: xor(total('wait') - total('first')),
    };
  };
  return {
    all: summary(rows),
    matched: summary(rows.filter((r) => r.matched)),
    divergent: summary(rows.filter((r) => !r.matched && !r.withoutProbe)),
    withoutProbe: summary(rows.filter((r) => r.withoutProbe)),
    byStart: Array.from(
      Map.groupBy(rows, (r) => r.startMs),
      ([startMs, group]) => ({ startMs, ...summary(group) })
    ).sort((a, b) => a.startMs - b.startMs),
  };
}
