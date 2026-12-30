/** Use the same offline ledger for full cohorts and individual forward comparisons. */
import assert from 'node:assert/strict';
import {
  depthSweepCommand,
  prepareDepthSweepCommand,
  type SweepCohort,
} from '../../../../../scripts/bots/smart-depth-sweep';
import { forwardGrantExits, grantStudy } from '../../../../../scripts/bots/smart-grants';
import { grantCohorts } from '../../../../../scripts/bots/super-smart-forward';

/** A rejected review has no outcomes. Never count it as an accepted idle run. */
function recent(options: string[]) {
  return [...grantStudy('--latest', ...options)].filter((row) => 'scenario' in row);
}

/** The forward study compares just the seven sales scenarios of its newest policy. */
function forward(options: string[]) {
  const cohort = grantCohorts.find((name) => options[0] === '--' + name);
  assert(cohort && options.length === 1, 'Expected one forward cohort');
  return forwardGrantExits(cohort);
}

const commands = { recent, forward, depth: depthSweepCommand };
export type StudyResults = { [K in keyof typeof commands]: ReturnType<(typeof commands)[K]> };

assert(process.send, 'Grant replay requires a worker');
const send = process.send.bind(process);
process.once('message', (init: keyof StudyResults | { kind: 'depth'; cohort: SweepCohort }) => {
  const kind = typeof init === 'string' ? init : init.kind;
  assert(kind === 'recent' || kind === 'forward' || kind === 'depth', 'Unknown grant replay');
  const command = typeof init === 'string' ? commands[kind] : prepareDepthSweepCommand(init.cohort);
  process.on('message', (options: string[]) => {
    try {
      send({ result: command(options) });
    } catch (error) {
      send({ error: error instanceof Error ? error : new Error(String(error)) });
    }
  });
  send({ ready: true });
});
