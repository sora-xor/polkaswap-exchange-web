/**
 * Post-score Surge accounting. Run node --import tsx scripts/bots/smart-surge-attribution.ts STUDY
 * and redirect stdout to STUDY/attribution.json before the impact and verdict reports.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { horizonFiles } from './smart-horizon-attribution';
import { attributeJoint } from './smart-joint-attribution';

type Slots = Parameters<typeof attributeJoint>[0];
type Evidence = Slots['screen'];
type Row = ReturnType<typeof attributeJoint>[number];
export const surgeArms = {
  window: 'horizon',
  screen: 'screen',
  jointCash: 'surgeEntry',
  jointRisk: 'surgeRisk',
  joint: 'surge',
  recheck: 'recheck',
} as const satisfies Record<keyof Slots, string>;
type Arm = (typeof surgeArms)[keyof Slots];
const keys = Object.keys(surgeArms) as (keyof Slots)[];

/** Check original labels before mapping each treatment once. A declined opening spends nothing. */
export function surgeSlot<T extends { arm: string }>(key: keyof Slots, source: { csv: string; traces: T[] }) {
  const rows = source.csv.trimEnd().split('\n');
  for (let i = 2; i < rows.length; i += 2) {
    const row = rows[i].split(',');
    assert.equal(row[4], surgeArms[key], 'Unexpected grant arm');
    row[4] = key;
    rows[i] = row.join();
  }
  const traces = source.traces.map((t) => {
    assert.equal(t.arm, surgeArms[key], 'Unexpected trace arm');
    return { ...t, arm: key };
  });
  return { csv: rows.join('\n'), traces };
}

/** Restore all ten pairs and the separate Recheck comparison. Preserve the prior wait columns
 * only after verifying that these policies submitted every order in the audited event streams.
 */
export function attributeSurge(data: Record<Arm, Evidence>) {
  const mapped = Object.fromEntries(keys.map((k) => [k, surgeSlot(k, data[surgeArms[k]])])) as Slots;
  return attributeJoint(mapped).map((row) => {
    const summary = Object.fromEntries(
      keys.map((k) => {
        const arm = surgeArms[k];
        const cohort = data[arm].traces.filter((t) => t.scenario === row.scenario && (row.daily || !t.phase));
        assert(
          cohort.every((t) => t.events.every((e) => e.action === 'submit')),
          'Unexpected deferred submission'
        );
        return [arm, { ...row.summary[k], saleWaits: 0, saleWaitHours: 0 }];
      })
    ) as Record<Arm, Row['summary']['screen'] & { saleWaits: number; saleWaitHours: number }>;
    const pair = (p: Row['comparisons'][number]) => ({
      ...p,
      baseline: surgeArms[p.baseline],
      candidate: surgeArms[p.candidate],
      saleWaits: 0,
    });
    return { ...row, summary, comparisons: row.comparisons.map(pair), recheckComparison: pair(row.recheckComparison) };
  });
}

type Read = (path: string, encoding: 'utf8') => string;

/** Check the two Horizon files against the published development evidence manifest. */
export function surgeFiles(root: string, arm: Arm, read: Read = readFileSync) {
  if (arm === 'screen' || arm === 'recheck') return horizonFiles(root, arm, read);
  const dir = arm === 'horizon' ? 'docs/reports/smart-horizon/horizon' : join(root, arm);
  const csv = read(join(dir, 'grants.csv'), 'utf8'),
    fills = read(join(dir, 'fills.json'), 'utf8');
  if (arm === 'horizon') {
    const digest = (s: string) => createHash('sha256').update(s).digest('hex');
    assert.equal(
      digest(csv),
      '6ce8ffe6ffa3db69845d73fa3ddaf1197d6b6587148165d0e8b6bc72e2d09cf6',
      'Changed Horizon grants'
    );
    assert.equal(
      digest(fills),
      'f6080478b2cfd5703d907caaf2503c897dfe3c1095d0e24e9a650b516109378d',
      'Changed Horizon receipts'
    );
  }
  return { csv, fills };
}

/** Keep the full scheduled calendar as well as the approved starts on every clock. */
export function surgeAttribution(root: string, read: Read = readFileSync) {
  const data = Object.fromEntries(
    keys.map((k) => {
      const arm = surgeArms[k],
        { csv, fills } = surgeFiles(root, arm, read);
      return [arm, { csv, traces: JSON.parse(fills) }];
    })
  ) as Record<Arm, Evidence>;
  const rows = attributeSurge(data);
  for (const r of rows) {
    assert.equal(r.scheduled, r.daily ? 177 : 14);
    assert.equal(r.accepted, r.daily ? 117 : 10);
  }
  return rows;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 3, 'Expected scored folder');
  process.stdout.write(JSON.stringify(surgeAttribution(process.argv[2]), null, 2) + '\n');
}
