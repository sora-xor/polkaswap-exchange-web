/** Delayed shared-pool study. Use a private calibration snapshot and invoke
 * smart-queue-study.ts NEW_DIR [PART COUNT]. No app or wallet connections. */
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
import { cohortSources, type WalletLedger } from './smart-cohort-ledger';
import { cohortPanels } from './smart-cohort-panels';
import { phaseReplay } from './smart-cohort-phase';
import { Reservations, reservedWallet, type Policy } from './smart-queue-reservations';
import { spacingCases, spacingManifest, spacingStudy, type SpacingCase } from './smart-rotate-spacing';
import { rotationManifest } from './smart-rotate-study';
import { applyStudyPatch } from './smart-sizing-validation';

const root = 'docs/reports/smart-queue/';
const prior = 'docs/reports/smart-rotate/';
export type QueueCase = SpacingCase & { policy: Policy };

/** Bind the simulation, controls and patch sequence before scoring. */
export function queueManifest() {
  return [
    root + 'protocol.md',
    prior + 'evidence.sha256',
    prior + 'spacing.ndjson.gz',
    ...['reservations.ts', 'study.ts', 'study.patch', 'ledger.patch'].map((n) => 'scripts/bots/smart-queue-' + n),
  ]
    .map((file) => createHash('sha256').update(readFileSync(file)).digest('hex') + '  ' + file + '\n')
    .join('');
}

/** Always use the original, verified replay tree. Only a private copy of
 * the patch loader may install the final pre-sign callback. */
export function withQueueLedger<T>(work: (run: WalletLedger) => T) {
  const verified = () => {
    const seal = queueManifest();
    assert.equal(seal, readFileSync(root + 'protocol.sha256', 'utf8'));
    assert.equal(rotationManifest(), readFileSync(prior + 'protocol.sha256', 'utf8'));
    assert.equal(spacingManifest(), readFileSync(prior + 'spacing.sha256', 'utf8'));
    return Object.fromEntries(
      seal
        .trimEnd()
        .split('\n')
        .map((line) => [line.slice(66), line.slice(0, 64)])
    );
  };
  const pins = verified();
  cohortSources();
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smart-queue-')));
  try {
    const loader = 'smart-cohort-ledger.ts';
    copyFileSync(join('scripts/bots', loader), join(dir, loader));
    for (const name of ['smart-feecover-ledger.ts', 'smart-sizing-validation.ts'])
      symlinkSync(resolve('scripts/bots', name), join(dir, name));
    applyStudyPatch(dir, 'queue-study', pins);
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

/** Compare all schedules with full participation. For the primary cases
 * also remove one participant and replay with the check disabled. */
export function queueCases() {
  const designs: QueueCase[] = [];
  const schedules = spacingCases();
  for (const item of schedules) designs.push({ ...item, policy: 'guard' });
  for (const policy of ['outsider', 'off'] as const)
    for (const item of schedules) if (item.schedule.primary) designs.push({ ...item, policy });
  assert.equal(designs.length, 440);
  return designs;
}

/** Reuse admission, clocks, observations and settlement from the paired study.
 * Each pool is shared concurrently by all approved wallets in one grant. */
export function queueStudy(
  play: typeof phaseReplay,
  run: WalletLedger,
  data: ReturnType<typeof cohortPanels>,
  design: QueueCase
) {
  const { policy, ...basis } = design;
  const pools = new Map<number, { locks: Reservations; next: number }>();
  const guard: WalletLedger = (m, c, from, to, r, p, v, options) => {
    const start = m.timestamps[from];
    let group = pools.get(start);
    if (!group) {
      group = { locks: new Reservations(start, basis.schedule.users, policy), next: 0 };
      pools.set(start, group);
    }
    const wallet = group.next++;
    assert(wallet < basis.schedule.users);
    return reservedWallet(run, group.locks, wallet)(m, c, from, to, r, p, v, options);
  };
  const replay = spacingStudy(play, guard, data, basis);
  for (const g of replay.outcomes) {
    const group = pools.get(g.startMs);
    assert.equal(group?.next ?? 0, g.rows.filter((r) => r.accepted).length);
    group?.locks.finish(g.rows.filter((r) => r.pending).map((r) => r.wallet));
  }
  const denials = Array.from(pools.values()).flatMap((g) => g.locks.denied);
  if (policy === 'off') assert.equal(denials.length, 0);
  return { policy, replay, denials };
}

/** A shard owns the whole calendar for each assigned combination. */
export function runQueue(dir: string, part = 0, count = 1) {
  const cases = queueCases();
  assert(Number.isInteger(count) && Number.isInteger(part) && part >= 0 && part < count && count <= cases.length);
  const data = cohortPanels();
  withQueueLedger((run) =>
    withCarryReplay((persist) => {
      for (const [i, design] of cases.entries()) {
        if (i % count !== part) continue;
        const { carry, mode, schedule, policy } = design;
        const folder = join(dir, policy, carry ? 'carry' : 'ordinary', mode);
        mkdirSync(folder, { recursive: true });
        const out = queueStudy(carry ? persist : phaseReplay, run, data, design);
        writeFileSync(join(folder, schedule.name + '.json'), JSON.stringify(out) + '\n', { flag: 'wx' });
      }
    })
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--manifest') process.stdout.write(queueManifest());
  else {
    assert(args.length === 1 || args.length === 3);
    runQueue(args[0], ...args.slice(1).map(Number));
  }
}
