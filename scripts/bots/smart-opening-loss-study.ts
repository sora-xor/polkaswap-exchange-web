/** Run the separate failed-sale sensitivity with node --import tsx scripts/bots/smart-opening-loss-study.ts NEW_DIRECTORY */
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
import { stressClocks } from './smart-continuation-clocks';
import { openingSources, verifyOpeningControls } from './smart-opening-ledger';
import { openingTransitions } from './smart-opening-switch';
import { withOpportunityAudit } from './smart-opportunity-audit';
import { withOpportunityLedger, type OpportunityReplay } from './smart-opportunity-ledger';

/** Check the original experiment before changing only the first-buy import on a private copy. */
export function withLossLedger<T>(work: (run: OpportunityReplay, files: Record<string, string>) => T) {
  const files = openingSources();
  const original: Record<string, string> = JSON.parse(
    readFileSync('docs/reports/smart-opening/summary.json', 'utf8')
  ).files;
  assert.deepEqual(files, original);
  const paths = [
    'docs/reports/smart-opening/loss.md',
    'scripts/bots/smart-opening-loss.ts',
    'scripts/bots/smart-opening-loss.patch',
    'scripts/bots/smart-opening-loss-study.ts',
  ];
  const digest = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');
  for (const path of paths) files[path] = digest(path);
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smart-opening-loss-')));
  try {
    const root = 'src/features/bot-trading';
    for (const file of readdirSync(root)) if (file.endsWith('.ts')) copyFileSync(join(root, file), join(dir, file));
    for (const name of [
      'opportunity-ledger',
      'continuation-ledger',
      'speed-ledger',
      'opening-ledger',
      'opening-loss',
    ]) {
      const path = 'scripts/bots/smart-' + name + '.patch';
      const input = readFileSync(path);
      assert.equal(createHash('sha256').update(input).digest('hex'), files[path]);
      execFileSync('git', ['apply', '--whitespace=error', '-'], {
        cwd: dir,
        input,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { PATH: process.env.PATH, GIT_CEILING_DIRECTORIES: dir },
      });
    }
    const run: OpportunityReplay = createRequire(import.meta.url)(join(dir, 'quant-loop.ts')).replayQuantCandidate;
    const result = work(run, files);
    assert.deepEqual(openingSources(), original);
    for (const path of paths) assert.equal(digest(path), files[path]);
    return result;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Reuse the same study and output schema. The candidate arm inside this separate directory is the sensitivity. */
export function lossStudy(dir: string) {
  mkdirSync(dir);
  withLossLedger((run, files) =>
    withOpportunityLedger((_unused, score) => {
      const { collect, audit } = withOpportunityAudit(run);
      const { csv, traces, summary } = score(collect);
      verifyOpeningControls(csv);
      const data = {
        summary: { files, experiment: 'opening-loss', ...summary },
        fills: traces.map((t) => ({ ...t, arm: t.arm === 'opportunity' ? 'opening' : t.arm })),
        audit: audit(traces),
        clocks: stressClocks(run),
        transitions: openingTransitions(run),
      };
      writeFileSync(join(dir, 'grants.csv'), csv.replaceAll(',opportunity,', ',opening,'), { flag: 'wx' });
      for (const [name, value] of Object.entries(data))
        writeFileSync(join(dir, name + '.json'), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
    })
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected a new directory');
  lossStudy(process.argv[2]);
}
