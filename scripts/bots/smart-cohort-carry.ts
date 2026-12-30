/** Sensitivity to replenishment at unchanged snapshots.
 * Run smart-cohort-carry.ts NEW_DIR [PART COUNT] inside the archived tree. */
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
import { pathToFileURL } from 'node:url';
import type { shareBook } from './smart-cohort-book';
import { withCohortLedger, type WalletLedger } from './smart-cohort-ledger';
import { cohortComparison } from './smart-cohort-metrics';
import { cohortPanels } from './smart-cohort-panels';
import { phaseManifest, type phaseReplay } from './smart-cohort-phase';
import { cohortSchedules, type Schedule } from './smart-cohort-study';
const base = 'docs/reports/smart-cohort/',
  patch = 'scripts/bots/smart-cohort-carry.patch';

/** Bind the overlay and its inputs without changing the earlier manifests. */
export function carryManifest() {
  return [base + 'phase.sha256', base + 'carry.md', patch, 'scripts/bots/smart-cohort-carry.ts']
    .map((f) => createHash('sha256').update(readFileSync(f)).digest('hex') + '  ' + f + '\n')
    .join('');
}

/** Load the three affected modules together in a disposable directory.
 * All other modules, including the pinned policy, are unchanged. */
export function withCarryReplay<T>(work: (play: typeof phaseReplay, queue: typeof shareBook) => T) {
  assert.equal(carryManifest(), readFileSync(base + 'carry.sha256', 'utf8'));
  assert.equal(phaseManifest(), readFileSync(base + 'phase.sha256', 'utf8'));
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smart-carry-')));
  try {
    for (const name of [
      'cohort-study',
      'cohort-book',
      'cohort-phase',
      'cohort-ledger',
      'cohort-panels',
      'cohort-clock',
      'cohort-metrics',
      'execution',
      'latency-history',
      'validation-replay',
    ]) {
      const filename = 'smart-' + name + '.ts',
        file = resolve('scripts/bots', filename);
      if (['cohort-study', 'cohort-book', 'cohort-phase'].includes(name)) copyFileSync(file, join(dir, filename));
      else symlinkSync(file, join(dir, filename));
    }
    execFileSync('patch', ['-s', '-p1', '-f', '-F0'], {
      cwd: dir,
      input: readFileSync(patch),
      env: { PATH: process.env.PATH },
    });
    const load = createRequire(import.meta.url);
    const result = work(
      load(join(dir, 'smart-cohort-phase.ts')).phaseReplay,
      load(join(dir, 'smart-cohort-book.ts')).shareBook
    );
    assert.equal(carryManifest(), readFileSync(base + 'carry.sha256', 'utf8'));
    assert.equal(phaseManifest(), readFileSync(base + 'phase.sha256', 'utf8'));
    return result;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Recompute each choice from fresh wallets. Reject any carried partial fill,
 * even when its remaining balance is never offered for sale again. */
export function carryStudy(
  play: typeof phaseReplay,
  run: WalletLedger,
  data: ReturnType<typeof cohortPanels>,
  s: Schedule
) {
  const sync = play(run, data, s, 'sync'),
    spread = play(run, data, s, 'spread'),
    fixed = play(run, data, s, 'fixed');
  const rows = (arm: typeof sync) => arm.outcomes.flatMap((g) => g.rows);
  const a = rows(sync),
    b = rows(spread),
    c = rows(fixed);
  for (const r of [...a, ...b, ...c])
    assert.equal(r.fills, 2 * r.cycles + Number(r.open), 'Unexpected partial sale under persistence');
  return {
    schedule: s,
    sync,
    spread,
    fixed,
    spreadVsSync: cohortComparison(a, b),
    fixedVsSync: cohortComparison(a, c),
  };
}

/** Partition complete schedules to keep all wallet histories chronological. */
export function runCarry(dir: string, part = 0, count = 1) {
  const cases = cohortSchedules().filter(
    (s) => s.primary || s.isolated || s.calendar === 'daily' || (s.calendar === 'quarter' && s.users === 5)
  );
  assert.equal(cases.length, 60);
  assert(Number.isInteger(part) && Number.isInteger(count) && part >= 0 && part < count && count <= cases.length);
  mkdirSync(dir, { recursive: true });
  const data = cohortPanels();
  withCohortLedger((run) =>
    withCarryReplay((play) => {
      for (const [i, s] of cases.entries())
        if (i % count === part)
          writeFileSync(join(dir, s.name + '.json'), JSON.stringify(carryStudy(play, run, data, s)) + '\n', {
            flag: 'wx',
          });
    })
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--manifest') process.stdout.write(carryManifest());
  else {
    assert(args.length === 1 || args.length === 3);
    runCarry(args[0], ...args.slice(1).map(Number));
  }
}
