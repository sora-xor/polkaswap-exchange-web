/**
 * Post-score only. Run node --import tsx scripts/bots/smart-defer-attribution.ts STUDY > STUDY/attribution.json.
 * Translate labels once, before and after the frozen Shock accounting.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { attributeShock, shockFiles } from './smart-shock-attribution';

type Prior = Parameters<typeof attributeShock>[0];
type Row = ReturnType<typeof attributeShock>[number];
export const deferArms = {
  refresh: 'shock',
  screen: 'screen',
  shockEntry: 'deferEntry',
  shockRisk: 'deferRisk',
  shock: 'defer',
  recheck: 'recheck',
} as const satisfies Record<keyof Prior, string>;
type Arm = (typeof deferArms)[keyof Prior];
const keys = Object.keys(deferArms) as (keyof Prior)[];

/** Check the original CSV and trace identities before using their private accounting slots. */
export function deferSlot<T extends { arm: string }>(key: keyof Prior, source: { csv: string; traces: T[] }) {
  const rows = source.csv.trimEnd().split('\n');
  for (let i = 2; i < rows.length; i += 2) {
    const grant = rows[i].split(',');
    assert.equal(grant[4], deferArms[key], 'Unexpected grant arm');
    grant[4] = key;
    rows[i] = grant.join();
  }
  const traces = source.traces.map((t) => {
    assert.equal(t.arm, deferArms[key], 'Unexpected trace arm');
    return { ...t, arm: key };
  });
  return { csv: rows.join('\n'), traces };
}

/** Preserve the ten treatment comparisons and the separate Recheck benchmark. */
export function attributeDefer(data: Record<Arm, Prior['screen']>) {
  const mapped = Object.fromEntries(keys.map((k) => [k, deferSlot(k, data[deferArms[k]])])) as Prior;
  return attributeShock(mapped).map((row) => {
    const summary = Object.fromEntries(keys.map((k) => [deferArms[k], row.summary[k]])) as Record<
      Arm,
      Row['summary']['screen']
    >;
    const pair = (p: Row['comparisons'][number]) => ({
      ...p,
      baseline: deferArms[p.baseline],
      candidate: deferArms[p.candidate],
    });
    return { ...row, summary, comparisons: row.comparisons.map(pair), recheckComparison: pair(row.recheckComparison) };
  });
}

type Read = (path: string, encoding: 'utf8') => string;

/** Pin archived grants and receipts to docs/reports/smart-shock/evidence.sha256. */
export function deferFiles(root: string, arm: Arm, read: Read = readFileSync) {
  if (arm === 'screen' || arm === 'recheck') return shockFiles(root, arm, read);
  const dir = arm === 'shock' ? 'docs/reports/smart-shock/shock' : join(root, arm);
  const csv = read(join(dir, 'grants.csv'), 'utf8'),
    fills = read(join(dir, 'fills.json'), 'utf8');
  if (arm === 'shock') {
    const digest = (s: string) => createHash('sha256').update(s).digest('hex');
    assert.equal(
      digest(csv),
      '9c6fbcdf449dae52cdc9023e430e056966196dab0c5597ad8f089217bcad1a26',
      'Changed Shock grants'
    );
    assert.equal(
      digest(fills),
      '6da3103e063890dbd6fb770c67fa52dd477062a0fef91144b65afc9f250d6392',
      'Changed Shock receipts'
    );
  }
  return { csv, fills };
}

/** Require the original development schedules, including refusals. */
export function deferAttribution(root: string, read: Read = readFileSync) {
  const data = Object.fromEntries(
    keys.map((k) => {
      const arm = deferArms[k],
        { csv, fills } = deferFiles(root, arm, read);
      return [arm, { csv, traces: JSON.parse(fills) }];
    })
  ) as Parameters<typeof attributeDefer>[0];
  const rows = attributeDefer(data);
  for (const row of rows)
    assert(
      row.scheduled === (row.daily ? 177 : 14) && row.accepted === (row.daily ? 117 : 10),
      'Wrong development schedule'
    );
  return rows;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored folder');
  process.stdout.write(JSON.stringify(deferAttribution(process.argv[2]), null, 2) + '\n');
}
