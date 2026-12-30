/**
 * Post-score only. Run node --import tsx scripts/bots/smart-shock-attribution.ts STUDY > STUDY/attribution.json.
 * Translate labels once, before and after the frozen Refresh accounting.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { attributeRefresh, refreshFiles } from './smart-refresh-attribution';

type Prior = Parameters<typeof attributeRefresh>[0];
type Row = ReturnType<typeof attributeRefresh>[number];
export const shockArms = {
  surge: 'refresh',
  screen: 'screen',
  refreshEntry: 'shockEntry',
  refreshRisk: 'shockRisk',
  refresh: 'shock',
  recheck: 'recheck',
} as const satisfies Record<keyof Prior, string>;
type Arm = (typeof shockArms)[keyof Prior];
const keys = Object.keys(shockArms) as (keyof Prior)[];

/** Check the original CSV and trace identities before using their private accounting slots. */
export function shockSlot<T extends { arm: string }>(key: keyof Prior, source: { csv: string; traces: T[] }) {
  const rows = source.csv.trimEnd().split('\n');
  for (let i = 2; i < rows.length; i += 2) {
    const grant = rows[i].split(',');
    assert.equal(grant[4], shockArms[key], 'Unexpected grant arm');
    grant[4] = key;
    rows[i] = grant.join();
  }
  const traces = source.traces.map((t) => {
    assert.equal(t.arm, shockArms[key], 'Unexpected trace arm');
    return { ...t, arm: key };
  });
  return { csv: rows.join('\n'), traces };
}

/** Preserve the ten treatment comparisons and the separate Recheck benchmark. */
export function attributeShock(data: Record<Arm, Prior['screen']>) {
  const mapped = Object.fromEntries(keys.map((k) => [k, shockSlot(k, data[shockArms[k]])])) as Prior;
  return attributeRefresh(mapped).map((row) => {
    const summary = Object.fromEntries(keys.map((k) => [shockArms[k], row.summary[k]])) as Record<
      Arm,
      Row['summary']['screen']
    >;
    const pair = (p: Row['comparisons'][number]) => ({
      ...p,
      baseline: shockArms[p.baseline],
      candidate: shockArms[p.candidate],
    });
    return { ...row, summary, comparisons: row.comparisons.map(pair), recheckComparison: pair(row.recheckComparison) };
  });
}

type Read = (path: string, encoding: 'utf8') => string;

/** Pin archived grants and receipts to docs/reports/smart-refresh/evidence.sha256. */
export function shockFiles(root: string, arm: Arm, read: Read = readFileSync) {
  if (arm === 'screen' || arm === 'recheck') return refreshFiles(root, arm, read);
  const dir = arm === 'refresh' ? 'docs/reports/smart-refresh/refresh' : join(root, arm);
  const csv = read(join(dir, 'grants.csv'), 'utf8'),
    fills = read(join(dir, 'fills.json'), 'utf8');
  if (arm === 'refresh') {
    const digest = (s: string) => createHash('sha256').update(s).digest('hex');
    assert.equal(
      digest(csv),
      '44f4ccd5af068c0115b7276175d956b61b59183c26290899c8c993dd3b78ea65',
      'Changed Refresh grants'
    );
    assert.equal(
      digest(fills),
      'f2bb469152330ba3a5a3a9c1d09f4603f93b3afba20964a1f240bdfc34609ddb',
      'Changed Refresh receipts'
    );
  }
  return { csv, fills };
}

/** Require the original development schedules, including refusals. */
export function shockAttribution(root: string, read: Read = readFileSync) {
  const data = Object.fromEntries(
    keys.map((k) => {
      const arm = shockArms[k],
        { csv, fills } = shockFiles(root, arm, read);
      return [arm, { csv, traces: JSON.parse(fills) }];
    })
  ) as Parameters<typeof attributeShock>[0];
  const rows = attributeShock(data);
  for (const row of rows)
    assert(
      row.scheduled === (row.daily ? 177 : 14) && row.accepted === (row.daily ? 117 : 10),
      'Wrong development schedule'
    );
  return rows;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored folder');
  process.stdout.write(JSON.stringify(shockAttribution(process.argv[2]), null, 2) + '\n');
}
