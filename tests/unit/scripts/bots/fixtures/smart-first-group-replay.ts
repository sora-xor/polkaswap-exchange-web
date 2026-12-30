/** Reproduce a single pinned calendar, then perturb future group signatures
 * when reconstructing the history available at each real opening probe. */
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { groupChance, type FirstHistory } from '../../../../../scripts/bots/smart-first-group-model';
import { runFirstStudy, type firstStudy } from '../../../../../scripts/bots/smart-first-group-study';
import { entryCases, entryParts } from '../../../../../scripts/bots/smart-second-entry-study';
import { HOUR, HOURS } from '../../../../../scripts/bots/smart-validation-replay';

const cases = entryCases();
const index = cases.findIndex(
  ({ kind, design }) =>
    kind === 'primary' && !design.carry && design.schedule.name === 'primary-5-mixed-100-50-17-shared'
);
assert(index >= 0);
const parts = entryParts(cases.length);
const part = parts.findIndex((indices) => indices.includes(index));
assert.deepEqual(parts[part], [index]);
const archive = gunzipSync(readFileSync('docs/reports/smart-first-group/replay.ndjson.gz'))
  .toString()
  .trimEnd()
  .split('\n');
assert.equal(archive.length, cases.length);
const dir = mkdtempSync(join(tmpdir(), 'smart-first-group-test-'));
try {
  runFirstStudy(dir, part, cases.length);
  const filename = index + '.json';
  assert.deepEqual(readdirSync(dir), [filename]);
  const raw = readFileSync(join(dir, filename), 'utf8');
  assert.equal(raw, archive[index] + '\n', 'Changed first-group replay');
  const { model, observed, first }: ReturnType<typeof firstStudy> = JSON.parse(raw);
  assert(first && model.probes.length && observed.length);
  // Before any intervention all three arms must see the same first quote.
  assert.deepEqual(observed[0], { ...model.probes[0], added: false });
  assert.deepEqual(first.probes[0], { ...model.probes[0], added: true });
  const grants: FirstHistory[] = model.trial.replay.outcomes
    .filter((g) => g.rows[0].accepted)
    .map((g) => {
      const { startMs, phase, panel } = g.rows[0];
      const bids = g.traces.filter((o) => o.side === 'buy');
      return { startMs, phase, panel, ...(bids.length ? { firstMs: Math.min(...bids.map((o) => o.quotedAt)) } : {}) };
    });
  for (const probe of model.probes) {
    const current = grants.find((g) => g.startMs === probe.startMs);
    assert(current);
    const elapsed = grants.filter((g) => g.startMs + HOURS * HOUR <= current.startMs);
    assert.deepEqual(groupChance(elapsed, current, probe.at), probe.forecast.history);
    // Give each unfinished or later group a first signature at the final
    // millisecond, then remove every such signature. Neither may affect odds.
    for (const signed of [true, false]) {
      const changed = grants.map((g) => {
        if (g.startMs + HOURS * HOUR <= current.startMs) return g;
        const { startMs, phase, panel } = g;
        return { startMs, phase, panel, ...(signed && { firstMs: startMs + HOURS * HOUR - 1 }) };
      });
      assert.deepEqual(groupChance(changed, current, probe.at), probe.forecast.history);
    }
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
