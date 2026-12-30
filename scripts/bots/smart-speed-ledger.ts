/** Run the fixed historical comparison with node --import tsx scripts/bots/smart-speed-ledger.ts NEW_DIRECTORY */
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
import { continuationSources, verifyContinuationControls } from './smart-continuation-ledger';
import { stressClocks } from './smart-continuation-clocks';

const root = 'src/features/bot-trading';
const pins: Record<string, string> = {
  'docs/reports/smart-continuation/summary.json': '9dc60e77c38fb9bd56d71ada7bef7d4b19c5ef65078f1fc2d3700fd6cd681026',
  'docs/reports/smart-continuation/grants.csv': '313769d368fd48037c2c24459d3b1e7dbfd400d01c7e9b47f3984e3b4c61cd6f',
  'docs/reports/smart-continuation/clocks.json': 'b4353cc566ac83ec8f537f475e5a55044e4ce1b2c9e1726feeb87f524a6deca6',
  'docs/reports/smart-speed/protocol.md': '67fa7d100145c75c09a7626e78d9e09af343cff1f29892772d4766bfc7154e9c',
  'scripts/bots/smart-speed-size.ts': '21c5b9a5ff7641d4c514fdc3ae3f80e86aa7c85c9cad1b0822a41c65d189f6ad',
  'scripts/bots/smart-speed-switch.ts': '223d36364bd2413d1353d7766dee7b26d57017d7c0e6c019a34eb23bc85114b4',
  'scripts/bots/smart-speed-ledger.patch': 'ded677ca7852eaea33a789fd54b535759949963bdba3b3b99ab8bf6dd141763a',
};

/** Add the new sources and evidence to the prior frozen input set. */
export function speedSources() {
  const files = continuationSources();
  for (const path of [...Object.keys(pins), 'scripts/bots/smart-speed-ledger.ts']) {
    const digest = createHash('sha256').update(readFileSync(path)).digest('hex');
    if (pins[path]) assert.equal(digest, pins[path], 'Changed input ' + path);
    files[path] = digest;
  }
  const prev: Record<string, string> = JSON.parse(
    readFileSync('docs/reports/smart-continuation/summary.json', 'utf8')
  ).files;
  for (const [path, digest] of Object.entries(prev)) assert.equal(files[path], digest, 'Changed prior source ' + path);
  return files;
}

/** Keep the same baseline across all studies including the mixed-delay rows. */
export function verifySpeedControls(csv: string) {
  verifyContinuationControls(csv);
  const controls = (text: string) =>
    text
      .trimEnd()
      .split('\n')
      .filter((row) => row.split(',')[4] === 'control');
  assert.deepEqual(controls(csv), controls(readFileSync('docs/reports/smart-continuation/grants.csv', 'utf8')));
}

/** Overlay the new decisions on the continuation ledger in a private directory, preserving the prior studies. */
export function withSpeedLedger<T>(work: (run: OpportunityReplay) => T) {
  const files = speedSources();
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smart-speed-')));
  try {
    for (const file of readdirSync(root)) if (file.endsWith('.ts')) copyFileSync(join(root, file), join(dir, file));
    for (const study of ['opportunity', 'continuation', 'speed']) {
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
    assert.deepEqual(speedSources(), files);
    return value;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Reuse the previous study's exact sampling and branch audit. Relabel only the exported candidate arm. */
export function speedStudy(dir: string) {
  const files = speedSources();
  mkdirSync(dir);
  const data = withSpeedLedger((run) =>
    withOpportunityLedger((_previous, score) => {
      const { collect, audit } = withOpportunityAudit(run);
      const { csv, traces, summary } = score(collect);
      verifySpeedControls(csv);
      const clocks = stressClocks(run);
      const { period, invert, sessions, ...mixed } = clocks.find((c) => c.period === 24 && !c.invert)!;
      assert(period === 24 && !invert && sessions.length === 14);
      assert.deepEqual(mixed, (summary.scenarios as { mixed: { primary: unknown } }).mixed.primary);
      return {
        csv: csv.replaceAll(',opportunity,', ',speed,'),
        summary: { files, ...summary },
        fills: traces.map((row) => ({ ...row, arm: row.arm === 'opportunity' ? 'speed' : row.arm })),
        audit: audit(traces),
        clocks,
      };
    })
  );
  assert.deepEqual(speedSources(), files);
  writeFileSync(join(dir, 'grants.csv'), data.csv, { flag: 'wx' });
  for (const name of ['summary', 'fills', 'audit', 'clocks'] as const)
    writeFileSync(join(dir, name + '.json'), JSON.stringify(data[name], null, 2) + '\n', { flag: 'wx' });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected a new study directory');
  speedStudy(process.argv[2]);
}
