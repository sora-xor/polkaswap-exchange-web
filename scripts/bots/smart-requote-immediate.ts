/** Separate paper counterfactual. Take the first supported free-lane watch
 * regardless of forecast. Never part of the candidate or its decision rule. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { backlogCases } from './smart-backlog-study';
import { withCarryReplay } from './smart-cohort-carry';
import type { WalletLedger } from './smart-cohort-ledger';
import { cohortPanels } from './smart-cohort-panels';
import { phaseReplay } from './smart-cohort-phase';
import { queueStudy, type QueueCase } from './smart-queue-study';
import { withRequoteLedger, type RequoteCheck } from './smart-requote-study';
import type { screenOpening } from './smart-unwind-rule';

const folder = 'docs/reports/smart-requote/';
/** Bind the diagnostic separately after the original study began. */
export function immediateManifest() {
  return [folder + 'protocol.sha256', folder + 'immediate.md', 'scripts/bots/smart-requote-immediate.ts']
    .map((f) => createHash('sha256').update(readFileSync(f)).digest('hex') + '  ' + f + '\n')
    .join('');
}

/** Use both reserve replenishment assumptions on rotating slots only. */
export function immediateCases() {
  return backlogCases()
    .filter((s) => s.modeScreen === 'active' && s.mode === 'spaced' && s.schedule.primary && s.policy === 'guard')
    .map(({ policy, mode, schedule, carry }) => ({ policy, mode, schedule, carry }));
}

/** Advance at most one supported watch per wallet. Let simultaneous peers
 * see each new reservation in normal queue order, including zero-delay buys. */
export function immediateStudy(
  play: typeof phaseReplay,
  run: WalletLedger,
  data: ReturnType<typeof cohortPanels>,
  design: QueueCase
) {
  assert(design.policy === 'guard' && design.mode === 'spaced' && design.schedule.primary);
  const grants = new Map<number, { next: number; busy: boolean }>();
  const checks: Omit<RequoteCheck, 'forecast'>[] = [];
  const monitor: WalletLedger = function* (m, c, from, to, r, p, v, opts) {
    const startMs = m.timestamps[from];
    const group = grants.get(startMs) ?? { next: 0, busy: false };
    grants.set(startMs, group);
    const wallet = group.next++;
    let sent = false;
    const advanceWatch = (...args: Parameters<typeof screenOpening>) => {
      if (group.busy || sent) return false;
      const [{ at, input, minimum, fee, timing, admitted }, , , terms] = args;
      assert(!admitted && timing.action === 'watch' && timing.from === undefined);
      checks.push({
        startMs,
        wallet,
        at,
        input,
        minimum,
        fee,
        quoteX: String(terms.x),
        quoteT: String(terms.t),
        advanced: true,
      });
      sent = true;
      return true;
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
  return { ...trial, mode: 'immediate' as const, checks };
}

/** Assign entire scenario calendars to a partition. Never reuse an output file. */
export function runImmediate(dir: string, part = 0, count = 1) {
  const cases = immediateCases();
  assert(Number.isInteger(part) && Number.isInteger(count) && part >= 0 && part < count && count <= cases.length);
  const seal = readFileSync(folder + 'immediate.sha256', 'utf8');
  assert.equal(immediateManifest(), seal);
  const data = cohortPanels();
  mkdirSync(dir, { recursive: true });
  withRequoteLedger((run) =>
    withCarryReplay((persist) => {
      for (const [i, design] of cases.entries()) {
        if (i % count !== part) continue;
        const trial = immediateStudy(design.carry ? persist : phaseReplay, run, data, design);
        writeFileSync(join(dir, i + '.json'), JSON.stringify(trial) + '\n', { flag: 'wx' });
      }
    })
  );
  assert.equal(immediateManifest(), seal);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--manifest') process.stdout.write(immediateManifest());
  else {
    assert(args.length === 1 || args.length === 3);
    runImmediate(args[0], ...args.slice(1).map(Number));
  }
}
