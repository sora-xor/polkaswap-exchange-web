/** Replay only the one-early-entry reference, from the first grant of every
 * schedule, through the sealed second-entry study. No rule is defined here.
 *
 * Inside a private calibration snapshot:
 *   smart-viability-comparator-replay.ts OUTPUT PART COUNT
 * Afterwards, from the repository root:
 *   smart-viability-comparator-replay.ts --check OUTPUT
 * The check compares each file byte for byte with the archived control. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { withCarryReplay } from './smart-cohort-carry';
import { cohortPanels } from './smart-cohort-panels';
import { phaseReplay } from './smart-cohort-phase';
import { withRequoteLedger } from './smart-requote-study';
import { entryCases, entryParts, entryReferences, withEntryLimit } from './smart-second-entry-study';

/** The archive whose control arm is the program's fixed comparator. */
export const REFERENCE = {
  file: 'docs/reports/smart-second-entry/replay.ndjson.gz',
  sha256: '7939def5288d556b519a635108a3b3aee2b5594c34c04d05c8dffb2e68b063a5',
};
const digest = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');

/** Read the sealed archive once and keep each schedule's control as the exact
 * text the study would have written for that arm alone. */
export function archivedControls() {
  const raw = readFileSync(REFERENCE.file);
  assert.equal(digest(raw), REFERENCE.sha256, 'Changed reference archive');
  const cases = entryCases();
  const lines = gunzipSync(raw, { maxOutputLength: 256 * 1024 * 1024 })
    .toString()
    .trimEnd()
    .split('\n');
  assert.equal(lines.length, cases.length);
  return lines.map((line, i) => {
    const { kind, control } = JSON.parse(line);
    assert.equal(kind, cases[i].kind);
    assert.deepEqual(control.replay.schedule, cases[i].design.schedule);
    assert.equal(control.replay.carry, cases[i].design.carry);
    return JSON.stringify(control) + '\n';
  });
}

/** Compare reproduced files with their archived text. Missing schedules are
 * listed, never counted as matches. */
export function compareControls(expected: readonly string[], actual: (i: number) => string | undefined) {
  const matched: number[] = [],
    changed: number[] = [],
    missing: number[] = [];
  for (const [i, line] of expected.entries()) {
    const found = actual(i);
    (found === undefined ? missing : found === line ? matched : changed).push(i);
  }
  return { schedules: expected.length, matched: matched.length, changed, missing };
}

/** Run one partition. Timing goes to stderr so the evidence stays deterministic. */
export function replayReference(out: string, part: number, count: number) {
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
          const { kind, base, design } = cases[i];
          const began = performance.now(),
            cpu = process.cpuUsage();
          const market = kind === 'rolling' ? { ...data, grants: data.grants.filter((g) => g.phase !== 0) } : data;
          const play = design.carry ? carry : phaseReplay;
          const control = trial(play, run, market, design, 'regime', references[base].labels, 1);
          writeFileSync(join(out, i + '.json'), JSON.stringify(control) + '\n', { flag: 'wx' });
          const { user, system } = process.cpuUsage(cpu);
          const seconds = [performance.now() - began, (user + system) / 1000].map((ms) => (ms / 1000).toFixed(1));
          console.error(['timing', i, kind, design.carry, design.schedule.users, ...seconds].join('\t'));
        }
      })
    )
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args[0] === '--check') {
    assert.equal(args.length, 2);
    const result = compareControls(archivedControls(), (i) => {
      try {
        return readFileSync(join(args[1], i + '.json'), 'utf8');
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
        throw e;
      }
    });
    process.stdout.write(JSON.stringify(result) + '\n');
    process.exitCode = result.matched === result.schedules ? 0 : 1;
  } else {
    assert.equal(args.length, 3);
    replayReference(args[0], Number(args[1]), Number(args[2]));
  }
}
