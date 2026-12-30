/**
 * New openings and deferred retries against Screen. Run after attribution:
 * node --import tsx scripts/bots/smart-rebound-impact.ts STUDY > STUDY/impact.json
 *
 * Entry and hour effects use signed orders. Unsigned retries are described separately;
 * each affected grant has one path from its first wait to full sale or expiry.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { jointImpactRows } from './smart-joint-impact';
import { passageExit } from './smart-passage-impact';
import {
  type attributeRebound,
  deferredSales,
  reboundArms,
  reboundFiles,
  reboundSlot,
} from './smart-rebound-attribution';

const slots = ['screen', 'jointCash', 'jointRisk', 'joint'] as const;
const hour = 3600000;
const utc = (ms: number) => new Date(ms).toISOString();
type Prior = Parameters<typeof jointImpactRows>[0];
type Original = Prior['screen']['traces'][number];
type Decision = Omit<Original['decisions'][number], 'joint'> & { rebound?: { mode: string; add: boolean } };
type Trace = Omit<Original, 'decisions'> & { decisions: Decision[] };
type Arm = (typeof reboundArms)[keyof Prior];
type Inputs = Record<Arm, { csv: string; traces: Trace[] }>;
type Audit = ReturnType<typeof attributeRebound>;
type Order = Trace['events'][number];

/** Restore the prior accounting labels without mixing the archived Joint reference with Rebound. */
function priorAudit(audit: Audit): Parameters<typeof jointImpactRows>[1] {
  const keys = Object.keys(reboundArms) as (keyof typeof reboundArms)[];
  const slot = (arm: (typeof reboundArms)[keyof typeof reboundArms]) => {
    const key = keys.find((k) => reboundArms[k] === arm);
    assert(key, 'Unexpected attribution label');
    return key;
  };
  return audit.map((r) => {
    const summary = {
      window: r.summary[reboundArms.window],
      screen: r.summary[reboundArms.screen],
      jointCash: r.summary[reboundArms.jointCash],
      jointRisk: r.summary[reboundArms.jointRisk],
      joint: r.summary[reboundArms.joint],
      recheck: r.summary[reboundArms.recheck],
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

/** Keep original decision times, including day-one admissions. A wait is never a signature. */
function submissions(data: Inputs): Prior {
  return Object.fromEntries(
    slots.map((k) => {
      const { csv, traces } = reboundSlot(k, data[reboundArms[k]]);
      const mapped = traces.map((t) => {
        const decisions = t.decisions.map(({ rebound, ...d }) => {
          assert(!('joint' in d), 'Unexpected Joint decision');
          if (!rebound) return d;
          assert(
            k !== 'screen' &&
              d.action === 'opening' &&
              rebound.mode === reboundArms[k] &&
              typeof rebound.add === 'boolean',
            'Wrong Rebound decision'
          );
          return { ...d, joint: { mode: k, add: rebound.add, veto: false } };
        });
        return { ...t, decisions, events: t.events.filter((e) => e.action === 'submit') };
      });
      return [k, { csv, traces: mapped }];
    })
  ) as Prior;
}

/** A pending order has no receipt or paid fee. */
function outcome(t: Trace, e: Order) {
  const receipt = t.fills.find((f) => f.quotedAt === e.at) ?? t.failed.find((f) => f.quotedAt === e.at);
  return {
    quoteUtc: utc(e.at),
    receiptUtc: receipt ? utc(receipt.timestamp) : null,
    fate: !receipt ? 'pending' : 'reason' in receipt ? 'failed' : 'filled',
    paidFeeXor: receipt?.fee ?? '0',
  };
}

/** Attribute Screen outcomes only if the entire sequence through the skipped quote agrees.
 * Earlier changes in entry or inventory make a same-hour sale a different opportunity.
 */
function waitPath(screen: Trace, candidate: Trace) {
  const waits = deferredSales(candidate);
  if (!waits.length) return [];
  const [first] = waits;
  const terms = (e: Order) => [e.at, e.side, e.input, e.minimum, e.fee];
  const prefix = (t: Trace) => t.events.filter((e) => e.at <= first.at).map(terms);
  const matched = isDeepStrictEqual(prefix(screen), prefix(candidate));
  const next = candidate.events.find((e) => e.at > first.at && e.action === 'submit');
  const prior = candidate.failed
    .filter((r) => r.side === 'sell' && r.timestamp < first.at)
    .sort((a, b) => b.timestamp - a.timestamp)[0];
  return [
    {
      startUtc: utc(candidate.startMs),
      phase: candidate.phase,
      historyChanged: !isDeepStrictEqual(screen.history, candidate.history),
      added: candidate.decisions.some((d) => d.rebound?.add),
      priorFailureUtc: utc(prior.timestamp),
      quotes: waits.map((e) => utc(e.at)),
      matched,
      screen: matched ? outcome(screen, first) : null,
      next: next ? { ...outcome(candidate, next), hours: (next.at - first.at) / hour } : null,
      exit: { screen: matched ? passageExit(screen, first.at) : null, candidate: passageExit(candidate, first.at) },
    },
  ];
}

/** Preserve the signed-order analysis, including shared first changes and both omission
 * checks. Count every wait but only the first subsequent order per affected start.
 */
export function reboundImpactRows(data: Inputs, audit: Audit) {
  const reports = jointImpactRows(submissions(data), priorAudit(audit));
  const screen = new Map(data.screen.traces.map((t) => [[t.scenario, t.startMs].join(), t]));
  return reports.map(({ vetoed, ...r }) => {
    assert.equal(vetoed.starts, 0);
    const arm = reboundArms[r.arm];
    const traces = data[arm].traces.filter((t) => t.scenario === r.scenario && (r.daily || !t.phase));
    const details = traces.flatMap((t) => {
      const prior = screen.get([t.scenario, t.startMs].join());
      assert(prior && !deferredSales(prior).length, 'Invalid Screen start');
      return waitPath(prior, t);
    });
    const quotes = details.flatMap((d) => d.quotes);
    const counts = (side: 'screen' | 'next') =>
      Object.fromEntries(
        ['filled', 'failed', 'pending', 'none'].map((f) => [
          f,
          details.filter((d) => (d[side]?.fate ?? 'none') === f).length,
        ])
      );
    const waits = {
      starts: details.length,
      quotes: quotes.length,
      quoteHours: new Set(quotes).size,
      matched: details.filter((d) => d.matched).length,
      screen: counts('screen'),
      next: counts('next'),
      closed: details.filter((d) => d.exit.candidate.closed).length,
      exposureHours: details.reduce((s, d) => s + d.exit.candidate.exposureHours, 0),
      details,
    };
    const summary = audit.find((a) => a.scenario === r.scenario && a.daily === r.daily)!.summary[arm];
    assert.equal(waits.quotes, summary.saleWaits, 'Deferred sale count mismatch');
    assert.equal(waits.quoteHours, summary.saleWaitHours, 'Deferred sale hours mismatch');
    return { ...r, arm, waits };
  });
}

/** Read the pinned Screen reference, three scored policies and matched attribution. */
export function reboundImpact(root: string, read: (path: string, encoding: 'utf8') => string = readFileSync) {
  const data = Object.fromEntries(
    slots.map((k) => {
      const arm = reboundArms[k],
        { csv, fills } = reboundFiles(root, arm, read);
      return [arm, { csv, traces: JSON.parse(fills) }];
    })
  ) as Inputs;
  const rows = reboundImpactRows(data, JSON.parse(read(join(root, 'attribution.json'), 'utf8')));
  for (const r of rows)
    assert(r.scheduled === (r.daily ? 177 : 14) && r.accepted === (r.daily ? 117 : 10), 'Wrong development schedule');
  return rows;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 3, 'Expected scored folder');
  process.stdout.write(JSON.stringify(reboundImpact(process.argv[2]), null, 2) + '\n');
}
