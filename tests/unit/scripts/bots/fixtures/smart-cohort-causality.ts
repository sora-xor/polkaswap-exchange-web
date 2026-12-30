/** Exercise the archived policy on the pinned development book only.
 * Replace the book after signing. The orders must stay identical while
 * the first receipt and all five wallet balances reflect the new price. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cohortManifest, cohortSources, withCohortLedger } from '../../../../../scripts/bots/smart-cohort-ledger';
import { cohortPanels } from '../../../../../scripts/bots/smart-cohort-panels';
import { cohortGrant, cohortSchedules } from '../../../../../scripts/bots/smart-cohort-study';
import { GrantHistory } from '../../../../../scripts/bots/smart-latency-history';

assert.equal(cohortManifest(), readFileSync('docs/reports/smart-cohort/protocol.sha256', 'utf8'));
assert.equal(Object.keys(cohortSources()).length, 953);
const data = cohortPanels();
const grant = data.latest;
const scenario = cohortSchedules().find((s) => s.name === 'quarter-5-q15-100-50-17-shared')!;
withCohortLedger((run) => {
  const play = (pools: typeof data.pools) =>
    cohortGrant(run, { ...data, pools }, grant, scenario, 'sync', new GrantHistory());
  const original = play(data.pools);
  const changed = new Map(data.pools);
  const first = original.traces[0];
  assert.equal(first.status, 'filled');
  assert.equal(first.quotedAt, grant.startMs);
  assert.equal(first.due, first.quotedAt + 900000);
  const [x, t] = changed.get(first.due)!;
  changed.set(first.due, [x * 2n, t]);
  const adverse = play(changed);
  const terms = (result: typeof original) =>
    result.traces
      .filter((r) => r.quotedAt === grant.startMs)
      .map(({ wallet, quotedAt, due, side, fee, input, minimum, sold, quoteX, quoteT }) => ({
        wallet,
        quotedAt,
        due,
        side,
        fee,
        input,
        minimum,
        sold,
        quoteX,
        quoteT,
      }));
  assert.equal(terms(original).length, 5);
  assert.deepEqual(terms(original), terms(adverse));
  assert.equal(adverse.traces[0].status, 'failed');
  assert.equal(adverse.traces[0].inclusionX, String(x * 2n));
  assert.equal(original.traces.filter((r) => r.collisionMiss).length, 4);
  assert(adverse.traces.slice(0, 5).every((r) => r.status === 'failed' && !r.collision));
  assert.notDeepEqual(adverse.rows, original.rows);
});
