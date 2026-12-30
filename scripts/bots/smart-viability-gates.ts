/**
 * The existing predeclared research gates as one pure function. Nothing here is new or softer.
 * docs/reports/smart-viability/gates.md quotes every source and records which wording was stricter.
 *
 * Input is the JSON printed by a study report that uses summarizeAdmissions() and cycleMetrics(), for
 * example docs/reports/smart-affordable/summary.json. Each book carries both arms in `metrics`.
 *
 *   node --import ./scripts/bots/smart-viability-guard.mjs --import tsx \
 *     scripts/bots/smart-viability-gates.ts docs/reports/smart-NAME/summary.json
 *
 * The gates cover measured outcomes only. The evidence checklist in gates.md (frozen protocol, repeated
 * replay, prefix audit) needs separate proof. Passing on development data is not a profitability claim.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { units, xor } from './smart-validation-replay';

/** Totals of one arm over all wallets of one liquidity book, as emitted by cycleMetrics(). */
export interface GateTotals {
  scheduled: number;
  approved: number;
  idle: number;
  unfinished: number;
  dual: number;
  /** Dual wins that survive one more network charge. */
  afterFee: number;
  /** Dual wins on starts where holding XOR was flat or down in DAI. */
  passiveFlatOrDown: number;
  fills: number;
  cycles: number;
  failures: number;
  worstDrawdownBps: number;
  cashXor: string;
  markedXor: string;
}
type Additive = 'dual' | 'afterFee' | 'passiveFlatOrDown';
/** Candidate minus reference for one calendar start. */
export interface GateDate extends Pick<GateTotals, Additive | 'cashXor' | 'markedXor'> {
  startMs: number;
  panel: string;
}
export const SCHEDULE_GATES = {
  positiveCash: 'positive mean spendable XOR after fees',
  moreCash: 'higher mean spendable XOR than the reference',
  moreFills: 'more filled orders',
  fewerIdle: 'fewer idle approved wallets',
  fewerFailures: 'fewer paid failures',
  lowerDrawdown: 'lower worst individual drawdown',
  noMoreOpen: 'no additional unsold positions',
  nonWorseMarked: 'no worse mean marked change',
  positiveWithoutAnyStart: 'positive cash improvement after omitting each start in turn',
} as const;
type ScheduleGate = keyof typeof SCHEDULE_GATES;
export interface GateBook {
  metrics: { base: GateTotals; active: GateTotals; dates: GateDate[] };
  schedules: { count: number; passed: number; criteria: Record<ScheduleGate, number> };
  diagnostics: { kind: string; base: GateTotals; active: GateTotals }[];
}
export interface GateSummary {
  hourly: GateBook;
  persistent: GateBook;
}
export type BookName = keyof GateSummary;
export interface GateResult {
  book: BookName;
  scope: 'schedule' | 'book' | 'robustness';
  gate: string;
  requirement: string;
  reference: string;
  candidate: string;
  passed: boolean;
}

/**
 * The sealed one-early-entry comparator (docs/reports/smart-second-entry). A summary measured against
 * anything else is refused. `zeroFailures` counts primary schedules in which this reference pays for no
 * failed order, so that no policy at all can have fewer.
 */
export const REFERENCE = {
  hourly: {
    cashXor: '64.970012930604921128',
    markedXor: '92.465931680781462365',
    counts: { fills: 1239, cycles: 606, idle: 1328, failures: 9, unfinished: 27, dual: 192, afterFee: 61 },
    zeroFailures: 15,
  },
  persistent: {
    cashXor: '67.102658735190283931',
    markedXor: '85.825519454798415352',
    counts: { fills: 1029, cycles: 505, idle: 1434, failures: 5, unfinished: 19, dual: 166, afterFee: 49 },
    zeroFailures: 19,
  },
} as const;
const SCHEDULES = 24;
const FORTNIGHT = 336 * 3_600_000;
/** Scheduled and approved wallet sessions per book and per separate check. */
const COVERAGE = { primary: [2520, 1800], normal: [210, 150], slow: [210, 150], hour: [210, 150] } as const;
const STRESSES = ['normal', 'slow', 'hour', 'rolling'];

/** Refuse incomplete evidence or another comparator before looking at any result. */
function checkBook(name: BookName, book: GateBook) {
  const { base, active, dates } = book.metrics;
  const { counts, cashXor, markedXor } = REFERENCE[name];
  const covers = (t: GateTotals, [scheduled, approved]: readonly [number, number]) =>
    assert.deepEqual([t.scheduled, t.approved], [scheduled, approved], 'Incomplete wallet coverage');
  covers(base, COVERAGE.primary);
  covers(active, COVERAGE.primary);
  assert.deepEqual({ cashXor: base.cashXor, markedXor: base.markedXor }, { cashXor, markedXor }, 'Changed comparator');
  for (const [key, value] of Object.entries(counts))
    assert.equal(base[key as keyof typeof counts], value, 'Changed comparator ' + key);
  for (const t of [base, active]) {
    for (const key of [
      ...(Object.keys(counts) as (keyof typeof counts)[]),
      'passiveFlatOrDown',
      'worstDrawdownBps',
    ] as const)
      assert(Number.isSafeInteger(t[key]) && t[key] >= 0, 'Invalid ' + key);
  }
  assert.equal(dates.length, 14, 'Expected every disjoint start');
  assert.equal(new Set(dates.map((d) => d.startMs)).size, 14, 'Repeated start');
  for (const key of ['dual', 'afterFee', 'passiveFlatOrDown'] as const)
    assert.equal(sum(dates.map((d) => BigInt(d[key]))), BigInt(active[key] - base[key]), 'Unreconciled dates ' + key);
  for (const key of ['cashXor', 'markedXor'] as const)
    assert.equal(sum(dates.map((d) => units(d[key]))), units(active[key]) - units(base[key]), 'Unreconciled ' + key);
  const { count, passed, criteria } = book.schedules;
  assert.equal(count, SCHEDULES, 'Expected every primary schedule');
  assert.deepEqual(Object.keys(criteria).sort(), Object.keys(SCHEDULE_GATES).sort(), 'Changed schedule criteria');
  const met = Object.values(criteria);
  assert(
    [passed, ...met].every((n) => Number.isInteger(n) && n >= 0 && n <= count) && passed <= Math.min(...met),
    'Inconsistent schedule criteria'
  );
  assert.deepEqual(book.diagnostics.map((d) => d.kind).sort(), [...STRESSES].sort(), 'Missing separate stress check');
  for (const { kind, base: b, active: a } of book.diagnostics) {
    const expected = kind === 'rolling' ? ([b.scheduled, b.approved] as const) : COVERAGE[kind as 'normal'];
    covers(b, expected);
    covers(a, expected);
    assert(b.approved > 0, 'Empty stress check');
  }
}
const sum = (values: bigint[]) => values.reduce((a, b) => a + b, 0n);

/** Smallest remaining improvement after deleting one start, or one adjacent pair within a panel. */
export function remaining(dates: readonly GateDate[], width: 1 | 2) {
  const sorted = [...dates].sort((a, b) => a.startMs - b.startMs);
  const blocks =
    width === 1
      ? sorted.map((d) => [d])
      : sorted.slice(1).flatMap((d, i) => {
          const previous = sorted[i];
          return previous.panel === d.panel && d.startMs - previous.startMs === FORTNIGHT ? [[previous, d]] : [];
        });
  assert(blocks.length, 'No eligible deletion');
  const least = (value: (d: GateDate) => bigint) => {
    const total = sum(sorted.map(value));
    return blocks.map((block) => total - sum(block.map(value))).reduce((a, b) => (a < b ? a : b));
  };
  return {
    deletions: blocks.length,
    dual: Number(least((d) => BigInt(d.dual))),
    afterFee: Number(least((d) => BigInt(d.afterFee))),
    cashXor: xor(least((d) => units(d.cashXor))),
    markedXor: xor(least((d) => units(d.markedXor))),
  };
}

/** Score one liquidity book. */
function scoreBook(name: BookName, book: GateBook): GateResult[] {
  checkBook(name, book);
  const { base, active, dates } = book.metrics;
  const results: GateResult[] = [];
  const add = (
    scope: GateResult['scope'],
    gate: string,
    requirement: string,
    reference: string | number,
    candidate: string | number,
    passed: boolean
  ) =>
    results.push({
      book: name,
      scope,
      gate,
      requirement,
      reference: String(reference),
      candidate: String(candidate),
      passed,
    });
  for (const [gate, requirement] of Object.entries(SCHEDULE_GATES)) {
    const met = book.schedules.criteria[gate as ScheduleGate];
    add('schedule', gate, requirement + ' in every primary schedule', SCHEDULES, met, met === SCHEDULES);
  }
  const { passed } = book.schedules;
  add(
    'schedule',
    'allCriteria',
    'all nine criteria together in every primary schedule',
    SCHEDULES,
    passed,
    passed === SCHEDULES
  );

  type Count = Exclude<keyof GateTotals, 'cashXor' | 'markedXor'>;
  const count = (key: Count, requirement: string, test: (change: number) => boolean) =>
    add('book', key, requirement, base[key], active[key], test(active[key] - base[key]));
  const amount = (key: 'cashXor' | 'markedXor', requirement: string) =>
    add('book', key, requirement, base[key], active[key], units(active[key]) > units(base[key]));
  const more = (change: number) => change > 0;
  const fewer = (change: number) => change < 0;
  count('dual', 'more settled dual wins', more);
  count('afterFee', 'more dual wins that survive one extra network charge', more);
  count('passiveFlatOrDown', 'no fewer dual wins where holding XOR was flat or down in DAI', (n) => n >= 0);
  amount('cashXor', 'higher spendable XOR after fees');
  amount('markedXor', 'higher marked XOR after fees');
  count('cycles', 'more completed round trips', more);
  count('fills', 'more filled orders', more);
  count('idle', 'fewer idle approved wallets', fewer);
  count('failures', 'fewer paid failures', fewer);
  count('worstDrawdownBps', 'lower worst individual drawdown', fewer);
  count('unfinished', 'no more unfinished sessions', (n) => n <= 0);
  for (const [gate, width] of [
    ['withoutOne', 1],
    ['withoutPair', 2],
  ] as const) {
    const left = remaining(dates, width);
    assert.equal(left.deletions, width === 1 ? 14 : 12);
    const label = width === 1 ? 'any one start' : 'any adjacent pair of starts';
    add('robustness', gate + 'Dual', `more dual wins without ${label}`, 0, left.dual, left.dual > 0);
    add(
      'robustness',
      gate + 'Cash',
      `higher spendable XOR without ${label}`,
      0,
      left.cashXor,
      units(left.cashXor) > 0n
    );
  }
  return results;
}

/** Stress results the protocols ask to report separately. They carry no numeric threshold of their own. */
function stresses(name: BookName, book: GateBook) {
  return book.diagnostics.map(({ kind, base, active }) => ({
    book: name,
    kind,
    approved: base.approved,
    cashChangeXor: xor(units(active.cashXor) - units(base.cashXor)),
    cycles: active.cycles - base.cycles,
    dual: active.dual - base.dual,
    afterFee: active.afterFee - base.afterFee,
    failures: active.failures - base.failures,
    unfinished: active.unfinished - base.unfinished,
    drawdownBps: [base.worstDrawdownBps, active.worstDrawdownBps] as const,
  }));
}

/**
 * Apply every gate to a candidate measured against the sealed reference. `passed` needs all gates in both
 * books. `unattainable` names gates that the reference itself puts out of reach. They still count as failed.
 */
export function viabilityGates(summary: GateSummary) {
  const names = ['hourly', 'persistent'] as const;
  const gates = names.flatMap((name) => scoreBook(name, summary[name]));
  return {
    passed: gates.every((g) => g.passed),
    schedulesPassed: names.reduce((n, name) => n + summary[name].schedules.passed, 0),
    schedules: SCHEDULES * names.length,
    failed: gates.filter((g) => !g.passed).map((g) => `${g.book}.${g.gate}`),
    unattainable: names.map((book) => ({
      book,
      gate: 'fewerFailures',
      schedulesWithoutReferenceFailure: REFERENCE[book].zeroFailures,
      schedules: SCHEDULES,
    })),
    gates,
    /** Extra sensitivity of the wins that survive a further charge. Reported, never a gate. */
    buffered: names.map((book) => ({
      book,
      withoutOne: remaining(summary[book].metrics.dates, 1).afterFee,
      withoutPair: remaining(summary[book].metrics.dates, 2).afterFee,
    })),
    stresses: names.flatMap((name) => stresses(name, summary[name])),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 3, 'Expected one summary.json');
  process.stdout.write(
    JSON.stringify(viabilityGates(JSON.parse(readFileSync(process.argv[2], 'utf8'))), null, 2) + '\n'
  );
}
