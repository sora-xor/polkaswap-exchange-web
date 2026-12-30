/** Model first orders in still-idle grants before any wallet has signed.
 * Run in a private calibration snapshot with OUTPUT [PART COUNT] or --manifest. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { withCarryReplay } from './smart-cohort-carry';
import { cohortSources, type WalletLedger } from './smart-cohort-ledger';
import { cohortPanels } from './smart-cohort-panels';
import { phaseReplay } from './smart-cohort-phase';
import { queueManifest, queueStudy, type QueueCase } from './smart-queue-study';
import { requoteManifest, type RequoteCheck } from './smart-requote-study';
import { groupChance, firstForecast, type FirstHistory } from './smart-first-group-model';
import type { nextOpening } from './smart-next-rule';
import { advanceRegime, regimeOdds, watchRegime, type Label } from './smart-regime-odds-model';
import type { oddsTrial } from './smart-regime-odds-study';
import { exitSupport } from './smart-resilience-rule';
import { entryCases, entryParts, entryReferences, type secondEntry } from './smart-second-entry-study';
import { auditQueue } from './smart-queue-audit';
import { auditRequote } from './smart-requote-audit';
import type { screenOpening } from './smart-unwind-rule';
import { HOUR, HOURS } from './smart-validation-replay';
import { spacingManifest } from './smart-rotate-spacing';
import { rotationManifest } from './smart-rotate-study';
import { applyStudyPatch } from './smart-sizing-validation';

const folder = 'docs/reports/smart-first-group/';

const prior = 'docs/reports/smart-second-entry/';
type Case = ReturnType<typeof entryCases>[number];
type Trial = ReturnType<typeof oddsTrial>;
type Mode = 'observe' | 'model' | 'first';
export type FirstProbe = {
  startMs: number;
  wallet: number;
  at: number;
  input: string;
  minimum: string;
  fee: string;
  quoteX: string;
  quoteT: string;
  action: 'pass' | 'watch';
  estimateMs: number;
  forecast: ReturnType<typeof firstForecast>;
  added: boolean;
};

/** Bind the policy, new ledger overlay, reference decisions and economic tests. */
export function firstManifest() {
  return [
    folder + 'protocol.md',
    prior + 'protocol.sha256',
    prior + 'evidence.sha256',
    prior + 'replay.ndjson.gz',
    'docs/reports/smart-requote/protocol.sha256',
    ...[
      'first-group-model.ts',
      'first-group-study.ts',
      'first-group-metrics.ts',
      'firstgroup-study.patch',
      'firstgroup-ledger.patch',
      'second-entry-study.ts',
      'regime-odds-model.ts',
      'next-model.ts',
      'defer-model.ts',
      'joint-model.ts',
      'horizon-model.ts',
      'admission-economics.ts',
      'cohort-metrics.ts',
    ].map((f) => 'scripts/bots/smart-' + f),
  ]
    .map((f) => createHash('sha256').update(readFileSync(f)).digest('hex') + '  ' + f + '\n')
    .join('');
}

/** Read the one-entry comparator only for retrospective verification.
 * Neither observations nor simulated outcomes here enter the new rule. */
export function firstControls() {
  assert.equal(firstManifest(), readFileSync(folder + 'protocol.sha256', 'utf8'));
  const cases = entryCases();
  const lines = gunzipSync(readFileSync(prior + 'replay.ndjson.gz'), { maxOutputLength: 128 * 1024 * 1024 })
    .toString()
    .trimEnd()
    .split('\n');
  assert.equal(lines.length, cases.length);
  return lines.map((line, i) => {
    const r: ReturnType<typeof secondEntry> = JSON.parse(line);
    assert.equal(r.kind, cases[i].kind);
    assert.deepEqual(r.control.replay.schedule, cases[i].design.schedule);
    assert.equal(r.control.replay.carry, cases[i].design.carry);
    return r.control;
  });
}

/** Only the private historical engine receives the probe callback. */
export function withFirstLedger<T>(work: (run: WalletLedger) => T) {
  const prior = 'docs/reports/smart-rotate/';
  const verified = () => {
    const seal = firstManifest();
    assert.equal(seal, readFileSync(folder + 'protocol.sha256', 'utf8'));
    const requote = requoteManifest();
    assert.equal(requote, readFileSync('docs/reports/smart-requote/protocol.sha256', 'utf8'));
    const queue = queueManifest();
    assert.equal(queue, readFileSync('docs/reports/smart-queue/protocol.sha256', 'utf8'));
    assert.equal(rotationManifest(), readFileSync(prior + 'protocol.sha256', 'utf8'));
    assert.equal(spacingManifest(), readFileSync(prior + 'spacing.sha256', 'utf8'));
    return Object.fromEntries(
      (seal + requote + queue)
        .trimEnd()
        .split('\n')
        .map((line) => [line.slice(66), line.slice(0, 64)])
    );
  };
  const pins = verified();
  cohortSources();
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smart-first-group-')));
  try {
    const loader = 'smart-cohort-ledger.ts';
    copyFileSync(join('scripts/bots', loader), join(dir, loader));
    for (const name of ['smart-feecover-ledger.ts', 'smart-sizing-validation.ts'])
      symlinkSync(resolve('scripts/bots', name), join(dir, name));
    applyStudyPatch(dir, 'queue-study', pins);
    applyStudyPatch(dir, 'requote-study', pins);
    applyStudyPatch(dir, 'firstgroup-study', pins);
    const patched: (fn: typeof work, hashes: Record<string, string>) => T = createRequire(import.meta.url)(
      join(dir, loader)
    ).withCohortLedger;
    const result = patched(work, pins);
    assert.deepEqual(verified(), pins);
    return result;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Reproduce the one-entry rule. In model and first modes, one new
 * signature can also spend that same slot, exclusively before any group
 * submission. First is a benchmark to measure the cost of indiscriminate
 * entries. Only the first fresh eligible quote in each hour is scored. */
export function firstTrial(
  play: typeof phaseReplay,
  run: WalletLedger,
  data: ReturnType<typeof cohortPanels>,
  design: QueueCase,
  labels: readonly Label[],
  mode: Mode
) {
  const { schedule: s } = design;
  assert(design.policy === 'guard' && design.mode === 'spaced');
  const pastGroups: FirstHistory[] = [];
  const groups = new Map(
    data.grants.map((g) => [
      g.startMs,
      {
        history: { startMs: g.startMs, panel: g.panel, phase: g.phase } as FirstHistory,
        next: 0,
        busy: false,
        used: false,
        hour: -1,
      },
    ])
  );
  const checks: Trial['checks'] = [],
    probes: FirstProbe[] = [];
  const monitor: WalletLedger = function* (m, c, from, to, r, p, v, opts) {
    const startMs = m.timestamps[from];
    const group = groups.get(startMs)!;
    const wallet = group.next++;
    assert(wallet < s.users);
    if (!wallet) pastGroups.push(group.history);
    const { panel, phase } = group.history;
    const past = labels.filter((row) => row.panel === panel && row.startMs + HOURS * HOUR <= startMs);
    let checked = false;
    const advanceWatch = (
      offer: Parameters<typeof screenOpening>[0] | ReturnType<typeof screenOpening>,
      xs: readonly bigint[],
      ts: readonly bigint[],
      terms: Parameters<typeof screenOpening>[3]
    ) => {
      if (group.busy) return false;
      const { at, input, minimum, fee, timing, estimateMs } = offer;
      const action = timing.action;
      assert(!offer.admitted && (action === 'watch' || action === 'pass') && timing.from === undefined);
      assert(terms.opening && terms.remainingMs - HOUR === m.timestamps[to - 1] - at && terms.remainingMs > 25 * HOUR);
      const decision = offer as ReturnType<typeof nextOpening>;
      assert('next' in decision);
      const { next } = decision;
      assert(next && BigInt(fee) === terms.costs.buyFee && BigInt(input) <= BigInt(offer.limit!));
      const { x, t, costs } = terms;
      const quote = { startMs, wallet, at, input, minimum, fee, quoteX: String(x), quoteT: String(t) };
      let watch: Trial['checks'][number] | undefined;
      if (!checked && action === 'watch') {
        const state = watchRegime(xs, ts, x, t);
        const odds = regimeOdds(past, panel, startMs, state.regime);
        const evidence = exitSupport(BigInt(input), BigInt(minimum), costs, xs, ts, 0n, false, 500n);
        const supported = !next.veto && !!evidence?.confirmed;
        const advanced = advanceRegime(odds, supported, group.used, 'regime');
        watch = {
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
        };
        checks.push(watch);
        checked = true;
        if (advanced) {
          group.used = true;
          return true;
        }
      }
      const hour = Math.floor((at - startMs) / HOUR);
      if (
        group.history.firstMs !== undefined ||
        group.used ||
        group.hour === hour ||
        next.veto ||
        ('unwind' in decision && decision.unwind?.decision === 'veto')
      )
        return false;
      group.hour = hour;
      const forecast = firstForecast(next, groupChance(pastGroups, group.history, at), costs.sellFee);
      const added = mode === 'first' || (mode === 'model' && forecast.enter);
      probes.push({ ...quote, action, estimateMs, forecast, added });
      if (added) {
        group.used = true;
        if (watch) watch.advanced = watch.forecast.advance = true;
      }
      return added;
    };
    const options = { ...opts, advanceWatch };
    const actor = run(m, c, from, to, r, p, v, options);
    let step = actor.next();
    while (!step.done) {
      const e = step.value;
      const buy = e.kind === 'order' && e.side === 'buy';
      if (buy) {
        assert(!group.busy);
        group.busy = true;
        group.history.firstMs ??= e.at;
      }
      const receipt = yield e;
      if (buy && receipt) group.busy = false;
      step = actor.next(receipt);
    }
    return step.value;
  };
  const result = queueStudy(play, monitor, data, design);
  const trial: Trial = { ...result, checks, arm: 'regime', mode: 'active' };
  auditQueue(trial.replay, trial.denials);
  const verifyWatch = auditRequote as (
    t: ReturnType<typeof queueStudy> & {
      mode: 'active' | 'shadow';
      checks: (Omit<RequoteCheck, 'forecast'> & { forecast: { advance: boolean } })[];
    }
  ) => void;
  verifyWatch(trial);
  return { trial, probes };
}

/** Rebuild the control exactly. Keep the extra benchmark on the primary
 * calendars and do not mix overlapping dates with the primary comparison. */
export function firstStudy(
  play: typeof phaseReplay,
  run: WalletLedger,
  data: ReturnType<typeof cohortPanels>,
  item: Case,
  labels: readonly Label[],
  control: Trial
) {
  const { kind, design } = item;
  const market = kind === 'rolling' ? { ...data, grants: data.grants.filter((g) => g.phase !== 0) } : data;
  const simulate = (mode: Mode) => firstTrial(play, run, market, design, labels, mode);
  const shadow = simulate('observe');
  assert(JSON.stringify(shadow.trial) === JSON.stringify(control), 'One-entry control diverged');
  const model = simulate('model');
  const first = kind === 'primary' ? simulate('first') : undefined;
  return { kind, observed: shadow.probes, model, first };
}

/** Each worker owns complete calendars. Refuse to overwrite a prior run. */
export function runFirstStudy(out: string, part = 0, count = 1) {
  const indices = entryParts(count)[part];
  assert(indices && Number.isInteger(part));
  const cases = entryCases(),
    references = entryReferences(),
    controls = firstControls(),
    data = cohortPanels();
  mkdirSync(out, { recursive: true });
  withFirstLedger((run) =>
    withCarryReplay((carry) => {
      for (const i of indices) {
        const item = cases[i];
        const record = firstStudy(
          item.design.carry ? carry : phaseReplay,
          run,
          data,
          item,
          references[item.base].labels,
          controls[i]
        );
        writeFileSync(join(out, i + '.json'), JSON.stringify(record) + '\n', { flag: 'wx' });
      }
    })
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--manifest') process.stdout.write(firstManifest());
  else {
    assert(args.length === 1 || args.length === 3);
    runFirstStudy(args[0], ...args.slice(1).map(Number));
  }
}
