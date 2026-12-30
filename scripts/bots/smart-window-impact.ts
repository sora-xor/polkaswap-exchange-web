/**
 * Where did Window change an order relative to Screen?
 * node --import tsx scripts/bots/smart-window-impact.ts STUDY > STUDY/impact.json
 *
 * Each start contributes once to its earliest changed submission hour. The second omission
 * check also drops starts sharing either side's changed quote, even if the other side was
 * earlier. Cash is realized XOR after fees through expiry, without credit for residual DAI.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { fromCodec, toCodec } from '@/features/bot-trading/amounts';
import { saleEpisodes } from './smart-retry-audit';
import { type attributeWindow, windowFiles } from './smart-window-attribution';

const modes = ['windowEntry', 'windowExit', 'window'] as const;
const scenarios = ['direct', 'delay', 'delayHalf'];
const hour = 3600000;
const utc = (at: number) => new Date(at).toISOString();
const units = (s: string) => (s.startsWith('-') ? -BigInt(toCodec(s.slice(1), 18)) : BigInt(toCodec(s, 18)));
const amount = (n: bigint) => (n < 0n ? '-' : '') + fromCodec(String(n < 0n ? -n : n), 18);
type Arm = 'screen' | (typeof modes)[number];
type Audit = ReturnType<typeof attributeWindow>;
type Base = Parameters<typeof attributeWindow>[0]['screen']['traces'][number];
type Event = Base['events'][number];
type Trace = Base & {
  history: unknown[];
  decisions: {
    action: string;
    at: number;
    admitted: boolean;
    input: string;
    minimum: string;
    fee: string;
    window?: { mode: string; add: boolean };
  }[];
};
type Evidence = { csv: string; traces: Trace[] };

/** A paid failure or pending signature is active. Count its fate independently of later fills. */
function account(t: Trace, fields: string[]) {
  assert(
    Array.isArray(t.history) && t.events.every((e) => e.action === 'submit'),
    'Missing history or unexpected voluntary wait'
  );
  const { cash, network, pool, pending } = saleEpisodes(t);
  const first = t.events[0];
  const decisions = t.decisions.filter((d) => d.action === 'opening');
  const signed = decisions.filter((d) => d.admitted);
  assert.equal(signed.length, Number(!!first), 'Unmatched opening');
  if (first) {
    assert(first.side === 'buy' && first.at === signed[0].at, 'Opening clock mismatch');
    for (const k of ['input', 'fee', 'minimum'] as const)
      assert.equal(first[k], signed[0][k], 'Opening terms mismatch');
  }
  for (const d of decisions)
    if (d.window) {
      assert(
        t.arm !== 'screen' && d.window.mode === t.arm && typeof d.window.add === 'boolean',
        'Invalid Window label'
      );
      if (d.window.add) assert(d.admitted && d.at >= t.startMs + 24 * hour, 'Invalid extra admission');
    }
  const added = !!signed[0]?.window?.add;
  const fate = !first
    ? 'idle'
    : t.failed.some((r) => r.quotedAt === first.at)
      ? 'failed'
      : t.fills.some((r) => r.quotedAt === first.at)
        ? 'filled'
        : 'pending';
  const exits = t.fills.filter((r) => r.side === 'sell' && !r.partial).map((r) => units(r.roundTripNetXor!));
  const closed = exits.reduce((a, b) => a + b, 0n),
    open = units(t.heldDai) > 0n;
  const fees = network + pool,
    drawdown = Number(fields[9]),
    losingCycles = exits.filter((v) => v < 0n).length;
  assert.equal(fields[6], amount(cash), 'Grant cash mismatch');
  assert.equal(fields[8], amount(fees), 'Grant fee mismatch');
  assert.equal(
    fields.slice(10).join(),
    [t.fills.length, losingCycles, open, t.failed.length, !!pending].join(),
    'Grant count mismatch'
  );
  assert(Number.isInteger(drawdown) && drawdown >= 0 && drawdown <= 10000 && String(drawdown) === fields[9]);
  const metrics = {
    cash,
    marked: units(fields[7]),
    network,
    pool,
    fees,
    closed,
    openCash: open ? cash - closed : 0n,
    unattached: open ? 0n : closed - cash,
    drawdown,
    fills: t.fills.length,
    failures: t.failed.length,
    failedSales: t.failed.filter((r) => r.side === 'sell').length,
    completedCycles: exits.length,
    losingCycles,
    completedStarts: Number(!!exits.length),
    unsold: Number(open),
    idle: Number(!first),
    filledStarts: Number(!!t.fills.length),
    feeOnly: Number(!t.fills.length && !!t.failed.length),
    failedFirst: Number(fate === 'failed'),
    pending,
  };
  return {
    t,
    metrics,
    added,
    first: first ? { quoteUtc: utc(first.at), inputXor: fromCodec(first.input, 18), fate } : null,
  };
}
type Account = ReturnType<typeof account>;

/** Join by scenario and start; grant and trace order need not agree. */
function ledger(arm: Arm, { csv, traces }: Evidence) {
  const key = (s: string, start: string) => [s, start].join();
  const records = new Map<string, Trace>(),
    accounts = new Map<string, Account>();
  for (const t of traces) {
    assert.equal(t.arm, arm, 'Unexpected trace arm');
    if (!scenarios.includes(t.scenario)) continue;
    const id = key(t.scenario, utc(t.startMs));
    assert(!records.has(id), 'Duplicate trace');
    records.set(id, t);
  }
  for (const line of csv.trimEnd().split('\n').slice(1)) {
    const fields = line.split(',');
    const [start, panel, phase, scenario, label, review] = fields;
    if (label === 'control' || !scenarios.includes(scenario)) continue;
    assert(label === arm && fields.length === 15, 'Unexpected grant');
    if (review !== 'accepted') continue;
    const id = key(scenario, start),
      t = records.get(id);
    assert(t && t.panel === panel && String(t.phase) === phase, 'Missing trace');
    records.delete(id);
    accounts.set(id, account(t, fields));
  }
  assert.equal(records.size, 0, 'Orphan trace');
  return accounts;
}

const terms = (e: Event) => [e.at, e.side, e.input, e.minimum, e.fee];

/** Displacement requires a different first signed bid on a start that was already active.
 * Later changes after a matching first order remain separate from new activity.
 */
function compare(a: Account, b: Account) {
  assert(a.t.panel === b.t.panel && a.t.phase === b.t.phase, 'Different calendars');
  const x = a.t.events,
    y = b.t.events;
  let i = 0;
  while (x[i] && y[i] && isDeepStrictEqual(terms(x[i]), terms(y[i]))) i++;
  const kind = !a.first
    ? !b.first
      ? 'bothIdle'
      : 'activated'
    : !b.first
      ? 'newlyIdle'
      : i
        ? 'sameOpening'
        : 'displaced';
  const quotes = [...new Set([x[i]?.at, y[i]?.at].filter((v) => v !== undefined))].sort((a, b) => a - b);
  if (!quotes.length) assert.deepEqual(a.metrics, b.metrics, 'Different outcomes on identical orders');
  return {
    a,
    b,
    kind,
    quotes,
    historyChanged: !isDeepStrictEqual(a.t.history, b.t.history),
    screenChange: x[i] ? { quoteUtc: utc(x[i].at), side: x[i].side } : null,
    candidateChange: y[i] ? { quoteUtc: utc(y[i].at), side: y[i].side } : null,
  };
}
type Pair = ReturnType<typeof compare>;

/** Recompute worst drawdown separately on each retained side. All other totals are additive. */
function totals(rows: Account[]) {
  const sum = (k: 'cash' | 'marked' | 'network' | 'pool' | 'fees' | 'closed' | 'openCash' | 'unattached') =>
    rows.reduce((s, r) => s + r.metrics[k], 0n);
  const count = (
    k:
      | 'fills'
      | 'failures'
      | 'failedSales'
      | 'completedCycles'
      | 'losingCycles'
      | 'completedStarts'
      | 'unsold'
      | 'idle'
      | 'filledStarts'
      | 'feeOnly'
      | 'failedFirst'
      | 'pending'
  ) => rows.reduce((s, r) => s + r.metrics[k], 0);
  return {
    cashXor: amount(sum('cash')),
    markedXor: amount(sum('marked')),
    networkFeesXor: amount(sum('network')),
    poolFeesXor: amount(sum('pool')),
    feesXor: amount(sum('fees')),
    closedXor: amount(sum('closed')),
    openXor: amount(sum('openCash')),
    unattachedFeesXor: amount(sum('unattached')),
    worstDrawdownBps: Math.max(0, ...rows.map((r) => r.metrics.drawdown)),
    fills: count('fills'),
    failures: count('failures'),
    failedSales: count('failedSales'),
    completedCycles: count('completedCycles'),
    losingCycles: count('losingCycles'),
    completedStarts: count('completedStarts'),
    unsold: count('unsold'),
    idle: count('idle'),
    filledStarts: count('filledStarts'),
    feeOnly: count('feeOnly'),
    failedFirst: count('failedFirst'),
    pending: count('pending'),
  };
}

/** Changes to expiry include all transactions after the first altered decision. */
function effects(rows: Pair[]) {
  const a = totals(rows.map((r) => r.a)),
    b = totals(rows.map((r) => r.b));
  const delta = (
    k:
      | 'cashXor'
      | 'markedXor'
      | 'feesXor'
      | 'networkFeesXor'
      | 'poolFeesXor'
      | 'closedXor'
      | 'openXor'
      | 'unattachedFeesXor'
  ) => amount(units(b[k]) - units(a[k]));
  return {
    starts: rows.length,
    added: rows.filter((r) => r.b.added).length,
    historyChanged: rows.filter((r) => r.historyChanged).length,
    better: rows.filter(({ a, b }) => b.metrics.cash > a.metrics.cash).length,
    worse: rows.filter(({ a, b }) => b.metrics.cash < a.metrics.cash).length,
    cashDeltaXor: delta('cashXor'),
    markedDeltaXor: delta('markedXor'),
    feesDeltaXor: delta('feesXor'),
    networkFeesDeltaXor: delta('networkFeesXor'),
    poolFeesDeltaXor: delta('poolFeesXor'),
    closedDeltaXor: delta('closedXor'),
    openDeltaXor: delta('openXor'),
    unattachedFeesDeltaXor: delta('unattachedFeesXor'),
    idle: b.idle - a.idle,
    filledStarts: b.filledStarts - a.filledStarts,
    failedFirst: b.failedFirst - a.failedFirst,
    feeOnly: b.feeOnly - a.feeOnly,
    pending: b.pending - a.pending,
    completedStarts: b.completedStarts - a.completedStarts,
    completedCycles: b.completedCycles - a.completedCycles,
    losingCycles: b.losingCycles - a.losingCycles,
    unsold: b.unsold - a.unsold,
    fills: b.fills - a.fills,
    failures: b.failures - a.failures,
    failedSales: b.failedSales - a.failedSales,
    screenDrawdownBps: a.worstDrawdownBps,
    candidateDrawdownBps: b.worstDrawdownBps,
    drawdownDeltaBps: b.worstDrawdownBps - a.worstDrawdownBps,
  };
}

/** A failed first bid can still fill on retry. A start that closed can also end with another lot. */
function activations(rows: Pair[]) {
  return {
    ...effects(rows),
    firstFilled: rows.filter((p) => p.b.first?.fate === 'filled').length,
    firstPending: rows.filter((p) => p.b.first?.fate === 'pending').length,
    failedThenFilled: rows.filter((p) => p.b.first?.fate === 'failed' && p.b.metrics.filledStarts).length,
    closedFlat: rows.filter((p) => p.b.metrics.completedStarts && !p.b.metrics.unsold).length,
    profitableFlat: rows.filter((p) => p.b.metrics.cash > 0n && !p.b.metrics.unsold).length,
  };
}

/** Check the independent receipt sums and paired exposure groups against the scored accounting. */
function report(arm: (typeof modes)[number], pairs: Pair[], cohort: Audit[number]) {
  const { scenario, daily, accepted, scheduled, summary, comparisons } = cohort;
  const rows = pairs.filter((p) => p.a.t.scenario === scenario && (daily || !p.a.t.phase));
  assert.equal(rows.length, accepted);
  for (const [label, key] of [
    ['screen', 'a'],
    [arm, 'b'],
  ] as const) {
    const s = summary[label],
      { closedXor, openXor, ...values } = totals(rows.map((p) => p[key]));
    assert.equal(closedXor, s.closed.cashXor);
    assert.equal(openXor, s.open.cashXor);
    for (const k of Object.keys(values) as (keyof typeof values)[])
      assert.equal(values[k], s[k], 'Attribution mismatch ' + label + ' ' + k);
  }
  const pair = comparisons.find((p) => p.baseline === 'screen' && p.candidate === arm);
  assert(pair, 'Missing Screen pair');
  const total = effects(rows),
    groups = Object.groupBy(rows, (p) => p.kind);
  for (const k of [
    'cashDeltaXor',
    'closedDeltaXor',
    'openDeltaXor',
    'better',
    'worse',
    'failures',
    'completedCycles',
    'idle',
    'filledStarts',
  ] as const)
    assert.equal(total[k], pair[k], 'Pair mismatch ' + k);
  const activated = activations(groups.activated ?? []),
    newlyIdle = effects(groups.newlyIdle ?? []);
  for (const k of ['starts', 'cashDeltaXor', 'feesDeltaXor', 'filledStarts', 'feeOnly', 'unsold'] as const) {
    assert.equal(activated[k], pair.sizing.activated[k]);
    assert.equal(newlyIdle[k], pair.sizing.newlyIdle[k]);
  }
  const altered = rows.filter((r) => r.quotes.length);
  const hours = [...new Set(altered.flatMap((r) => r.quotes))].sort((a, b) => a - b);
  const changed = altered.map((r) => ({
    startUtc: utc(r.a.t.startMs),
    phase: r.a.t.phase,
    kind: r.kind,
    historyChanged: r.historyChanged,
    added: r.b.added,
    screen: r.a.first,
    candidate: r.b.first,
    firstChangeUtc: utc(r.quotes[0]),
    screenChange: r.screenChange,
    candidateChange: r.candidateChange,
    delta: effects([r]),
  }));
  return {
    arm,
    scenario,
    daily,
    accepted,
    scheduled,
    total,
    activated,
    newlyIdle,
    displaced: effects(groups.displaced ?? []),
    sameOpening: effects(groups.sameOpening ?? []),
    bothIdle: groups.bothIdle?.length ?? 0,
    byHour: hours.flatMap((at) => {
      const selected = altered.filter((r) => r.quotes[0] === at);
      return selected.length
        ? [
            {
              hourUtc: utc(at),
              activated: selected.filter((r) => r.kind === 'activated').length,
              displaced: selected.filter((r) => r.kind === 'displaced').length,
              newlyIdle: selected.filter((r) => r.kind === 'newlyIdle').length,
              delta: effects(selected),
              withoutHour: effects(rows.filter((r) => r.quotes[0] !== at)),
            },
          ]
        : [];
    }),
    omitEither: hours.map((at) => {
      const kept = rows.filter((r) => !r.quotes.includes(at));
      return { hourUtc: utc(at), removed: rows.length - kept.length, withoutHour: effects(kept) };
    }),
    changed,
  };
}

/** Match the three treatments to Screen independently on the six frozen development cohorts. */
export function windowImpactRows(data: Record<Arm, Evidence>, audit: Audit) {
  assert.equal(audit.length, 6);
  const screen = ledger('screen', data.screen);
  return modes.flatMap((arm) => {
    const candidate = ledger(arm, data[arm]);
    assert.equal(candidate.size, screen.size);
    const pairs = [...screen].map(([id, a]) => {
      const b = candidate.get(id);
      assert(b, 'Unmatched start');
      return compare(a, b);
    });
    return scenarios.flatMap((scenario) =>
      [false, true].map((daily) => {
        const rows = audit.filter((r) => r.scenario === scenario && r.daily === daily);
        assert.equal(rows.length, 1, 'Missing or repeated attribution cohort');
        return report(arm, pairs, rows[0]);
      })
    );
  });
}

/** Read the pinned Screen reference, the three ledgers and the previously computed attribution. */
export function windowImpact(root: string, read: (path: string, encoding: 'utf8') => string = readFileSync) {
  const data = Object.fromEntries(
    ['screen' as const, ...modes].map((arm) => {
      const { csv, fills } = windowFiles(root, arm, read);
      return [arm, { csv, traces: JSON.parse(fills) }];
    })
  ) as Record<Arm, Evidence>;
  const rows = windowImpactRows(data, JSON.parse(read(join(root, 'attribution.json'), 'utf8')));
  for (const r of rows)
    assert(r.accepted === (r.daily ? 117 : 10) && r.scheduled === (r.daily ? 177 : 14), 'Wrong development schedule');
  return rows;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 3, 'Expected scored folder');
  process.stdout.write(JSON.stringify(windowImpact(process.argv[2]), null, 2) + '\n');
}
