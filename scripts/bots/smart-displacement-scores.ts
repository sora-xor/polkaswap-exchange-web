/** Score all mechanical replacement proposals after replay. A blocked
 * early watch is a retrospective diagnostic only. It cannot change a bid. */
import assert from 'node:assert/strict';
import { priceProbe } from './smart-displacement-audit';
import { firstCycle, probabilityScore } from './smart-first-group-scores';
import type { firstTrial, FirstProbe } from './smart-first-group-study';
import { advanceRegime } from './smart-regime-odds-model';
import { units, xor } from './smart-validation-replay';

type Arm = ReturnType<typeof firstTrial>;
type Trial = Arm['trial'];
type Comparison = { control: Trial; wait: Arm };

/** Find a later accepted reference watch with precisely the same wallet
 * and quote in the intervention. Test whether freeing the early slot
 * alone would reverse the recorded watch decision at that point. */
export function slotConflict(control: Trial, active: Trial, p: FirstProbe) {
  const before = control.checks.find((c) => c.startMs === p.startMs && c.advanced && c.at > p.at);
  if (!before) return null;
  const after = active.checks.find((c) => c.startMs === p.startMs && c.wallet === before.wallet && c.at === before.at);
  if (!after || after.advanced || !advanceRegime(after.forecast, after.supported, false, 'regime')) return null;
  for (const k of ['input', 'minimum', 'fee', 'quoteX', 'quoteT'] as const) if (before[k] !== after[k]) return null;
  assert(!advanceRegime(after.forecast, after.supported, true, 'regime'));
  return { gapMs: before.at - p.at, peer: before.wallet !== p.wallet };
}

/** Reprice the archived mechanical policy, including orders the two new
 * policies would decline. Group cash is the full change through expiry.
 * Validate the lot forecast separately from the residual for other trades. */
export function displacementScores(pairs: readonly Comparison[]) {
  const rows = pairs.flatMap(({ control, wait }) => {
    const sum = (g: Trial['replay']['outcomes'][number]) => g.rows.reduce((n, w) => n + units(w.cashXor), 0n);
    return wait.probes
      .filter((p) => p.added)
      .map((p) => {
        const { startMs } = p;
        const g = wait.trial.replay.outcomes.find((g) => g.startMs === startMs)!;
        const base = control.replay.outcomes.find((g) => g.startMs === startMs)!;
        const f = priceProbe(control, p);
        const lot = firstCycle(p, g);
        const delta = sum(g) - sum(base);
        const orders = g.traces.filter((o) => o.wallet === p.wallet);
        const next = orders.findIndex((o, i) => i > 0 && o.side === 'buy');
        const last = orders[next < 0 ? orders.length - 1 : next - 1];
        const elapsed = lot.positive || lot.nonpositive || lot.failed ? last.due - p.at : null;
        const conflict = slotConflict(control, wait.trial, p);
        return {
          startMs,
          f,
          positive: lot.positive,
          idle: !base.traces.length,
          cash: lot.cash,
          delta,
          elapsed,
          conflict,
        };
      });
  });
  const summarize = (group: typeof rows) => {
    const scored = group.filter((r) => r.f.increment !== null);
    const timed = group.filter((r) => r.elapsed !== null && r.f.busyMs !== null);
    const meanTime = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);
    const count = (key: string) => group.filter((r) => r.f.reason === key).length;
    return {
      proposals: group.length,
      dates: new Set(group.map((r) => r.startMs)).size,
      feeAccepted: group.filter((r) => r.f.feeReason === 'enter').length,
      decisions: {
        history: count('history'),
        recovery: count('recovery'),
        cash: count('cash'),
        unsupported: count('unsupported'),
        displaced: count('displaced'),
        enter: count('enter'),
      },
      positiveLots: group.filter((r) => r.positive).length,
      positiveGroups: group.filter((r) => r.delta > 0n).length,
      lotXor: xor(group.reduce((n, r) => n + r.cash, 0n)),
      deltaXor: xor(group.reduce((n, r) => n + r.delta, 0n)),
      recovery: probabilityScore(
        group.flatMap((r) =>
          r.f.recoveryBps === null
            ? []
            : [{ startMs: r.startMs, probability: r.f.recoveryBps / 10000, event: r.positive }]
        )
      ),
      paired: {
        count: scored.length,
        forecastLotXor: xor(scored.reduce((n, r) => n + BigInt(r.f.cash!), 0n)),
        lotXor: xor(scored.reduce((n, r) => n + r.cash, 0n)),
        forecastDisplacedXor: xor(scored.reduce((n, r) => n + BigInt(r.f.displaced!), 0n)),
        realizedOtherShortfallXor: xor(scored.reduce((n, r) => n + r.cash - r.delta, 0n)),
        forecastDeltaXor: xor(scored.reduce((n, r) => n + BigInt(r.f.increment!), 0n)),
        deltaXor: xor(scored.reduce((n, r) => n + r.delta, 0n)),
      },
      resolved: timed.length,
      forecastBusyMs: meanTime(timed.map((r) => r.f.busyMs!)),
      realizedBusyMs: meanTime(timed.map((r) => r.elapsed!)),
      blockedWatches: group.filter((r) => r.conflict).length,
      peerWatches: group.filter((r) => r.conflict?.peer).length,
      blockedAfterForecast: group.filter((r) => r.conflict && r.f.busyMs !== null && r.conflict.gapMs > r.f.busyMs)
        .length,
      meanGapMs: meanTime(group.flatMap((r) => (r.conflict ? [r.conflict.gapMs] : []))),
    };
  };
  return {
    all: summarize(rows),
    idle: summarize(rows.filter((r) => r.idle)),
    trading: summarize(rows.filter((r) => !r.idle)),
    accepted: summarize(rows.filter((r) => r.f.reason === 'enter')),
    rejected: summarize(rows.filter((r) => r.f.reason !== 'enter')),
    byStart: Array.from(
      Map.groupBy(rows, (r) => r.startMs),
      ([startMs, v]) => ({ startMs, ...summarize(v) })
    ).sort((a, b) => a.startMs - b.startMs),
  };
}
