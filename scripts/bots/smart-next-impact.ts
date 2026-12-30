/**
 * Run node --import tsx scripts/bots/smart-next-impact.ts STUDY > STUDY/impact.json
 * after attribution. Retain Defer's activity, replacement and repeated-hour checks.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  type attributeNext,
  type NextMarker,
  nextArms,
  nextDecisions,
  nextFiles,
  nextSlot,
} from './smart-next-attribution';
import { deferImpactRows } from './smart-defer-impact';

const slots = ['screen', 'deferEntry', 'deferRisk', 'defer'] as const;
type Prior = Parameters<typeof deferImpactRows>[0];
type Trace = Prior['screen']['traces'][number];
type Proposal = Trace['decisions'][number];
type Decision = Omit<Proposal, 'defer'> & { next?: NextMarker };
type Data = Record<
  (typeof nextArms)[keyof Prior],
  { csv: string; traces: (Omit<Trace, 'decisions'> & { decisions: Decision[] })[] }
>;
type Audit = ReturnType<typeof attributeNext>;

/** Convert the attribution labels in one pass. The archived Defer benchmark and the new
 * candidate occupy distinct slots even though a slot and a label share the name Defer.
 */
function priorAudit(audit: Audit): Parameters<typeof deferImpactRows>[1] {
  const keys = Object.keys(nextArms) as (keyof typeof nextArms)[];
  const slot = (arm: keyof Audit[number]['summary']) => {
    const key = keys.find((k) => nextArms[k] === arm);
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
    const { defer, screen, nextEntry, nextRisk, next, recheck } = r.summary;
    return {
      ...r,
      summary: { shock: defer, screen, deferEntry: nextEntry, deferRisk: nextRisk, defer: next, recheck },
      comparisons: r.comparisons.map(pair),
      recheckComparison: pair(r.recheckComparison),
    };
  });
}

/** Translate only the new opening marker and the arm labels. Preserve all signed inputs,
 * receipts, prior proposals and settled histories for the inherited matching checks.
 */
export function nextImpactRows(data: Data, audit: Audit) {
  const mapped = Object.fromEntries(
    slots.map((k) => {
      const arm = nextArms[k],
        { csv, traces } = nextSlot(k, data[arm]);
      const converted = traces.map((t) => ({
        ...t,
        decisions: nextDecisions(k, t.decisions),
      }));
      return [k, { csv, traces: converted }];
    })
  ) as Prior;
  return deferImpactRows(mapped, priorAudit(audit)).map((r) => ({ ...r, arm: nextArms[r.arm] }));
}

/** Read the three scored arms and pinned Screen ledger, checking both complete calendars. */
export function nextImpact(root: string, read: (file: string, encoding: 'utf8') => string = readFileSync) {
  const data = Object.fromEntries(
    slots.map((k) => {
      const arm = nextArms[k],
        { csv, fills } = nextFiles(root, arm, read);
      return [arm, { csv, traces: JSON.parse(fills) }];
    })
  ) as Data;
  const rows = nextImpactRows(data, JSON.parse(read(join(root, 'attribution.json'), 'utf8')));
  for (const row of rows)
    assert(
      row.scheduled === (row.daily ? 177 : 14) && row.accepted === (row.daily ? 117 : 10),
      'Wrong development schedule'
    );
  return rows;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored folder');
  process.stdout.write(JSON.stringify(nextImpact(process.argv[2]), null, 2) + '\n');
}
