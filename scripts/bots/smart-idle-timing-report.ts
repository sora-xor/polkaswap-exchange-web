/** Recompute the paired comparison from a directory or ordered archive.
 * Use --pack DIRECTORY to write the archive to stdout. */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { summarizeAdmissions } from './smart-admission-economics';
import { cohortComparison } from './smart-cohort-metrics';
import { firstGroups } from './smart-first-group-metrics';
import { firstCycle, probabilityScore } from './smart-first-group-scores';
import type { FirstProbe, firstTrial } from './smart-first-group-study';
import { auditedTiming } from './smart-idle-timing-audit';
import { substituteOdds } from './smart-idle-timing-model';
import { timingPairs } from './smart-idle-timing-pairs';
import { substituteHistory } from './smart-idle-timing-study';
import { packSecond } from './smart-second-entry-report';
import { HOUR, HOURS, units, xor } from './smart-validation-replay';

type Run = ReturnType<typeof auditedTiming>[number];
type Arm = ReturnType<typeof firstTrial>;
type Pair = { control: Arm['trial']; action: Arm };

/** Decompose an added purchase. Compare guaranteed DAI per principal
 * plus both network fees by cross multiplication. Stop at the next buy
 * even if the first one failed. Count only confirmed fees. */
function lotTiming(first: FirstProbe, chosen: FirstProbe, grant: Arm['trial']['replay']['outcomes'][number]) {
  const cost = (p: FirstProbe) => BigInt(p.input) + 2n * BigInt(p.fee);
  const difference = BigInt(chosen.minimum) * cost(first) - BigInt(first.minimum) * cost(chosen);
  const orders = grant.traces.filter((o) => o.wallet === chosen.wallet);
  assert(orders[0]?.quotedAt === chosen.at && orders[0].side === 'buy');
  const next = orders.findIndex((o, i) => i > 0 && o.side === 'buy');
  const lot = next < 0 ? orders : orders.slice(0, next);
  const last = lot.at(-1)!;
  return {
    difference,
    finalHours: last.side === 'sell' && last.status === 'filled' && last.due >= chosen.startMs + (HOURS - 6) * HOUR,
    network: lot.reduce((n, o) => n + (o.status === 'pending' ? 0n : BigInt(o.fee)), 0n),
  };
}

/** Count only signed early orders, following each lot through the last
 * partial sale. Group activation requires positive cash at both levels. */
export function signedLots(pairs: readonly Pair[]) {
  const rows = pairs.flatMap(({ control, action }) => {
    const probes = Map.groupBy(action.probes, (p) => p.startMs);
    return action.trial.replay.outcomes.flatMap((g, i) => {
      const bids = probes.get(g.startMs) ?? [];
      const p = bids.find((p) => p.added);
      if (!p) return [];
      const result = firstCycle(p, g);
      return [
        {
          ...result,
          ...lotTiming(bids[0], p, g),
          startMs: g.startMs,
          idle: !control.replay.outcomes[i].traces.length,
          groupPositive: g.rows.reduce((n, w) => n + units(w.cashXor), 0n) > 0n,
          immediate: bids[0] === p,
          elapsed: p.at - bids[0].at,
        },
      ];
    });
  });
  const summary = (group: typeof rows) => {
    const count = (key: 'immediate' | 'filled' | 'failed' | 'pending' | 'positive' | 'open' | 'nonpositive') =>
      group.filter((r) => r[key]).length;
    return {
      orders: group.length,
      dates: new Set(group.map((r) => r.startMs)).size,
      immediate: count('immediate'),
      meanToOrderMs: group.length ? group.reduce((n, r) => n + r.elapsed, 0) / group.length : null,
      deferredPrice: {
        improved: group.filter((r) => !r.immediate && r.difference > 0n).length,
        unchanged: group.filter((r) => !r.immediate && !r.difference).length,
        worsened: group.filter((r) => !r.immediate && r.difference < 0n).length,
      },
      closedInFinalSixHours: group.filter((r) => r.finalHours && (r.positive || r.nonpositive)).length,
      networkFeesXor: xor(group.reduce((n, r) => n + r.network, 0n)),
      filled: count('filled'),
      failed: count('failed'),
      pending: count('pending'),
      open: count('open'),
      positive: count('positive'),
      nonpositive: count('nonpositive'),
      positiveLotAndGroup: group.filter((r) => r.positive && r.groupPositive).length,
      failedSales: group.reduce((n, r) => n + r.failedSales, 0),
      cashXor: xor(group.reduce((n, r) => n + r.cash, 0n)),
    };
  };
  return {
    all: summary(rows),
    idle: summary(rows.filter((r) => r.idle)),
    trading: summary(rows.filter((r) => !r.idle)),
  };
}

/** Score substitute availability on all wait opportunities. Test the
 * immediate profit estimate only when the model and first arm saw the
 * identical first bid including estimated lag. Use realized depth only here. */
function forecasts(runs: Run[]) {
  const observations = runs.flatMap(({ control, wait, model, first }) => {
    assert(first);
    const history = substituteHistory(wait);
    const firstBids = new Map(first.probes.map((p) => [p.startMs, p]));
    const indices = Map.groupBy(
      model.probes.map((p, i) => ({ p, i })),
      ({ p }) => p.startMs
    );
    return control.replay.outcomes.flatMap((g, j) => {
      const { startMs } = g;
      if (!g.rows[0].accepted) return [];
      const outcome = history.find((r) => r.startMs === startMs);
      const { replaced, groups } = substituteOdds(history, g.rows[0]);
      const availability = outcome
        ? { startMs, probability: (replaced + 1) / (groups + 2), event: outcome.replaced }
        : null;
      const probes = indices.get(startMs) ?? [];
      const scores = probes.map(({ i }) => model.scores[i]);
      const reasons = scores.map((s) => {
        const key = ['profit', 'concentration', 'inventory', 'wait', 'enter'].find(
          (k) => k === s.full.reason || k === s.half.reason
        );
        assert(key);
        return key;
      });
      const bid = firstBids.get(startMs),
        p = probes[0]?.p;
      const matched =
        bid &&
        p &&
        (['at', 'wallet', 'input', 'minimum', 'quoteX', 'quoteT', 'action', 'estimateMs'] as const).every(
          (k) => bid[k] === p[k]
        );
      const depth = control.replay.schedule.depth === 50 ? 'half' : 'full';
      const immediate =
        bid && matched
          ? {
              startMs,
              probability: scores[0][depth].now.winBps / 10000,
              event: firstCycle(bid, first.trial.replay.outcomes[j]).positive,
            }
          : null;
      const chosen = probes.find(({ p }) => p.added);
      const selected = chosen
        ? {
            startMs,
            probability: model.scores[chosen.i][depth].now.winBps / 10000,
            event: firstCycle(chosen.p, model.trial.replay.outcomes[j]).positive,
          }
        : null;
      return [{ idle: !g.traces.length, availability, immediate, selected, reasons }];
    });
  });
  const score = (rows: typeof observations) => {
    const reasons = rows.flatMap((r) => r.reasons);
    return {
      groups: rows.length,
      withQuote: rows.filter((r) => r.reasons.length).length,
      probes: reasons.length,
      reasons: Object.fromEntries(
        ['profit', 'concentration', 'inventory', 'wait', 'enter'].map((k) => [k, reasons.filter((r) => r === k).length])
      ),
      availability: probabilityScore(rows.flatMap((r) => r.availability ?? [])),
      immediate: probabilityScore(rows.flatMap((r) => r.immediate ?? [])),
      selected: probabilityScore(rows.flatMap((r) => r.selected ?? [])),
    };
  };
  return { idle: score(observations.filter((r) => r.idle)), trading: score(observations.filter((r) => !r.idle)) };
}

/** Keep whole grants together when removing the largest source of incremental cash. */
function primary(runs: Run[], arm: 'model' | 'wait' | 'first') {
  const pairs = runs.map((r) => {
    const action = r[arm];
    assert(action);
    return { control: r.control, active: action.trial, action };
  });
  const economics = summarizeAdmissions(pairs),
    groups = firstGroups(pairs);
  const { before, after } = economics;
  const delta = units(after.totalCashXor) - units(before.totalCashXor);
  assert.equal(delta, units(groups.idle.deltaXor) + units(groups.trading.deltaXor));
  const starts = after.starts.map((s, i) => {
    assert.equal(s.startMs, before.starts[i].startMs);
    return { ...s, delta: units(s.totalCashXor) - units(before.starts[i].totalCashXor) };
  });
  const best = starts.reduce((a, b) => (a.delta >= b.delta ? a : b));
  return {
    economics,
    groups,
    lots: signedLots(pairs),
    meanDeltaXor: xor(delta / BigInt(after.paths)),
    bestStartMs: best.startMs,
    meanDeltaWithoutBestXor: xor((delta - best.delta) / BigInt(after.paths - best.paths)),
    starts: starts.map(({ startMs, delta }) => ({ startMs, deltaXor: xor(delta) })),
  };
}

/** The other clocks and daily overlapping grants never vote on promotion. */
function diagnostic({ control, model, wait, kind }: Run) {
  const rows = (t: Arm['trial']) => t.replay.outcomes.flatMap((g) => g.rows);
  const summarize = (action: Arm) => {
    const { cash, delta } = cohortComparison(rows(control), rows(action.trial));
    const { idle } = firstGroups([{ control, active: action.trial }]);
    const lots = signedLots([{ control, action }]);
    return { delta, cash, idleGroups: idle.groups, activated: idle.activated, idleDeltaXor: idle.deltaXor, lots };
  };
  return { kind, users: control.replay.schedule.users, wait: summarize(wait), model: summarize(model) };
}

/** Compare the mechanically delayed opportunity with both immediate
 * intervention and the policy that can choose to keep waiting. */
export function timingReport(source: string) {
  const runs = auditedTiming(source);
  const book = (carry: boolean) => {
    const all = runs.filter((r) => r.control.replay.carry === carry);
    const matched = all.filter((r) => r.kind === 'primary');
    const pairs = matched.map((r) => {
      assert(r.first);
      return { ...r, first: r.first };
    });
    return {
      first: primary(matched, 'first'),
      wait: primary(matched, 'wait'),
      model: primary(matched, 'model'),
      comparison: timingPairs(pairs),
      forecasts: forecasts(matched),
      diagnostics: all.filter((r) => r.kind !== 'primary').map(diagnostic),
    };
  };
  const ordinary = book(false),
    persistent = book(true);
  const tradingImproved = [ordinary, persistent].every(
    (b) => b.model.economics.passed === 24 && b.model.lots.idle.positiveLotAndGroup > 0
  );
  return { tradingImproved, ordinary, persistent };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length === 2 && args[0] === '--pack') process.stdout.write(packSecond(args[1]));
  else {
    assert.equal(args.length, 1);
    process.stdout.write(JSON.stringify(timingReport(args[0]), null, 2) + '\n');
  }
}
