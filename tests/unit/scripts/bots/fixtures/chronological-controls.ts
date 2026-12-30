/** Reuse the verified historical validator only within a single malformed-control matrix. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { hash } from 'node:crypto';
import {
  closeSync,
  copyFileSync,
  mkdtempSync,
  openSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

type Validator = (rows: Record<string, string>) => unknown;
const { require: load }: { require: (file: string, from: string) => { timingFamily: Validator } } = createRequire(
  import.meta.url
)('tsx/cjs/api');

const digests = {
  retry: 'ad0f6661c8a22bc8545cd5d7f8a55637e3ecfd42bd8e47d9d16fca08393110c2',
  expiry: '9680341e14b7a22306a3d8f0627af874264d0188393f241dbbd760f195196be2',
};

type Input = { csv: string; supplied: Record<string, string> };

/** A regular file lets the CLI read a large paired ledger without blocking on synchronous pipe capacity. */
export function validationCli(study: keyof typeof digests, input: Input): string {
  const dir = mkdtempSync(join(tmpdir(), 'chronological-ledger-'));
  try {
    const file = join(dir, 'ledgers.json');
    writeFileSync(file, JSON.stringify(input), { flag: 'wx', mode: 0o600 });
    const fd = openSync(file, 'r');
    try {
      return execFileSync(process.execPath, ['--import', 'tsx', `scripts/bots/smart-${study}-validation.ts`], {
        encoding: 'utf8',
        stdio: [fd, 'pipe', 'pipe'],
        timeout: 12_000,
      });
    } finally {
      closeSync(fd);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Apply the same overlays in order. Authenticate the final module before loading it, just as the CLI does. */
export function prepareControlCheck(study: keyof typeof digests) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'chronological-controls-')));
  try {
    const file = 'smart-recovery-validation.ts';
    const path = join(dir, file);
    copyFileSync(join('scripts/bots', file), path);
    const layers = [
      'timing-validation',
      'timing-family',
      'patience-validation',
      'resilience-validation',
      'arrival-validation',
      'tempo-validation',
      'latency-validation',
      'margin-validation',
      'confirm-validation',
      'wait-validation',
      'retry-validation',
    ];
    if (study === 'expiry') layers.push('expiry-validation');
    const patches = layers.map((name) => resolve('scripts/bots', 'smart-' + name + '.patch'));
    execFileSync('git', ['apply', '--whitespace=error', ...patches], {
      cwd: dir,
      env: { PATH: process.env.PATH, GIT_CEILING_DIRECTORIES: dir },
      timeout: 12_000,
    });
    assert.equal(hash('sha256', readFileSync(path)), digests[study], 'Changed validation source');
    const { timingFamily } = load(path, import.meta.url);
    assert.equal(typeof timingFamily, 'function');
    return ({ csv, supplied }: Input) => {
      try {
        return timingFamily({ ...supplied, [study]: csv });
      } catch (error) {
        // Also exercise the original CLI and its patch-by-patch checks for every benchmark control.
        if (process.env.POLKASWAP_SUITE_BENCHMARK === '1') {
          assert(error instanceof Error);
          const message = error.message.split('\n')[0];
          assert.match(message, /^Different v22 controls for [a-zA-Z]+$/);
          assert.throws(
            () => validationCli(study, { csv, supplied }),
            (failure: unknown) =>
              failure instanceof Error &&
              'stderr' in failure &&
              typeof failure.stderr === 'string' &&
              failure.stderr.includes(message),
            'The CLI must reject the same comparator as the in-process validator'
          );
        }
        throw error;
      }
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
