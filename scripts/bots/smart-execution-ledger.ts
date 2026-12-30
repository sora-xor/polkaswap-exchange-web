/** Apply a fixed research patch to a private copy of the exact ledger. Never load a wallet or write app sources. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { QuantExecutionScenario, replayQuantCandidate } from '@/features/bot-trading/quant-loop';
import type { ExecutionArm } from './smart-execution-rule';

const root = 'src/features/bot-trading';
const patch = 'scripts/bots/smart-execution-ledger.patch';
const rule = 'scripts/bots/smart-execution-rule.ts';
const recovery = 'scripts/bots/smart-execution-recovery.ts';
const pins = {
  [recovery]: '888c9ad4b95c21babda4da079d377917fdaba14fcd8b0779449ad1f6587d573a',
  'docs/reports/smart-execution/recovery.md': '58362643911cbc42061005eb9366eb9cecd98532671f9dc1a4f6448438021c2a',
  [root + '/quant-loop.ts']: '3db09fe1d378b65742143ba644e5553cad998a5c40c6bddc29a4caf654a8f2d6',
  [patch]: '0321355c7cd32c2ce82b1c4a12368aa852d3d5bcb90ec28bb8e88d7ed1273360',
  [rule]: '9dffbb4000cb286d5d173a5a01452c09520ab61d3cc15ff42484f7030f15ca13',
  'docs/reports/smart-execution/protocol.md': '3f48f3df08d525ed9206fb12d805ad41b146caee6b3470aacced045ff9cc128b',
};

/** Fingerprint replay sources and check strategy, adapter and plan against their pre-run versions. */
export function executionSources() {
  const all = [
    ...readdirSync(root)
      .filter((f) => f.endsWith('.ts'))
      .sort()
      .map((f) => join(root, f)),
    ...Object.keys(pins),
    ...[
      'smart-execution',
      'smart-execution-ledger',
      'smart-execution-metrics',
      'smart-validation-replay',
      'smart-validation-bootstrap',
      'smart-validation-folds',
      'smart-intrahour',
      'super-smart-compare',
      'super-smart-forward',
    ].map((f) => 'scripts/bots/' + f + '.ts'),
  ];
  const files = Object.fromEntries(
    [...new Set(all)].map((f) => [f, createHash('sha256').update(readFileSync(f)).digest('hex')])
  );
  for (const [name, expected] of Object.entries(pins))
    assert.equal(files[name], expected, 'Restore reviewed execution input ' + name);
  return files;
}

type Args = Parameters<typeof replayQuantCandidate>;
export type ResearchReplay = (
  market: Args[0],
  strategy: Args[1],
  from: number,
  to: number,
  rates: Args[4],
  prefix: undefined,
  scenario: QuantExecutionScenario & { executionArm: ExecutionArm | 'recovery' }
) => ReturnType<typeof replayQuantCandidate>;

/** Apply only the pinned diff, run synchronously and remove the copy on success or failure. */
export function withExecutionLedger<T>(work: (run: ResearchReplay) => T) {
  const files = executionSources();
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smart-execution-')));
  try {
    for (const file of readdirSync(root)) if (file.endsWith('.ts')) copyFileSync(join(root, file), join(dir, file));
    copyFileSync(recovery, join(dir, 'smart-execution-recovery.ts'));
    copyFileSync(rule, join(dir, 'smart-execution-rule.ts'));
    const diff = readFileSync(patch);
    assert.equal(createHash('sha256').update(diff).digest('hex'), files[patch]);
    execFileSync('git', ['apply', '--whitespace=error', '-'], {
      cwd: dir,
      input: diff,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { PATH: process.env.PATH, GIT_CEILING_DIRECTORIES: dir },
    });
    const compiled = createRequire(import.meta.url)(join(dir, 'quant-loop.ts')) as {
      replayQuantCandidate: ResearchReplay;
    };
    assert.equal(typeof compiled.replayQuantCandidate, 'function');
    const report = work(compiled.replayQuantCandidate);
    assert.deepEqual(executionSources(), files, 'Study inputs changed during replay');
    return report;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
