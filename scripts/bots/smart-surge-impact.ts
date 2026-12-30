/**
 * Compare each scored Surge mode with Screen after attribution.
 * node --import tsx scripts/bots/smart-surge-impact.ts STUDY > STUDY/impact.json
 *
 * The existing first-order groups and quote-hour omissions are retained. Idle starts are
 * partitioned separately. A paid failure and a pending signature both count as active.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { jointImpactRows } from './smart-joint-impact';
import { type attributeSurge, surgeArms, surgeFiles, surgeSlot } from './smart-surge-attribution';

const slots = ['screen', 'jointCash', 'jointRisk', 'joint'] as const;
type Prior = Parameters<typeof jointImpactRows>[0];
type Original = Prior['screen']['traces'][number];
type Decision = Omit<Original['decisions'][number], 'joint'> & {
  surge?: { mode: string; add: boolean; veto: boolean; original: boolean };
};
type Trace = Omit<Original, 'decisions'> & { decisions: Decision[] };
type Arm = (typeof surgeArms)[keyof Prior];
type Data = Record<Arm, { csv: string; traces: Trace[] }>;
type Audit = ReturnType<typeof attributeSurge>;

/** Assign each benchmark, treatment and paired result its original accounting slot. */
function priorAudit(audit: Audit): Parameters<typeof jointImpactRows>[1] {
  const keys = Object.keys(surgeArms) as (keyof typeof surgeArms)[];
  const slot = (arm: (typeof surgeArms)[keyof typeof surgeArms]) => {
    const k = keys.find((k) => surgeArms[k] === arm);
    assert(k, 'Unexpected attribution label');
    return k;
  };
  return audit.map((r) => {
    const summary = {
      window: r.summary.horizon,
      screen: r.summary.screen,
      jointCash: r.summary.surgeEntry,
      jointRisk: r.summary.surgeRisk,
      joint: r.summary.surge,
      recheck: r.summary.recheck,
    };
    const pair = (p: Audit[number]['comparisons'][number]) => {
      const baseline = slot(p.baseline),
        candidate = slot(p.candidate);
      assert(candidate !== 'recheck', 'Recheck is only a reference');
      return { ...p, baseline, candidate };
    };
    return { ...r, summary, comparisons: r.comparisons.map(pair), recheckComparison: pair(r.recheckComparison) };
  });
}

/** Check Surge against the original offer before the frozen audit ties admissions and
 * vetoes to the actual signed bids, replacement purchases and receipts.
 */
function priorInputs(data: Data): Prior {
  return Object.fromEntries(
    slots.map((k) => {
      const arm = surgeArms[k],
        { csv, traces } = surgeSlot(k, data[arm]);
      const mapped = traces.map((t) => {
        const decisions = t.decisions.map(({ surge, ...d }) => {
          assert(!('joint' in d), 'Unexpected Joint marker');
          if (!surge) return d;
          const { mode, original, add, veto } = surge;
          assert(k !== 'screen' && mode === arm && d.action === 'opening', 'Wrong Surge decision');
          assert(
            [original, add, veto].every((v) => typeof v === 'boolean'),
            'Invalid Surge flags'
          );
          assert(!add || (!original && mode !== 'surgeRisk'), 'Invalid Surge addition');
          assert(!veto || (original && mode !== 'surgeEntry'), 'Invalid Surge veto');
          assert.equal(d.admitted, add || (original && !veto), 'Admission disagrees with Surge marker');
          return { ...d, joint: { mode: k, add, veto } };
        });
        return { ...t, decisions };
      });
      return [k, { csv, traces: mapped }];
    })
  ) as Prior;
}

/** Disjoint idle categories. Any veto takes precedence over other unsigned opportunities
 * within the same grant. Count a failed first bid independently of a later filled purchase.
 */
function activity(traces: Trace[], row: Audit[number], arm: Arm) {
  const starts = traces.filter((t) => t.scenario === row.scenario && (row.daily || !t.phase));
  const idle = starts.filter((t) => !t.events.length);
  const noOpening = idle.filter((t) => !t.decisions.some((d) => d.action === 'opening')).length;
  const vetoedIdle = idle.filter((t) => t.decisions.some((d) => d.surge?.veto)).length;
  const active = starts.length - idle.length;
  const firstFilled = starts.filter(
    (t) => t.events.length && t.fills.some((f) => f.quotedAt === t.events[0].at)
  ).length;
  const firstFailed = starts.filter(
    (t) => t.events.length && t.failed.some((f) => f.quotedAt === t.events[0].at)
  ).length;
  const firstPending = active - firstFilled - firstFailed;
  const s = row.summary[arm];
  assert.equal(starts.length, row.accepted);
  assert.equal(idle.length, s.idle, 'Idle count mismatch');
  assert.equal(firstFailed, s.failedFirst, 'First failures mismatch');
  assert(firstPending >= 0 && firstPending <= s.pending);
  assert(s.saleWaits === 0 && s.saleWaitHours === 0, 'Unexpected waits');
  return {
    active,
    firstFilled,
    firstFailed,
    firstPending,
    filledStarts: s.filledStarts,
    feeOnly: s.feeOnly,
    completedStarts: s.completedStarts,
    unsold: s.unsold,
    idle: idle.length,
    noOpening,
    unsignedOnly: idle.length - noOpening - vetoedIdle,
    vetoedIdle,
  };
}

/** Keep the signed-order results, repeated-hour sensitivity and matched veto analysis
 * separate from the complete activity and idle counts on both sides.
 */
export function surgeImpactRows(data: Data, audit: Audit) {
  return jointImpactRows(priorInputs(data), priorAudit(audit)).map((r) => {
    const arm = surgeArms[r.arm];
    const row = audit.find((a) => a.scenario === r.scenario && a.daily === r.daily)!;
    const screen = activity(data.screen.traces, row, 'screen'),
      candidate = activity(data[arm].traces, row, arm);
    assert.equal(screen.idle, r.bothIdle + r.activated.starts);
    assert.equal(candidate.idle, r.bothIdle + r.newlyIdle.starts);
    assert.equal(candidate.vetoedIdle, r.vetoed.details.filter((d) => d.candidateFate === 'idle').length);
    return { ...r, arm, activity: { screen, candidate } };
  });
}

/** Read only the pinned Screen reference and the three post-score ledgers plus their audit. */
export function surgeImpact(root: string, read: (path: string, encoding: 'utf8') => string = readFileSync) {
  const data = Object.fromEntries(
    slots.map((k) => {
      const arm = surgeArms[k],
        { csv, fills } = surgeFiles(root, arm, read);
      return [arm, { csv, traces: JSON.parse(fills) }];
    })
  ) as Data;
  const rows = surgeImpactRows(data, JSON.parse(read(join(root, 'attribution.json'), 'utf8')));
  for (const row of rows)
    assert(
      row.scheduled === (row.daily ? 177 : 14) && row.accepted === (row.daily ? 117 : 10),
      'Wrong development schedule'
    );
  return rows;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 3, 'Expected scored folder');
  process.stdout.write(JSON.stringify(surgeImpact(process.argv[2]), null, 2) + '\n');
}
