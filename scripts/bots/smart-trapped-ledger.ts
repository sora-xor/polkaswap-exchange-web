/** Run the fixed historical comparison with node --import tsx scripts/bots/smart-trapped-ledger.ts NEW_DIRECTORY */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { withOpportunityAudit } from './smart-opportunity-audit';
import type { OpportunityReplay } from './smart-opportunity-ledger';
import { openingSources, verifyOpeningControls, withOpeningLedger } from './smart-opening-ledger';
import { openingTransitions } from './smart-opening-switch';
import { stressClocks } from './smart-continuation-clocks';

const root = 'src/features/bot-trading';
const pins: Record<string, string> = {
  'docs/reports/smart-opening/summary.json': 'e12ab30e63e7c5f9487973724ebf53e1d173e25608324bfdfe2a8e7dd39208ac',
  'docs/reports/smart-opening/grants.csv': '8fe9996134d0d8c4f60bc503a6e8e22ebadb384945c585f0b4bdda6fa6c7b3cb',
  'docs/reports/smart-opening/clocks.json': 'a0c144ef8a05cdc4534a0f9bf212ee32c3f8ec15502376515037599eed5a11d7',
  'docs/reports/smart-opening/transitions.json': '7f8506e0c151d46b5f4eb5291db39a4591c89ace4fbc8f7acf0dec0fe761b1ee',
  'docs/reports/smart-trapped/protocol.md': '9df03f535ef9abe0677de7ca75760bd8de70f9546c5897b0564fbd79e9b4c650',
  'scripts/bots/smart-trapped-metrics.ts': '093ee22a25e89b93f46a9d40085e3687c1f01c2f393dd1734a7a5816e09457ec',
  'scripts/bots/smart-trapped-model.ts': 'aae85e20c30e9a81c2bfa7b914d81fa65da6ef256f763dac64a234f7e70b5ade',
  'scripts/bots/smart-trapped-study.patch': '1d3e00fc25e66bb999eff564da8a12c2bd51adee06188aba767c2e1589748ef3',
  'scripts/bots/smart-trapped-ledger.patch': 'baf80dd26f747c1103ad1bb52b39103a91b792fabecb000503f465e57a8ea126',
};

/** Add the new sources and evidence to the prior frozen input set. */
export function trappedSources() {
  const files = openingSources();
  for (const path of [...Object.keys(pins), 'scripts/bots/smart-trapped-ledger.ts']) {
    const digest = createHash('sha256').update(readFileSync(path)).digest('hex');
    if (pins[path]) assert.equal(digest, pins[path], 'Changed input ' + path);
    files[path] = digest;
  }
  const prev: Record<string, string> = JSON.parse(
    readFileSync('docs/reports/smart-opening/summary.json', 'utf8')
  ).files;
  for (const [path, digest] of Object.entries(prev)) assert.equal(files[path], digest, 'Changed prior source ' + path);
  return files;
}

type Study = (
  run: OpportunityReplay,
  previous: OpportunityReplay
) => {
  csv: string;
  priorCsv: string;
  durations: string[];
  priorDurations: string[];
  traces: Parameters<ReturnType<typeof withOpportunityAudit>['audit']>[0];
  summary: Record<string, unknown>;
};

/** Check every comparator, including unchanged refusals, before collecting paired durations. */
export function verifyTrappedControls(csv: string, priorCsv: string) {
  verifyOpeningControls(csv);
  assert.equal(
    priorCsv.replaceAll(',opportunity,', ',opening,'),
    readFileSync('docs/reports/smart-opening/grants.csv', 'utf8')
  );
  const controls = (text: string) => text.split('\n').filter((row) => row.split(',')[4] === 'control');
  assert.deepEqual(controls(csv), controls(priorCsv));
}

/** Overlay the new decisions on the previous ledger in a private directory, preserving the prior studies. */
export function withTrappedLedger<T>(work: (run: OpportunityReplay, score: Study) => T) {
  const files = trappedSources();
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smart-trapped-')));
  try {
    for (const file of readdirSync(root)) if (file.endsWith('.ts')) copyFileSync(join(root, file), join(dir, file));
    const studyFile = 'smart-cadence-study.ts';
    copyFileSync(join('scripts/bots', studyFile), join(dir, studyFile));
    for (const study of [
      'opportunity-study',
      'opportunity-ledger',
      'continuation-ledger',
      'speed-ledger',
      'opening-ledger',
      'trapped-ledger',
      'trapped-study',
    ]) {
      const path = 'scripts/bots/smart-' + study + '.patch';
      const input = readFileSync(path);
      assert.equal(createHash('sha256').update(input).digest('hex'), files[path]);
      execFileSync('git', ['apply', '--whitespace=error', '-'], {
        cwd: dir,
        input,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { PATH: process.env.PATH, GIT_CEILING_DIRECTORIES: dir },
      });
    }
    const load = createRequire(import.meta.url);
    const run: OpportunityReplay = load(join(dir, 'quant-loop.ts')).replayQuantCandidate;
    assert.equal(typeof run, 'function');
    const score: Study = load(join(dir, studyFile)).runOpportunityStudy;
    assert.equal(typeof score, 'function');
    const value = work(run, score);
    assert.deepEqual(trappedSources(), files);
    return value;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Keep the fixed sampling, post-score sale audit and switch comparisons together in one run. */
export function trappedStudy(dir: string) {
  const files = trappedSources();
  mkdirSync(dir);
  const data = withTrappedLedger((run, score) =>
    withOpeningLedger((previous) => {
      const { collect, audit } = withOpportunityAudit(run);
      const { csv, priorCsv, traces, durations, priorDurations, summary } = score(collect, previous);
      verifyTrappedControls(csv, priorCsv);
      const control = (row: string) => row.split(',')[3] === 'control';
      assert.deepEqual(durations.filter(control), priorDurations.filter(control));
      const durationCsv =
        [
          'startUtc,phase,scenario,arm,episodes,unresolved,exposedMs,blockedMs,partialMs,longestMs',
          ...durations.map((row) => row.replace(',opportunity,', ',trapped,')),
          ...priorDurations.filter((row) => !control(row)).map((row) => row.replace(',opportunity,', ',opening,')),
        ].join('\n') + '\n';
      const clocks = stressClocks(run);
      const { period, invert, sessions, ...mixed } = clocks.find((c) => c.period === 24 && !c.invert)!;
      assert(period === 24 && !invert && sessions.length === 14);
      assert.deepEqual(mixed, (summary.scenarios as { mixed: { primary: unknown } }).mixed.primary);
      return {
        durationCsv,
        csv: csv.replaceAll(',opportunity,', ',trapped,'),
        summary: { files, ...summary },
        fills: traces.map((row) => ({ ...row, arm: row.arm === 'opportunity' ? 'trapped' : row.arm })),
        audit: audit(traces),
        clocks,
        transitions: openingTransitions(run),
      };
    })
  );
  assert.deepEqual(trappedSources(), files);
  writeFileSync(join(dir, 'grants.csv'), data.csv, { flag: 'wx' });
  writeFileSync(join(dir, 'durations.csv'), data.durationCsv, { flag: 'wx' });
  const transitions = JSON.stringify(data.transitions, null, 2).replaceAll('"opening":', '"trapped":');
  writeFileSync(join(dir, 'transitions.json'), transitions + '\n', { flag: 'wx' });
  for (const name of ['summary', 'fills', 'audit', 'clocks'] as const)
    writeFileSync(join(dir, name + '.json'), JSON.stringify(data[name], null, 2) + '\n', { flag: 'wx' });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected a new study directory');
  trappedStudy(process.argv[2]);
}
