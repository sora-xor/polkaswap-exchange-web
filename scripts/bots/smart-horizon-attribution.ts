/**
 * Post-score Horizon audit. Run node --import tsx scripts/bots/smart-horizon-attribution.ts STUDY
 * and save stdout as STUDY/attribution.json before the impact and verdict reports.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { attributeJoint } from './smart-joint-attribution';
import { deferredSales, reboundFiles } from './smart-rebound-attribution';

type Slots = Parameters<typeof attributeJoint>[0];
type Evidence = Slots['screen'];
type Row = ReturnType<typeof attributeJoint>[number];
export const horizonArms = {
  window: 'rebound',
  screen: 'screen',
  jointCash: 'horizonEntry',
  jointRisk: 'horizonExit',
  joint: 'horizon',
  recheck: 'recheck',
} as const satisfies Record<keyof Slots, string>;
type Arm = (typeof horizonArms)[keyof Slots];
const keys = Object.keys(horizonArms) as (keyof Slots)[];

/** Validate the recorded labels before assigning private copies to frozen accounting slots. */
export function horizonSlot<T extends { arm: string }>(
  key: keyof Slots,
  arm: Arm,
  source: { csv: string; traces: T[] }
) {
  const rows = source.csv.trimEnd().split('\n');
  for (let i = 2; i < rows.length; i += 2) {
    const row = rows[i].split(',');
    assert.equal(row[4], arm, 'Unexpected grant arm');
    row[4] = key;
    rows[i] = row.join();
  }
  const traces = source.traces.map((t) => {
    assert.equal(t.arm, arm, 'Unexpected trace arm');
    return { ...t, arm: key };
  });
  return { csv: rows.join('\n'), traces };
}

/** Preserve the ten study pairs and separate Recheck reference. Replay wait counts under
 * the original labels so only the archived Rebound treatment can have unsigned retries.
 */
export function attributeHorizon(data: Record<Arm, Evidence>) {
  const mapped = Object.fromEntries(
    keys.map((k) => [k, horizonSlot(k, horizonArms[k], data[horizonArms[k]])])
  ) as Slots;
  return attributeJoint(mapped).map((r) => {
    const summary = Object.fromEntries(
      keys.map((k) => {
        const arm = horizonArms[k];
        const traces = data[arm].traces.filter((t) => t.scenario === r.scenario && (r.daily || !t.phase));
        const waits = traces.flatMap(deferredSales);
        return [arm, { ...r.summary[k], saleWaits: waits.length, saleWaitHours: new Set(waits.map((w) => w.at)).size }];
      })
    ) as Record<Arm, Row['summary']['screen'] & { saleWaits: number; saleWaitHours: number }>;
    const pair = (p: Row['comparisons'][number]) => {
      const baseline = horizonArms[p.baseline],
        candidate = horizonArms[p.candidate];
      return { ...p, baseline, candidate, saleWaits: summary[candidate].saleWaits - summary[baseline].saleWaits };
    };
    return { ...r, summary, comparisons: r.comparisons.map(pair), recheckComparison: pair(r.recheckComparison) };
  });
}

type Read = (path: string, encoding: 'utf8') => string;

/** Pin the archived Rebound receipts and reuse the two existing pinned reference readers. */
export function horizonFiles(root: string, arm: Arm, read: Read = readFileSync) {
  if (arm === 'screen' || arm === 'recheck') return reboundFiles(root, arm, read);
  const dir = arm === 'rebound' ? 'docs/reports/smart-rebound/rebound' : join(root, arm);
  const csv = read(join(dir, 'grants.csv'), 'utf8'),
    fills = read(join(dir, 'fills.json'), 'utf8');
  if (arm === 'rebound') {
    const digest = (s: string) => createHash('sha256').update(s).digest('hex');
    assert.equal(
      digest(csv),
      '279b9e402a3c7dbaa3d433bb52d907715ec8be1a5ea704b9c429057f68cec269',
      'Changed Rebound grants'
    );
    assert.equal(
      digest(fills),
      '16f61091c1fc137b3ae7cc1f4071de682827cba879d687afa0ec16c7dfa35c11',
      'Changed Rebound receipts'
    );
  }
  return { csv, fills };
}

/** Refused approvals stay in the scheduled denominator for both calendars. */
export function horizonAttribution(root: string, read: Read = readFileSync) {
  const data = Object.fromEntries(
    keys.map((k) => {
      const arm = horizonArms[k],
        { csv, fills } = horizonFiles(root, arm, read);
      return [arm, { csv, traces: JSON.parse(fills) }];
    })
  ) as Record<Arm, Evidence>;
  const rows = attributeHorizon(data);
  for (const r of rows) {
    assert.equal(r.scheduled, r.daily ? 177 : 14);
    assert.equal(r.accepted, r.daily ? 117 : 10);
  }
  return rows;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 3, 'Expected scored folder');
  process.stdout.write(JSON.stringify(horizonAttribution(process.argv[2]), null, 2) + '\n');
}
