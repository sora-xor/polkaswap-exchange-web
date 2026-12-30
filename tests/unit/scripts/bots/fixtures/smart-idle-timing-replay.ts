/** Exercise the private adapter with no action, then reproduce one worker.
 * All data comes from the same two development panels as the sealed replay. */
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { cohortPanels } from '../../../../../scripts/bots/smart-cohort-panels';
import { phaseReplay } from '../../../../../scripts/bots/smart-cohort-phase';
import { firstControls, withFirstLedger, type firstStudy } from '../../../../../scripts/bots/smart-first-group-study';
import { runTimingStudy, withTiming } from '../../../../../scripts/bots/smart-idle-timing-study';
import { entryCases, entryParts, entryReferences } from '../../../../../scripts/bots/smart-second-entry-study';

const cases = entryCases();
const index = cases.findIndex(({ kind, design }) => kind === 'primary' && !design.carry && design.schedule.users === 5);
assert(index >= 0);
const item = cases[index];
const parts = entryParts(cases.length);
const part = parts.findIndex((indices) => indices.includes(index));
assert.deepEqual(parts[part], [index]);
const labels = entryReferences()[item.base].labels;
const control = firstControls()[index];
const archived = (name: string) =>
  gunzipSync(readFileSync('docs/reports/' + name + '/replay.ndjson.gz'))
    .toString()
    .trimEnd()
    .split('\n')[index];
const previous: ReturnType<typeof firstStudy> = JSON.parse(archived('smart-first-group'));
const data = cohortPanels();
withTiming((simulate) =>
  withFirstLedger((run) => {
    let calls = 0;
    const shadow = simulate(phaseReplay, run, data, item.design, labels, 'observe', (q, bid, xs, ts, terms) => {
      assert.deepEqual(Object.keys(q).sort(), ['at', 'panel', 'phase', 'startMs']);
      assert.deepEqual(Object.keys(bid).sort(), ['elapsedMs', 'estimateMs', 'floor', 'input', 'minimum']);
      assert.equal(xs.length, 503);
      assert.equal(ts.length, 503);
      assert.equal(q.at, previous.observed[calls].at);
      assert.equal(terms.x, BigInt(previous.observed[calls++].quoteX));
      return false;
    });
    assert(calls > 0);
    assert.equal(calls, previous.observed.length);
    assert.equal(JSON.stringify(shadow.probes), JSON.stringify(previous.observed));
    assert.equal(JSON.stringify(shadow.trial), JSON.stringify(control));
  })
);
const dir = mkdtempSync(join(tmpdir(), 'smart-idle-timing-test-'));
try {
  runTimingStudy(dir, part, cases.length);
  const filename = index + '.json';
  assert.deepEqual(readdirSync(dir), [filename]);
  const saved = readFileSync(join(dir, filename), 'utf8');
  assert.equal(saved, archived('smart-idle-timing') + '\n');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
