/** Recreate one complete calendar with a signed expiry sale in a private snapshot. */
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { entryCases, entryParts } from '../../../../../scripts/bots/smart-second-entry-study';
import { runEarnings } from '../../../../../scripts/bots/smart-wallet-earnings-study';

const cases = entryCases();
const index = cases.findIndex(
  (c) =>
    c.kind === 'primary' &&
    !c.design.carry &&
    c.design.schedule.users === 10 &&
    c.design.schedule.depth === 50 &&
    c.design.schedule.seed === 17 &&
    c.design.schedule.haircut === 50
);
const parts = entryParts(cases.length);
const part = parts.findIndex((p) => p.includes(index));
assert.deepEqual(parts[part], [index]);
const dir = mkdtempSync(join(tmpdir(), 'smart-wallet-earnings-fixture-'));
try {
  runEarnings(dir, part, cases.length);
  const file = index + '.json';
  assert.deepEqual(readdirSync(dir), [file]);
  const archive = gunzipSync(readFileSync('docs/reports/smart-wallet-earnings/replay.ndjson.gz'))
    .toString()
    .trimEnd()
    .split('\n');
  assert.equal(archive.length, cases.length);
  assert.equal(readFileSync(join(dir, file), 'utf8'), archive[index] + '\n');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
