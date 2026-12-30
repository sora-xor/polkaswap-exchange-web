// @vitest-environment node
/** Keep the archived engine isolated and reject drift even in the private tree. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, lstatSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'vitest';
import { createUnwindSnapshot } from '../../../../scripts/bots/smart-unwind-snapshot';

it('restores only the pinned practice engine and still rejects subsequently modified source', () => {
  const cwd = createUnwindSnapshot();
  try {
    const practice = join(cwd, 'src/features/bot-trading/quant-practice.ts');
    assert(lstatSync(practice).isFile());
    const original = readFileSync('docs/reports/smart-unwind/quant-practice.ts.txt');
    assert.deepEqual(readFileSync(practice), original);
    appendFileSync(practice, '\n');
    const run = spawnSync(
      process.execPath,
      ['--import', 'tsx', 'tests/unit/scripts/bots/fixtures/smart-unwind-hashes.ts'],
      { cwd, encoding: 'utf8' }
    );
    assert.equal(run.status, 1);
    assert.match(run.stderr, /Changed baseline source src\/features\/bot-trading\/quant-practice.ts/);
    assert.deepEqual(readFileSync('docs/reports/smart-unwind/quant-practice.ts.txt'), original);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 60000);
