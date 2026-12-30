/**
 * Post-score Joint audit. Run node --import tsx scripts/bots/smart-joint-attribution.ts STUDY
 * and save stdout as STUDY/attribution.json before the impact report.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { attributeWindow, windowFiles } from './smart-window-attribution';

type Slots = Parameters<typeof attributeWindow>[0];
type Evidence = Slots['screen'];
type Row = ReturnType<typeof attributeWindow>[number];
export const jointArms = {
  passage: 'window',
  screen: 'screen',
  windowEntry: 'jointCash',
  windowExit: 'jointRisk',
  window: 'joint',
  recheck: 'recheck',
} as const satisfies Record<keyof Slots, string>;
type Arm = (typeof jointArms)[keyof Slots];
const keys = Object.keys(jointArms) as (keyof Slots)[];

/** Map once, from the original identities. In particular Window is a benchmark in this study. */
export function jointSlot<T extends { arm: string }>(key: keyof Slots, source: { csv: string; traces: T[] }) {
  const rows = source.csv.trimEnd().split('\n');
  for (let i = 2; i < rows.length; i += 2) {
    const row = rows[i].split(',');
    assert.equal(row[4], jointArms[key], 'Unexpected grant arm');
    row[4] = key;
    rows[i] = row.join();
  }
  const traces = source.traces.map((t) => {
    assert.equal(t.arm, jointArms[key], 'Unexpected trace arm');
    return { ...t, arm: key };
  });
  return { csv: rows.join('\n'), traces };
}

/** Preserve all counts, exact receipts and the separate Recheck comparison. */
export function attributeJoint(data: Record<Arm, Evidence>) {
  const mapped = Object.fromEntries(keys.map((k) => [k, jointSlot(k, data[jointArms[k]])])) as Slots;
  return attributeWindow(mapped).map((r) => {
    const summary = Object.fromEntries(keys.map((k) => [jointArms[k], r.summary[k]])) as Record<
      Arm,
      Row['summary']['screen']
    >;
    const pair = (p: Row['comparisons'][number]) => ({
      ...p,
      baseline: jointArms[p.baseline],
      candidate: jointArms[p.candidate],
    });
    return { ...r, summary, comparisons: r.comparisons.map(pair), recheckComparison: pair(r.recheckComparison) };
  });
}

type Read = (path: string, encoding: 'utf8') => string;

/** Pin the Window benchmark. The prior loader already pins Screen and Recheck. */
export function jointFiles(root: string, arm: Arm, read: Read = readFileSync) {
  if (arm === 'screen' || arm === 'recheck') return windowFiles(root, arm, read);
  const dir = arm === 'window' ? 'docs/reports/smart-window/window' : join(root, arm);
  const csv = read(join(dir, 'grants.csv'), 'utf8'),
    fills = read(join(dir, 'fills.json'), 'utf8');
  if (arm === 'window') {
    const digest = (s: string) => createHash('sha256').update(s).digest('hex');
    assert.equal(
      digest(csv),
      '5f04a317d04bdc99b6fc7cafad50b225df4c5f63b612b0abbe94eaddda3caf6f',
      'Changed Window grants'
    );
    assert.equal(
      digest(fills),
      '69712a9c8c858e99924683125a7a6cdea344543f41cb185d51e659022edaa3c9',
      'Changed Window receipts'
    );
  }
  return { csv, fills };
}

/** Require both scored calendars on each of the three development clocks. */
export function jointAttribution(root: string, read: Read = readFileSync) {
  const data = Object.fromEntries(
    keys.map((k) => {
      const arm = jointArms[k],
        { csv, fills } = jointFiles(root, arm, read);
      return [arm, { csv, traces: JSON.parse(fills) }];
    })
  ) as Record<Arm, Evidence>;
  const rows = attributeJoint(data);
  for (const r of rows) {
    assert.equal(r.scheduled, r.daily ? 177 : 14);
    assert.equal(r.accepted, r.daily ? 117 : 10);
  }
  return rows;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 3, 'Expected scored folder');
  process.stdout.write(JSON.stringify(jointAttribution(process.argv[2]), null, 2) + '\n');
}
