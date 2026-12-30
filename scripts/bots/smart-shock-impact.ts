/**
 * Run node --import tsx scripts/bots/smart-shock-impact.ts STUDY > STUDY/impact.json
 * after attribution. Retain Refresh's activity, replacement and repeated-hour checks.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { type attributeShock, shockArms, shockFiles, shockSlot } from './smart-shock-attribution';
import { refreshImpactRows } from './smart-refresh-impact';

const slots = ['screen', 'refreshEntry', 'refreshRisk', 'refresh'] as const;
type Prior = Parameters<typeof refreshImpactRows>[0];
type Trace = Prior['screen']['traces'][number];
type Proposal = Trace['decisions'][number];
type Decision = Omit<Proposal, 'refresh'> & { shock?: Proposal['refresh'] };
type Data = Record<
  (typeof shockArms)[keyof Prior],
  { csv: string; traces: (Omit<Trace, 'decisions'> & { decisions: Decision[] })[] }
>;
type Audit = ReturnType<typeof attributeShock>;

/** Convert the attribution labels in one pass. The archived Refresh benchmark and the new
 * candidate occupy distinct slots even though a slot and a label share the name Refresh.
 */
function priorAudit(audit: Audit): Parameters<typeof refreshImpactRows>[1] {
  const keys = Object.keys(shockArms) as (keyof typeof shockArms)[];
  const slot = (arm: keyof Audit[number]['summary']) => {
    const key = keys.find((k) => shockArms[k] === arm);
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
    const { refresh, screen, shockEntry, shockRisk, shock, recheck } = r.summary;
    return {
      ...r,
      summary: { surge: refresh, screen, refreshEntry: shockEntry, refreshRisk: shockRisk, refresh: shock, recheck },
      comparisons: r.comparisons.map(pair),
      recheckComparison: pair(r.recheckComparison),
    };
  });
}

/** Translate only the new opening marker and the arm labels. Preserve all signed inputs,
 * receipts, prior proposals and settled histories for the inherited matching checks.
 */
export function shockImpactRows(data: Data, audit: Audit) {
  const mapped = Object.fromEntries(
    slots.map((k) => {
      const arm = shockArms[k],
        { csv, traces } = shockSlot(k, data[arm]);
      const converted = traces.map((t) => ({
        ...t,
        decisions: t.decisions.map(({ shock, ...d }) => {
          assert(!('refresh' in d), 'Unexpected Refresh marker');
          if (!shock) return d;
          assert(k !== 'screen' && shock.mode === arm && d.action === 'opening', 'Wrong Shock decision');
          return { ...d, refresh: { ...shock, mode: k } };
        }),
      }));
      return [k, { csv, traces: converted }];
    })
  ) as Prior;
  return refreshImpactRows(mapped, priorAudit(audit)).map((r) => ({ ...r, arm: shockArms[r.arm] }));
}

/** Read the three scored arms and pinned Screen ledger, checking both complete calendars. */
export function shockImpact(root: string, read: (file: string, encoding: 'utf8') => string = readFileSync) {
  const data = Object.fromEntries(
    slots.map((k) => {
      const arm = shockArms[k],
        { csv, fills } = shockFiles(root, arm, read);
      return [arm, { csv, traces: JSON.parse(fills) }];
    })
  ) as Data;
  const rows = shockImpactRows(data, JSON.parse(read(join(root, 'attribution.json'), 'utf8')));
  for (const row of rows)
    assert(
      row.scheduled === (row.daily ? 177 : 14) && row.accepted === (row.daily ? 117 : 10),
      'Wrong development schedule'
    );
  return rows;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored folder');
  process.stdout.write(JSON.stringify(shockImpact(process.argv[2]), null, 2) + '\n');
}
