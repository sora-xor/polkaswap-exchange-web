/** Paper-only replacement study. In a private calibration snapshot run
 * smart-regime-odds-study.ts OUTPUT [PART COUNT] or --manifest. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { withCarryReplay } from './smart-cohort-carry';
import type { WalletLedger } from './smart-cohort-ledger';
import { cohortPanels } from './smart-cohort-panels';
import { phaseReplay } from './smart-cohort-phase';
import type { nextOpening } from './smart-next-rule';
import { auditQueue } from './smart-queue-audit';
import { queueStudy, type QueueCase } from './smart-queue-study';
import { advanceRegime, regimeOdds, watchRegime, type Label } from './smart-regime-odds-model';
import { auditRequote } from './smart-requote-audit';
import { immediateCases } from './smart-requote-immediate';
import { afterWait } from './smart-requote-outcomes';
import { withRequoteLedger, type RequoteCheck } from './smart-requote-study';
import { exitSupport } from './smart-resilience-rule';
import type { screenOpening } from './smart-unwind-rule';
import { HOUR, HOURS } from './smart-validation-replay';

type Arm = 'shadow' | 'pooled' | 'regime';
type Data = ReturnType<typeof cohortPanels>;
type Watch = Omit<RequoteCheck, 'forecast'> & {
  panel: string;
  phase: number;
  state: ReturnType<typeof watchRegime>;
  supported: boolean;
  forecast: ReturnType<typeof regimeOdds> & { advance: boolean };
};
const dir = 'docs/reports/smart-regime-odds/';

/** Pin the reference shadow, decision, paired design and scoring rules. */
export function oddsManifest() {
  return [
    dir + 'protocol.md',
    'docs/reports/smart-admission/evidence.sha256',
    'docs/reports/smart-admission/replay.ndjson.gz',
    ...[
      'admission-economics',
      'requote-outcomes',
      'requote-audit',
      'requote-immediate',
      'queue-audit',
      'regime-odds-study',
      'regime-odds-model',
      'regime-odds-scores',
    ].map((n) => 'scripts/bots/smart-' + n + '.ts'),
  ]
    .map((f) => createHash('sha256').update(readFileSync(f)).digest('hex') + '  ' + f + '\n')
    .join('');
}

/** Expose only the advance flag required by the original watch verifier. */
const verifyWatch = auditRequote as (
  trial: ReturnType<typeof queueStudy> & {
    mode: 'shadow' | 'active';
    checks: (Omit<RequoteCheck, 'forecast'> & { forecast: { advance: boolean } })[];
  }
) => void;

/** Keep each schedule and wallet history separate. The forecasting input
 * is fixed for a grant before its first quote. All timing, order-size,
 * approval, queue and receipt checks stay in the existing paper engine. */
export function oddsTrial(
  play: typeof phaseReplay,
  run: WalletLedger,
  data: Data,
  design: QueueCase,
  arm: Arm,
  history: readonly Label[]
) {
  const { schedule: s } = design;
  assert(design.policy === 'guard' && design.mode === 'spaced' && s.profile === 'mixed');
  assert(s.calendar === 'primary' || (s.calendar === 'daily' && arm === 'shadow' && !history.length));
  const grants = new Map(
    data.grants.map((g) => [g.startMs, { panel: g.panel, phase: g.phase, next: 0, busy: false, used: false }])
  );
  const checks: Watch[] = [];
  const monitor: WalletLedger = function* (m, c, from, to, r, p, v, opts) {
    const startMs = m.timestamps[from];
    const group = grants.get(startMs)!;
    const wallet = group.next++;
    assert(wallet < s.users);
    const { panel, phase } = group;
    const past = history.filter((row) => row.panel === panel && row.startMs + HOURS * HOUR <= startMs);
    let checked = false;
    const advanceWatch = (...args: Parameters<typeof screenOpening>) => {
      if (checked || group.busy) return false;
      const [offer, xs, ts, terms] = args;
      const { at, input, minimum, fee, timing } = offer;
      assert(!offer.admitted && timing.action === 'watch' && timing.from === undefined);
      assert(terms.opening && terms.remainingMs - HOUR === m.timestamps[to - 1] - at && terms.remainingMs > 25 * HOUR);
      const decision = offer as ReturnType<typeof nextOpening>;
      assert('next' in decision);
      const { next } = decision;
      assert(next && BigInt(fee) === terms.costs.buyFee && BigInt(input) <= BigInt(offer.limit!));
      const { x, t, costs } = terms;
      const state = watchRegime(xs, ts, x, t);
      const odds = regimeOdds(past, panel, startMs, state.regime);
      const evidence = exitSupport(BigInt(input), BigInt(minimum), costs, xs, ts, 0n, false, 500n);
      const supported = !next.veto && !!evidence?.confirmed;
      const advanced = advanceRegime(odds, supported, group.used, arm);
      if (advanced) group.used = true;
      checks.push({
        startMs,
        panel,
        phase,
        wallet,
        at,
        input,
        minimum,
        fee,
        quoteX: String(x),
        quoteT: String(t),
        state,
        supported,
        advanced,
        forecast: { ...odds, advance: advanced },
      });
      checked = true;
      return advanced;
    };
    const options = { ...opts, advanceWatch };
    const actor = run(m, c, from, to, r, p, v, options);
    let step = actor.next();
    while (!step.done) {
      const event = step.value;
      const buy = event.kind === 'order' && event.side === 'buy';
      if (buy) {
        assert(!group.busy);
        group.busy = true;
      }
      const receipt = yield event;
      if (buy && receipt) group.busy = false;
      step = actor.next(receipt);
    }
    return step.value;
  };
  const trial = queueStudy(play, monitor, data, design);
  const result = { ...trial, checks, arm, mode: arm === 'shadow' ? ('shadow' as const) : ('active' as const) };
  verifyWatch(result);
  auditQueue(result.replay, result.denials);
  return result;
}

/** Label a watch only from an unchanged control's first attempt. A paid
 * failure is signed. A fill that stays in DAI is not a profitable close. */
export function watchLabels(trial: ReturnType<typeof oddsTrial>): Label[] {
  assert(trial.arm === 'shadow');
  const grants = new Map(trial.replay.outcomes.map((g) => [g.startMs, g]));
  return trial.checks.map((c) => {
    const { startMs, panel, phase, wallet, at } = c;
    const g = grants.get(startMs)!;
    assert(!c.advanced && g.rows[wallet].panel === panel && g.rows[wallet].phase === phase);
    const r = afterWait(g, { startMs, wallet, at, net: (BigInt(c.input) * 994n) / 1000n });
    assert(r.clean && r.outcome !== 'pending');
    return {
      startMs,
      panel,
      phase,
      wallet,
      regime: c.state.regime,
      signed: r.signMs !== null,
      filled: r.fillMs !== null,
      positive: r.outcome === 'positive',
    };
  });
}

/** Generate a separate wait-only daily reference for this exact delay
 * schedule. Its phase-zero ledger must reproduce the disjoint control.
 * Archive compact labels and a digest instead of duplicating all quotes. */
export function oddsStudy(play: typeof phaseReplay, run: WalletLedger, data: Data, design: QueueCase) {
  assert(design.schedule.primary && design.schedule.calendar === 'primary');
  const daily = oddsTrial(
    play,
    run,
    data,
    { ...design, schedule: { ...design.schedule, calendar: 'daily', primary: false } },
    'shadow',
    []
  );
  const labels = watchLabels(daily);
  const trial = (arm: Arm) => oddsTrial(play, run, data, design, arm, labels);
  const shadow = trial('shadow');
  assert.equal(daily.replay.outcomes.length, 177);
  assert.deepEqual(
    daily.replay.outcomes.filter((g) => !g.rows[0].phase),
    shadow.replay.outcomes
  );
  assert.deepEqual(
    labels.filter((r) => !r.phase),
    watchLabels(shadow)
  );
  const trainingDigest = createHash('sha256').update(JSON.stringify(daily)).digest('hex');
  return { trainingDigest, labels, shadow, pooled: trial('pooled'), regime: trial('regime') };
}

/** Run full schedules in independent partitions without overwriting records. */
export function runOdds(out: string, part = 0, count = 1) {
  const cases = immediateCases();
  assert(
    cases.length === 48 &&
      Number.isInteger(part) &&
      Number.isInteger(count) &&
      part >= 0 &&
      part < count &&
      count <= cases.length
  );
  const seal = readFileSync(dir + 'protocol.sha256', 'utf8');
  assert.equal(oddsManifest(), seal);
  const data = cohortPanels();
  mkdirSync(out, { recursive: true });
  withRequoteLedger((run) =>
    withCarryReplay((carry) => {
      for (const [i, design] of cases.entries()) {
        if (i % count !== part) continue;
        const result = oddsStudy(design.carry ? carry : phaseReplay, run, data, design);
        writeFileSync(join(out, i + '.json'), JSON.stringify(result) + '\n', { flag: 'wx' });
      }
    })
  );
  assert.equal(oddsManifest(), seal);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--manifest') process.stdout.write(oddsManifest());
  else {
    assert(args.length === 1 || args.length === 3);
    runOdds(args[0], ...args.slice(1).map(Number));
  }
}
