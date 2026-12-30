/**
 * First withheld whole-lot sale versus Screen, after attribution.
 * node --import tsx scripts/bots/smart-passage-impact.ts STUDY > STUDY/impact.json
 *
 * Exit costs start at the shared quote. Include failed retries and partial receipts through
 * the first full close or exclusive expiry. A later round belongs only to the grant deltas.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { codec, fromCodec, toCodec } from '@/features/bot-trading/amounts';
import { passageArms, passageFiles, passageSlot, type attributePassage } from './smart-passage-attribution';
import { impactRows } from './smart-survival-impact';

type Audit = ReturnType<typeof attributePassage>;
type Prior = Parameters<typeof impactRows>[0];
type Arm = (typeof passageArms)[keyof Prior];
type Base = Prior['screen']['traces'][number];
type Event = Base['events'][number];
type Trace = Omit<Base, 'events'> & { events: (Omit<Event, 'survival'> & { passage?: Event['survival'] })[] };
type Evidence = Record<Arm, { csv: string; traces: Trace[] }>;
const hour = 3600000;
const units = (n: string) => BigInt(toCodec(n, 18));
const amount = (n: bigint) => fromCodec(String(n), 18);
const arms = ['screen', 'survivalRate', 'survivalCost', 'survival'] as const;

/** Translate the scored summaries and pairs back into the frozen first-intervention audit's slots. */
function frozenAudit(rows: Audit): Parameters<typeof impactRows>[1] {
  const keys = Object.keys(passageArms) as (keyof typeof passageArms)[];
  const slot = (arm: (typeof passageArms)[keyof typeof passageArms]) => {
    const name = keys.find((k) => passageArms[k] === arm);
    assert(name, 'Unexpected attribution label');
    return name;
  };
  return rows.map((r) => {
    const summary = Object.fromEntries(keys.map((k) => [k, r.summary[passageArms[k]]])) as Parameters<
      typeof impactRows
    >[1][number]['summary'];
    const pair = (p: Audit[number]['comparisons'][number]) => {
      const baseline = slot(p.baseline),
        candidate = slot(p.candidate);
      assert(candidate !== 'recheck', 'Recheck is only a reference');
      if (baseline === 'recheck') {
        assert(candidate === 'survival', 'Unexpected Recheck comparison');
        return { ...p, baseline, candidate };
      }
      return { ...p, baseline, candidate };
    };
    return { ...r, summary, comparisons: r.comparisons.map(pair), recheckComparison: pair(r.recheckComparison) };
  });
}

/** Only Passage can authorize a wait in these candidate traces. Preserve all original quote terms. */
function frozenInputs(data: Evidence): Prior {
  return Object.fromEntries(
    arms.map((k) => {
      const { csv, traces } = passageSlot(k, data[passageArms[k]]);
      return [
        k,
        {
          csv,
          traces: traces.map((t) => ({
            ...t,
            events: t.events.map(({ passage, ...e }) => {
              assert(!('survival' in e), 'Unexpected Survival decision');
              if (!passage) return e;
              assert(k !== 'screen' && passage.mode === passageArms[k], 'Wrong Passage mode');
              return { ...e, survival: { mode: k, wait: passage.wait } };
            }),
          })),
        },
      ];
    })
  ) as Prior;
}

/** Measure only this lot from the common decision. Successful sales pay network and pool fees.
 * A paid failure adds only its network fee. Pending orders spend nothing before expiry.
 */
export function passageExit(t: Trace, at: number) {
  const order = t.events.find((e) => e.at === at);
  const end = t.startMs + 336 * hour;
  assert(order?.side === 'sell' && at >= t.startMs && at < end, 'Missing paired sale');
  const receipts = [...t.fills, ...t.failed].sort((a, b) => a.timestamp - b.timestamp);
  let remaining = 0n,
    network = 0n,
    pool = 0n,
    failedFees = 0n;
  let partialSales = 0,
    failedSales = 0,
    exit: number | null = null;
  for (const r of receipts) {
    assert(r.quotedAt !== undefined);
    if (r.quotedAt >= at) break;
    assert(r.timestamp < at, 'Prior order still in flight');
    if (!('reason' in r)) remaining += r.side === 'buy' ? units(r.output) : -units(r.input);
  }
  assert(remaining > 0n && remaining === codec(order.input), 'Mismatched whole lot');
  for (const r of receipts) {
    if (r.quotedAt! < at) continue;
    assert(r.side === 'sell' && r.timestamp >= at && r.timestamp < end, 'Invalid exit path');
    network += units(r.fee);
    if ('reason' in r) {
      failedSales++;
      failedFees += units(r.fee);
      continue;
    }
    pool += units(r.swapFeeXor!);
    remaining -= units(r.input);
    assert(remaining >= 0n && !!r.partial === remaining > 0n, 'Invalid sale remainder');
    if (r.partial) partialSales++;
    else {
      exit = r.timestamp;
      break;
    }
  }
  if (exit === null) assert.equal(remaining, units(t.heldDai), 'Unmatched terminal exposure');
  const exposureHours = ((exit ?? end) - at) / hour;
  assert(Number.isSafeInteger(exposureHours));
  return {
    closed: exit !== null,
    receiptUtc: exit === null ? null : new Date(exit).toISOString(),
    hoursToClose: exit === null ? null : exposureHours,
    exposureHours,
    remainingDai: amount(remaining),
    partialSales,
    failedSales,
    failedSaleFeesXor: amount(failedFees),
    networkFeesXor: amount(network),
    poolFeesXor: amount(pool),
    feesXor: amount(network + pool),
  };
}
type Exit = ReturnType<typeof passageExit>;

/** Closed durations exclude censored starts. All exposure includes the unsold time to expiry. */
function exitTotals(exits: Exit[]) {
  const times = exits.flatMap((e) => (e.hoursToClose === null ? [] : [e.hoursToClose]));
  const sum = (k: 'networkFeesXor' | 'poolFeesXor' | 'failedSaleFeesXor' | 'feesXor') =>
    amount(exits.reduce((s, e) => s + units(e[k]), 0n));
  return {
    closed: times.length,
    unresolved: exits.length - times.length,
    hoursToClose: {
      min: times.length ? Math.min(...times) : null,
      max: times.length ? Math.max(...times) : null,
      sum: times.reduce((a, b) => a + b, 0),
    },
    exposureHours: exits.reduce((s, e) => s + e.exposureHours, 0),
    unresolvedHours: exits.reduce((s, e) => s + (e.closed ? 0 : e.exposureHours), 0),
    failedSales: exits.reduce((s, e) => s + e.failedSales, 0),
    partialSales: exits.reduce((s, e) => s + e.partialSales, 0),
    failedSaleFeesXor: sum('failedSaleFeesXor'),
    networkFeesXor: sum('networkFeesXor'),
    poolFeesXor: sum('poolFeesXor'),
    feesXor: sum('feesXor'),
  };
}

/** Add the paired lot outcomes only for waits with an identical preceding order sequence. */
export function passageImpactRows(data: Evidence, audit: Audit) {
  return impactRows(frozenInputs(data), frozenAudit(audit)).map((r) => {
    const arm = passageArms[r.arm];
    const changed = r.changed.map((c) => {
      if (c.kind !== 'withheld') return { ...c, exit: null };
      assert(c.screen && c.candidate && c.screen.quoteUtc === c.candidate.quoteUtc);
      const at = Date.parse(c.screen.quoteUtc);
      const path = (label: Arm) => {
        const t = data[label].traces.find((t) => t.scenario === r.scenario && t.startMs === Date.parse(c.startUtc));
        assert(t && t.phase === c.phase);
        return passageExit(t, at);
      };
      return { ...c, exit: { screen: path('screen'), candidate: path(arm) } };
    });
    const pairs = changed.flatMap((c) => (c.exit ? [c.exit] : []));
    assert.equal(pairs.length, r.withheld.delta.starts);
    const exits = {
      screen: exitTotals(pairs.map((p) => p.screen)),
      candidate: exitTotals(pairs.map((p) => p.candidate)),
      bothClosed: pairs.filter((p) => p.screen.closed && p.candidate.closed).length,
      screenOnly: pairs.filter((p) => p.screen.closed && !p.candidate.closed).length,
      candidateOnly: pairs.filter((p) => !p.screen.closed && p.candidate.closed).length,
      bothOpen: pairs.filter((p) => !p.screen.closed && !p.candidate.closed).length,
    };
    return { ...r, arm, changed, withheld: { ...r.withheld, exits } };
  });
}

/** Read the pinned Screen reference and the three scored Passage ledgers. */
export function passageImpact(root: string, read: (path: string, encoding: 'utf8') => string = readFileSync) {
  const data = Object.fromEntries(
    arms.map((k) => {
      const arm = passageArms[k],
        { csv, fills } = passageFiles(root, arm, read);
      return [arm, { csv, traces: JSON.parse(fills) }];
    })
  ) as Evidence;
  const rows = passageImpactRows(data, JSON.parse(read(join(root, 'attribution.json'), 'utf8')));
  for (const r of rows)
    assert(r.scheduled === (r.daily ? 177 : 14) && r.accepted === (r.daily ? 117 : 10), 'Wrong development schedule');
  return rows;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 3, 'Expected scored folder');
  process.stdout.write(JSON.stringify(passageImpact(process.argv[2]), null, 2) + '\n');
}
