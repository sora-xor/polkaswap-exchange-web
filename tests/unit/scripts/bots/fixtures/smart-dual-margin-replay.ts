/** Repeat a full five-wallet calendar in the private calibration tree. */
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { entryCases, entryParts } from '../../../../../scripts/bots/smart-second-entry-study';
import { runDual } from '../../../../../scripts/bots/smart-dual-margin-study';

const cases = entryCases();
const index = cases.findIndex((c) => c.kind === 'primary' && !c.design.carry && c.design.schedule.users === 5);
const parts = entryParts(cases.length);
const part = parts.findIndex((p) => p.includes(index));
assert.deepEqual(parts[part], [index]);
const dir = mkdtempSync(join(tmpdir(), 'smart-dual-margin-fixture-'));
try {
  runDual(dir, part, cases.length);
  const file = index + '.json';
  assert.deepEqual(readdirSync(dir), [file]);
  const archive = gunzipSync(readFileSync('docs/reports/smart-dual-margin/replay.ndjson.gz'))
    .toString()
    .trimEnd()
    .split('\n');
  assert.equal(archive.length, cases.length);
  assert.equal(readFileSync(join(dir, file), 'utf8'), archive[index] + '\n');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
