/** Offline research adapter. Run node --import tsx scripts/bots/smart-opportunity-ledger.ts NEW_DIRECTORY */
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
import { cadenceSources, type CadenceReplay } from './smart-cadence-ledger';
import { withOpportunityAudit } from './smart-opportunity-audit';
import type { OpportunityEvent } from './smart-opportunity-rule';

const root = 'src/features/bot-trading';
const study = 'smart-cadence-study.ts';
const controls = 'docs/reports/smart-cadence/grants.csv';
const pins: Record<string, string> = {
  'docs/reports/smart-cadence/summary.json': '6329dc0923285d41c1edff12cc4e40338fd2dfc7395b7f07408e1a2e0f120e92',
  'docs/reports/smart-cadence/grants.csv': '4673505ad189a44819aa0ca2dd6a9bd89865ee168de4bfbb60ec215d6f4bba07',
  'scripts/bots/smart-opportunity-audit.ts': '43d510edf8f06af99e3565083905b9520a7c288448e4ef3b09cac80977f41dd0',
  'scripts/bots/smart-opportunity-ledger.patch': '73035e3be5b51d48e79af94c3bfb0e3b2c797daf75174086bbd1413e1d7e9f71',
  'scripts/bots/smart-opportunity-study.patch': '669ae3f0a053b8294be111ad1ef26376ecee5d224269c9db83432cc94ef78608',
  'scripts/bots/smart-opportunity-rule.ts': '714cd5255de54546c2abe33a14fd0ed1c7503064e3c21957bf9eb1c748ec910d',
  'docs/reports/smart-opportunity/protocol.md': 'f48f6305c8e72152bd014a76bf9d1d7f74af2c0279948c6afd4eba838c075327',
};

/** Require the exact prior source tree, plans and all decision code before loading the temporary modules. */
export function opportunitySources() {
  const files = cadenceSources();
  for (const name of [...Object.keys(pins), 'scripts/bots/smart-opportunity-ledger.ts']) {
    const digest = createHash('sha256').update(readFileSync(name)).digest('hex');
    if (pins[name]) assert.equal(digest, pins[name], 'Changed input ' + name);
    files[name] = digest;
  }
  const prior: Record<string, string> = JSON.parse(
    readFileSync('docs/reports/smart-cadence/summary.json', 'utf8')
  ).files;
  for (const [name, digest] of Object.entries(prior)) assert.equal(files[name], digest, 'Changed prior source ' + name);
  return files;
}

/** Include mixed latency, rejections, timing clocks and the complete stress curve. */
export function verifyOpportunityControls(csv: string) {
  const archived = readFileSync(controls, 'utf8');
  assert.equal(createHash('sha256').update(archived).digest('hex'), pins[controls]);
  const extract = (text: string) =>
    text
      .trimEnd()
      .split('\n')
      .filter((line, i) => !i || line.split(',')[4] === 'control');
  const expected = extract(archived),
    actual = extract(csv);
  assert.equal(expected.length, 3065);
  assert.equal(actual.length, expected.length);
  expected.forEach((row, i) => assert.equal(actual[i], row, 'Different control at row ' + i));
}

type Prior = Parameters<CadenceReplay>;
export type OpportunityReplay = (
  market: Prior[0],
  strategy: Prior[1],
  from: number,
  to: number,
  costs: Prior[4],
  prefix: Prior[5],
  options: Omit<Prior[6], 'cadence' | 'observeCadence'> & {
    opportunity: boolean;
    observeOpportunity?: (e: OpportunityEvent) => void;
    auditFlipAt?: number;
  }
) => ReturnType<CadenceReplay>;
type Study = (run: OpportunityReplay) => {
  csv: string;
  traces: Parameters<ReturnType<typeof withOpportunityAudit>['audit']>[0];
  summary: Record<string, unknown>;
};

/** Preserve both prior experiments by applying the two pinned diffs only to private temporary copies. */
export function withOpportunityLedger<T>(work: (run: OpportunityReplay, study: Study) => T) {
  const files = opportunitySources();
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smart-opportunity-')));
  try {
    for (const name of readdirSync(root)) if (name.endsWith('.ts')) copyFileSync(join(root, name), join(dir, name));
    copyFileSync(join('scripts/bots', study), join(dir, study));
    for (const kind of ['study', 'ledger']) {
      const path = 'scripts/bots/smart-opportunity-' + kind + '.patch';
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
    const { replayQuantCandidate } = load(join(dir, 'quant-loop.ts')) as { replayQuantCandidate: OpportunityReplay };
    const { runOpportunityStudy } = load(join(dir, study)) as { runOpportunityStudy: Study };
    assert.equal(typeof replayQuantCandidate, 'function');
    assert.equal(typeof runOpportunityStudy, 'function');
    const result = work(replayQuantCandidate, runOpportunityStudy);
    assert.deepEqual(opportunitySources(), files);
    return result;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Score once, verify every paired control, then fork each eligible primary and quarter-hour exit for attribution. */
export function opportunityStudy(dir: string) {
  const files = opportunitySources();
  mkdirSync(dir);
  const data = withOpportunityLedger((run, score) => {
    const { collect, audit } = withOpportunityAudit(run);
    const { csv, traces, summary } = score(collect);
    verifyOpportunityControls(csv);
    return { csv, summary: { files, ...summary }, fills: traces, audit: audit(traces) };
  });
  assert.deepEqual(opportunitySources(), files);
  writeFileSync(join(dir, 'grants.csv'), data.csv, { flag: 'wx' });
  for (const name of ['summary', 'fills', 'audit'] as const)
    writeFileSync(join(dir, name + '.json'), JSON.stringify(data[name], null, 2) + '\n', { flag: 'wx' });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected a new study directory');
  opportunityStudy(process.argv[2]);
}
