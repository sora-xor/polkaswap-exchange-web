/**
 * First changed orders, vetoes and early sales versus Screen. Run after attribution:
 * node --import tsx scripts/bots/smart-horizon-impact.ts STUDY > STUDY/impact.json
 *
 * Grant effects run to expiry. Matched exit paths stop at the first full sale or the
 * exclusive cutoff. The two perspectives overlap and must not be added together.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { codec, toCodec } from '@/features/bot-trading/amounts';
import { type attributeHorizon, horizonArms, horizonFiles, horizonSlot } from './smart-horizon-attribution';
import { jointImpactRows } from './smart-joint-impact';
import { passageExit } from './smart-passage-impact';

const hour = 3600000;
const utc = (at: number) => new Date(at).toISOString();
const slots = ['screen', 'jointCash', 'jointRisk', 'joint'] as const;
type Audit = ReturnType<typeof attributeHorizon>;
type Prior = Parameters<typeof jointImpactRows>[0];
type Original = Prior['screen']['traces'][number];
type Decision = {
  at: number;
  action: string;
  admitted: boolean;
  input?: string;
  minimum?: string;
  fee?: string;
  floor?: string;
  target?: string;
  horizon?: { mode?: string; add?: boolean; veto?: boolean; advance?: boolean; original?: boolean };
};
type Trace = Omit<Original, 'decisions'> & { decisions: Decision[] };
type Order = Trace['events'][number];
type Arm = (typeof horizonArms)[keyof Prior];
type Data = Record<Arm, { csv: string; traces: Trace[] }>;
type Labels = Record<keyof typeof horizonArms, (typeof horizonArms)[keyof typeof horizonArms]>;
type Report = Pick<ReturnType<typeof jointImpactRows>[number], 'daily' | 'scenario' | 'changed'>;

/** Restore all prior pairs under a one-to-one assignment. The original labels remain intact. */
function priorAudit(audit: Audit, names: Labels): Parameters<typeof jointImpactRows>[1] {
  const keys = Object.keys(names) as (keyof Labels)[];
  assert.equal(new Set(Object.values(names)).size, keys.length);
  const slot = (arm: Labels[keyof Labels]) => {
    const k = keys.find((k) => names[k] === arm);
    assert(k, 'Unknown attribution label');
    return k;
  };
  return audit.map((r) => {
    const summary = {
      window: r.summary[names.window],
      screen: r.summary[names.screen],
      jointCash: r.summary[names.jointCash],
      jointRisk: r.summary[names.jointRisk],
      joint: r.summary[names.joint],
      recheck: r.summary[names.recheck],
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

/** Both entry policies can add and veto. Audit each in the unrestricted Joint slot.
 * The other entry arm supplies only its unchanged ledger for the common accounting
 * checks on this pass; its decision markers are audited on its own pass.
 */
function firstOrders(data: Data, audit: Audit, primary: 'horizonEntry' | 'horizon') {
  const names = {
    ...horizonArms,
    jointCash: primary === 'horizon' ? 'horizonEntry' : 'horizon',
    joint: primary,
  } as const;
  const inputs = Object.fromEntries(
    slots.map((k) => {
      const arm = names[k];
      const { csv, traces } = horizonSlot(k, arm, data[arm]);
      const mapped = traces.map((t) => {
        const decisions = t.decisions
          .filter((d) => d.action === 'opening')
          .map((d) => {
            const { at, action, admitted, input, minimum, fee, horizon } = d;
            assert(input && minimum && fee, 'Missing opening terms');
            const base = { at, action, admitted, input, minimum, fee };
            if (!horizon || k === 'jointCash') return base;
            assert(k !== 'screen' && horizon.mode === arm, 'Invalid Horizon mode');
            const { add, veto } = horizon;
            assert(typeof add === 'boolean' && typeof veto === 'boolean', 'Invalid Horizon flags');
            if (horizon.original !== undefined) {
              assert(!add || !horizon.original, 'Added an admitted opening');
              assert(!veto || horizon.original, 'Vetoed an unsigned opening');
              assert.equal(admitted, add || (horizon.original && !veto), 'Wrong admission');
            }
            if (k === 'jointRisk') assert(!add && !veto, 'Exit-only arm changed an opening');
            return { ...base, joint: { mode: k, add, veto } };
          });
        return { ...t, decisions };
      });
      return [k, { csv, traces: mapped }];
    })
  ) as Prior;
  return jointImpactRows(inputs, priorAudit(audit, names))
    .filter((r) => r.arm === 'joint' || (primary === 'horizon' && r.arm === 'jointRisk'))
    .map((r) => ({ ...r, arm: names[r.arm] }));
}

/** Count only affirmative advances signed at the recorded time. Diagnostic evaluations and
 * opening admissions are distinct decisions even when both carry a Horizon marker.
 */
function advancedSales(t: Trace) {
  const sales = t.decisions.filter((d) => d.action === 'advance' && d.horizon?.advance === true);
  const times = new Set<number>();
  return sales
    .map((d) => {
      assert((t.arm === 'horizon' || t.arm === 'horizonExit') && d.admitted, 'Invalid advance');
      if (d.horizon?.mode !== undefined) assert.equal(d.horizon.mode, t.arm, 'Wrong advance mode');
      assert(!times.has(d.at), 'Duplicate advance');
      times.add(d.at);
      const e = t.events.find((e) => e.at === d.at);
      assert(e && e.side === 'sell' && e.action === 'submit', 'Unmatched advanced sale');
      for (const k of ['input', 'minimum', 'fee'] as const)
        if (d[k] !== undefined) assert.equal(d[k], e[k], 'Advance terms mismatch');
      if (d.floor !== undefined) assert(codec(e.minimum) > codec(d.floor), 'Sale below cost');
      if (d.target !== undefined) assert(codec(e.minimum) < codec(d.target), 'Sale already reached target');
      const receipt = t.fills.find((r) => r.quotedAt === d.at) ?? t.failed.find((r) => r.quotedAt === d.at);
      return {
        at: d.at,
        quoteUtc: utc(d.at),
        input: e.input,
        fate: !receipt ? 'pending' : 'reason' in receipt ? 'failed' : 'filled',
        receiptUtc: receipt ? utc(receipt.timestamp) : null,
      };
    })
    .sort((a, b) => a.at - b.at);
}

/** Require the same funded lot and the same preceding orders and receipts for a paired exit.
 * The first comparator sale may occur later, or the original grant may expire without a sale.
 */
function originalExit(t: Trace, baseline: Trace, at: number, lot: string) {
  const terms = (e: Order) => [e.at, e.side, e.input, e.minimum, e.fee];
  const prefix = (s: Trace) => ({
    orders: s.events.filter((e) => e.at < at).map(terms),
    fills: s.fills
      .filter((f) => f.quotedAt! < at)
      .map((f) => [f.timestamp, f.side, f.input, f.output, f.fee, f.swapFeeXor, f.partial]),
    failed: s.failed.filter((f) => f.quotedAt! < at).map((f) => [f.timestamp, f.side, f.reason, f.fee]),
  });
  if (!isDeepStrictEqual(prefix(t), prefix(baseline))) return null;
  const order = baseline.events.find((e) => e.at >= at);
  if (!order) {
    assert.equal(BigInt(toCodec(baseline.heldDai, 18)), codec(lot), 'Unmatched Screen inventory');
    return {
      quoteUtc: null,
      leadHours: null,
      closed: false,
      receiptUtc: null,
      hoursToClose: null,
      exposureHours: (baseline.startMs + 336 * hour - at) / hour,
      remainingDai: baseline.heldDai,
      partialSales: 0,
      failedSales: 0,
      failedSaleFeesXor: '0',
      networkFeesXor: '0',
      poolFeesXor: '0',
      feesXor: '0',
    };
  }
  assert(order.side === 'sell' && order.input === lot, 'Different Screen sale lot');
  const exit = passageExit(baseline, order.at),
    leadHours = (order.at - at) / hour;
  return {
    ...exit,
    quoteUtc: utc(order.at),
    leadHours,
    exposureHours: exit.exposureHours + leadHours,
    hoursToClose: exit.hoursToClose === null ? null : exit.hoursToClose + leadHours,
  };
}

/** Report all advanced signatures, but aggregate one first affected lot per start.
 * An unmatched exit can still contribute to the whole-grant outcome in the changed-order audit.
 */
function advances(row: Report, screen: Map<string, Trace>, traces: Trace[]) {
  const details = traces
    .filter((t) => t.scenario === row.scenario && (row.daily || !t.phase))
    .flatMap((t) => {
      const sales = advancedSales(t);
      if (!sales.length) return [];
      const baseline = screen.get([t.scenario, t.startMs].join());
      assert(baseline, 'Missing Screen start');
      const { at, input } = sales[0];
      const original = originalExit(t, baseline, at, input);
      const candidate = passageExit(t, at);
      const change = row.changed.find((c) => c.startUtc === utc(t.startMs));
      return [
        { startUtc: utc(t.startMs), phase: t.phase, sales, screen: original, candidate, delta: change?.delta ?? null },
      ];
    });
  const sales = details.flatMap((d) => d.sales);
  const matched = details.flatMap((d) => (d.screen ? [{ screen: d.screen, candidate: d.candidate }] : []));
  const exits = (key: 'screen' | 'candidate') => ({
    closed: matched.filter((d) => d[key].closed).length,
    unresolved: matched.filter((d) => !d[key].closed).length,
    exposureHours: matched.reduce((s, d) => s + d[key].exposureHours, 0),
    failedSales: matched.reduce((s, d) => s + d[key].failedSales, 0),
  });
  return {
    starts: details.length,
    quotes: sales.length,
    quoteHours: new Set(sales.map((s) => s.at)).size,
    filled: sales.filter((s) => s.fate === 'filled').length,
    failed: sales.filter((s) => s.fate === 'failed').length,
    pending: sales.filter((s) => s.fate === 'pending').length,
    matched: {
      starts: matched.length,
      earlier: matched.filter((d) => d.screen.leadHours !== null && d.screen.leadHours > 0).length,
      noScreenSale: matched.filter((d) => !d.screen.quoteUtc).length,
      screen: exits('screen'),
      candidate: exits('candidate'),
    },
    details,
  };
}

/** Retain the existing first-order, veto, grant and both hour-omission reports for each policy. */
export function horizonImpactRows(data: Data, audit: Audit) {
  const screen = new Map(data.screen.traces.map((t) => [[t.scenario, t.startMs].join(), t]));
  const rows = [...firstOrders(data, audit, 'horizonEntry'), ...firstOrders(data, audit, 'horizon')];
  return rows.map((r) => ({ ...r, advances: advances(r, screen, data[r.arm].traces) }));
}

/** Use only the pinned Screen reference, the scored treatments and their attribution report. */
export function horizonImpact(root: string, read: (path: string, encoding: 'utf8') => string = readFileSync) {
  const data = Object.fromEntries(
    slots.map((k) => {
      const arm = horizonArms[k],
        { csv, fills } = horizonFiles(root, arm, read);
      return [arm, { csv, traces: JSON.parse(fills) }];
    })
  ) as Data;
  const rows = horizonImpactRows(data, JSON.parse(read(join(root, 'attribution.json'), 'utf8')));
  for (const r of rows)
    assert(r.scheduled === (r.daily ? 177 : 14) && r.accepted === (r.daily ? 117 : 10), 'Wrong development schedule');
  return rows;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 3, 'Expected scored folder');
  process.stdout.write(JSON.stringify(horizonImpact(process.argv[2]), null, 2) + '\n');
}
