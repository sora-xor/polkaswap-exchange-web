/** Apply a fixed research patch to a private copy of the exact ledger. Never load a wallet or write app sources. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { QuantExecutionScenario, replayQuantCandidate } from '@/features/bot-trading/quant-loop';
import { executionSources } from './smart-execution-ledger';
import type { CadenceEvent } from './smart-cadence-rule';

const root = 'src/features/bot-trading';
const patch = 'scripts/bots/smart-cadence-ledger.patch';
const baseline = 'docs/reports/smart-execution/summary.json';
const pins: Record<string, string> = {
  'docs/reports/smart-execution/summary.json': '5713e3173c742868b79952365b3c16cb002c741bfdbaea408583a1b3acf009ab',
  'scripts/bots/smart-execution-capacity.ts': '2ce845c7d3daf1d9998b720f49d32405b7c4469b4460543469ca8a6e09f4c894',
  'scripts/bots/smart-capacity-study.ts': '9e7d3d751a42a86f350d8de212157191495bbadc4ee89c2baede6b6614732192',
  'scripts/bots/smart-capacity-rule.ts': '4db9130caf24345b19b37a9b9d98b45c44994181a6d01d9fc6132bd4c2dd9c89',
  'scripts/bots/smart-cadence-ledger.patch': 'f598ef4e8bf72d919ba9e869621f7f43699f6ecbabf2ab6c09491f756d540a78',
  'scripts/bots/smart-cadence-rule.ts': 'cc492613d79892a9255c28c5b7e1ee048ec32d6cf385fc8dacb59c52f04929b6',
  'scripts/bots/smart-cadence-study.ts': 'ccef4ec50cd548b360038d2c8afa9d96c644bc17f07fbaed5f7b0707ec846a8f',
  'docs/reports/smart-cadence/protocol.md': 'c5ac44fe7c496d416c733875de8a41ac8b8daa9a278c1054c223568a4f869e0a',
};

/** Require the entire v22 execution source set as well as the committed research plan and adapter. */
export function cadenceSources() {
  const files = executionSources();
  for (const name of [...Object.keys(pins), 'scripts/bots/smart-cadence-ledger.ts']) {
    const hash = createHash('sha256').update(readFileSync(name)).digest('hex');
    if (pins[name]) assert.equal(hash, pins[name], 'Changed study input ' + name);
    files[name] = hash;
  }
  const archived: Record<string, string> = JSON.parse(readFileSync(baseline, 'utf8')).files;
  for (const [name, hash] of Object.entries(archived))
    assert.equal(files[name], hash, 'Changed baseline source ' + name);
  return files;
}

type Args = Parameters<typeof replayQuantCandidate>;
export type CadenceReplay = (
  market: Args[0],
  strategy: Args[1],
  from: number,
  to: number,
  rates: Args[4],
  prefix: undefined,
  scenario: QuantExecutionScenario & { cadence: boolean; observeCadence?: (event: CadenceEvent) => void }
) => ReturnType<typeof replayQuantCandidate>;

/** Apply only the pinned diff, run synchronously and remove the copy on success or failure. */
export function withCadenceLedger<T>(work: (run: CadenceReplay) => T) {
  const files = cadenceSources();
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smart-cadence-')));
  try {
    for (const file of readdirSync(root)) if (file.endsWith('.ts')) copyFileSync(join(root, file), join(dir, file));
    const diff = readFileSync(patch);
    assert.equal(createHash('sha256').update(diff).digest('hex'), files[patch]);
    execFileSync('git', ['apply', '--whitespace=error', '-'], {
      cwd: dir,
      input: diff,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { PATH: process.env.PATH, GIT_CEILING_DIRECTORIES: dir },
    });
    const compiled = createRequire(import.meta.url)(join(dir, 'quant-loop.ts')) as {
      replayQuantCandidate: CadenceReplay;
    };
    assert.equal(typeof compiled.replayQuantCandidate, 'function');
    const report = work(compiled.replayQuantCandidate);
    assert.deepEqual(cadenceSources(), files, 'Study inputs changed during replay');
    return report;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
