/** Independently reproduce the disabled slot and both policies in an
 * isolated historical engine. The runner never contacts a wallet. */
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { entryCases, entryParts } from '../../../../../scripts/bots/smart-second-entry-study';
import { runSlotValue } from '../../../../../scripts/bots/smart-slot-value-study';

const cases = entryCases();
const index = cases.findIndex((c) => c.kind === 'primary' && !c.design.carry && c.design.schedule.users === 5);
const parts = entryParts(cases.length);
const part = parts.findIndex((p) => p.includes(index));
assert.deepEqual(parts[part], [index]);
const dir = mkdtempSync(join(tmpdir(), 'smart-slot-value-fixture-'));
try {
  runSlotValue(dir, part, cases.length);
  const file = index + '.json';
  assert.deepEqual(readdirSync(dir), [file]);
  const archive = gunzipSync(readFileSync('docs/reports/smart-slot-value/replay.ndjson.gz'))
    .toString()
    .trimEnd()
    .split('\n');
  assert.equal(archive.length, cases.length);
  assert.equal(readFileSync(join(dir, file), 'utf8'), archive[index] + '\n');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
