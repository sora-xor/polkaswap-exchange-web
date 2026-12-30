/**
 * First changed sale against Screen, using scored development orders only.
 * node --import tsx scripts/bots/smart-survival-impact.ts STUDY > STUDY/impact.json
 *
 * Every delta is candidate minus Screen through grant expiry. A withheld sale is a matched
 * decision, not an isolated causal effect. All subsequent changes remain in that start's result.
 * Omissions remove all starts sharing the first withheld quote hour, then recompute both peaks.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { codec, fromCodec, toCodec } from '@/features/bot-trading/amounts';
import { saleEpisodes } from './smart-retry-audit';
import type { attributeSurvival } from './smart-survival-attribution';

const modes = ['survivalRate', 'survivalCost', 'survival'] as const;
const clocks = ['direct', 'delay', 'delayHalf'];
const hour = 3600000;
const utc = (at: number) => new Date(at).toISOString();
const natural = (n: bigint) => (n < 0n ? '-' : '') + fromCodec(String(n < 0n ? -n : n), 18);
const units = (n: string) => (n.startsWith('-') ? -BigInt(toCodec(n.slice(1), 18)) : BigInt(toCodec(n, 18)));
type Arm = 'screen' | (typeof modes)[number];
type Audit = ReturnType<typeof attributeSurvival>;
type Base = Parameters<typeof attributeSurvival>[0]['screen']['traces'][number];
type Event = Base['events'][number] & {
  originalTarget?: string;
  preferred?: string;
  survival?: { mode: string; wait: boolean };
};
type Trace = Omit<Base, 'events'> & { history: unknown[]; events: Event[] };
type Evidence = { csv: string; traces: Trace[] };

/** Verify every wait is an unsigned sale without a same-hour submission or receipt against it. */
function account(t: Trace, fields: string[]) {
  assert(Array.isArray(t.history), 'Missing inherited history');
  for (const [i, e] of t.events.entries()) {
    assert(
      Number.isSafeInteger(e.at) &&
        e.at % hour === 0 &&
        e.at >= t.startMs &&
        e.at < t.startMs + 336 * hour &&
        (!i || t.events[i - 1].at < e.at),
      'Invalid order hour'
    );
    if (e.survival)
      assert(
        e.side === 'sell' && e.survival.mode === t.arm && typeof e.survival.wait === 'boolean',
        'Wrong survival mode'
      );
    assert(e.action === (e.survival?.wait ? 'wait' : 'submit'), 'Inconsistent wait');
    if (e.action === 'wait') {
      assert(
        t.arm !== 'screen' &&
          codec(e.input) > 0n &&
          codec(e.fee) > 0n &&
          e.originalTarget &&
          codec(e.minimum) >= codec(e.originalTarget),
        'Invalid withheld sale'
      );
      assert(![...t.fills, ...t.failed].some((f) => f.quotedAt === e.at), 'Receipt for unsigned sale');
    }
  }
  const { cash, network, pool, pending } = saleEpisodes(t);
  const fees = network + pool,
    marked = units(fields[7]),
    drawdown = Number(fields[9]);
  const sales = t.fills.filter((r) => r.side === 'sell' && !r.partial);
  const completedCycles = sales.length,
    losingCycles = sales.filter((r) => units(r.roundTripNetXor!) < 0n).length;
  const failures = t.failed.length,
    failedSales = t.failed.filter((r) => r.side === 'sell').length;
  assert.equal(natural(cash), fields[6], 'Grant cash mismatch');
  assert.equal(natural(fees), fields[8], 'Grant fee mismatch');
  assert(Number.isInteger(drawdown) && drawdown >= 0 && drawdown <= 10000 && fields[9] === String(drawdown));
  assert.equal(
    fields.slice(10).join(),
    [t.fills.length, losingCycles, units(t.heldDai) > 0n, failures, !!pending].join(),
    'Grant outcome mismatch'
  );
  return { t, cash, marked, fees, drawdown, completedCycles, losingCycles, failures, failedSales };
}
type Account = ReturnType<typeof account>;

/** Match grants to receipts by clock and start. The frozen attribution retains refusals at zero. */
function ledger(arm: Arm, { csv, traces }: Evidence) {
  const key = (scenario: string, start: string) => [scenario, start].join();
  const inputs = new Map<string, Trace>();
  for (const t of traces) {
    assert.equal(t.arm, arm, 'Unexpected trace arm');
    if (!clocks.includes(t.scenario)) continue;
    const id = key(t.scenario, utc(t.startMs));
    assert(!inputs.has(id), 'Duplicate trace');
    inputs.set(id, t);
  }
  const rows = new Map<string, Account>();
  for (const line of csv.trimEnd().split('\n').slice(1)) {
    const f = line.split(',');
    const [start, panel, phase, scenario, label, review] = f;
    if (label === 'control' || !clocks.includes(scenario)) continue;
    assert(f.length === 15 && label === arm, 'Unexpected grant');
    if (review !== 'accepted') continue;
    const id = key(scenario, start),
      t = inputs.get(id);
    assert(t && t.panel === panel && String(t.phase) === phase, 'Unmatched grant');
    rows.set(id, account(t, f));
    inputs.delete(id);
  }
  assert.equal(inputs.size, 0, 'Orphan receipts');
  return rows;
}

const receipt = (t: Trace, e: Event) =>
  t.fills.find((r) => r.quotedAt === e.at) ?? t.failed.find((r) => r.quotedAt === e.at);
const terms = (e: Event) => [e.at, e.side, e.input, e.minimum, e.fee, e.originalTarget, e.preferred];

/** A pending order has no receipt. A wait has no order. */
function outcome(t: Trace, e: Event) {
  const r = receipt(t, e);
  const fate = e.action === 'wait' ? 'wait' : !r ? 'pending' : 'reason' in r ? 'failed' : 'filled';
  return {
    quoteUtc: utc(e.at),
    side: e.side,
    input: fromCodec(e.input, 18),
    minimum: fromCodec(e.minimum, 18),
    quotedFeeXor: fromCodec(e.fee, 18),
    paidFeeXor: r?.fee ?? '0',
    reason: r && 'reason' in r ? r.reason : null,
    fate,
    receiptUtc: r ? utc(r.timestamp) : null,
  };
}

/** Compare the full common prefix. A change in inherited latency history can alter orders before
 * any matched sale. In that case retain the first mismatch separately from the wait analysis.
 */
function compare(a: Account, b: Account) {
  const s = a.t,
    c = b.t;
  assert(
    s.startMs === c.startMs && s.phase === c.phase && s.scenario === c.scenario && s.panel === c.panel,
    'Different starts'
  );
  const historyChanged = !isDeepStrictEqual(s.history, c.history);
  for (let i = 0; i < Math.max(s.events.length, c.events.length); i++) {
    const x = s.events[i],
      y = c.events[i];
    if (!x || !y || !isDeepStrictEqual(terms(x), terms(y))) {
      assert(historyChanged, 'Divergent quote terms on identical history');
      return {
        a,
        b,
        historyChanged,
        kind: 'earlierHistory' as const,
        screen: x ? outcome(s, x) : null,
        candidate: y ? outcome(c, y) : null,
        next: null,
      };
    }
    if (y.action === 'wait') {
      assert(x.action === 'submit' && x.side === 'sell' && y.survival?.wait);
      const next = c.events.slice(i + 1).find((e) => e.action === 'submit');
      return {
        a,
        b,
        historyChanged,
        kind: 'withheld' as const,
        screen: outcome(s, x),
        candidate: outcome(c, y),
        next: next ? { ...outcome(c, next), hours: (next.at - y.at) / hour } : null,
      };
    }
    assert.deepEqual(receipt(s, x), receipt(c, y), 'Different receipts for matched orders');
  }
  const values = ({ t: _, ...rest }: Account) => rest;
  assert.deepEqual(values(a), values(b), 'Different outcomes on unchanged orders');
  return { a, b, historyChanged, kind: 'unchanged' as const, screen: null, candidate: null, next: null };
}
type Pair = ReturnType<typeof compare>;

/** Recompute maxima on the retained accounts. Summing individual drawdown changes is invalid. */
function totals(rows: Account[]) {
  const sum = (k: 'cash' | 'marked' | 'fees') => natural(rows.reduce((n, r) => n + r[k], 0n));
  const count = (k: 'completedCycles' | 'losingCycles' | 'failures' | 'failedSales') =>
    rows.reduce((n, r) => n + r[k], 0);
  return {
    cashXor: sum('cash'),
    markedXor: sum('marked'),
    feesXor: sum('fees'),
    completedCycles: count('completedCycles'),
    losingCycles: count('losingCycles'),
    failures: count('failures'),
    failedSales: count('failedSales'),
    worstDrawdownBps: Math.max(0, ...rows.map((r) => r.drawdown)),
  };
}

/** The same exact arithmetic applies to one grant, an affected hour or an entire cohort. */
function effects(rows: Pair[]) {
  const a = totals(rows.map((p) => p.a)),
    b = totals(rows.map((p) => p.b));
  return {
    starts: rows.length,
    better: rows.filter((p) => p.b.cash > p.a.cash).length,
    worse: rows.filter((p) => p.b.cash < p.a.cash).length,
    cashDeltaXor: natural(units(b.cashXor) - units(a.cashXor)),
    markedDeltaXor: natural(units(b.markedXor) - units(a.markedXor)),
    feesDeltaXor: natural(units(b.feesXor) - units(a.feesXor)),
    completedCycles: b.completedCycles - a.completedCycles,
    losingCycles: b.losingCycles - a.losingCycles,
    failures: b.failures - a.failures,
    failedSales: b.failedSales - a.failedSales,
    screenDrawdownBps: a.worstDrawdownBps,
    candidateDrawdownBps: b.worstDrawdownBps,
    drawdownDeltaBps: b.worstDrawdownBps - a.worstDrawdownBps,
  };
}

/** Group only the first matched wait, even when a start waits again later. */
function timing(rows: Pair[]) {
  const times = rows.flatMap((r) => (r.next ? [r.next.hours] : []));
  const counts = (key: 'screen' | 'next') =>
    Object.fromEntries(
      ['filled', 'failed', 'pending', 'none'].map((f) => [f, rows.filter((r) => (r[key]?.fate ?? 'none') === f).length])
    );
  return {
    screen: counts('screen'),
    next: counts('next'),
    hoursToNext: {
      count: times.length,
      min: times.length ? Math.min(...times) : null,
      max: times.length ? Math.max(...times) : null,
      sum: times.reduce((s, v) => s + v, 0),
    },
    delta: effects(rows),
  };
}

/** Check each side and the paired totals against attribution.json before interpreting the changes. */
export function impactRows(data: Record<Arm, Evidence>, audit: Audit) {
  const screen = ledger('screen', data.screen);
  assert.equal(audit.length, 6);
  return modes.flatMap((arm) => {
    const candidate = ledger(arm, data[arm]);
    assert.equal(candidate.size, screen.size, 'Different approval sets');
    const pairs = [...screen].map(([id, a]) => {
      const b = candidate.get(id);
      assert(b, 'Unmatched start');
      return compare(a, b);
    });
    return clocks.flatMap((scenario) =>
      [false, true].map((daily) => {
        const matches = audit.filter((r) => r.scenario === scenario && r.daily === daily);
        assert.equal(matches.length, 1, 'Missing or repeated attribution cohort');
        const [{ scheduled, accepted, summary, comparisons }] = matches;
        const rows = pairs.filter((p) => p.a.t.scenario === scenario && (daily || !p.a.t.phase));
        assert.equal(rows.length, accepted);
        for (const [label, key] of [
          ['screen', 'a'],
          [arm, 'b'],
        ] as const) {
          const values = totals(rows.map((r) => r[key]));
          for (const k of Object.keys(values) as (keyof typeof values)[])
            assert.equal(values[k], summary[label][k], 'Attribution mismatch ' + label + ' ' + k);
        }
        const comparison = comparisons.find((r) => r.baseline === 'screen' && r.candidate === arm);
        assert(comparison, 'Missing Screen comparison');
        const total = effects(rows);
        for (const k of ['cashDeltaXor', 'better', 'worse', 'completedCycles', 'failures', 'failedSales'] as const)
          assert.equal(total[k], comparison[k], 'Pair mismatch ' + k);
        const withheld = rows.filter((r) => r.kind === 'withheld');
        const hours = [...new Set(withheld.map((r) => r.screen.quoteUtc))].sort();
        const changed = rows
          .filter((r) => r.kind !== 'unchanged')
          .map((r) => ({
            startUtc: utc(r.a.t.startMs),
            phase: r.a.t.phase,
            historyChanged: r.historyChanged,
            kind: r.kind,
            screen: r.screen,
            candidate: r.candidate,
            next: r.next,
            delta: effects([r]),
          }));
        return {
          arm,
          scenario,
          daily,
          scheduled,
          accepted,
          unchanged: rows.length - changed.length,
          historyChanged: rows.filter((r) => r.historyChanged).length,
          total,
          withheld: {
            ...timing(withheld),
            byScreen: Object.fromEntries(
              ['filled', 'failed', 'pending'].map((f) => [f, effects(withheld.filter((r) => r.screen.fate === f))])
            ),
          },
          earlierHistory: effects(rows.filter((r) => r.kind === 'earlierHistory')),
          byHour: hours.map((hourUtc) => ({
            hourUtc,
            ...timing(withheld.filter((r) => r.screen.quoteUtc === hourUtc)),
            withoutHour: effects(rows.filter((r) => r.kind !== 'withheld' || r.screen.quoteUtc !== hourUtc)),
          })),
          changed,
        };
      })
    );
  });
}

/** Read only the pinned Screen ledgers, the three scored arms and the matched attribution. */
export function survivalImpact(root: string, read: (path: string, encoding: 'utf8') => string = readFileSync) {
  const load = (arm: Arm): Evidence => {
    const dir = arm === 'screen' ? 'docs/reports/smart-unwind/screen' : join(root, arm);
    const csv = read(join(dir, 'grants.csv'), 'utf8'),
      fills = read(join(dir, 'fills.json'), 'utf8');
    if (arm === 'screen') {
      const digest = (s: string) => createHash('sha256').update(s).digest('hex');
      assert.equal(
        digest(csv),
        'c770709ea4a54b68cdf198f247f4f7ea21e0d36cdbe1fffffec280756e2ec774',
        'Changed Screen grants'
      );
      assert.equal(
        digest(fills),
        'b1cfbdacae4588fc257c0de787b09fe20444ab1bbad750ecdb307aaf0ec7218d',
        'Changed Screen receipts'
      );
    }
    return { csv, traces: JSON.parse(fills) };
  };
  const data = {
    screen: load('screen'),
    survivalRate: load('survivalRate'),
    survivalCost: load('survivalCost'),
    survival: load('survival'),
  };
  const rows = impactRows(data, JSON.parse(read(join(root, 'attribution.json'), 'utf8')));
  for (const r of rows)
    assert(r.scheduled === (r.daily ? 177 : 14) && r.accepted === (r.daily ? 117 : 10), 'Wrong development schedule');
  return rows;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 3, 'Expected scored folder');
  process.stdout.write(JSON.stringify(survivalImpact(process.argv[2]), null, 2) + '\n');
}
