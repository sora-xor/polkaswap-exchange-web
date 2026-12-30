/** Post-score spacing control. Run in the same private snapshot as the
 * original study with a separate output directory and optional PART COUNT. */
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
import { RotationClock, type RotationLog, type Sale } from './smart-rotate-clock';
import { rotationCases, rotationManifest, type RotationCase } from './smart-rotate-study';
import type { TempoEvent } from './smart-tempo-rule';

const folder = 'docs/reports/smart-rotate/';
export type SpacingCase = Omit<RotationCase, 'mode'> & { mode: 'steady' | 'spaced' };

/** Keep the follow-up and the earlier timing design independently verifiable. */
export function spacingManifest() {
  return [folder + 'protocol.sha256', folder + 'spacing.md', 'scripts/bots/smart-rotate-spacing.ts']
    .map((file) => createHash('sha256').update(readFileSync(file)).digest('hex') + '  ' + file + '\n')
    .join('');
}

/** Use identical ordered starting assignments for both choices. */
export function spacedSlots(offsets: readonly number[]) {
  assert(
    [5, 10].includes(offsets.length) &&
      offsets.every((t) => Number.isInteger(t) && t >= 0 && t < 900000 && t % 1000 === 0)
  );
  const sorted = offsets.map((_, i) => i).sort((a, b) => offsets[a] - offsets[b] || a - b);
  const width = 900000 / offsets.length;
  return offsets.map((_, i) => width * sorted.indexOf(i) + width / 2);
}

/** Use the same decisions, delays and priorities. Holding all entries of
 * one wallet's rotation at its own midpoint implements the static control. */
export function spacingStudy(
  play: typeof phaseReplay,
  run: WalletLedger,
  data: ReturnType<typeof cohortPanels>,
  design: SpacingCase
) {
  const { schedule: s, mode, carry } = design;
  const logs: RotationLog[] = [];
  const wrap: WalletLedger = function* (m, c, from, to, r, p, v, opts) {
    const start = m.timestamps[from],
      wallet = logs.length % s.users;
    const initial = Array.from(
      { length: s.users },
      (_, w) => cohortTime(s.profile, 'spread', s.seed, w, start).offsetMs
    );
    assert.equal(opts.cohortOffset(start), initial[wallet]);
    const slots = spacedSlots(initial);
    const clock = new RotationClock(
      'round',
      mode === 'steady' ? slots.fill(slots[wallet]) : slots,
      wallet,
      start,
      m.timestamps[to - 1]
    );
    // The queue may start one isolated group at a time. All identities are
    // assigned in wallet order before the initial shared batch can settle.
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
    const actor = run(m, c, from, to, r, p, v, options);
    let step = actor.next();
    while (!step.done) {
      const e = step.value;
      if (e.kind === 'quote') clock.quote(e.at);
      else clock.order(e.at, e.side);
      step = actor.next(yield e);
    }
    clock.finish();
    return step.value;
  };
  const replay = play(wrap, data, s, 'spread');
  for (const g of replay.outcomes)
    for (const row of g.rows) {
      row.arm = mode;
      if (carry) assert.equal(row.fills, 2 * row.cycles + Number(row.open), 'Unexpected carried partial sale');
    }
  return { ...design, ...replay, logs };
}

/** Use the previous schedule indices, omitting single and isolated wallets. */
export function spacingCases(): SpacingCase[] {
  const cases: SpacingCase[] = rotationCases()
    .filter((d) => d.schedule.users > 1 && !d.schedule.isolated)
    .map((d) => ({ ...d, mode: d.mode === 'round' ? 'spaced' : 'steady' }));
  assert.equal(cases.length, 248);
  return cases;
}

/** Run each schedule once per output tree, with histories isolated by arm. */
export function runSpacing(dir: string, part = 0, count = 1) {
  const cases = spacingCases();
  assert(Number.isInteger(part) && Number.isInteger(count) && part >= 0 && part < count && count <= cases.length);
  const verify = () => {
    assert.equal(rotationManifest(), readFileSync(folder + 'protocol.sha256', 'utf8'));
    assert.equal(spacingManifest(), readFileSync(folder + 'spacing.sha256', 'utf8'));
  };
  verify();
  const data = cohortPanels();
  withCohortLedger((run) =>
    withCarryReplay((persist) => {
      for (const [i, d] of cases.entries()) {
        if (i % count !== part) continue;
        const path = join(dir, d.carry ? 'carry' : 'ordinary', d.mode);
        mkdirSync(path, { recursive: true });
        const output = spacingStudy(d.carry ? persist : phaseReplay, run, data, d);
        writeFileSync(join(path, d.schedule.name + '.json'), JSON.stringify(output) + '\n', { flag: 'wx' });
      }
    })
  );
  verify();
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--manifest') process.stdout.write(spacingManifest());
  else {
    assert(args.length === 1 || args.length === 3);
    runSpacing(args[0], ...args.slice(1).map(Number));
  }
}
