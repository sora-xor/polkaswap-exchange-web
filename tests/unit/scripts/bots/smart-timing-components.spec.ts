// @vitest-environment node
/** Check component attribution from the completed development ledgers. No market loader or policy runs here. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import type { executionMetrics } from '../../../../scripts/bots/smart-execution-metrics';

const corners = ['opening', 'anchor', 'timing'] as const;
const additions = [
  'nativeNow',
  'nativeBoth',
  'anchorNow',
  'anchorBoth',
  'costNone',
  'costNow',
  'costBoth',
  'ruleNone',
  'ruleNow',
] as const;
const arms = [...corners, ...additions] as const;
const daily = ['direct', 'delay', 'delayHalf'];
const scenarios = [...daily, 'mixed', 'half', 'quarter', 'fees', 'thin', 'failure', 'delayHeadroom'];
const root = 'docs/reports/smart-timing/components/';
const header =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';
type Arm = (typeof arms)[number];
type Metrics = ReturnType<typeof executionMetrics>;
type Summary = Record<Arm, Record<string, { primary: Metrics; daily?: Metrics }>>;
const units = (s: string) => (s.startsWith('-') ? -BigInt(toCodec(s.slice(1), 18)) : BigInt(toCodec(s, 18)));
const sum = (values: bigint[]) => values.reduce((total, v) => total + v, 0n);

/** Parse each paired row in integer base units before comparing any totals. */
function grant(line: string) {
  const r = line.split(',');
  assert.equal(r.length, 15);
  for (const i of [6, 7, 8]) assert.match(r[i], /^-?(?:0|[1-9]\d*)(?:\.\d{1,18})?$/);
  for (const i of [2, 9, 10, 11, 13]) {
    assert.match(r[i], /^(0|[1-9]\d*)$/);
    assert(Number.isSafeInteger(Number(r[i])));
  }
  for (const i of [12, 14]) assert(['true', 'false'].includes(r[i]));
  if (r[5] !== 'accepted') assert.deepEqual(r.slice(6), ['0', '0', '0', '0', '0', '0', 'false', '0', 'false']);
  return {
    line,
    id: r.slice(0, 4).join(),
    arm: r[4],
    scenario: r[3],
    phase: Number(r[2]),
    accepted: r[5] === 'accepted',
    cash: units(r[6]),
    marked: units(r[7]),
    fees: units(r[8]),
    dd: BigInt(r[9]),
    fills: Number(r[10]),
    losses: Number(r[11]),
    open: r[12] === 'true',
    failed: Number(r[13]),
    pending: r[14] === 'true',
  };
}
type Row = ReturnType<typeof grant>;

/** Select the same calendar from the larger original archives. Never collapse duplicate start keys. */
function readPairs(arm: Arm, original = false) {
  const path = original ? 'docs/reports/smart-' + arm + '/grants.csv' : root + arm + '.csv';
  const [columns, ...lines] = readFileSync(path, 'utf8').trimEnd().split('\n');
  assert.equal(columns, header);
  assert.equal(lines.length % 2, 0);
  const pairs = new Map<string, { baseline: Row; candidate: Row }>();
  for (let i = 0; i < lines.length; i += 2) {
    const baseline = grant(lines[i]);
    if (original && (!scenarios.includes(baseline.scenario) || (baseline.phase && !daily.includes(baseline.scenario))))
      continue;
    const candidate = grant(lines[i + 1]);
    assert.equal(baseline.arm, 'control');
    assert.equal(candidate.arm, arm);
    assert.equal(baseline.id, candidate.id);
    assert.equal(lines[i].split(',')[5], lines[i + 1].split(',')[5]);
    assert(!pairs.has(baseline.id));
    pairs.set(baseline.id, { baseline, candidate });
  }
  assert.equal(pairs.size, 629);
  return pairs;
}

/** Independently reconstruct accepted, refused and unfilled starts and the exact fee-net totals. */
function reconcile(rows: Row[], stats: Metrics['candidate']) {
  const accepted = rows.filter((r) => r.accepted);
  const n = BigInt(rows.length);
  assert.equal(accepted.length, rows.length === 14 ? 10 : 117);
  assert.equal(stats.grants, rows.length);
  assert.equal(stats.accepted, accepted.length);
  assert.equal(stats.refused, rows.length - accepted.length);
  assert.equal(stats.idle, accepted.filter((r) => !r.fills && !r.failed && !r.pending).length);
  assert.equal(
    stats.fills,
    rows.reduce((s, r) => s + r.fills, 0)
  );
  assert.equal(
    stats.failed,
    rows.reduce((s, r) => s + r.failed, 0)
  );
  assert.equal(
    stats.losingTrips,
    rows.reduce((s, r) => s + r.losses, 0)
  );
  assert.equal(stats.cashLoss, rows.filter((r) => r.cash < 0n).length);
  assert.equal(stats.markedLoss, rows.filter((r) => r.marked < 0n).length);
  assert.equal(stats.open, rows.filter((r) => r.open).length);
  assert.equal(stats.pending, rows.filter((r) => r.pending).length);
  assert.equal(units(stats.totalFeesXor), sum(rows.map((r) => r.fees)));
  assert.equal(stats.worstDrawdownBps, Math.max(...rows.map((r) => Number(r.dd))));
  for (const [key, mean, perAccepted] of [
    ['cash', stats.meanCashXor, stats.meanCashPerAcceptedXor],
    ['marked', stats.meanMarkedXor, stats.meanMarkedPerAcceptedXor],
  ] as const) {
    const total = sum(rows.map((r) => r[key]));
    assert.equal(units(mean), total / n);
    assert(perAccepted !== null);
    assert.equal(units(perAccepted), total / BigInt(accepted.length));
  }
}

describe('Smart timing component evidence', () => {
  const original = readPairs('timing', true);
  const summary: Summary = JSON.parse(readFileSync(root + 'summary.json', 'utf8'));
  it('contains every named component and the three prior strategies', () => {
    assert.deepEqual(Object.keys(summary).sort(), [...arms].sort());
  });
  for (const arm of arms)
    it('reconciles every start and paired aggregate for ' + arm, () => {
      const ledger = readPairs(arm);
      const previous = corners.some((c) => c === arm) ? readPairs(arm, true) : undefined;
      for (const [id, { baseline, candidate }] of ledger) {
        assert.equal(baseline.line, original.get(id)?.baseline.line, id);
        if (previous) assert.equal(candidate.line, previous.get(id)?.candidate.line, id);
      }
      assert.deepEqual(Object.keys(summary[arm]).sort(), [...scenarios].sort());
      for (const name of scenarios) {
        const group = [...ledger.values()].filter((r) => r.baseline.scenario === name);
        const dailyCase = daily.includes(name);
        assert.equal(group.length, dailyCase ? 177 : 14);
        const result = summary[arm][name];
        for (const scope of ['primary', 'daily'] as const) {
          if (scope === 'daily' && !dailyCase) continue;
          const pairs = scope === 'primary' ? group.filter((r) => !r.baseline.phase) : group;
          assert.equal(pairs.length, scope === 'primary' ? 14 : 177);
          const stats = result[scope];
          assert(stats);
          for (const side of ['baseline', 'candidate'] as const)
            reconcile(
              pairs.map((r) => r[side]),
              stats[side]
            );
          for (const [key, mean] of [
            ['cash', stats.delta.meanCashXor],
            ['marked', stats.delta.meanMarkedXor],
          ] as const) {
            const deltas = pairs.map(({ baseline, candidate }) => candidate[key] - baseline[key]);
            assert.equal(units(mean), sum(deltas) / BigInt(deltas.length));
            assert.equal(stats.delta[key].wins, deltas.filter((d) => d > 0n).length);
            assert.equal(stats.delta[key].ties, deltas.filter((d) => d === 0n).length);
            assert.equal(stats.delta[key].losses, deltas.filter((d) => d < 0n).length);
          }
        }
      }
    });

  it('extends the complete validation family without adding trials to the training calendar', () => {
    const family: {
      trials: string[];
      columns: number;
      starts: number;
      chronology: { folds: { selected: string; test: string; lastExclusive: string; gapHours: number }[] };
    } = JSON.parse(readFileSync(root + 'family.json', 'utf8'));
    assert.deepEqual(family.trials, [
      'cadence',
      'opportunity',
      'continuation',
      'speed',
      'opening',
      'opening/loss',
      'trapped',
      'recovery',
      'anchor',
      'timing',
      ...additions,
    ]);
    assert.deepEqual(
      [family.trials.length, family.starts, family.columns, family.chronology.folds.length],
      [19, 14, 760, 11]
    );
    const starts = [...original.values()]
      .filter((r) => r.baseline.scenario === 'direct' && !r.baseline.phase)
      .map((r) => r.baseline.id.split(',')[0])
      .sort();
    for (const [i, fold] of family.chronology.folds.entries()) {
      assert.equal(fold.test, starts[i + 3]);
      assert(fold.selected === 'v22' || family.trials.includes(fold.selected));
      assert.equal(fold.gapHours, (Date.parse(fold.test) - Date.parse(fold.lastExclusive)) / 3_600_000 - 502);
      assert(fold.gapHours >= 24);
    }
  });
  it('distinguishes one changed start from multiple scenario observations of the same start', () => {
    for (const [before, after] of [
      ['opening', 'nativeNow'],
      ['anchor', 'anchorNow'],
    ] as const) {
      const original = readPairs(before),
        capped = readPairs(after);
      const affected = new Set<string>();
      for (const [id, pair] of capped) {
        const values = (row: Row) => row.line.split(',').slice(5).join(',');
        if (values(original.get(id)!.candidate) !== values(pair.candidate)) affected.add(id.split(',')[0]);
      }
      assert.deepEqual([...affected], ['2026-03-22T01:00:00.000Z']);
    }
  });
});
