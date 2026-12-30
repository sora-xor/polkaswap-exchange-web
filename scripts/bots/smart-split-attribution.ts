/**
 * Post-score only. Run node --import tsx scripts/bots/smart-split-attribution.ts STUDY > STUDY/attribution.json.
 * Translate labels once, before and after the frozen Defer accounting.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { attributeDefer, deferFiles } from './smart-defer-attribution';
import type { deferAccount } from './smart-defer-outcomes';

type Prior = Parameters<typeof attributeDefer>[0];
type Row = ReturnType<typeof attributeDefer>[number];
export const splitArms = {
  shock: 'next',
  screen: 'screen',
  deferEntry: 'splitEntry',
  deferRisk: 'splitRisk',
  defer: 'splitBoth',
  recheck: 'recheck',
} as const satisfies Record<keyof Prior, string>;
type Arm = (typeof splitArms)[keyof Prior];
const keys = Object.keys(splitArms) as (keyof Prior)[];
export type SplitMarker = NonNullable<Parameters<typeof deferAccount>[1]['decisions'][number]['defer']>;

/** Convert just the Split annotation for the prior auditors. Reject stale or mixed annotations. */
export function splitDecisions<T extends { action: string; split?: SplitMarker }>(
  slot: Parameters<typeof deferAccount>[0],
  decisions: T[]
) {
  return decisions.map(({ split, ...d }) => {
    assert(!('next' in d), 'Unexpected Next marker');
    assert(!('defer' in d), 'Unexpected Defer marker');
    assert(!('shock' in d), 'Unexpected Shock marker');
    if (split === undefined) return d;
    assert(slot !== 'screen' && split?.mode === splitArms[slot] && d.action === 'opening', 'Wrong Split decision');
    assert(Number.isSafeInteger(split.hourBps) && split.rapid === Math.abs(split.hourBps) > 50, 'Invalid Split speed');
    // Exclude forecasts from the nested prior auditors. Only the policy action affects attribution.
    const { add, veto, original, rapid, hourBps } = split;
    return { ...d, defer: { add, veto, original, rapid, hourBps, mode: slot } };
  });
}

/** Check the original CSV and trace identities before using their private accounting slots. */
export function splitSlot<T extends { arm: string }>(key: keyof Prior, source: { csv: string; traces: T[] }) {
  const rows = source.csv.trimEnd().split('\n');
  for (let i = 2; i < rows.length; i += 2) {
    const grant = rows[i].split(',');
    assert.equal(grant[4], splitArms[key], 'Unexpected grant arm');
    grant[4] = key;
    rows[i] = grant.join();
  }
  const traces = source.traces.map((t) => {
    assert.equal(t.arm, splitArms[key], 'Unexpected trace arm');
    return { ...t, arm: key };
  });
  return { csv: rows.join('\n'), traces };
}

/** Preserve the ten treatment comparisons and the separate Recheck benchmark. */
export function attributeSplit(data: Record<Arm, Prior['screen']>) {
  const mapped = Object.fromEntries(keys.map((k) => [k, splitSlot(k, data[splitArms[k]])])) as Prior;
  return attributeDefer(mapped).map((row) => {
    const summary = Object.fromEntries(keys.map((k) => [splitArms[k], row.summary[k]])) as Record<
      Arm,
      Row['summary']['screen']
    >;
    const pair = (p: Row['comparisons'][number]) => ({
      ...p,
      baseline: splitArms[p.baseline],
      candidate: splitArms[p.candidate],
    });
    return { ...row, summary, comparisons: row.comparisons.map(pair), recheckComparison: pair(row.recheckComparison) };
  });
}

type Read = (path: string, encoding: 'utf8') => string;

/** Pin archived grants and receipts to docs/reports/smart-next/evidence.sha256. */
export function splitFiles(root: string, arm: Arm, read: Read = readFileSync) {
  if (arm === 'screen' || arm === 'recheck') return deferFiles(root, arm, read);
  const dir = arm === 'next' ? 'docs/reports/smart-next/next' : join(root, arm);
  const csv = read(join(dir, 'grants.csv'), 'utf8'),
    fills = read(join(dir, 'fills.json'), 'utf8');
  if (arm === 'next') {
    const digest = (s: string) => createHash('sha256').update(s).digest('hex');
    assert.equal(
      digest(csv),
      '261bb24c946fed0a1a49d460d7bc333d554bed52a978bfb476c0322a6c4904fd',
      'Changed Next grants'
    );
    assert.equal(
      digest(fills),
      '1a4a6d4cf47032fd91861f94af02fd6873e3fa8cfbe39d7b2803e20c20150ab4',
      'Changed Next receipts'
    );
  }
  return { csv, fills };
}

/** Require the original development schedules, including refusals. */
export function splitAttribution(root: string, read: Read = readFileSync) {
  const data = Object.fromEntries(
    keys.map((k) => {
      const arm = splitArms[k],
        { csv, fills } = splitFiles(root, arm, read);
      return [arm, { csv, traces: JSON.parse(fills) }];
    })
  ) as Parameters<typeof attributeSplit>[0];
  const rows = attributeSplit(data);
  for (const row of rows)
    assert(
      row.scheduled === (row.daily ? 177 : 14) && row.accepted === (row.daily ? 117 : 10),
      'Wrong development schedule'
    );
  return rows;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored folder');
  process.stdout.write(JSON.stringify(splitAttribution(process.argv[2]), null, 2) + '\n');
}
