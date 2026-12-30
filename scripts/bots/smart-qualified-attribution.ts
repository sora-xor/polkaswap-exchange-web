/**
 * Post-score audit for resizing admitted Screen bids.
 * node --import tsx scripts/bots/smart-qualified-attribution.ts STUDY > STUDY/attribution.json
 *
 * Keep the ten study pairs together. The verdict also needs an independent Recheck reference.
 * Both passes use the frozen sizing audit and share identical Screen and Qualified receipts.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { attributeSizing } from './smart-sizing-attribution';

type Slots = Parameters<typeof attributeSizing>[0];
type Evidence = Slots['sized'];
const names = {
  recheck: 'sized',
  screen: 'screen',
  depthCap: 'qualifiedDepth',
  reliable: 'qualifiedReliability',
  sized: 'qualified',
} as const satisfies Record<keyof Slots, string>;
type Arm = (typeof names)[keyof Slots] | 'recheck';

/** Check every original label before replacing only the treatment arm in private copies. */
function relabel(slot: keyof Slots, source: Evidence): Evidence {
  const rows = source.csv.trimEnd().split('\n');
  for (let i = 2; i < rows.length; i += 2) {
    const row = rows[i].split(',');
    assert.equal(row[4], names[slot], 'Unexpected grant arm');
    row[4] = slot;
    rows[i] = row.join();
  }
  const traces = source.traces.map((t) => {
    assert.equal(t.arm, names[slot], 'Unexpected trace arm');
    return { ...t, arm: slot };
  });
  return { csv: rows.join('\n'), traces };
}

/** Use Recheck in place of Sized on the second pass. Match the common cohorts and references
 * before adding the Recheck totals and its one comparison against the full candidate.
 */
export function attributeQualified(data: Record<Arm, Evidence>) {
  const keys = Object.keys(names) as (keyof Slots)[];
  const slots = Object.fromEntries(keys.map((k) => [k, relabel(k, data[names[k]])])) as Slots;
  const study = attributeSizing(slots);
  const checks = attributeSizing({ ...slots, recheck: data.recheck });
  return study.map(({ summary, comparisons, ...row }) => {
    const check = checks.find((r) => r.scenario === row.scenario && r.daily === row.daily);
    assert(check && check.scheduled === row.scheduled && check.accepted === row.accepted, 'Mismatched Recheck cohort');
    for (const k of keys) if (k !== 'recheck') assert.deepEqual(check.summary[k], summary[k]);
    const pair = check.comparisons.find((p) => p.baseline === 'recheck' && p.candidate === 'sized');
    assert(pair, 'Missing Recheck comparison');
    const totals = Object.fromEntries(keys.map((k) => [names[k], summary[k]])) as Record<Arm, (typeof summary)[string]>;
    totals.recheck = check.summary.recheck;
    return {
      ...row,
      summary: totals,
      comparisons: comparisons.map(({ baseline, candidate, ...change }) => ({
        baseline: names[baseline],
        candidate: names[candidate],
        ...change,
      })),
      recheckComparison: { ...pair, baseline: 'recheck', candidate: 'qualified' } as const,
    };
  });
}

const archives = {
  sized: [
    'docs/reports/smart-sizing/sized',
    '68dfcd143745e639e547c836f84aea0778f8c3573043fbffd83b0be6f6f7b497',
    'e89ca23ff62b3c87d6007b68b0511f6580c4e83a743e088207953ff1750ba5e8',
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

/** Read the three pinned references and the three scored development ledgers. */
export function qualifiedAttribution(root: string, read: (path: string, encoding: 'utf8') => string = readFileSync) {
  const load = (arm: Arm): Evidence => {
    const archive = arm === 'sized' || arm === 'screen' || arm === 'recheck' ? archives[arm] : undefined;
    const dir = archive?.[0] ?? join(root, arm);
    const csv = read(join(dir, 'grants.csv'), 'utf8'),
      fills = read(join(dir, 'fills.json'), 'utf8');
    if (archive) {
      const hash = (s: string) => createHash('sha256').update(s).digest('hex');
      assert.equal(hash(csv), archive[1], 'Changed archived grants');
      assert.equal(hash(fills), archive[2], 'Changed archived receipts');
    }
    return { csv, traces: JSON.parse(fills) };
  };
  const rows = attributeQualified({
    sized: load('sized'),
    screen: load('screen'),
    recheck: load('recheck'),
    qualifiedDepth: load('qualifiedDepth'),
    qualifiedReliability: load('qualifiedReliability'),
    qualified: load('qualified'),
  });
  for (const r of rows) {
    assert.equal(r.scheduled, r.daily ? 177 : 14);
    assert.equal(r.accepted, r.daily ? 117 : 10);
  }
  return rows;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 3, 'Expected scored folder');
  process.stdout.write(JSON.stringify(qualifiedAttribution(process.argv[2]), null, 2) + '\n');
}
