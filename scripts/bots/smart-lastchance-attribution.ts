/** Post-score account reconciliation for last profitable retries.
 * Run smart-lastchance-attribution.ts STUDY > STUDY/attribution.json.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { attributeRelapse, relapseFiles } from './smart-relapse-attribution';
import type { LastchanceEvent } from './smart-lastchance-rule';
import type { replacementSale } from './smart-replacement-rule';
import { HOUR, HOURS } from './smart-validation-replay';

type Prior = Parameters<typeof attributeRelapse>[0];
type Base = Prior['screen']['traces'][number];
type Trace = Omit<Base, 'events'> & {
  events: (Base['events'][number] & {
    calibration?: ReturnType<typeof replacementSale>;
    lastchance?: LastchanceEvent;
  })[];
};
const labels = {
  next: 'next',
  screen: 'screen',
  relapseScreen: 'lastchanceScreen',
  relapseRisk: 'lastchanceValue',
  relapse: 'lastchance',
  recheck: 'recheck',
} as const satisfies Record<keyof Prior, string>;
type Arm = (typeof labels)[keyof Prior];
const keys = Object.keys(labels) as (keyof Prior)[];

/** Verify the forecast clock and the signal used by this arm before passing
 * its receipts and unsigned decisions to the frozen retry accounting code.
 */
export function attributeLastchance(data: Record<Arm, { csv: string; traces: Trace[] }>) {
  const slot = (key: keyof Prior) => {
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
        const decision = e.lastchance;
        if (decision) {
          assert.equal(decision.mode, arm);
          assert.equal(decision.wait, arm === 'lastchanceValue' ? decision.value : decision.robust);
          assert.equal(decision.wait, e.action === 'wait');
          assert.equal(decision.kind, c ? 'whole' : 'balance');
          assert.equal(decision.remainingMs, t.startMs + HOURS * HOUR - e.at);
        }
        if (!c) return e;
        assert.equal(
          c.mode,
          arm === 'lastchanceScreen' ? 'replacementScreen' : 'replacement',
          'Wrong whole-lot policy'
        );
        const f = c.forecast;
        assert.equal(f.remainingMs, t.startMs + HOURS * HOUR - e.at, 'Wrong target horizon');
        assert.equal(c.signal, !!decision?.wait, 'Inconsistent retry decision');
        return { ...e, calibration: { ...c, mode: key } };
      });
      return { ...t, arm: key, events };
    });
    return { csv: rows.join('\n'), traces: mapped };
  };
  const mapped = Object.fromEntries(keys.map((k) => [k, slot(k)])) as Prior;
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

/** Load only the three scored treatments and the three archived reference accounts. */
export function lastchanceAttribution(root: string) {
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
  ) as Parameters<typeof attributeLastchance>[0];
  const rows = attributeLastchance(data);
  for (const r of rows) assert(r.scheduled === (r.daily ? 177 : 14) && r.accepted === (r.daily ? 117 : 10));
  return rows;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 3);
  console.log(JSON.stringify(lastchanceAttribution(process.argv[2]), null, 2));
}
