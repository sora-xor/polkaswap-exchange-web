/**
 * Run node --import tsx scripts/bots/smart-defer-impact.ts STUDY > STUDY/impact.json
 * after attribution. Retain Shock's activity, replacement and repeated-hour checks.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { type attributeDefer, deferArms, deferFiles, deferSlot } from './smart-defer-attribution';
import { shockImpactRows } from './smart-shock-impact';

const slots = ['screen', 'shockEntry', 'shockRisk', 'shock'] as const;
type Prior = Parameters<typeof shockImpactRows>[0];
type Trace = Prior['screen']['traces'][number];
type Proposal = Trace['decisions'][number];
type Decision = Omit<Proposal, 'shock'> & { defer?: Proposal['shock'] };
type Data = Record<
  (typeof deferArms)[keyof Prior],
  { csv: string; traces: (Omit<Trace, 'decisions'> & { decisions: Decision[] })[] }
>;
type Audit = ReturnType<typeof attributeDefer>;

/** Convert the attribution labels in one pass. The archived Shock benchmark and the new
 * candidate occupy distinct slots even though a slot and a label share the name Shock.
 */
function priorAudit(audit: Audit): Parameters<typeof shockImpactRows>[1] {
  const keys = Object.keys(deferArms) as (keyof typeof deferArms)[];
  const slot = (arm: keyof Audit[number]['summary']) => {
    const key = keys.find((k) => deferArms[k] === arm);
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
    const { shock, screen, deferEntry, deferRisk, defer, recheck } = r.summary;
    return {
      ...r,
      summary: { refresh: shock, screen, shockEntry: deferEntry, shockRisk: deferRisk, shock: defer, recheck },
      comparisons: r.comparisons.map(pair),
      recheckComparison: pair(r.recheckComparison),
    };
  });
}

/** Translate only the new opening marker and the arm labels. Preserve all signed inputs,
 * receipts, prior proposals and settled histories for the inherited matching checks.
 */
export function deferImpactRows(data: Data, audit: Audit) {
  const mapped = Object.fromEntries(
    slots.map((k) => {
      const arm = deferArms[k],
        { csv, traces } = deferSlot(k, data[arm]);
      const converted = traces.map((t) => ({
        ...t,
        decisions: t.decisions.map(({ defer, ...d }) => {
          assert(!('shock' in d), 'Unexpected Shock marker');
          if (!defer) return d;
          assert(k !== 'screen' && defer.mode === arm && d.action === 'opening', 'Wrong Defer decision');
          return { ...d, shock: { ...defer, mode: k } };
        }),
      }));
      return [k, { csv, traces: converted }];
    })
  ) as Prior;
  return shockImpactRows(mapped, priorAudit(audit)).map((r) => ({ ...r, arm: deferArms[r.arm] }));
}

/** Read the three scored arms and pinned Screen ledger, checking both complete calendars. */
export function deferImpact(root: string, read: (file: string, encoding: 'utf8') => string = readFileSync) {
  const data = Object.fromEntries(
    slots.map((k) => {
      const arm = deferArms[k],
        { csv, fills } = deferFiles(root, arm, read);
      return [arm, { csv, traces: JSON.parse(fills) }];
    })
  ) as Data;
  const rows = deferImpactRows(data, JSON.parse(read(join(root, 'attribution.json'), 'utf8')));
  for (const row of rows)
    assert(
      row.scheduled === (row.daily ? 177 : 14) && row.accepted === (row.daily ? 117 : 10),
      'Wrong development schedule'
    );
  return rows;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored folder');
  process.stdout.write(JSON.stringify(deferImpact(process.argv[2]), null, 2) + '\n');
}
