/** Run the fixed historical comparison with node --import tsx scripts/bots/smart-opening-ledger.ts NEW_DIRECTORY */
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
import { withOpportunityLedger, type OpportunityReplay } from './smart-opportunity-ledger';
import { speedSources, verifySpeedControls } from './smart-speed-ledger';
import { openingTransitions } from './smart-opening-switch';
import { stressClocks } from './smart-continuation-clocks';

const root = 'src/features/bot-trading';
const pins: Record<string, string> = {
  'docs/reports/smart-speed/summary.json': 'f15a1b70a1ddebf6dc4cdd47b525c94ae5aab246365b31aaca072fef3603d647',
  'docs/reports/smart-speed/grants.csv': '6c4a908baa093b6aab73d656b97c4dc203555bdc5f241d2e8676cb8152099aac',
  'docs/reports/smart-speed/clocks.json': 'a0c144ef8a05cdc4534a0f9bf212ee32c3f8ec15502376515037599eed5a11d7',
  'docs/reports/smart-speed/transitions.json': '6356a365e7b0a858fa41b03f7f46a620fcd51d906365160799a3c7818dbf7f5f',
  'docs/reports/smart-speed/fills.json': '40ef2664ebfdf4299f5a387e0dafe8493c0e281ed3b134ad454d25519dbd9551',
  'docs/reports/smart-opening/protocol.md': '176294f3dd5fad45efa4b58cd985059fdfeb25681359f286e762944cb9a3d84b',
  'scripts/bots/smart-opening-size.ts': '9a65e305e510399ae5a2a0f6113dff891da9aa59816cc12f5c4c69dd71d08576',
  'scripts/bots/smart-opening-switch.ts': '1f37442f5711f3dc3724a4fac761eb3f3c4b0a631421524cb31f791c16156097',
  'scripts/bots/smart-opening-ledger.patch': '3e1b188b87a574a334ca553ea0d58d0e768145e86ded506098bef4db4023db30',
};

/** Add the new sources and evidence to the prior frozen input set. */
export function openingSources() {
  const files = speedSources();
  for (const path of [...Object.keys(pins), 'scripts/bots/smart-opening-ledger.ts']) {
    const digest = createHash('sha256').update(readFileSync(path)).digest('hex');
    if (pins[path]) assert.equal(digest, pins[path], 'Changed input ' + path);
    files[path] = digest;
  }
  const prev: Record<string, string> = JSON.parse(readFileSync('docs/reports/smart-speed/summary.json', 'utf8')).files;
  for (const [path, digest] of Object.entries(prev)) assert.equal(files[path], digest, 'Changed prior source ' + path);
  return files;
}

/** Keep the same baseline across all studies including the mixed-delay rows. */
export function verifyOpeningControls(csv: string) {
  verifySpeedControls(csv);
  const controls = (text: string) =>
    text
      .trimEnd()
      .split('\n')
      .filter((row) => row.split(',')[4] === 'control');
  assert.deepEqual(controls(csv), controls(readFileSync('docs/reports/smart-speed/grants.csv', 'utf8')));
}

/** Overlay the new decisions on the previous ledger in a private directory, preserving the prior studies. */
export function withOpeningLedger<T>(work: (run: OpportunityReplay) => T) {
  const files = openingSources();
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smart-opening-')));
  try {
    for (const file of readdirSync(root)) if (file.endsWith('.ts')) copyFileSync(join(root, file), join(dir, file));
    for (const study of ['opportunity', 'continuation', 'speed', 'opening']) {
      const path = 'scripts/bots/smart-' + study + '-ledger.patch';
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
    const value = work(run);
    assert.deepEqual(openingSources(), files);
    return value;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Keep the fixed sampling, post-score sale audit and switch comparisons together in one run. */
export function openingStudy(dir: string) {
  const files = openingSources();
  mkdirSync(dir);
  const data = withOpeningLedger((run) =>
    withOpportunityLedger((_previous, score) => {
      const { collect, audit } = withOpportunityAudit(run);
      const { csv, traces, summary } = score(collect);
      verifyOpeningControls(csv);
      const clocks = stressClocks(run);
      const { period, invert, sessions, ...mixed } = clocks.find((c) => c.period === 24 && !c.invert)!;
      assert(period === 24 && !invert && sessions.length === 14);
      assert.deepEqual(mixed, (summary.scenarios as { mixed: { primary: unknown } }).mixed.primary);
      return {
        csv: csv.replaceAll(',opportunity,', ',opening,'),
        summary: { files, ...summary },
        fills: traces.map((row) => ({ ...row, arm: row.arm === 'opportunity' ? 'opening' : row.arm })),
        audit: audit(traces),
        clocks,
        transitions: openingTransitions(run),
      };
    })
  );
  assert.deepEqual(openingSources(), files);
  writeFileSync(join(dir, 'grants.csv'), data.csv, { flag: 'wx' });
  for (const name of ['summary', 'fills', 'audit', 'clocks', 'transitions'] as const)
    writeFileSync(join(dir, name + '.json'), JSON.stringify(data[name], null, 2) + '\n', { flag: 'wx' });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected a new study directory');
  openingStudy(process.argv[2]);
}
