/**
 * Run node --import tsx scripts/bots/smart-calibrate-impact.ts STUDY > STUDY/impact.json
 * after attribution. Retain Defer's activity, replacement and repeated-hour checks.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  type attributeCalibrate,
  type CalibrateMarker,
  calibrateArms,
  calibrateOrders,
  calibratePass,
  calibrateWaitTotals,
  calibrateDecisions,
  calibrateFiles,
  calibrateSlot,
} from './smart-calibrate-attribution';
import { deferImpactRows } from './smart-defer-impact';

const slots = ['screen', 'deferEntry', 'deferRisk', 'defer'] as const;
type Prior = Parameters<typeof deferImpactRows>[0];
type Trace = Omit<Prior['screen']['traces'][number], 'events'> & Pick<Parameters<typeof calibrateOrders>[0], 'events'>;
type Proposal = Trace['decisions'][number];
type Decision = Omit<Proposal, 'defer'> & { calibrate?: CalibrateMarker };
type Data = Record<
  (typeof calibrateArms)[keyof Prior],
  { csv: string; traces: (Omit<Trace, 'decisions'> & { decisions: Decision[] })[] }
>;
type Audit = ReturnType<typeof attributeCalibrate>;

/** Convert the attribution labels in one pass. Keep the archived Split benchmark distinct from Calibrate.
 */
function priorAudit(audit: Audit, arms: ReturnType<typeof calibratePass>): Parameters<typeof deferImpactRows>[1] {
  const keys = Object.keys(calibrateArms) as (keyof typeof calibrateArms)[];
  const slot = (arm: keyof Audit[number]['summary']) => {
    const key = keys.find((k) => arms[k] === arm);
    assert(key, 'Unexpected attribution label');
    return key;
  };
  const pair = (p: Audit[number]['comparisons'][number]) => {
    const baseline = slot(p.baseline),
      candidate = slot(p.candidate);
    assert(candidate !== 'recheck', 'Recheck is only a reference');
    return { ...p, baseline, candidate, saleWaits: 0 };
  };
  return audit.map((r) => {
    // This auditor sees only submitted transactions. Waits are reconciled separately below.
    const signed = (k: keyof typeof arms) => ({ ...r.summary[arms[k]], saleWaits: 0, saleWaitHours: 0 });
    const summary = {
      shock: signed('shock'),
      screen: signed('screen'),
      deferEntry: signed('deferEntry'),
      deferRisk: signed('deferRisk'),
      defer: signed('defer'),
      recheck: signed('recheck'),
    };
    return {
      ...r,
      summary,
      comparisons: r.comparisons.map(pair),
      recheckComparison: pair(r.recheckComparison),
    };
  });
}

/** Translate only the new opening marker and the arm labels. Preserve all signed inputs,
 * receipts, prior proposals and settled histories for the inherited matching checks.
 */
export function calibrateImpactRows(data: Data, audit: Audit) {
  const pass = (entry: boolean) => {
    const arms = calibratePass(entry);
    const mapped = Object.fromEntries(
      slots.map((k) => {
        const arm = arms[k],
          { csv, traces } = calibrateSlot(k, data[arm], arm);
        const converted = traces.map((t) => ({
          ...t,
          decisions: calibrateDecisions(arm, k, t.decisions),
        }));
        return [k, { csv, traces: converted }];
      })
    ) as Prior;
    // The inherited auditor expects signed orders only. Retain the unrestricted
    // opening treatment on each pass, plus the sale control exactly once.
    return deferImpactRows(mapped, priorAudit(audit, arms))
      .filter((r) => r.arm === 'defer' || (!entry && r.arm === 'deferRisk'))
      .map((r) => {
        const arm = arms[r.arm];
        const cohort = audit.find((a) => a.scenario === r.scenario && a.daily === r.daily)!;
        const waits = data[arm].traces
          .filter((t) => t.scenario === r.scenario && (r.daily || !t.phase))
          .flatMap((t) => calibrateOrders(t).waits);
        const totals = calibrateWaitTotals(waits);
        const expected = cohort.summary[arm];
        assert.equal(totals.saleWaits, expected.saleWaits, 'Wait count mismatch');
        assert.equal(totals.saleWaitHours, expected.saleWaitHours, 'Wait hours mismatch');
        assert.deepEqual(totals.afterWait, expected.afterWait, 'Wait outcome mismatch');
        return { ...r, arm, waits: totals };
      });
  };
  return [...pass(true), ...pass(false)];
}

/** Read the three scored arms and pinned Screen ledger, checking both complete calendars. */
export function calibrateImpact(root: string, read: (file: string, encoding: 'utf8') => string = readFileSync) {
  const data = Object.fromEntries(
    slots.map((k) => {
      const arm = calibrateArms[k],
        { csv, fills } = calibrateFiles(root, arm, read);
      return [arm, { csv, traces: JSON.parse(fills) }];
    })
  ) as Data;
  const rows = calibrateImpactRows(data, JSON.parse(read(join(root, 'attribution.json'), 'utf8')));
  for (const row of rows)
    assert(
      row.scheduled === (row.daily ? 177 : 14) && row.accepted === (row.daily ? 117 : 10),
      'Wrong development schedule'
    );
  return rows;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored folder');
  process.stdout.write(JSON.stringify(calibrateImpact(process.argv[2]), null, 2) + '\n');
}
