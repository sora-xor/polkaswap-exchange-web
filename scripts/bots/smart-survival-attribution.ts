/**
 * Post-score audit of delayed sales. Run after scoring the three development arms.
 * node --import tsx scripts/bots/smart-survival-attribution.ts STUDY > STUDY/attribution.json
 *
 * First-bid groups come from actual submissions. A wait on a sale changes neither the
 * initial timing nor the signed amount. Only settled sale attempts can incur fees.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { attributeQualified } from './smart-qualified-attribution';

type Slots = Parameters<typeof attributeQualified>[0];
type Evidence = Slots['qualified'];
type Audit = ReturnType<typeof attributeQualified>[number];
const names = {
  sized: 'qualified',
  screen: 'screen',
  qualifiedDepth: 'survivalRate',
  qualifiedReliability: 'survivalCost',
  qualified: 'survival',
  recheck: 'recheck',
} as const satisfies Record<keyof Slots, string>;
type Arm = (typeof names)[keyof Slots];

/** Check original treatment identities before handing private copies to the frozen audit. */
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

/** Independently count signed sales, including the last pending order, and tie receipts to
 * the closed-cycle, partial and failed-sale counts already reconciled by the frozen audit.
 */
function saleCounts({ traces }: Evidence, row: Audit, slot: keyof Slots) {
  const total = row.summary[slot];
  let saleSubmissions = 0,
    settledSaleAttempts = 0;
  const cohort = traces.filter((t) => t.scenario === row.scenario && (row.daily || !t.phase));
  assert.equal(cohort.length, row.accepted);
  for (const t of cohort) {
    saleSubmissions += t.events.filter((e) => e.action === 'submit' && e.side === 'sell').length;
    settledSaleAttempts +=
      t.fills.filter((r) => r.side === 'sell').length + t.failed.filter((r) => r.side === 'sell').length;
  }
  const pendingSales = saleSubmissions - settledSaleAttempts;
  assert(pendingSales >= 0 && pendingSales <= total.pending);
  assert.equal(total.failedBuys + total.failedSales, total.failures);
  assert.equal(settledSaleAttempts, total.completedCycles + total.partialSales + total.failedSales);
  return { ...total, saleSubmissions, settledSaleAttempts, pendingSales };
}

/** Retain the ten study pairs and the separate Recheck comparison. Sale differences have the
 * same candidate-minus-baseline sign convention as cash, fills and failures.
 */
export function attributeSurvival(data: Record<Arm, Evidence>) {
  const keys = Object.keys(names) as (keyof Slots)[];
  const slots = Object.fromEntries(keys.map((k) => [k, relabel(k, data[names[k]])])) as Slots;
  return attributeQualified(slots).map((row) => {
    const summary = Object.fromEntries(keys.map((k) => [names[k], saleCounts(data[names[k]], row, k)])) as Record<
      Arm,
      ReturnType<typeof saleCounts>
    >;
    const pair = ({
      baseline: a,
      candidate: b,
      ...effects
    }: Audit['comparisons'][number] | Audit['recheckComparison']) => {
      const baseline = names[a],
        candidate = names[b];
      const prior = summary[baseline],
        next = summary[candidate];
      return {
        baseline,
        candidate,
        ...effects,
        saleSubmissions: next.saleSubmissions - prior.saleSubmissions,
        settledSaleAttempts: next.settledSaleAttempts - prior.settledSaleAttempts,
        pendingSales: next.pendingSales - prior.pendingSales,
      };
    };
    return { ...row, summary, comparisons: row.comparisons.map(pair), recheckComparison: pair(row.recheckComparison) };
  });
}

const archives = {
  qualified: [
    'docs/reports/smart-qualified/qualified',
    'd9a2962a2c274d162e3a8989bc73bcf462fcca7a82e4a0061b09889313c3b1dc',
    'b64151f5cf918905c0958ad2a8918e33431fa7365616f5528f445e2d6cea9baa',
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

/** Read only the three pinned references and three scored grant and receipt ledgers. */
export function survivalAttribution(root: string, read: (path: string, encoding: 'utf8') => string = readFileSync) {
  const load = (arm: Arm): Evidence => {
    const archive = arm === 'qualified' || arm === 'screen' || arm === 'recheck' ? archives[arm] : undefined;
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
  const rows = attributeSurvival({
    qualified: load('qualified'),
    screen: load('screen'),
    recheck: load('recheck'),
    survivalRate: load('survivalRate'),
    survivalCost: load('survivalCost'),
    survival: load('survival'),
  });
  for (const r of rows) {
    assert.equal(r.scheduled, r.daily ? 177 : 14);
    assert.equal(r.accepted, r.daily ? 117 : 10);
  }
  return rows;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 3, 'Expected scored folder');
  process.stdout.write(JSON.stringify(survivalAttribution(process.argv[2]), null, 2) + '\n');
}
