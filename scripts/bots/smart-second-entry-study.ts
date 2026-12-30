/** Compare a maximum of one or two early entries in each shared grant.
 * In a calibration snapshot run smart-second-entry-study.ts OUTPUT [PART COUNT]. */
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
import type { WalletLedger } from './smart-cohort-ledger';
import { cohortPanels } from './smart-cohort-panels';
import { phaseReplay } from './smart-cohort-phase';
import type { QueueCase } from './smart-queue-study';
import { oddsManifest, type oddsStudy, type oddsTrial } from './smart-regime-odds-study';
import { immediateCases } from './smart-requote-immediate';
import { withRequoteLedger } from './smart-requote-study';
import { applyStudyPatch } from './smart-sizing-validation';

const root = 'docs/reports/smart-second-entry/',
  prior = 'docs/reports/smart-regime-odds/';
type Experiment = { base: number; kind: 'primary' | 'normal' | 'slow' | 'hour' | 'rolling'; design: QueueCase };
type Trial = ReturnType<typeof oddsTrial>;
type Simulate = (...args: [...Parameters<typeof oddsTrial>, 1 | 2]) => Trial;
type Reference = ReturnType<typeof oddsStudy>;
const study = 'smart-regime-odds-study.ts';

/** Bind the exact previous source and wait-only histories as well as the cap patch. */
export function entryManifest() {
  return [
    root + 'protocol.md',
    prior + 'protocol.sha256',
    prior + 'evidence.sha256',
    prior + 'replay.ndjson.gz',
    'scripts/bots/' + study,
    'scripts/bots/smart-regime-odds-model.ts',
    'scripts/bots/smart-second-study.patch',
    'scripts/bots/smart-second-entry-study.ts',
    'scripts/bots/smart-second-entry-activity.ts',
    'scripts/bots/smart-admission-economics.ts',
    'scripts/bots/smart-cohort-metrics.ts',
  ]
    .map((file) => createHash('sha256').update(readFileSync(file)).digest('hex') + '  ' + file + '\n')
    .join('');
}

/** Keep the original scenario order. At half depth and the larger haircut,
 * test three receipt profiles and a separate overlapping-start diagnostic. */
export function entryCases() {
  const cases: Experiment[] = [];
  for (const [base, design] of immediateCases().entries()) {
    cases.push({ base, design, kind: 'primary' });
    const s = design.schedule;
    if (s.seed !== 17 || s.haircut !== 50 || s.depth !== 50) continue;
    for (const kind of ['normal', 'slow', 'hour', 'rolling'] as const) {
      const schedule = {
        ...s,
        primary: false,
        name: kind + '-' + s.name,
        profile: kind === 'rolling' ? s.profile : kind,
        calendar: kind === 'rolling' ? ('daily' as const) : ('primary' as const),
      };
      cases.push({ base, kind, design: { ...design, schedule } });
    }
  }
  assert.equal(cases.length, 64);
  return cases;
}

/** Distribute entire calendars by approximate wallet-hours, independently
 * of outcomes. Rolling histories are much longer than disjoint calendars. */
export function entryParts(count: number) {
  const jobs = entryCases().map(({ design, kind }, i) => ({
    i,
    weight: design.schedule.users * (kind === 'rolling' ? 163 : 14) * (kind === 'primary' ? 3 : 2),
  }));
  assert(Number.isInteger(count) && count > 0 && count <= jobs.length);
  const parts = Array.from({ length: count }, () => ({ load: 0, indices: [] as number[] }));
  for (const job of jobs.sort((a, b) => b.weight - a.weight || a.i - b.i)) {
    const part = parts.reduce((a, b) => (a.load <= b.load ? a : b));
    part.indices.push(job.i);
    part.load += job.weight;
  }
  return parts.map((p) => p.indices);
}

/** Read only the sealed development replay. No reference outcome or
 * decision enters the policy, only the calendar-filtered historical labels. */
export function entryReferences(): Reference[] {
  assert.equal(entryManifest(), readFileSync(root + 'protocol.sha256', 'utf8'));
  assert.equal(oddsManifest(), readFileSync(prior + 'protocol.sha256', 'utf8'));
  const lines = gunzipSync(readFileSync(prior + 'replay.ndjson.gz'), { maxOutputLength: 128 * 1024 * 1024 })
    .toString()
    .trimEnd()
    .split('\n');
  const cases = immediateCases();
  assert.equal(lines.length, cases.length);
  return lines.map((line, i) => {
    const r: Reference = JSON.parse(line);
    assert.deepEqual(r.regime.replay.schedule, cases[i].schedule);
    assert.equal(r.regime.replay.carry, cases[i].carry);
    assert.deepEqual(r.pooled.replay, r.regime.replay);
    return r;
  });
}

/** Load the patched study in a private directory. All chain, queue and
 * market logic comes from the same verified engine as the one-entry arm. */
export function withEntryLimit<T>(work: (trial: Simulate) => T) {
  const seal = entryManifest();
  assert.equal(seal, readFileSync(root + 'protocol.sha256', 'utf8'));
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smart-second-')));
  try {
    copyFileSync(join('scripts/bots', study), join(dir, study));
    for (const name of [
      'cohort-carry',
      'cohort-panels',
      'cohort-phase',
      'queue-audit',
      'queue-study',
      'regime-odds-model',
      'requote-audit',
      'requote-immediate',
      'requote-outcomes',
      'requote-study',
      'resilience-rule',
      'validation-replay',
    ]) {
      const file = 'smart-' + name + '.ts';
      symlinkSync(resolve('scripts/bots', file), join(dir, file));
    }
    const pins = Object.fromEntries(
      seal
        .trimEnd()
        .split('\n')
        .map((line) => [line.slice(66), line.slice(0, 64)])
    );
    applyStudyPatch(dir, 'second-study', pins);
    const trial: Simulate = createRequire(import.meta.url)(join(dir, study)).oddsTrial;
    const result = work(trial);
    assert.equal(entryManifest(), seal);
    return result;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Both limits start from independent wallets and share the original
 * matured wait labels. Exclude all phase-zero starts from the rolling arm. */
export function secondEntry(
  trial: Simulate,
  play: typeof phaseReplay,
  run: WalletLedger,
  data: ReturnType<typeof cohortPanels>,
  item: Experiment,
  reference: Reference
) {
  const { kind, design } = item;
  const market = kind === 'rolling' ? { ...data, grants: data.grants.filter((g) => g.phase !== 0) } : data;
  const simulate = (limit: 1 | 2, arm: 'regime' | 'pooled') =>
    trial(play, run, market, design, arm, reference.labels, limit);
  const control = simulate(1, 'regime');
  if (kind === 'primary')
    assert(JSON.stringify(control) === JSON.stringify(reference.regime), 'One-entry reference changed');
  const active = simulate(2, 'regime');
  const pooled = kind === 'primary' ? simulate(2, 'pooled') : undefined;
  return { kind, control, active, pooled };
}

/** Reproduce complete schedules without overwriting outputs. */
export function runSecondEntry(out: string, part = 0, count = 1) {
  const indices = entryParts(count)[part];
  assert(indices && Number.isInteger(part));
  const cases = entryCases(),
    references = entryReferences(),
    data = cohortPanels();
  mkdirSync(out, { recursive: true });
  withEntryLimit((trial) =>
    withRequoteLedger((run) =>
      withCarryReplay((carry) => {
        for (const i of indices) {
          const item = cases[i];
          const result = secondEntry(
            trial,
            item.design.carry ? carry : phaseReplay,
            run,
            data,
            item,
            references[item.base]
          );
          writeFileSync(join(out, i + '.json'), JSON.stringify(result) + '\n', { flag: 'wx' });
        }
      })
    )
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--manifest') process.stdout.write(entryManifest());
  else {
    assert(args.length === 1 || args.length === 3);
    runSecondEntry(args[0], ...args.slice(1).map(Number));
  }
}
