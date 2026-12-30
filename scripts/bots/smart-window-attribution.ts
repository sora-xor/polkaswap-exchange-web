/**
 * Post-score Window study. Run node --import tsx scripts/bots/smart-window-attribution.ts STUDY
 * and redirect stdout to STUDY/attribution.json before running the impact audit.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { attributePassage, passageFiles } from './smart-passage-attribution';

type Slots = Parameters<typeof attributePassage>[0];
type Evidence = Slots['screen'];
type Audit = ReturnType<typeof attributePassage>[number];
const names = {
  survivalCost: 'passage',
  screen: 'screen',
  passageTime: 'windowEntry',
  passageCost: 'windowExit',
  passage: 'window',
  recheck: 'recheck',
} as const satisfies Record<keyof Slots, string>;
type Arm = (typeof names)[keyof Slots];
const keys = Object.keys(names) as (keyof Slots)[];

/** Validate the recorded identities before assigning private copies to the frozen audit. */
function slot(k: keyof Slots, { csv, traces }: Evidence): Evidence {
  const rows = csv.trimEnd().split('\n');
  for (let i = 2; i < rows.length; i += 2) {
    const row = rows[i].split(',');
    assert.equal(row[4], names[k], 'Unexpected grant arm');
    row[4] = k;
    rows[i] = row.join();
  }
  return {
    csv: rows.join('\n'),
    traces: traces.map((t) => {
      assert.equal(t.arm, names[k], 'Unexpected trace arm');
      return { ...t, arm: k };
    }),
  };
}

/** Restore the five study arms, all ten pairs and the separate Recheck reference. */
export function attributeWindow(data: Record<Arm, Evidence>) {
  const slots = Object.fromEntries(keys.map((k) => [k, slot(k, data[names[k]])])) as Slots;
  return attributePassage(slots).map((row) => {
    const summary = Object.fromEntries(keys.map((k) => [names[k], row.summary[k]])) as Record<
      Arm,
      Audit['summary']['screen']
    >;
    const pair = (p: Audit['comparisons'][number]) => ({
      ...p,
      baseline: names[p.baseline],
      candidate: names[p.candidate],
    });
    return { ...row, summary, comparisons: row.comparisons.map(pair), recheckComparison: pair(row.recheckComparison) };
  });
}

type Read = (path: string, encoding: 'utf8') => string;

/** Reuse the pinned Screen and Recheck loaders. Passage is now a fixed development benchmark. */
export function windowFiles(root: string, arm: Arm, read: Read) {
  if (arm === 'screen' || arm === 'recheck') return passageFiles(root, arm, read);
  const dir = arm === 'passage' ? 'docs/reports/smart-passage/passage' : join(root, arm);
  const csv = read(join(dir, 'grants.csv'), 'utf8'),
    fills = read(join(dir, 'fills.json'), 'utf8');
  if (arm === 'passage') {
    const digest = (s: string) => createHash('sha256').update(s).digest('hex');
    assert.equal(
      digest(csv),
      '35892ff87c6a6cdc60ab47c50a75bf30a42d4ec7ae5911474f7b552756749ff0',
      'Changed Passage grants'
    );
    assert.equal(
      digest(fills),
      'f84dbd4732ca698d4234a88c43123a9ca13d1eea435f7e480f1a691dd0a26cb2',
      'Changed Passage receipts'
    );
  }
  return { csv, fills };
}

/** Refused starts remain in the scheduled population on both calendars. */
export function windowAttribution(root: string, read: Read = readFileSync) {
  const data = Object.fromEntries(
    keys.map((k) => {
      const arm = names[k],
        { csv, fills } = windowFiles(root, arm, read);
      return [arm, { csv, traces: JSON.parse(fills) }];
    })
  ) as Record<Arm, Evidence>;
  const rows = attributeWindow(data);
  for (const r of rows) {
    assert.equal(r.scheduled, r.daily ? 177 : 14);
    assert.equal(r.accepted, r.daily ? 117 : 10);
  }
  return rows;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 3, 'Expected scored folder');
  process.stdout.write(JSON.stringify(windowAttribution(process.argv[2]), null, 2) + '\n');
}
