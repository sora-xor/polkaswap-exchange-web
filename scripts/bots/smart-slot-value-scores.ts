/** Retrospective calibration on mechanical purchases. Keep forecasts
 * separate from the current grant's realized reference cash. */
import { firstCycle, probabilityScore } from './smart-first-group-scores';
import { slotConflict } from './smart-displacement-scores';
import { valueProbe, type auditedValueRuns } from './smart-slot-value-audit';
import { slotBenefit } from './smart-slot-value-model';
import { units, xor } from './smart-validation-replay';

type Run = ReturnType<typeof auditedValueRuns>[number];

/** Score every mechanical opportunity against the reference. Also report
 * the subset with identical observable terms before the early decision. */
export function slotScores(runs: readonly Run[]) {
  const attempts = runs.flatMap((run) => run.wait.probes.filter((p) => p.added).map((p) => ({ run, p })));
  const rows = attempts.flatMap(({ run, p }) => {
    const { observed, wait, control, blocked, labels } = run;
    const { startMs } = p;
    const prior = observed.filter((q) => q.startMs === startMs);
    // The mechanical arm has its own historical forecasts. Match observable
    // bid terms, clock and wallet, excluding those unused legacy scores.
    const same = prior[1];
    const fields = ['wallet', 'at', 'input', 'minimum', 'fee', 'quoteX', 'quoteT', 'action', 'estimateMs'] as const;
    const matched = !!same && fields.every((k) => same[k] === p[k]);
    const f = valueProbe(control, blocked, labels, wait.trial, p);
    const base = control.replay.outcomes.find((g) => g.startMs === startMs)!;
    const alternative = blocked.replay.outcomes.find((g) => g.startMs === startMs);
    const actual = alternative ? slotBenefit(base, alternative) : 0n;
    const exercised = control.checks.find((c) => c.startMs === startMs && c.advanced);
    const elapsed = exercised ? exercised.at - p.at : null;
    // First substitute only the realized exercise decision, leaving the
    // conditional payoff estimate intact. All remaining error is in sizing it.
    const expected = BigInt(f.conditionalCash ?? 0);
    const ifUsed = alternative && expected > 0n ? expected : 0n;
    const g = wait.trial.replay.outcomes.find((g) => g.startMs === startMs)!;
    const lot = firstCycle(p, g);
    const cash = (group: typeof g) => group.rows.reduce((n, w) => n + units(w.cashXor), 0n);
    const change = cash(g) - cash(base);
    const conflict = slotConflict(control, wait.trial, p);
    return [
      {
        startMs,
        matched,
        f,
        actual,
        ifUsed,
        elapsed,
        used: !!alternative,
        conflict,
        change,
        lotCash: lot.cash,
        positive: lot.positive,
        idle: !base.traces.length,
      },
    ];
  });
  const summarize = (group: typeof rows) => {
    const priced = group.filter((r) => r.f.value !== null);
    const sum = (f: (r: (typeof rows)[number]) => bigint) => xor(priced.reduce((n, r) => n + f(r), 0n));
    const avg = (f: (r: (typeof rows)[number]) => number) =>
      priced.length ? priced.reduce((n, r) => n + f(r), 0) / priced.length : null;
    const abs = (v: bigint) => (v < 0n ? -v : v);
    const times = priced.flatMap((r) =>
      r.elapsed !== null && r.f.waitMs !== null ? [{ predicted: r.f.waitMs, actual: r.elapsed }] : []
    );
    const delay = (key: 'predicted' | 'actual') =>
      times.length ? times.reduce((n, v) => n + v[key], 0) / times.length : null;
    const lots = priced.filter((r) => r.f.baseline.cash !== null);
    return {
      opportunities: group.length,
      priced: priced.length,
      dates: new Set(priced.map((r) => r.startMs)).size,
      signed: priced.filter((r) => r.f.reason === 'enter').length,
      historicalUses: avg((r) => r.f.uses),
      remainingWallets: avg((r) => r.f.remaining),
      noUseEvidence: priced.filter((r) => !r.f.uses).length,
      event: probabilityScore(
        priced.map((r) => ({ startMs: r.startMs, probability: r.f.chanceBps! / 10000, event: r.used }))
      ),
      forecastXor: sum((r) => BigInt(r.f.value!)),
      realizedXor: sum((r) => r.actual),
      exerciseErrorXor: sum((r) => r.ifUsed - BigInt(r.f.value!)),
      payoffErrorXor: sum((r) => r.actual - r.ifUsed),
      timed: times.length,
      meanForecastWaitMs: delay('predicted'),
      meanActualWaitMs: delay('actual'),
      pricedLots: lots.length,
      forecastLotXor: xor(lots.reduce((n, r) => n + BigInt(r.f.baseline.cash!), 0n)),
      realizedLotXor: xor(lots.reduce((n, r) => n + r.lotCash, 0n)),
      absoluteErrorXor: sum((r) => abs(BigInt(r.f.value!) - r.actual)),
      zeroValueErrorXor: sum((r) => abs(r.actual)),
      mechanicalLotWins: priced.filter((r) => r.positive).length,
      mechanicalGroupWins: priced.filter((r) => r.change > 0n).length,
      mechanicalDeltaXor: sum((r) => r.change),
      peerConflicts: priced.filter((r) => r.conflict?.peer).length,
    };
  };
  return {
    attempts: attempts.length,
    unmatched: rows.filter((r) => !r.matched).length,
    common: summarize(rows.filter((r) => r.matched)),
    different: summarize(rows.filter((r) => !r.matched)),
    all: summarize(rows),
    idle: summarize(rows.filter((r) => r.idle)),
    trading: summarize(rows.filter((r) => !r.idle)),
    accepted: summarize(rows.filter((r) => r.f.reason === 'enter')),
    declined: summarize(rows.filter((r) => r.f.reason !== 'enter')),
    byStart: Array.from(
      Map.groupBy(rows, (r) => r.startMs),
      ([startMs, group]) => ({ startMs, ...summarize(group) })
    ).sort((a, b) => a.startMs - b.startMs),
  };
}

/** Separate the exercised wallet's benefit from changes to other wallets.
 * These paired ledgers share initial histories. They cannot be compounded
 * into a hypothetical strategy that disables the slot on every start. */
export function realizedSlots(runs: readonly Run[]) {
  const events = runs.flatMap(({ control, blocked }) =>
    blocked.replay.outcomes.map((ordinary) => {
      const { startMs } = ordinary;
      const enabled = control.replay.outcomes.find((g) => g.startMs === startMs)!;
      const exercise = control.checks.find((c) => c.startMs === startMs && c.advanced)!;
      const owner = exercise.wallet;
      const buy = enabled.traces.find((o) => o.wallet === owner && o.quotedAt === exercise.at)!;
      const value = slotBenefit(enabled, ordinary);
      const own = units(enabled.rows[owner].cashXor) - units(ordinary.rows[owner].cashXor);
      const fees = enabled.rows.reduce((n, w, i) => n + units(w.feesXor) - units(ordinary.rows[i].feesXor), 0n);
      const change = (key: 'fills' | 'cycles' | 'failures') =>
        enabled.rows.reduce((n, w, i) => n + w[key] - ordinary.rows[i][key], 0);
      return {
        startMs,
        value,
        own,
        fees,
        lagMs: buy.due - buy.quotedAt,
        filled: buy.status === 'filled',
        ordinaryOwnerSigned: ordinary.traces.some((o) => o.wallet === owner),
        fills: change('fills'),
        cycles: change('cycles'),
        failures: change('failures'),
      };
    })
  );
  const summarize = (xs: typeof events) => {
    const sum = (key: 'fills' | 'cycles' | 'failures' | 'lagMs') => xs.reduce((n, x) => n + x[key], 0);
    const cash = (key: 'value' | 'own' | 'fees') => xs.reduce((n, x) => n + x[key], 0n);
    return {
      exercised: xs.length,
      filled: xs.filter((x) => x.filled).length,
      meanDelayMs: xs.length ? sum('lagMs') / xs.length : null,
      ownerAlsoSignedWithoutSlot: xs.filter((x) => x.ordinaryOwnerSigned).length,
      positive: xs.filter((x) => x.value > 0n).length,
      negative: xs.filter((x) => x.value < 0n).length,
      extraFills: sum('fills'),
      extraCycles: sum('cycles'),
      extraFailures: sum('failures'),
      extraFeesXor: xor(cash('fees')),
      ownerXor: xor(cash('own')),
      peersXor: xor(cash('value') - cash('own')),
      groupXor: xor(cash('value')),
    };
  };
  return {
    all: summarize(events),
    byStart: Array.from(
      Map.groupBy(events, (x) => x.startMs),
      ([startMs, xs]) => ({ startMs, ...summarize(xs) })
    ).sort((a, b) => a.startMs - b.startMs),
  };
}
