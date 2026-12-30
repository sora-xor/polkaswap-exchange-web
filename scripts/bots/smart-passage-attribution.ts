/**
 * Post-score audit of the three Passage policies against Screen and the prior active wait rule.
 * node --import tsx scripts/bots/smart-passage-attribution.ts STUDY > STUDY/attribution.json
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { attributeSurvival } from './smart-survival-attribution';

type Slots = Parameters<typeof attributeSurvival>[0];
type Evidence = Slots['screen'];
type Audit = ReturnType<typeof attributeSurvival>[number];
export const passageArms = {
  qualified: 'survivalCost',
  screen: 'screen',
  survivalRate: 'passageTime',
  survivalCost: 'passageCost',
  survival: 'passage',
  recheck: 'recheck',
} as const satisfies Record<keyof Slots, string>;
type Arm = (typeof passageArms)[keyof Slots];
const keys = Object.keys(passageArms) as (keyof Slots)[];

/** Only treatment identities are remapped. In particular the old survivalCost receipts and
 * the new passageCost receipts occupy different slots, even in the same comparison.
 */
export function passageSlot<T extends { arm: string }>(slot: keyof Slots, source: { csv: string; traces: T[] }) {
  const rows = source.csv.trimEnd().split('\n');
  for (let i = 2; i < rows.length; i += 2) {
    const row = rows[i].split(',');
    assert.equal(row[4], passageArms[slot], 'Unexpected grant arm');
    row[4] = slot;
    rows[i] = row.join();
  }
  const traces = source.traces.map((t) => {
    assert.equal(t.arm, passageArms[slot], 'Unexpected trace arm');
    return { ...t, arm: slot };
  });
  return { csv: rows.join('\n'), traces };
}

/** Preserve the frozen cash, inventory, exposure, sale and omission audits on all six cohorts. */
export function attributePassage(data: Record<Arm, Evidence>) {
  const slots = Object.fromEntries(keys.map((k) => [k, passageSlot(k, data[passageArms[k]])])) as Slots;
  return attributeSurvival(slots).map((row) => {
    const summary = Object.fromEntries(keys.map((k) => [passageArms[k], row.summary[k]])) as Record<
      Arm,
      Audit['summary']['screen']
    >;
    const pair = (p: Audit['comparisons'][number]) => ({
      ...p,
      baseline: passageArms[p.baseline],
      candidate: passageArms[p.candidate],
    });
    return { ...row, summary, comparisons: row.comparisons.map(pair), recheckComparison: pair(row.recheckComparison) };
  });
}

const archives = {
  survivalCost: [
    'docs/reports/smart-survival/survivalCost',
    '4db3efdc3660bffa3d0ec486f262ba30d724361af1bf783cac7a3eb9a3a6f3b2',
    'd1dd20c25faff1fd223fd18822ab57c3f19f0e3d4afb79b9e2d840f2bcede9e5',
  ],
  screen: [
    'docs/reports/smart-unwind/screen',
    'c770709ea4a54b68cdf198f247f4f7ea21e0d36cdbe1fffffec280756e2ec774',
    'b1cfbdacae4588fc257c0de787b09fe20444ab1bbad750ecdb307aaf0ec7218d',
  ],
  recheck: [
    'docs/reports/smart-recheck/recheck',
    'd7999ceed31825f8e3d72f1dd9380a62c85249ef3af3c724c3c839b222a41e5c',
    'c98aad25768f94f411031e12bf4abaeef19c850ddcd6c54ef88984c45d6e3bc2',
  ],
} as const;

type Read = (path: string, encoding: 'utf8') => string;

/** Pin each development benchmark before either post-score report parses the ledger. */
export function passageFiles(root: string, arm: Arm, read: Read) {
  const archive = arm === 'survivalCost' || arm === 'screen' || arm === 'recheck' ? archives[arm] : undefined;
  const dir = archive?.[0] ?? join(root, arm);
  const csv = read(join(dir, 'grants.csv'), 'utf8'),
    fills = read(join(dir, 'fills.json'), 'utf8');
  if (archive) {
    const digest = (s: string) => createHash('sha256').update(s).digest('hex');
    assert.equal(digest(csv), archive[1], 'Changed archived grants');
    assert.equal(digest(fills), archive[2], 'Changed archived receipts');
  }
  return { csv, fills };
}

/** Read the three references and three scored policies. Preserve refused starts in each calendar. */
export function passageAttribution(root: string, read: Read = readFileSync) {
  const data = Object.fromEntries(
    keys.map((k) => {
      const arm = passageArms[k],
        { csv, fills } = passageFiles(root, arm, read);
      return [arm, { csv, traces: JSON.parse(fills) }];
    })
  ) as Record<Arm, Evidence>;
  const rows = attributePassage(data);
  for (const r of rows) {
    assert.equal(r.scheduled, r.daily ? 177 : 14);
    assert.equal(r.accepted, r.daily ? 117 : 10);
  }
  return rows;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 3, 'Expected scored folder');
  process.stdout.write(JSON.stringify(passageAttribution(process.argv[2]), null, 2) + '\n');
}
