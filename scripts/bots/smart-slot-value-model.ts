/** Development-only pricing of the group's one early signature. Match
 * ordinary orders with and without the slot using expired calendars only. */
import assert from 'node:assert/strict';
import {
  blockedValue,
  displacementForecast,
  displacementHistory,
  pastGroup,
  replayRecovery,
  type Proposal,
} from './smart-displacement-model';
import { reservedRegimes } from './smart-displacement-slot';
import type { firstTrial } from './smart-first-group-study';
import type { queueStudy } from './smart-queue-study';
import type { Label, Regime } from './smart-regime-odds-model';
import { HOUR, HOURS, units } from './smart-validation-replay';

type Control = ReturnType<typeof firstTrial>['trial'];
type Grant = Control['replay']['outcomes'][number];
type Scope = Parameters<typeof displacementHistory>[1];
type Past = ReturnType<typeof pastGroup>;
type Use = { regime: Regime; elapsedMs: number; difference: bigint };
type Pair = { ordinary: Past; checks: number[]; use?: Use };

/** Calculate the after-fee benefit of enabling the reference rule for
 * this group, including any ordinary substitutes in the disabled replay. */
export function slotBenefit(enabled: Grant, disabled: Grant) {
  assert(enabled.startMs === disabled.startMs && enabled.rows.length === disabled.rows.length);
  return enabled.rows.reduce((net, w, i) => {
    const other = disabled.rows[i];
    for (const key of ['startMs', 'wallet', 'accepted', 'panel', 'phase', 'scenario', 'arm'] as const)
      assert.equal(w[key], other[key]);
    return net + units(w.cashXor) - units(other.cashXor);
  }, 0n);
}

/** Only the dated header can be consulted before checking maturity.
 * Disabled trials are stored only where the reference exercised its slot.
 * Else the two paths are identical by construction. */
export function slotHistory(
  control: Control,
  blocked: ReturnType<typeof queueStudy>,
  labels: readonly Label[],
  scope: Scope
) {
  const history = displacementHistory(control, scope);
  const pairs: Pair[] = history.map((past) => {
    const start = past.startMs;
    assert(start + HOURS * HOUR <= scope.startMs);
    const watches = control.checks.filter((c) => c.startMs === start);
    const checks = watches.map((c) => c.at - start);
    const exercise = watches.filter((c) => c.advanced);
    const disabled = blocked.replay.outcomes.find((g) => g.startMs === start);
    assert.equal(exercise.length, Number(!!disabled));
    if (!disabled) return { ordinary: past, checks };
    const enabled = control.replay.outcomes.find((g) => g.startMs === start)!;
    const c = exercise[0];
    return {
      ordinary: pastGroup(disabled),
      checks,
      use: { regime: c.state.regime, elapsedMs: c.at - start, difference: slotBenefit(enabled, disabled) },
    };
  });
  return {
    history,
    pairs,
    users: control.replay.schedule.users,
    regimes: reservedRegimes(labels, scope.panel, scope.startMs),
  };
}

type Sample = ReturnType<typeof slotHistory>;

/** Estimate exercise probability from remaining first watches, capped
 * at a single use. Only uses in currently eligible directions contribute.
 * Keep signed group differences and floor the conditional mean at zero. */
export function continuationValue(
  atRisk: readonly Pair[],
  regimes: readonly Regime[],
  elapsedMs: number,
  remaining: number
) {
  assert(Number.isSafeInteger(remaining) && remaining >= 0 && remaining <= 10);
  let exposed = 0,
    uses = 0,
    positive = 0,
    gross = 0n,
    wait = 0;
  for (const { ordinary, checks, use } of atRisk) {
    const fresh = ordinary.users - checks.filter((at) => at < elapsedMs).length;
    assert(fresh >= 0 && remaining <= ordinary.users);
    exposed += fresh;
    if (!use || !regimes.includes(use.regime)) continue;
    assert(use.elapsedMs >= elapsedMs && fresh > 0);
    uses++;
    gross += use.difference;
    if (use.difference > 0n) positive++;
    wait += use.elapsedMs - elapsedMs;
  }
  const possible = !!remaining && !!regimes.length;
  const supported = !possible || exposed > 0;
  const p = BigInt(Math.min(uses * remaining, exposed)),
    scale = BigInt(exposed || 1);
  const cost = p * (gross > 0n ? gross : 0n),
    denominator = scale * BigInt(uses || 1);
  return {
    cost,
    denominator,
    stats: {
      remaining,
      exposed,
      uses,
      positive,
      supported,
      chanceBps: supported ? Number((10000n * p) / scale) : null,
      conditionalCash: uses ? String(gross / BigInt(uses)) : null,
      waitMs: uses ? Math.floor(wait / uses) : null,
      value: supported ? String(cost / denominator) : null,
    },
  };
}

/** Retain the old screen. Reprice temporary contention on ordinary
 * orders alone before charging for permanent loss of the early option.
 * Do not add the two overlapping estimates of displacement together. */
export function slotForecast(q: Proposal, sample: Sample, remaining: number) {
  const { history, pairs, users, regimes } = sample;
  assert(pairs.length === history.length && remaining <= users);
  const baseline = displacementForecast(q, history);
  const atRisk = pairs.filter((pair, i) => {
    assert(pair.ordinary.startMs === history[i].startMs && pair.ordinary.users === users);
    return history[i].wallets.every((w) => w.at >= q.elapsedMs);
  });
  assert.equal(atRisk.length, baseline.atRisk);
  const future = continuationValue(atRisk, regimes, q.elapsedMs, remaining);
  let mass = 0n,
    cash = 0n,
    occupied = 0n;
  const pool = BigInt(users * atRisk.length);
  for (const group of history) {
    if (!group.wallets.length) continue;
    const weight = 2520n / BigInt(group.wallets.length);
    for (const w of group.wallets) {
      const lot = replayRecovery(q, w);
      mass += weight;
      cash += lot.cash * weight;
      for (const { ordinary } of atRisk)
        occupied += weight * blockedValue(ordinary, q.elapsedMs, lot.buyMs, lot.busyMs);
    }
  }
  const scale = pool * mass;
  const net = (cash * pool - occupied) * future.denominator - future.cost * scale;
  const reason =
    baseline.reason !== 'enter'
      ? baseline.reason
      : !future.stats.supported
        ? 'unpriced'
        : net <= 0n
          ? 'reserve'
          : 'enter';
  return {
    baseline,
    regimes,
    ...future.stats,
    temporary: scale ? String(occupied / scale) : null,
    increment: scale && future.stats.supported ? String(net / (scale * future.denominator)) : null,
    reason,
  };
}
