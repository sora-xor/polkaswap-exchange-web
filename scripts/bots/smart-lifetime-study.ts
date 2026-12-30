/** Replay the one-early-entry reference with orders that expire.
 *
 * Inside a private calibration snapshot, with the guard preloaded:
 *   smart-lifetime-study.ts OUTPUT PART COUNT
 * smart-lifetime-study.ts --manifest prints the sealed inputs.
 *
 * The policy is unchanged. An order drawn beyond its window closes at quote +
 * window without a receipt, a fill or a charge. A window as long as the longest
 * possible delay reproduces the archived reference through the same code. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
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
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { carryManifest } from './smart-cohort-carry';
import { cohortSources, type WalletLedger } from './smart-cohort-ledger';
import { cohortPanels } from './smart-cohort-panels';
import type { phaseReplay } from './smart-cohort-phase';
import { queueManifest } from './smart-queue-study';
import type { oddsTrial } from './smart-regime-odds-study';
import { requoteManifest } from './smart-requote-study';
import { spacingManifest } from './smart-rotate-spacing';
import { rotationManifest } from './smart-rotate-study';
import { entryCases, entryManifest, entryParts, entryReferences } from './smart-second-entry-study';
import { applyStudyPatch } from './smart-sizing-validation';

const folder = 'docs/reports/smart-lifetime/';
const scripts = 'scripts/bots/';
/** Seconds from quote to the last block that can include the order. The app
 * allows 30 s to prepare and broadcast, then 64 (or 16) blocks of 6 s. */
export const WINDOWS = { life414: 30 + 64 * 6, life126: 30 + 16 * 6 } as const;
export type LifeArm = keyof typeof WINDOWS;
/** The longest delay the clock can draw. Nothing expires. */
const FULL = 3_600_000;

type Trial = ReturnType<typeof oddsTrial>;
type Outcome = Trial['replay']['outcomes'][number];
type Trace = Outcome['traces'][number];
type Data = ReturnType<typeof cohortPanels>;
type Item = ReturnType<typeof entryCases>[number];
type Labels = Parameters<typeof oddsTrial>[5];
/** A signed order that never reached a block. `due` is when its window closed. */
export type Expiry = Pick<
  Trace,
  'wallet' | 'quotedAt' | 'due' | 'side' | 'input' | 'minimum' | 'fee' | 'sold' | 'quoteX' | 'quoteT'
> & { startMs: number; delayMs: number };
export type LifeTrial = { trial: Trial; expired: Expiry[] };
export type LifeRecord = { kind: Item['kind']; reference: string } & Record<LifeArm, LifeTrial>;
type Simulate = (item: Item, data: Data, labels: Labels, lifeMs: number) => Trial;

export const digest = (text: Buffer | string) => createHash('sha256').update(text).digest('hex');

/** The fixed comparator: the control arm of the sealed second-entry archive. */
export const ARCHIVE = {
  file: 'docs/reports/smart-second-entry/replay.ndjson.gz',
  sha256: '7939def5288d556b519a635108a3b3aee2b5594c34c04d05c8dffb2e68b063a5',
};

/** Exact archived text of the reference arm, one line per case. */
export function archivedControls() {
  const raw = readFileSync(ARCHIVE.file);
  assert.equal(digest(raw), ARCHIVE.sha256, 'Changed reference archive');
  const lines = gunzipSync(raw, { maxOutputLength: 256 * 1024 * 1024 })
      .toString()
      .trimEnd()
      .split('\n'),
    cases = entryCases();
  assert.equal(lines.length, cases.length);
  return lines.map((line, i) => {
    const { kind, control } = JSON.parse(line);
    assert.equal(kind, cases[i].kind);
    assert.deepEqual(control.replay.schedule, cases[i].design.schedule);
    assert.equal(control.replay.carry, cases[i].design.carry);
    return JSON.stringify(control) + '\n';
  });
}

/** Bind the rule, the patches, every replaced module and the sealed reference. */
export function lifetimeManifest() {
  return [
    folder + 'protocol.md',
    'docs/reports/smart-second-entry/protocol.sha256',
    'docs/reports/smart-second-entry/evidence.sha256',
    'docs/reports/smart-second-entry/replay.ndjson.gz',
    'docs/reports/smart-regime-odds/replay.ndjson.gz',
    'docs/reports/smart-requote/protocol.sha256',
    'docs/reports/smart-queue/protocol.sha256',
    ...[
      'lifetime-study.ts',
      'lifetime-study.patch',
      'lifetime-ledger.patch',
      'lifetime-family.patch',
      'lifetime-validation.patch',
      'second-entry-study.ts',
      'second-study.patch',
      'regime-odds-study.ts',
      'cohort-ledger.ts',
      'cohort-book.ts',
      'cohort-phase.ts',
      'cohort-study.ts',
      'cohort-carry.ts',
      'cohort-carry.patch',
      'cohort-clock.ts',
      'queue-audit.ts',
      'rotate-audit.ts',
      'requote-audit.ts',
      'cohort-metrics.ts',
      'cycle-metrics.ts',
      'admission-economics.ts',
      'viability-metrics.ts',
      'viability-gates.ts',
    ].map((name) => scripts + 'smart-' + name),
  ]
    .map((file) => digest(readFileSync(file)) + '  ' + file + '\n')
    .join('');
}

const pinsOf = (manifest: string): Record<string, string> =>
  Object.fromEntries(
    manifest
      .trimEnd()
      .split('\n')
      .map((line) => [line.slice(66), line.slice(0, 64)])
  );

/** Refuse a changed rule, engine layer or reference. Unsealed runs may only
 * reproduce the reference or test mechanics while the code is being written. */
function verified(sealed: boolean) {
  const own = lifetimeManifest();
  if (sealed) assert.equal(own, readFileSync(folder + 'protocol.sha256', 'utf8'), 'Changed lifetime protocol');
  const check = (manifest: string, file: string) => {
    assert.equal(manifest, readFileSync('docs/reports/' + file, 'utf8'), 'Changed ' + file);
    return manifest;
  };
  const layers = [
    check(requoteManifest(), 'smart-requote/protocol.sha256'),
    check(queueManifest(), 'smart-queue/protocol.sha256'),
    check(entryManifest(), 'smart-second-entry/protocol.sha256'),
  ];
  check(rotationManifest(), 'smart-rotate/protocol.sha256');
  check(spacingManifest(), 'smart-rotate/spacing.sha256');
  check(carryManifest(), 'smart-cohort/carry.sha256');
  return pinsOf(own + layers.join(''));
}

/** Apply one pinned overlay to private copies with no tolerance for drift. */
function overlay(dir: string, patch: string, pins: Record<string, string>) {
  const file = scripts + 'smart-' + patch + '.patch',
    input = readFileSync(file);
  assert.equal(digest(input), pins[file], 'Changed overlay ' + patch);
  execFileSync('patch', ['-s', '-p1', '-f', '-F0'], { cwd: dir, input, env: { PATH: process.env.PATH } });
}

/** Copy the modules that change and link the rest to the verified originals. */
function collect(dir: string, copies: string[], links: string[], clock: string) {
  mkdirSync(dir);
  for (const name of copies)
    copyFileSync(resolve(scripts, 'smart-' + name + '.ts'), join(dir, 'smart-' + name + '.ts'));
  for (const name of links) symlinkSync(resolve(scripts, 'smart-' + name + '.ts'), join(dir, 'smart-' + name + '.ts'));
  symlinkSync(resolve(clock), join(dir, 'smart-cohort-clock.ts'));
}

/** Build the patched wallet ledger on top of the reference's own layers. */
function withLifeLedger<T>(dir: string, pins: Record<string, string>, work: (run: WalletLedger) => T) {
  const loader = 'smart-cohort-ledger.ts';
  mkdirSync(dir);
  copyFileSync(join(scripts, loader), join(dir, loader));
  for (const name of ['smart-feecover-ledger.ts', 'smart-sizing-validation.ts'])
    symlinkSync(resolve(scripts, name), join(dir, name));
  for (const layer of ['queue-study', 'requote-study', 'lifetime-study']) applyStudyPatch(dir, layer, pins);
  const patched: (fn: typeof work, hashes: Record<string, string>) => T = createRequire(import.meta.url)(
    join(dir, loader)
  ).withCohortLedger;
  return patched(work, pins);
}

/** Load the reference with an adjustable order lifetime. All replaced modules
 * live in a disposable directory. `clock` is only for causality checks, which
 * swap the delay draws and must not change any earlier decision. */
export function withLifetime<T>(
  work: (simulate: Simulate) => T,
  { sealed = true, clock = scripts + 'smart-cohort-clock.ts' } = {}
) {
  const pins = verified(sealed);
  cohortSources();
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smart-lifetime-')));
  try {
    const load = createRequire(import.meta.url);
    const replay = (carry: boolean) => {
      const folder = join(dir, carry ? 'persistent' : 'hourly');
      collect(
        folder,
        ['cohort-study', 'cohort-book', 'cohort-phase'],
        ['cohort-ledger', 'cohort-panels', 'cohort-metrics', 'execution', 'latency-history', 'validation-replay'],
        clock
      );
      if (carry) overlay(folder, 'cohort-carry', pins);
      overlay(folder, 'lifetime-family', pins);
      return load(join(folder, 'smart-cohort-phase.ts')).phaseReplay as (
        ...args: [...Parameters<typeof phaseReplay>, number]
      ) => ReturnType<typeof phaseReplay>;
    };
    const books = { hourly: replay(false), persistent: replay(true) };
    const rules = join(dir, 'rules');
    collect(
      rules,
      ['regime-odds-study', 'queue-audit', 'rotate-audit'],
      [
        'cohort-book',
        'cohort-carry',
        'cohort-panels',
        'cohort-phase',
        'queue-study',
        'regime-odds-model',
        'requote-audit',
        'requote-immediate',
        'requote-outcomes',
        'requote-study',
        'resilience-rule',
        'validation-replay',
      ],
      clock
    );
    overlay(rules, 'second-study', pins);
    overlay(rules, 'lifetime-validation', pins);
    const trial: (...args: [...Parameters<typeof oddsTrial>, 1]) => Trial = load(
      join(rules, 'smart-regime-odds-study.ts')
    ).oddsTrial;
    const result = withLifeLedger(join(dir, 'ledger'), pins, (run) =>
      work(({ kind, design }, data, labels, lifeMs) => {
        const market = kind === 'rolling' ? { ...data, grants: data.grants.filter((g) => g.phase !== 0) } : data;
        const book = books[design.carry ? 'persistent' : 'hourly'];
        const play: typeof phaseReplay = (...args) => book(...args, lifeMs);
        return trial(play, run, market, design, 'regime', labels, 1);
      })
    );
    assert.deepEqual(verified(sealed), pins);
    return result;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Keep expired signatures out of the receipts. Everything left in `traces`
 * reached a block or was still pending, so existing scorers read it unchanged. */
export function separate(trial: Trial): LifeTrial {
  const expired: Expiry[] = [];
  const outcomes = trial.replay.outcomes.map((g) => ({
    ...g,
    traces: g.traces.filter((t) => {
      const { status, inclusionX, inclusionT, output, collision, collisionMiss, delayMs, ...order } = t as Omit<
        Trace,
        'status'
      > & {
        status: string;
        delayMs?: number;
      };
      if (status !== 'expired') {
        assert(delayMs === undefined);
        return true;
      }
      assert(delayMs !== undefined && output === null && !inclusionX && !inclusionT && !collision && !collisionMiss);
      expired.push({ startMs: g.startMs, ...order, delayMs });
      return false;
    }),
  }));
  return { trial: { ...trial, replay: { ...trial.replay, outcomes } }, expired };
}

/** Reproduce the archived reference first, then replay both windows. */
export function lifetimeRecord(
  simulate: Simulate,
  item: Item,
  data: Data,
  labels: Labels,
  control: string
): LifeRecord {
  const shadow = JSON.stringify(simulate(item, data, labels, FULL)) + '\n';
  assert(shadow === control, 'Reference diverged from its archive');
  const arm = (name: LifeArm) => separate(simulate(item, data, labels, WINDOWS[name] * 1000));
  return { kind: item.kind, reference: digest(shadow), life414: arm('life414'), life126: arm('life126') };
}

/** Each worker owns complete calendars and never overwrites a record. */
export function runLifetime(out: string, part: number, count: number, sealed = true) {
  const indices = entryParts(count)[part];
  assert(indices && Number.isInteger(part), 'Unknown partition');
  const cases = entryCases(),
    references = entryReferences(),
    controls = archivedControls(),
    data = cohortPanels();
  mkdirSync(out, { recursive: true });
  withLifetime(
    (simulate) => {
      for (const i of indices) {
        const began = performance.now(),
          cpu = process.cpuUsage(),
          item = cases[i];
        const record = lifetimeRecord(simulate, item, data, references[item.base].labels, controls[i]);
        writeFileSync(join(out, i + '.json'), JSON.stringify(record) + '\n', { flag: 'wx' });
        const { user, system } = process.cpuUsage(cpu);
        const seconds = [performance.now() - began, (user + system) / 1000].map((ms) => (ms / 1000).toFixed(1));
        console.error(['timing', i, item.kind, item.design.carry, item.design.schedule.users, ...seconds].join('\t'));
      }
    },
    { sealed }
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--manifest') process.stdout.write(lifetimeManifest());
  else {
    assert.equal(args.length, 3, 'Expected OUTPUT PART COUNT');
    runLifetime(args[0], Number(args[1]), Number(args[2]));
  }
}
