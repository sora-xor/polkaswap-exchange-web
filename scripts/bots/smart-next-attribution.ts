/**
 * Post-score only. Run node --import tsx scripts/bots/smart-next-attribution.ts STUDY > STUDY/attribution.json.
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
export const nextArms = {
  shock: 'defer',
  screen: 'screen',
  deferEntry: 'nextEntry',
  deferRisk: 'nextRisk',
  defer: 'next',
  recheck: 'recheck',
} as const satisfies Record<keyof Prior, string>;
type Arm = (typeof nextArms)[keyof Prior];
const keys = Object.keys(nextArms) as (keyof Prior)[];
export type NextMarker = NonNullable<Parameters<typeof deferAccount>[1]['decisions'][number]['defer']>;

/** Convert just the Next annotation for the prior auditors. Reject stale or mixed annotations. */
export function nextDecisions<T extends { action: string; next?: NextMarker }>(
  slot: Parameters<typeof deferAccount>[0],
  decisions: T[]
) {
  return decisions.map(({ next, ...d }) => {
    assert(!('defer' in d), 'Unexpected Defer marker');
    assert(!('shock' in d), 'Unexpected Shock marker');
    if (next === undefined) return d;
    assert(slot !== 'screen' && next?.mode === nextArms[slot] && d.action === 'opening', 'Wrong Next decision');
    assert(typeof next.rapid === 'boolean' && Number.isSafeInteger(next.hourBps), 'Invalid Next speed');
    return { ...d, defer: { ...next, mode: slot } };
  });
}

/** Check the original CSV and trace identities before using their private accounting slots. */
export function nextSlot<T extends { arm: string }>(key: keyof Prior, source: { csv: string; traces: T[] }) {
  const rows = source.csv.trimEnd().split('\n');
  for (let i = 2; i < rows.length; i += 2) {
    const grant = rows[i].split(',');
    assert.equal(grant[4], nextArms[key], 'Unexpected grant arm');
    grant[4] = key;
    rows[i] = grant.join();
  }
  const traces = source.traces.map((t) => {
    assert.equal(t.arm, nextArms[key], 'Unexpected trace arm');
    return { ...t, arm: key };
  });
  return { csv: rows.join('\n'), traces };
}

/** Preserve the ten treatment comparisons and the separate Recheck benchmark. */
export function attributeNext(data: Record<Arm, Prior['screen']>) {
  const mapped = Object.fromEntries(keys.map((k) => [k, nextSlot(k, data[nextArms[k]])])) as Prior;
  return attributeDefer(mapped).map((row) => {
    const summary = Object.fromEntries(keys.map((k) => [nextArms[k], row.summary[k]])) as Record<
      Arm,
      Row['summary']['screen']
    >;
    const pair = (p: Row['comparisons'][number]) => ({
      ...p,
      baseline: nextArms[p.baseline],
      candidate: nextArms[p.candidate],
    });
    return { ...row, summary, comparisons: row.comparisons.map(pair), recheckComparison: pair(row.recheckComparison) };
  });
}

type Read = (path: string, encoding: 'utf8') => string;

/** Pin archived grants and receipts to docs/reports/smart-defer/evidence.sha256. */
export function nextFiles(root: string, arm: Arm, read: Read = readFileSync) {
  if (arm === 'screen' || arm === 'recheck') return deferFiles(root, arm, read);
  const dir = arm === 'defer' ? 'docs/reports/smart-defer/defer' : join(root, arm);
  const csv = read(join(dir, 'grants.csv'), 'utf8'),
    fills = read(join(dir, 'fills.json'), 'utf8');
  if (arm === 'defer') {
    const digest = (s: string) => createHash('sha256').update(s).digest('hex');
    assert.equal(
      digest(csv),
      'bd3c8e95d3389de4e989cecc43e502223f56951d0de0e1009528920c8b0d210e',
      'Changed Defer grants'
    );
    assert.equal(
      digest(fills),
      '098b6deffce7078e14487e2e9544b6087fe104226d5ddc7ad5ce6b476e3f5ea5',
      'Changed Defer receipts'
    );
  }
  return { csv, fills };
}

/** Require the original development schedules, including refusals. */
export function nextAttribution(root: string, read: Read = readFileSync) {
  const data = Object.fromEntries(
    keys.map((k) => {
      const arm = nextArms[k],
        { csv, fills } = nextFiles(root, arm, read);
      return [arm, { csv, traces: JSON.parse(fills) }];
    })
  ) as Parameters<typeof attributeNext>[0];
  const rows = attributeNext(data);
  for (const row of rows)
    assert(
      row.scheduled === (row.daily ? 177 : 14) && row.accepted === (row.daily ? 117 : 10),
      'Wrong development schedule'
    );
  return rows;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored folder');
  process.stdout.write(JSON.stringify(nextAttribution(process.argv[2]), null, 2) + '\n');
}
