/** Rebuild one primary schedule and compare the complete serialized record
 * with its case ordinal in the development archive, independent of part order. */
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { entryCases, entryParts, runSecondEntry } from '../../../../../scripts/bots/smart-second-entry-study';

const cases = entryCases();
const index = cases.findIndex(
  ({ kind, design }) =>
    kind === 'primary' && !design.carry && design.schedule.name === 'primary-5-mixed-100-50-17-shared'
);
assert(index >= 0);
const parts = entryParts(64);
const part = parts.findIndex((indices) => indices.includes(index));
assert.deepEqual(parts[part], [index]);
const archive = gunzipSync(readFileSync('docs/reports/smart-second-entry/replay.ndjson.gz'))
  .toString()
  .trimEnd()
  .split('\n');
assert.equal(archive.length, cases.length);
const dir = mkdtempSync(join(tmpdir(), 'smart-second-entry-test-'));
try {
  runSecondEntry(dir, part, 64);
  const filename = index + '.json';
  assert.deepEqual(readdirSync(dir), [filename]);
  assert.equal(readFileSync(join(dir, filename), 'utf8'), archive[index] + '\n', 'Changed second-entry replay');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
