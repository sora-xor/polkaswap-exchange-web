/** Run the fixed historical comparison with node --import tsx scripts/bots/smart-continuation-ledger.ts NEW_DIRECTORY */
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
import {
  opportunitySources,
  verifyOpportunityControls,
  withOpportunityLedger,
  type OpportunityReplay,
} from './smart-opportunity-ledger';
import { stressClocks } from './smart-continuation-clocks';

const root = 'src/features/bot-trading';
const pins: Record<string, string> = {
  'docs/reports/smart-opportunity/summary.json': 'a44039145f8fdf6ac273ad911cac623feed363b54554c99e9fd23d95ab4d0b8e',
  'docs/reports/smart-opportunity/grants.csv': '542dec3494c13f60f2e3e0dca92a0bf261b72a776da5d0c8d095f0f10fbd6e70',
  'docs/reports/smart-continuation/protocol.md': 'beaf4d1674fa82ce3bce500199fc8dd3145f2fb2d1b692fe05721e2d66e55540',
  'scripts/bots/smart-continuation-size.ts': '090e42bd3f76fb301b6523582dc5e9d40946494ac1e28bb7622934fda561bb81',
  'scripts/bots/smart-continuation-rule.ts': 'c6b7de6a954337ecd830347c9466710786d19643868788bbf517a8c02bb40a19',
  'scripts/bots/smart-continuation-clocks.ts': 'e2f5c3100d078863632eda15e8cbff02332d5afd9dd7d22488e94134473b2049',
  'scripts/bots/smart-continuation-ledger.patch': '29f178df52e9daa85ba9beb49284f4863035183d6e9acae2cf2c205a934182c1',
};

/** Add the new sources and evidence to the prior frozen input set. */
export function continuationSources() {
  const files = opportunitySources();
  for (const path of [...Object.keys(pins), 'scripts/bots/smart-continuation-ledger.ts']) {
    const digest = createHash('sha256').update(readFileSync(path)).digest('hex');
    if (pins[path]) assert.equal(digest, pins[path], 'Changed input ' + path);
    files[path] = digest;
  }
  const prev: Record<string, string> = JSON.parse(
    readFileSync('docs/reports/smart-opportunity/summary.json', 'utf8')
  ).files;
  for (const [path, digest] of Object.entries(prev)) assert.equal(files[path], digest, 'Changed prior source ' + path);
  return files;
}

/** Keep the same baseline across all three studies including the mixed-delay rows. */
export function verifyContinuationControls(csv: string) {
  verifyOpportunityControls(csv);
  const controls = (text: string) =>
    text
      .trimEnd()
      .split('\n')
      .filter((row) => row.split(',')[4] === 'control');
  assert.deepEqual(controls(csv), controls(readFileSync('docs/reports/smart-opportunity/grants.csv', 'utf8')));
}

/** Overlay the new decisions on the opportunity ledger in a private directory, preserving the prior studies. */
export function withContinuationLedger<T>(work: (run: OpportunityReplay) => T) {
  const files = continuationSources();
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smart-continuation-')));
  try {
    for (const file of readdirSync(root)) if (file.endsWith('.ts')) copyFileSync(join(root, file), join(dir, file));
    for (const study of ['opportunity', 'continuation']) {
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
    assert.deepEqual(continuationSources(), files);
    return value;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Reuse the previous study's exact sampling and branch audit. Relabel only the exported candidate arm. */
export function continuationStudy(dir: string) {
  const files = continuationSources();
  mkdirSync(dir);
  const data = withContinuationLedger((run) =>
    withOpportunityLedger((_previous, score) => {
      const { collect, audit } = withOpportunityAudit(run);
      const { csv, traces, summary } = score(collect);
      verifyContinuationControls(csv);
      const clocks = stressClocks(run);
      const { period, invert, sessions, ...mixed } = clocks.find((c) => c.period === 24 && !c.invert)!;
      assert(period === 24 && !invert && sessions.length === 14);
      assert.deepEqual(mixed, (summary.scenarios as { mixed: { primary: unknown } }).mixed.primary);
      return {
        csv: csv.replaceAll(',opportunity,', ',continuation,'),
        summary: { files, ...summary },
        fills: traces.map((row) => ({ ...row, arm: row.arm === 'opportunity' ? 'continuation' : row.arm })),
        audit: audit(traces),
        clocks,
      };
    })
  );
  assert.deepEqual(continuationSources(), files);
  writeFileSync(join(dir, 'grants.csv'), data.csv, { flag: 'wx' });
  for (const name of ['summary', 'fills', 'audit', 'clocks'] as const)
    writeFileSync(join(dir, name + '.json'), JSON.stringify(data[name], null, 2) + '\n', { flag: 'wx' });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected a new study directory');
  continuationStudy(process.argv[2]);
}
