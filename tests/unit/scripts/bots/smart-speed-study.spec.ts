/** Audit archived grant pairs and clock summaries without running the ledger. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { stressClocks } from '../../../../scripts/bots/smart-continuation-clocks';
import { executionMetrics, type ExecutionRow } from '../../../../scripts/bots/smart-execution-metrics';
import { verifySpeedControls } from '../../../../scripts/bots/smart-speed-ledger';
import { units, type Result } from '../../../../scripts/bots/smart-validation-replay';

type Metrics = ReturnType<typeof executionMetrics>;
type Period = 'primary' | 'daily' | 'outer' | 'recent';
type Summary = {
  criteria: Record<string, boolean>;
  broadImprovement: boolean;
  scenarios: Record<string, Record<Period, Metrics> & { alignments: Metrics['delta'][] }>;
  timing: (Metrics & { minute: number; delay: number })[];
  depth: (Metrics & { depth: number })[];
};
type Grant = ExecutionRow & { scenario: string; previous: Result };
const current = 'docs/reports/smart-speed/';
const prior = 'docs/reports/smart-continuation/';

/** Retain signed base units and distinguish false flags from malformed values. */
function result(fields: string[]): Result {
  assert.equal(fields.length, 15);
  for (const i of [12, 14]) assert.match(fields[i], /^(true|false)$/);
  return {
    cash: units(fields[6]),
    marked: units(fields[7]),
    fees: units(fields[8]),
    drawdown: BigInt(fields[9]),
    fills: Number(fields[10]),
    losses: Number(fields[11]),
    unsold: fields[12] === 'true',
    failures: Number(fields[13]),
    pending: fields[14] === 'true',
  };
}

/** Pair both candidates by the entire launch identity and the original v22 control line. */
function calendar(csv: string): Grant[] {
  const old = readFileSync(prior + 'grants.csv', 'utf8')
    .trimEnd()
    .split('\n');
  const lines = csv.trimEnd().split('\n');
  assert.equal(lines.length, 1 + 2 * 3064);
  assert.equal(lines.length, old.length);
  return Array.from({ length: 3064 }, (_, j) => {
    const i = 2 * j + 1;
    assert.equal(lines[i], old[i]);
    const control = lines[i].split(',');
    const [start, panel, phase, scenario, arm, review] = control;
    assert.equal(arm, 'control');
    const candidate = lines[i + 1].split(',');
    const previous = old[i + 1].split(',');
    assert.deepEqual(candidate.slice(0, 6), [start, panel, phase, scenario, 'speed', review]);
    assert.deepEqual(previous.slice(0, 6), [start, panel, phase, scenario, 'continuation', review]);
    return {
      panel,
      startMs: Date.parse(start),
      phase: Number(phase),
      scenario,
      review,
      baseline: result(control),
      candidate: result(candidate),
      previous: result(previous),
    };
  });
}

/** Sum exact grant changes before any mean or rounding, with worst drawdown taken per arm. */
function difference(rows: Grant[]) {
  const delta = (value: (r: Result) => bigint) =>
    rows.reduce((sum, r) => sum + value(r.candidate) - value(r.baseline), 0n);
  const worst = (arm: 'baseline' | 'candidate') =>
    rows.reduce((m, r) => (r[arm].drawdown > m ? r[arm].drawdown : m), 0n);
  return {
    cash: delta((r) => r.cash),
    marked: delta((r) => r.marked),
    cashLoss: delta((r) => BigInt(r.cash < 0n)),
    markedLoss: delta((r) => BigInt(r.marked < 0n)),
    losses: delta((r) => BigInt(r.losses)),
    open: delta((r) => BigInt(r.unsold)),
    failed: delta((r) => BigInt(r.failures)),
    worst: worst('candidate') - worst('baseline'),
  };
}

describe('historical Smart speed study', () => {
  const csv = readFileSync(current + 'grants.csv', 'utf8');
  const rows = calendar(csv);
  const summary: Summary = JSON.parse(readFileSync(current + 'summary.json', 'utf8'));
  const group = (name: string) => rows.filter((r) => r.scenario === name);
  const primary = (name: string) => group(name).filter((r) => r.phase === 0);

  it('verifies every control and independently recomputes all eight acceptance checks', () => {
    verifySpeedControls(csv);
    const line = group('mixed')[0];
    const control = csv.split('\n')[1 + 2 * rows.indexOf(line)];
    expect(() => verifySpeedControls(csv.replace(control, control + ',extra'))).toThrow();
    const direct = primary('direct');
    const d = difference(direct);
    const stress = (name: string, strict: boolean) => {
      const s = difference(primary(name));
      return strict
        ? s.cash > 0n && s.marked > 0n && s.failed < 0n && s.open <= 0n && s.worst < 0n
        : s.cash >= 0n && s.marked >= 0n && s.failed <= 0n;
    };
    const criteria = {
      directCash: d.cash >= 0n,
      outerCash: difference(direct.slice(-4)).cash >= 0n,
      directLoss: d.cashLoss <= 0n && d.markedLoss <= 0n && d.losses <= 0n && d.open <= 0n,
      delay: stress('delay', true),
      delayHalf: stress('delayHalf', true),
      delayHeadroom: stress('delayHeadroom', false),
      mixed: stress('mixed', false),
      depth: difference(rows.filter((r) => r.scenario.startsWith('depth'))).worst <= 0n,
    };
    expect(summary.criteria).toEqual(criteria);
    expect(summary.broadImprovement).toBe(Object.values(criteria).every(Boolean));
  });

  it('reconciles both candidates over all periods, start alignments, depth and timing sweeps', () => {
    const old: Summary = JSON.parse(readFileSync(prior + 'summary.json', 'utf8'));
    for (const report of [old, summary]) {
      const metrics = (selected: Grant[]) =>
        executionMetrics(report === old ? selected.map((r) => ({ ...r, candidate: r.previous })) : selected);
      assert.equal(Object.keys(report.scenarios).length, 10);
      for (const [name, s] of Object.entries(report.scenarios)) {
        const daily = group(name);
        const grants = primary(name);
        assert.equal(daily.length, 177);
        assert.equal(grants.length, 14);
        assert.deepEqual(s.daily, metrics(daily));
        assert.deepEqual(s.primary, metrics(grants));
        assert.deepEqual(s.outer, metrics(grants.slice(-4)));
        assert.deepEqual(s.recent, metrics(grants.slice(-1)));
        assert.deepEqual(
          s.alignments,
          Array.from({ length: 14 }, (_, p) => metrics(daily.filter((r) => r.phase === p)).delta)
        );
      }
      assert.equal(report.depth.length, 91);
      assert.equal(report.timing.length, 20);
      for (const { depth, ...m } of report.depth) assert.deepEqual(m, metrics(group('depth' + depth)));
      for (const { minute, delay, ...m } of report.timing)
        assert.deepEqual(m, metrics(group('quote' + minute + 'lag' + delay)));
    }
  });

  it('matches all ten clock totals to exact grant deltas, including refusals and the standard mixed clock', () => {
    const clocks: ReturnType<typeof stressClocks> = JSON.parse(readFileSync(current + 'clocks.json', 'utf8'));
    const old: typeof clocks = JSON.parse(readFileSync(prior + 'clocks.json', 'utf8'));
    const launches = primary('mixed').map((r) => [new Date(r.startMs).toISOString(), r.review]);
    const keys = [6, 12, 24, 48, 168].flatMap((h) => [
      [h, false],
      [h, true],
    ]);
    expect(clocks.map((c) => [c.period, c.invert])).toEqual(keys);
    for (const [i, { period, invert, sessions, ...m }] of clocks.entries()) {
      assert.deepEqual([period, invert, m.baseline], [old[i].period, old[i].invert, old[i].baseline]);
      assert.deepEqual(
        sessions.map((r) => [r.start, r.review]),
        launches
      );
      for (const r of sessions) {
        if (r.review !== 'accepted')
          assert.deepEqual(
            [units(r.cashDeltaXor), units(r.markedDeltaXor), r.fillsDelta, r.failuresDelta],
            [0n, 0n, 0, 0]
          );
      }
      const total = (key: 'cashDeltaXor' | 'markedDeltaXor') => sessions.reduce((a, r) => a + units(r[key]), 0n);
      assert.equal(total('cashDeltaXor') / 14n, units(m.delta.meanCashXor));
      assert.equal(total('markedDeltaXor') / 14n, units(m.delta.meanMarkedXor));
      assert.equal(
        sessions.reduce((a, r) => a + r.failuresDelta, 0),
        m.candidate.failed - m.baseline.failed
      );
      assert.equal(
        sessions.reduce((a, r) => a + r.fillsDelta, 0),
        m.candidate.fills - m.baseline.fills
      );
      if (period === 24 && !invert) assert.deepEqual(m, summary.scenarios.mixed.primary);
    }
  });
});
