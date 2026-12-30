/**
 * Run node --import tsx scripts/bots/smart-split-impact.ts STUDY > STUDY/impact.json
 * after attribution. Retain Defer's activity, replacement and repeated-hour checks.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  type attributeSplit,
  type SplitMarker,
  splitArms,
  splitDecisions,
  splitFiles,
  splitSlot,
} from './smart-split-attribution';
import { deferImpactRows } from './smart-defer-impact';

const slots = ['screen', 'deferEntry', 'deferRisk', 'defer'] as const;
type Prior = Parameters<typeof deferImpactRows>[0];
type Trace = Prior['screen']['traces'][number];
type Proposal = Trace['decisions'][number];
type Decision = Omit<Proposal, 'defer'> & { split?: SplitMarker };
type Data = Record<
  (typeof splitArms)[keyof Prior],
  { csv: string; traces: (Omit<Trace, 'decisions'> & { decisions: Decision[] })[] }
>;
type Audit = ReturnType<typeof attributeSplit>;

/** Convert the attribution labels in one pass. Keep the archived Next benchmark distinct from Split.
 */
function priorAudit(audit: Audit): Parameters<typeof deferImpactRows>[1] {
  const keys = Object.keys(splitArms) as (keyof typeof splitArms)[];
  const slot = (arm: keyof Audit[number]['summary']) => {
    const key = keys.find((k) => splitArms[k] === arm);
    assert(key, 'Unexpected attribution label');
    return key;
  };
  const pair = (p: Audit[number]['comparisons'][number]) => {
    const baseline = slot(p.baseline),
      candidate = slot(p.candidate);
    assert(candidate !== 'recheck', 'Recheck is only a reference');
    return { ...p, baseline, candidate };
  };
  return audit.map((r) => {
    const { next, screen, splitEntry, splitRisk, splitBoth, recheck } = r.summary;
    return {
      ...r,
      summary: { shock: next, screen, deferEntry: splitEntry, deferRisk: splitRisk, defer: splitBoth, recheck },
      comparisons: r.comparisons.map(pair),
      recheckComparison: pair(r.recheckComparison),
    };
  });
}

/** Translate only the new opening marker and the arm labels. Preserve all signed inputs,
 * receipts, prior proposals and settled histories for the inherited matching checks.
 */
export function splitImpactRows(data: Data, audit: Audit) {
  const mapped = Object.fromEntries(
    slots.map((k) => {
      const arm = splitArms[k],
        { csv, traces } = splitSlot(k, data[arm]);
      const converted = traces.map((t) => ({
        ...t,
        decisions: splitDecisions(k, t.decisions),
      }));
      return [k, { csv, traces: converted }];
    })
  ) as Prior;
  return deferImpactRows(mapped, priorAudit(audit)).map((r) => ({ ...r, arm: splitArms[r.arm] }));
}

/** Read the three scored arms and pinned Screen ledger, checking both complete calendars. */
export function splitImpact(root: string, read: (file: string, encoding: 'utf8') => string = readFileSync) {
  const data = Object.fromEntries(
    slots.map((k) => {
      const arm = splitArms[k],
        { csv, fills } = splitFiles(root, arm, read);
      return [arm, { csv, traces: JSON.parse(fills) }];
    })
  ) as Data;
  const rows = splitImpactRows(data, JSON.parse(read(join(root, 'attribution.json'), 'utf8')));
  for (const row of rows)
    assert(
      row.scheduled === (row.daily ? 177 : 14) && row.accepted === (row.daily ? 117 : 10),
      'Wrong development schedule'
    );
  return rows;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored folder');
  process.stdout.write(JSON.stringify(splitImpact(process.argv[2]), null, 2) + '\n');
}
