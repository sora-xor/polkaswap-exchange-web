/** Development-only group timing experiment. From a calibration snapshot,
 * run with OUTPUT [PART COUNT] or --manifest to print the protocol pins. */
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
import { withCarryReplay } from './smart-cohort-carry';
import { cohortPanels } from './smart-cohort-panels';
import { phaseReplay } from './smart-cohort-phase';
import type { auditFirst } from './smart-first-group-audit';
import { withFirstLedger, type FirstProbe, type firstTrial } from './smart-first-group-study';
import { idleForecast, substituteOdds, type Substitute } from './smart-idle-timing-model';
import { entryCases, entryParts, entryReferences } from './smart-second-entry-study';
import { applyStudyPatch } from './smart-sizing-validation';
import { HOUR } from './smart-validation-replay';

const prefix = 'docs/reports/smart-idle-timing/';
const prior = 'docs/reports/smart-first-group/';
const study = 'smart-first-group-study.ts',
  audit = 'smart-first-group-audit.ts';
type Quote = Omit<Substitute, 'replaced'> & { at: number };
type Decide = (
  q: Quote,
  ...args: Parameters<typeof idleForecast> extends [...infer Inputs, unknown] ? Inputs : never
) => boolean;
type Simulate = (...args: [...Parameters<typeof firstTrial>, Decide]) => ReturnType<typeof firstTrial>;
type Verify = (...args: [...Parameters<typeof auditFirst>, (p: FirstProbe) => boolean]) => void;
type Case = ReturnType<typeof entryCases>[number];

/** Seal the decision rule, previous first-quote comparison and accounting. */
export function timingManifest() {
  return [
    prefix + 'protocol.md',
    prior + 'protocol.sha256',
    prior + 'evidence.sha256',
    prior + 'replay.ndjson.gz',
    'scripts/bots/' + study,
    'scripts/bots/' + audit,
    ...[
      'idle-timing-study.ts',
      'idle-timing-model.ts',
      'idletiming-study.patch',
      'first-group-metrics.ts',
      'first-group-scores.ts',
      'admission-economics.ts',
      'cohort-metrics.ts',
      'joint-model.ts',
      'defer-model.ts',
      'horizon-model.ts',
      'patience-rule.ts',
      'cohort-panels.ts',
    ].map((f) => 'scripts/bots/smart-' + f),
  ]
    .map((f) => createHash('sha256').update(readFileSync(f)).digest('hex') + '  ' + f + '\n')
    .join('');
}

/** Load a temporary copy of the sealed first-group study and audit. Retain
 * all previous checks except the predicate for spending the early slot. */
export function withTiming<T>(work: (simulate: Simulate, verify: Verify) => T) {
  const seal = timingManifest();
  assert.equal(seal, readFileSync(prefix + 'protocol.sha256', 'utf8'));
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smart-idle-timing-')));
  try {
    for (const file of [study, audit]) copyFileSync(join('scripts/bots', file), join(dir, file));
    for (const name of [
      'cohort-carry',
      'cohort-ledger',
      'cohort-panels',
      'cohort-phase',
      'queue-study',
      'requote-study',
      'first-group-model',
      'regime-odds-model',
      'resilience-rule',
      'second-entry-study',
      'queue-audit',
      'requote-audit',
      'validation-replay',
      'rotate-spacing',
      'rotate-study',
      'sizing-validation',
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
    applyStudyPatch(dir, 'idletiming-study', pins);
    const load = createRequire(import.meta.url);
    const result = work(load(join(dir, study)).firstTrial, load(join(dir, audit)).auditFirst);
    assert.equal(seal, timingManifest());
    return result;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Decline the first quote. Spend the opportunity only in the very next
 * signal hour. A rotation may change the wallet and the minute offset. */
export function waitOneHour() {
  const first = new Map<number, number>();
  return ({ startMs, at }: Pick<FirstProbe, 'startMs' | 'at'>) => {
    const hour = Math.floor((at - startMs) / HOUR);
    assert(hour >= 0 && hour < 311);
    if (!first.has(startMs)) first.set(startMs, hour);
    return hour === first.get(startMs)! + 1;
  };
}

/** The fixed waiting arm supplies only past substitute availability. Drop
 * groups without a probe. Do not expose any trade outcome or later price. */
export function substituteHistory(wait: ReturnType<typeof firstTrial>) {
  const quotes = Map.groupBy(wait.probes, (p) => p.startMs);
  const result: Substitute[] = [];
  for (const g of wait.trial.replay.outcomes) {
    const { panel, phase, accepted, startMs } = g.rows[0];
    const probes = quotes.get(startMs);
    if (!probes) continue;
    assert(accepted && !probes[0].added);
    result.push({ panel, phase, startMs, replaced: probes.some((p) => p.added) });
    quotes.delete(startMs);
  }
  assert.equal(quotes.size, 0);
  return result;
}

/** Reuse the same complete calendar for independent wait and adaptive arms.
 * Historical availability is computed before the model sees the quote. */
export function timingTrial(
  simulate: Simulate,
  play: typeof phaseReplay,
  run: Parameters<typeof firstTrial>[1],
  data: ReturnType<typeof cohortPanels>,
  item: Case,
  labels: Parameters<typeof firstTrial>[4]
) {
  const { kind, design } = item;
  const market = kind === 'rolling' ? { ...data, grants: data.grants.filter((g) => g.phase !== 0) } : data;
  const replay = (decide: Decide) => simulate(play, run, market, design, labels, 'observe', decide);
  const wait = replay(waitOneHour());
  const past = substituteHistory(wait);
  const scores: ReturnType<typeof idleForecast>[] = [];
  const model = replay((quote, bid, xs, ts, terms) => {
    const score = idleForecast(bid, xs, ts, terms, substituteOdds(past, quote));
    scores.push(score);
    return score.enter;
  });
  assert.equal(scores.length, model.probes.length);
  return { kind, wait, model: { ...model, scores } };
}

/** Partition whole calendars only. Each output must be newly created. */
export function runTimingStudy(out: string, part = 0, count = 1) {
  const indices = entryParts(count)[part];
  assert(indices && Number.isInteger(part));
  const cases = entryCases(),
    refs = entryReferences(),
    data = cohortPanels();
  mkdirSync(out, { recursive: true });
  withTiming((simulate) =>
    withFirstLedger((run) =>
      withCarryReplay((carry) => {
        for (const i of indices) {
          const item = cases[i];
          const record = timingTrial(
            simulate,
            item.design.carry ? carry : phaseReplay,
            run,
            data,
            item,
            refs[item.base].labels
          );
          writeFileSync(join(out, i + '.json'), JSON.stringify(record) + '\n', { flag: 'wx' });
        }
      })
    )
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--manifest') process.stdout.write(timingManifest());
  else {
    assert(args.length === 1 || args.length === 3);
    runTimingStudy(args[0], ...args.slice(1).map(Number));
  }
}
