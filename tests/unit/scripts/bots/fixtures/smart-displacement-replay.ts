/** Rebuild a complete five-wallet calendar for each new policy in a
 * private, archived development engine. */
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { runDisplacement } from '../../../../../scripts/bots/smart-displacement-study';
import { runSlot } from '../../../../../scripts/bots/smart-displacement-slot';
import { entryCases, entryParts } from '../../../../../scripts/bots/smart-second-entry-study';

const cases = entryCases();
const index = cases.findIndex((c) => c.kind === 'primary' && !c.design.carry && c.design.schedule.users === 5);
const parts = entryParts(cases.length);
const part = parts.findIndex((p) => p.includes(index));
assert.deepEqual(parts[part], [index]);
for (const [name, run] of [
  ['replay', runDisplacement],
  ['slot', runSlot],
] as const) {
  const dir = mkdtempSync(join(tmpdir(), 'smart-displacement-fixture-'));
  try {
    run(dir, part, cases.length);
    const file = index + '.json';
    assert.deepEqual(readdirSync(dir), [file]);
    const archive = gunzipSync(readFileSync('docs/reports/smart-displacement/' + name + '.ndjson.gz'))
      .toString()
      .trimEnd()
      .split('\n');
    assert.equal(archive.length, cases.length);
    assert.equal(readFileSync(join(dir, file), 'utf8'), archive[index] + '\n');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
