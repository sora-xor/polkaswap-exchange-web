/**
 * Run node --import tsx scripts/bots/smart-refresh-impact.ts STUDY > STUDY/impact.json
 * after attribution. Retain Surge's activity, replacement and repeated-hour checks.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { type attributeRefresh, refreshArms, refreshFiles, refreshSlot } from './smart-refresh-attribution';
import { surgeImpactRows } from './smart-surge-impact';

const slots = ['screen', 'surgeEntry', 'surgeRisk', 'surge'] as const;
type Prior = Parameters<typeof surgeImpactRows>[0];
type Trace = Prior['screen']['traces'][number];
type Proposal = Trace['decisions'][number];
type Decision = Omit<Proposal, 'surge'> & { refresh?: Proposal['surge'] };
type Data = Record<
  (typeof refreshArms)[keyof Prior],
  { csv: string; traces: (Omit<Trace, 'decisions'> & { decisions: Decision[] })[] }
>;
type Audit = ReturnType<typeof attributeRefresh>;

/** Convert the attribution labels in one pass. The archived Surge benchmark and the new
 * candidate occupy distinct slots even though a slot and a label share the name Surge.
 */
function priorAudit(audit: Audit): Parameters<typeof surgeImpactRows>[1] {
  const keys = Object.keys(refreshArms) as (keyof typeof refreshArms)[];
  const slot = (arm: keyof Audit[number]['summary']) => {
    const key = keys.find((k) => refreshArms[k] === arm);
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
    const { surge, screen, refreshEntry, refreshRisk, refresh, recheck } = r.summary;
    return {
      ...r,
      summary: { horizon: surge, screen, surgeEntry: refreshEntry, surgeRisk: refreshRisk, surge: refresh, recheck },
      comparisons: r.comparisons.map(pair),
      recheckComparison: pair(r.recheckComparison),
    };
  });
}

/** Translate only the new opening marker and the arm labels. Preserve all signed inputs,
 * receipts, prior proposals and settled histories for the inherited matching checks.
 */
export function refreshImpactRows(data: Data, audit: Audit) {
  const mapped = Object.fromEntries(
    slots.map((k) => {
      const arm = refreshArms[k],
        { csv, traces } = refreshSlot(k, data[arm]);
      const converted = traces.map((t) => ({
        ...t,
        decisions: t.decisions.map(({ refresh, ...d }) => {
          assert(!('surge' in d), 'Unexpected Surge marker');
          if (!refresh) return d;
          assert(k !== 'screen' && refresh.mode === arm && d.action === 'opening', 'Wrong Refresh decision');
          return { ...d, surge: { ...refresh, mode: k } };
        }),
      }));
      return [k, { csv, traces: converted }];
    })
  ) as Prior;
  return surgeImpactRows(mapped, priorAudit(audit)).map((r) => ({ ...r, arm: refreshArms[r.arm] }));
}

/** Read the three scored arms and pinned Screen ledger, checking both complete calendars. */
export function refreshImpact(root: string, read: (file: string, encoding: 'utf8') => string = readFileSync) {
  const data = Object.fromEntries(
    slots.map((k) => {
      const arm = refreshArms[k],
        { csv, fills } = refreshFiles(root, arm, read);
      return [arm, { csv, traces: JSON.parse(fills) }];
    })
  ) as Data;
  const rows = refreshImpactRows(data, JSON.parse(read(join(root, 'attribution.json'), 'utf8')));
  for (const row of rows)
    assert(
      row.scheduled === (row.daily ? 177 : 14) && row.accepted === (row.daily ? 117 : 10),
      'Wrong development schedule'
    );
  return rows;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored folder');
  process.stdout.write(JSON.stringify(refreshImpact(process.argv[2]), null, 2) + '\n');
}
