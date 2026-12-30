/** Frozen development replay. In a calibration snapshot, run with OUTPUT
 * [zero-based partition, total partitions]. Use --manifest before scoring. */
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
import { cycleAction, type cycleForecast } from './smart-cycle-model';
import { NETWORK, SELL_RATE } from './smart-dual-margin-model';
import { dualManifest, type dualTrial, type Decision } from './smart-dual-margin-study';
import { firstControls, withFirstLedger } from './smart-first-group-study';
import { entryCases, entryParts, entryReferences } from './smart-second-entry-study';
import { applyStudyPatch } from './smart-sizing-validation';
import { units } from './smart-validation-replay';

const dir = 'docs/reports/smart-cycle/';
const sources = ['smart-dual-margin-study.ts', 'smart-dual-margin-audit.ts'];
type Mode = 'screen' | 'shadow';
export type CycleDecision = Omit<Decision, 'forecast'> & { forecast: ReturnType<typeof cycleForecast> };
export type CycleArm = { trial: ReturnType<typeof dualTrial>['trial']; decisions: CycleDecision[] };
export type CycleRecord = CycleArm & { kind: ReturnType<typeof entryCases>[number]['kind']; shadow: CycleDecision[] };
type Driver = {
  trial: (...args: Parameters<typeof dualTrial>) => CycleArm;
  audit: (grants: ReturnType<typeof cohortPanels>['grants']) => (mode: Mode, arm: CycleArm) => void;
};

/** Verify the predecessor's decision, ledger and study dependencies before sealing. */
export function cycleManifest() {
  const old = 'docs/reports/smart-dual-margin/';
  assert.equal(dualManifest(), readFileSync(old + 'protocol.sha256', 'utf8'));
  return [
    dir + 'protocol.md',
    old + 'protocol.sha256',
    old + 'replay.ndjson.gz',
    ...sources.map((name) => 'scripts/bots/' + name),
    ...['model.ts', 'study.patch', 'study.ts', 'metrics.ts'].map((name) => 'scripts/bots/smart-cycle-' + name),
  ]
    .map((file) => createHash('sha256').update(readFileSync(file)).digest('hex') + '  ' + file + '\n')
    .join('');
}

/** Load just the two modified research modules in an isolated directory.
 * Both run against the same immutable dependencies as the archived study. */
export function withCycle<T>(work: (driver: Driver) => T) {
  const seal = cycleManifest();
  assert.equal(seal, readFileSync(dir + 'protocol.sha256', 'utf8'));
  const pins = Object.fromEntries(
    seal
      .trimEnd()
      .split('\n')
      .map((line) => [line.slice(66), line.slice(0, 64)])
  );
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'smart-cycle-')));
  try {
    for (const name of sources) copyFileSync(join('scripts/bots', name), join(root, name));
    for (const key of [
      'cycle-model',
      'cohort-book',
      'cohort-carry',
      'cohort-panels',
      'cohort-phase',
      'dual-margin-model',
      'first-group-study',
      'queue-audit',
      'queue-study',
      'regime-odds-model',
      'requote-audit',
      'resilience-rule',
      'second-entry-study',
      'validation-replay',
    ]) {
      const file = 'smart-' + key + '.ts';
      symlinkSync(resolve('scripts/bots', file), join(root, file));
    }
    applyStudyPatch(root, 'cycle-study', pins);
    const load = createRequire(import.meta.url);
    const result = work({
      trial: load(join(root, sources[0])).dualTrial,
      audit: load(join(root, sources[1])).marginAudit,
    });
    assert.equal(cycleManifest(), seal);
    return result;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** Each worker replays complete schedule histories. A no-op intervention
 * must equal the reference and is reusable when every decision agrees. */
export function runCycle(out: string, part = 0, count = 1) {
  const indices = entryParts(count)[part];
  assert(indices && Number.isInteger(part));
  mkdirSync(out, { recursive: true });
  withCycle(({ trial }) => {
    const cases = entryCases(),
      refs = entryReferences(),
      controls = firstControls(),
      data = cohortPanels();
    assert.equal(units(data.rates.sellSwapFeePercent), SELL_RATE);
    assert.equal(units(data.rates.networkFeeXor), NETWORK);
    withFirstLedger((run) =>
      withCarryReplay((carry) => {
        for (const i of indices) {
          const { base, kind, design } = cases[i];
          const market = kind === 'rolling' ? { ...data, grants: data.grants.filter((g) => g.phase !== 0) } : data;
          const simulate = (mode: Mode) =>
            trial(design.carry ? carry : phaseReplay, run, market, design, refs[base].labels, mode);
          const shadow = simulate('shadow');
          assert.deepEqual(shadow.trial, controls[i], 'Reference receipts diverged');
          const change = shadow.decisions.some((d) => d.signed !== cycleAction('screen', d.source, d.forecast));
          const active = change ? simulate('screen') : shadow;
          const record: CycleRecord = { kind, ...active, shadow: shadow.decisions };
          writeFileSync(join(out, i + '.json'), JSON.stringify(record) + '\n', { flag: 'wx' });
        }
      })
    );
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--manifest') process.stdout.write(cycleManifest());
  else {
    assert(args.length === 1 || args.length === 3);
    runCycle(args[0], ...args.slice(1).map(Number));
  }
}
