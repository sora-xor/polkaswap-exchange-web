/** Offline quote priority experiment. Run in a calibration snapshot with
 * NEW_DIR [PART COUNT]. Each part contains entire wallet histories. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { withCarryReplay } from './smart-cohort-carry';
import { cohortTime } from './smart-cohort-clock';
import { withCohortLedger, type WalletLedger } from './smart-cohort-ledger';
import { cohortPanels } from './smart-cohort-panels';
import { phaseReplay } from './smart-cohort-phase';
import { cohortSchedules, type Schedule } from './smart-cohort-study';
import { RotationClock, type Rotation, type RotationLog, type Sale } from './smart-rotate-clock';
import type { TempoEvent } from './smart-tempo-rule';

const folder = 'docs/reports/smart-rotate/';
const modes: Rotation[] = ['round', 'minute'];
export type RotationCase = { schedule: Schedule; mode: Rotation; carry: boolean };

/** Pin upstream evidence separately from the new protocol and timing logic. */
export function rotationManifest() {
  return [
    folder + 'protocol.md',
    'docs/reports/smart-cohort/evidence.sha256',
    ...['clock', 'equity', 'study'].map((n) => 'scripts/bots/smart-rotate-' + n + '.ts'),
  ]
    .map((file) => createHash('sha256').update(readFileSync(file)).digest('hex') + '  ' + file + '\n')
    .join('');
}

/** Put the long overlapping calendars first so separate shards can start together. */
export function rotationCases() {
  const cases: RotationCase[] = [];
  for (const s of cohortSchedules()) {
    const persisted = s.primary || s.isolated || s.calendar === 'daily' || (s.calendar === 'quarter' && s.users === 5);
    for (const mode of modes)
      for (const carry of persisted ? [false, true] : [false]) cases.push({ schedule: s, mode, carry });
  }
  assert.equal(cases.length, 282);
  return cases.sort((a, b) => Number(b.schedule.calendar === 'daily') - Number(a.schedule.calendar === 'daily'));
}

/** Observe requests and order submissions without changing what the wallet sees.
 * An unsigned reservation is validated when the next quote actually fires. */
function* traceClock(actor: ReturnType<WalletLedger>, clock: RotationClock): ReturnType<WalletLedger> {
  let step = actor.next();
  while (!step.done) {
    const e = step.value;
    if (e.kind === 'quote') clock.quote(e.at);
    else clock.order(e.at, e.side);
    step = actor.next(yield e);
  }
  clock.finish();
  return step.value;
}

/** Reuse the original Smart observer and history manager. The scheduler
 * receives neither the delay draw nor any other wallet's execution result. */
export function rotateStudy(
  play: typeof phaseReplay,
  run: WalletLedger,
  data: ReturnType<typeof cohortPanels>,
  design: RotationCase
) {
  const { schedule: s, mode, carry } = design;
  const logs: RotationLog[] = [];
  const wrap: WalletLedger = (m, c, from, to, r, p, v, opts) => {
    const start = m.timestamps[from];
    const wallet = logs.length % s.users;
    const first = Array.from({ length: s.users }, (_, w) => cohortTime(s.profile, 'spread', s.seed, w, start).offsetMs);
    assert.equal(opts.cohortOffset(start), first[wallet]);
    const clock = new RotationClock(mode, first, wallet, start, m.timestamps[to - 1]);
    logs.push(clock.log);
    const options = {
      ...opts,
      cohortOffset: (close: number) => clock.offset(close),
      observePatience: (event: TempoEvent) => {
        clock.opening(event);
        opts.observePatience?.(event);
      },
      observeReplacement: (event: Sale) => clock.sale(event),
    };
    return traceClock(run(m, c, from, to, r, p, v, options), clock);
  };
  const result = play(wrap, data, s, 'spread');
  let cursor = 0;
  for (const grant of result.outcomes) {
    for (const row of grant.rows) {
      row.arm = mode;
      if (!row.accepted) continue;
      const log = logs[cursor++];
      assert(log.wallet === row.wallet && log.startMs === grant.startMs);
      if (carry) assert.equal(row.fills, 2 * row.cycles + Number(row.open), 'Unexpected carried partial sale');
    }
  }
  assert.equal(cursor, logs.length);
  for (const key of ['watched', 'compared', 'confirmed', 'admitted'] as const) {
    assert.equal(
      logs.reduce((total, l) => total + l[key].length, 0),
      result.decisions[key === 'admitted' ? 'admittedAfterConfirmation' : key]
    );
  }
  return { ...design, ...result, logs };
}

/** Partition scenarios only. Never restart a wallet mid-history. */
export function runRotation(dir: string, part = 0, count = 1) {
  const cases = rotationCases();
  assert(Number.isInteger(part) && Number.isInteger(count) && part >= 0 && part < count && count <= cases.length);
  const seal = readFileSync(folder + 'protocol.sha256', 'utf8');
  assert.equal(rotationManifest(), seal);
  const data = cohortPanels();
  mkdirSync(dir, { recursive: true });
  withCohortLedger((run) =>
    withCarryReplay((persist) => {
      for (const [i, design] of cases.entries()) {
        if (i % count !== part) continue;
        const { schedule, mode, carry } = design;
        const path = join(dir, carry ? 'carry' : 'ordinary', mode);
        mkdirSync(path, { recursive: true });
        const out = rotateStudy(carry ? persist : phaseReplay, run, data, design);
        writeFileSync(join(path, schedule.name + '.json'), JSON.stringify(out) + '\n', { flag: 'wx' });
      }
    })
  );
  assert.equal(rotationManifest(), seal);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--manifest') process.stdout.write(rotationManifest());
  else {
    assert(args.length === 1 || args.length === 3);
    runRotation(args[0], ...args.slice(1).map(Number));
  }
}
