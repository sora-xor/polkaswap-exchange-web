/** Run all predeclared component combinations against a private copy of the frozen ledger. */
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

import type { OpportunityReplay } from './smart-opportunity-ledger';
import { executionMetrics, type ExecutionRow } from './smart-execution-metrics';
import { timingSources } from './smart-timing-ledger';
import { timingFamily } from './smart-timing-family';
import { arms, corners, additions, type Arm } from './smart-timing-switches';

const root = 'src/features/bot-trading';
const archive = 'docs/reports/smart-timing/';
const daily = ['direct', 'delay', 'delayHalf'];
type Row = ExecutionRow & { scenario: string };
type Study = (run: OpportunityReplay) => { csv: string; rows: Row[] };

/** Check the frozen study, component plan, programs and previous results before and after use. */
function componentSources() {
  const files = timingSources();
  for (const file of ['protocol.sha256', 'components.sha256']) {
    for (const line of readFileSync(archive + file, 'utf8')
      .trimEnd()
      .split('\n')) {
      const [digest, path] = line.split('  ');
      assert.match(
        path,
        /^(docs\/reports|scripts\/bots|tests\/unit\/scripts\/bots)\/smart-[a-zA-Z0-9.-]+(\/[a-zA-Z0-9.-]+)*$/
      );
      assert(!path.includes('..'));
      assert.equal(createHash('sha256').update(readFileSync(path)).digest('hex'), digest, path);
      files[path] = digest;
    }
  }
  return files;
}

/** Overlay the new decisions on the previous ledger in a private directory, preserving the prior studies. */
function withComponents<T>(work: (run: OpportunityReplay, score: Study) => T) {
  const files = componentSources();
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smart-timing-')));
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
      'recovery-ledger',
      'recovery-study',
      'anchor-ledger',
      'timing-ledger',
      'timing-components',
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
    const score: Study = load(join(dir, studyFile)).componentRows;
    assert.equal(typeof score, 'function');
    const value = work(run, score);
    assert.deepEqual(componentSources(), files);
    return value;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Retain every approved and refused start on the declared calendars. */
function selectedRows(arm: (typeof corners)[number]) {
  return readFileSync('docs/reports/smart-' + arm + '/grants.csv', 'utf8')
    .trimEnd()
    .split('\n')
    .filter((line, i) => {
      const [, , phase, scenario] = line.split(',');
      return (
        !i ||
        daily.includes(scenario) ||
        (phase === '0' && ['half', 'quarter', 'thin', 'fees', 'failure', 'delayHeadroom', 'mixed'].includes(scenario))
      );
    });
}

/** Produce paired per-scenario estimates and assert exact agreement on every prior arm. */
function compare(run: OpportunityReplay, score: Study, arm: Arm) {
  const { rows, csv } = score((market, strategy, from, to, costs, prefix, options) => {
    const extra = { ...options, component: arm };
    return run(market, strategy, from, to, costs, prefix, extra);
  });
  const lines = csv
    .replaceAll(',opportunity,', ',' + arm + ',')
    .trimEnd()
    .split('\n');
  assert.equal(rows.length, 629);
  assert.equal(lines.length, 1259);
  const controls = (_: string, i: number) => !i || i % 2 === 1;
  assert.deepEqual(lines.filter(controls), selectedRows('timing').filter(controls));
  for (const corner of corners) if (arm === corner) assert.deepEqual(lines, selectedRows(corner));
  const summary = Object.fromEntries(
    [...new Set(rows.map((r) => r.scenario))].map((name) => {
      const subset = rows.filter((r) => r.scenario === name);
      return [
        name,
        {
          primary: executionMetrics(subset.filter((r) => !r.phase)),
          ...(daily.includes(name) && { daily: executionMetrics(subset) }),
        },
      ];
    })
  );
  return {
    arm,
    summary,
    csv: lines.join('\n') + '\n',
    primary: lines.filter((l, i) => !i || l.split(',')[2] === '0').join('\n') + '\n',
  };
}

/** Archive every cell and widen the comparison family without any selection for deployment. */
export function componentStudy(dir: string) {
  mkdirSync(dir);
  const result = withComponents((run, score) => arms.map((arm) => compare(run, score, arm)));
  const summary = Object.fromEntries(result.map((r) => [r.arm, r.summary]));
  const family = timingFamily(Object.fromEntries(additions.map((a) => [a, result.find((r) => r.arm === a)!.primary])));
  for (const r of result) writeFileSync(join(dir, r.arm + '.csv'), r.csv, { flag: 'wx' });
  for (const [key, value] of Object.entries({ summary, family }))
    writeFileSync(join(dir, key + '.json'), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected a new component directory');
  componentStudy(process.argv[2]);
}
