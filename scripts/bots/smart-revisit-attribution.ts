/** Post-score only. Reconcile the three new arms with the frozen order and fee auditors.
 * Run smart-revisit-attribution.ts STUDY > STUDY/attribution.json.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { attributeRelapse, relapseFiles } from './smart-relapse-attribution';
import type { revisitSale } from './smart-revisit-rule';

type Prior = Parameters<typeof attributeRelapse>[0];
type Base = Prior['screen']['traces'][number];
type Trace = Omit<Base, 'events'> & {
  events: (Base['events'][number] & { calibration?: ReturnType<typeof revisitSale> })[];
};
const labels = {
  next: 'next',
  screen: 'screen',
  relapseScreen: 'revisitScreen',
  relapseRisk: 'revisitOdds',
  relapse: 'revisit',
  recheck: 'recheck',
} as const satisfies Record<keyof Prior, string>;
type Arm = (typeof labels)[keyof Prior];
const keys = Object.keys(labels) as (keyof Prior)[];

/** Verify the expiry forecasts and original identities before assigning internal comparison slots. */
export function attributeRevisit(data: Record<Arm, { csv: string; traces: Trace[] }>) {
  const adapt = (key: keyof Prior) => {
    const arm = labels[key];
    const { csv, traces } = data[arm];
    const rows = csv.trimEnd().split('\n');
    for (let i = 2; i < rows.length; i += 2) {
      const fields = rows[i].split(',');
      assert.equal(fields[4], arm, 'Unexpected grant arm');
      fields[4] = key;
      rows[i] = fields.join();
    }
    const mapped = traces.map((t) => {
      assert.equal(t.arm, arm, 'Unexpected trace arm');
      const events = t.events.map((e) => {
        const c = e.calibration;
        if (!c) return e;
        assert.equal(c.mode, arm);
        assert.equal(c.forecast.remainingMs, t.startMs + 336 * 3600000 - e.at);
        assert.equal(c.signal, c.value && (arm === 'revisitOdds' ? c.forecast.majority : c.forecast.robust));
        return { ...e, calibration: { ...c, mode: key } };
      });
      return { ...t, arm: key, events };
    });
    return { csv: rows.join('\n'), traces: mapped };
  };
  const mapped = Object.fromEntries(keys.map((k) => [k, adapt(k)])) as Prior;
  return attributeRelapse(mapped).map((row) => {
    const summary = Object.fromEntries(keys.map((k) => [labels[k], row.summary[k]])) as Record<
      Arm,
      typeof row.summary.screen
    >;
    const pair = (p: (typeof row.comparisons)[number]) => ({
      ...p,
      baseline: labels[p.baseline],
      candidate: labels[p.candidate],
    });
    return { ...row, summary, comparisons: row.comparisons.map(pair), recheckComparison: pair(row.recheckComparison) };
  });
}

/** Keep the archived Screen, Next and Recheck hashes and the same grant calendars. */
export function revisitAttribution(root: string) {
  const data = Object.fromEntries(
    keys.map((key) => {
      const arm = labels[key];
      const { csv, fills } =
        arm === 'next' || arm === 'screen' || arm === 'recheck'
          ? relapseFiles(root, arm)
          : {
              csv: readFileSync(join(root, arm, 'grants.csv'), 'utf8'),
              fills: readFileSync(join(root, arm, 'fills.json'), 'utf8'),
            };
      return [arm, { csv, traces: JSON.parse(fills) }];
    })
  ) as Parameters<typeof attributeRevisit>[0];
  const rows = attributeRevisit(data);
  for (const r of rows) assert(r.scheduled === (r.daily ? 177 : 14) && r.accepted === (r.daily ? 117 : 10));
  return rows;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 3);
  console.log(JSON.stringify(revisitAttribution(process.argv[2]), null, 2));
}
