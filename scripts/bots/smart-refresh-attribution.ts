/**
 * Post-score only. Run node --import tsx scripts/bots/smart-refresh-attribution.ts STUDY > STUDY/attribution.json.
 * Translate labels once, before and after the frozen Surge accounting.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { attributeSurge, surgeFiles } from './smart-surge-attribution';

type Prior = Parameters<typeof attributeSurge>[0];
type Row = ReturnType<typeof attributeSurge>[number];
export const refreshArms = {
  horizon: 'surge',
  screen: 'screen',
  surgeEntry: 'refreshEntry',
  surgeRisk: 'refreshRisk',
  surge: 'refresh',
  recheck: 'recheck',
} as const satisfies Record<keyof Prior, string>;
type Arm = (typeof refreshArms)[keyof Prior];
const keys = Object.keys(refreshArms) as (keyof Prior)[];

/** Check the original CSV and trace identities before using their private accounting slots. */
export function refreshSlot<T extends { arm: string }>(key: keyof Prior, source: { csv: string; traces: T[] }) {
  const rows = source.csv.trimEnd().split('\n');
  for (let i = 2; i < rows.length; i += 2) {
    const grant = rows[i].split(',');
    assert.equal(grant[4], refreshArms[key], 'Unexpected grant arm');
    grant[4] = key;
    rows[i] = grant.join();
  }
  const traces = source.traces.map((t) => {
    assert.equal(t.arm, refreshArms[key], 'Unexpected trace arm');
    return { ...t, arm: key };
  });
  return { csv: rows.join('\n'), traces };
}

/** Preserve the ten treatment comparisons and the separate Recheck benchmark. */
export function attributeRefresh(data: Record<Arm, Prior['screen']>) {
  const mapped = Object.fromEntries(keys.map((k) => [k, refreshSlot(k, data[refreshArms[k]])])) as Prior;
  return attributeSurge(mapped).map((row) => {
    const summary = Object.fromEntries(keys.map((k) => [refreshArms[k], row.summary[k]])) as Record<
      Arm,
      Row['summary']['screen']
    >;
    const pair = (p: Row['comparisons'][number]) => ({
      ...p,
      baseline: refreshArms[p.baseline],
      candidate: refreshArms[p.candidate],
    });
    return { ...row, summary, comparisons: row.comparisons.map(pair), recheckComparison: pair(row.recheckComparison) };
  });
}

type Read = (path: string, encoding: 'utf8') => string;

/** Pin archived grants and receipts to docs/reports/smart-surge/evidence.sha256. */
export function refreshFiles(root: string, arm: Arm, read: Read = readFileSync) {
  if (arm === 'screen' || arm === 'recheck') return surgeFiles(root, arm, read);
  const dir = arm === 'surge' ? 'docs/reports/smart-surge/surge' : join(root, arm);
  const csv = read(join(dir, 'grants.csv'), 'utf8'),
    fills = read(join(dir, 'fills.json'), 'utf8');
  if (arm === 'surge') {
    const digest = (s: string) => createHash('sha256').update(s).digest('hex');
    assert.equal(
      digest(csv),
      '08981738c28e66a7ec64e6f66e57ae06a36008bad9ffd871362ccf04d6ae4fda',
      'Changed Surge grants'
    );
    assert.equal(
      digest(fills),
      '25abf0c880903203b35e4d33af8804b720db890de2113a2036ed386e04f6cc87',
      'Changed Surge receipts'
    );
  }
  return { csv, fills };
}

/** Require the original development schedules, including refusals. */
export function refreshAttribution(root: string, read: Read = readFileSync) {
  const data = Object.fromEntries(
    keys.map((k) => {
      const arm = refreshArms[k],
        { csv, fills } = refreshFiles(root, arm, read);
      return [arm, { csv, traces: JSON.parse(fills) }];
    })
  ) as Parameters<typeof attributeRefresh>[0];
  const rows = attributeRefresh(data);
  for (const row of rows)
    assert(
      row.scheduled === (row.daily ? 177 : 14) && row.accepted === (row.daily ? 117 : 10),
      'Wrong development schedule'
    );
  return rows;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored folder');
  process.stdout.write(JSON.stringify(refreshAttribution(process.argv[2]), null, 2) + '\n');
}
