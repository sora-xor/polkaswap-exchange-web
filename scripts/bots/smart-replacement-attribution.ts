/** Post-score account reconciliation for the delayed replacement sale study.
 * Run smart-replacement-attribution.ts STUDY > STUDY/attribution.json.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { attributeRelapse, relapseFiles } from './smart-relapse-attribution';
import type { replacementSale } from './smart-replacement-rule';
import { HOUR, HOURS } from './smart-validation-replay';

type Prior = Parameters<typeof attributeRelapse>[0];
type Base = Prior['screen']['traces'][number];
type Trace = Omit<Base, 'events'> & {
  events: (Base['events'][number] & { calibration?: ReturnType<typeof replacementSale> })[];
};
const labels = {
  next: 'next',
  screen: 'screen',
  relapseScreen: 'replacementScreen',
  relapseRisk: 'replacementRisk',
  relapse: 'replacement',
  recheck: 'recheck',
} as const satisfies Record<keyof Prior, string>;
type Arm = (typeof labels)[keyof Prior];
const keys = Object.keys(labels) as (keyof Prior)[];

/** Verify the forecast clock and the signal used by this arm before passing
 * its receipts and unsigned decisions to the frozen retry accounting code.
 */
export function attributeReplacement(data: Record<Arm, { csv: string; traces: Trace[] }>) {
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
        if (!c) return e;
        assert.equal(c.mode, arm, 'Wrong replacement policy');
        const f = c.forecast;
        assert.equal(f.remainingMs, t.startMs + HOURS * HOUR - e.at, 'Wrong target horizon');
        assert.equal(
          c.signal,
          c.value && (arm === 'replacementRisk' ? c.replacement.safer : c.replacement.worthwhile),
          'Inconsistent replacement decision'
        );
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
export function replacementAttribution(root: string) {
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
  ) as Parameters<typeof attributeReplacement>[0];
  const rows = attributeReplacement(data);
  for (const r of rows) assert(r.scheduled === (r.daily ? 177 : 14) && r.accepted === (r.daily ? 117 : 10));
  return rows;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 3);
  console.log(JSON.stringify(replacementAttribution(process.argv[2]), null, 2));
}
