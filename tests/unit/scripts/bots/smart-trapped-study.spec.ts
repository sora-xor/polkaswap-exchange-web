/** Reconcile the trapped-inventory and previous opening studies using only their paired development ledgers. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import type { stressClocks } from '../../../../scripts/bots/smart-continuation-clocks';
import {
  executionMetrics,
  type executionBootstrap,
  type ExecutionRow,
} from '../../../../scripts/bots/smart-execution-metrics';
import { HOUR, HOURS, PRIOR, units, type Result } from '../../../../scripts/bots/smart-validation-replay';

type Arm = 'trapped' | 'opening';
type Metrics = ReturnType<typeof executionMetrics>;
type Scenario = Record<'daily' | 'primary' | 'recent' | 'outer', Metrics> & {
  alignments: Metrics['delta'][];
  bootstrap: ReturnType<typeof executionBootstrap>;
};
type Summary = {
  scenarios: Record<string, Scenario>;
  timing: (Metrics & { minute: number; delay: number })[];
  depth: (Metrics & { depth: number })[];
  criteria: Record<string, boolean>;
  broadImprovement: boolean;
  folds: { test: string; eligible: number; accepted: number; lastExclusive: string }[];
};
const counters = ['fastExits', 'missed', 'afterSwitch', 'deferredAfterSwitch'] as const;
type Transition<A extends Arm> = { firstFast: number } & Record<A | 'speed', Metrics> &
  Record<(typeof counters)[number], Record<A | 'speed', number>>;

/** Retain signed base units for economic comparisons and reject malformed counts or flags. */
function result(r: string[]): Result {
  assert.equal(r.length, 15);
  for (const i of [9, 10, 11, 13]) assert.match(r[i], /^\d+$/);
  for (const i of [12, 14]) assert.match(r[i], /^(true|false)$/);
  return {
    cash: units(r[6]),
    marked: units(r[7]),
    fees: units(r[8]),
    drawdown: BigInt(r[9]),
    fills: Number(r[10]),
    losses: Number(r[11]),
    unsold: r[12] === 'true',
    failures: Number(r[13]),
    pending: r[14] === 'true',
  };
}

/** Check every candidate against its immediately preceding control before grouping. */
function archive<A extends Arm>(arm: A) {
  const read = (file: string) => readFileSync('docs/reports/smart-' + arm + '/' + file, 'utf8');
  const lines = read('grants.csv').trimEnd().split('\n');
  assert.equal(lines.length, 1 + 2 * 3064);
  const controls = lines.filter((_, i) => !i || i % 2 === 1);
  const rows = controls.slice(1).map((control, i) => {
    const c = control.split(',');
    const a = lines[2 * i + 2].split(',');
    const [start, panel, phase, scenario, label, review] = c;
    assert.equal(label, 'control');
    assert.deepEqual(a.slice(0, 6), [start, panel, phase, scenario, arm, review]);
    return {
      panel,
      phase: Number(phase),
      scenario,
      review,
      startMs: Date.parse(start),
      baseline: result(c),
      candidate: result(a),
    };
  });
  const group = (name: string) => rows.filter((r) => r.scenario === name);
  const primary = (name: string) => group(name).filter((r) => r.phase === 0);
  const summary: Summary = JSON.parse(read('summary.json'));
  const clocks: ReturnType<typeof stressClocks> = JSON.parse(read('clocks.json'));
  const transitions: Transition<A>[] = JSON.parse(read('transitions.json'));
  return { arm, controls, group, primary, summary, clocks, transitions };
}

/** Compare signed totals before truncating any mean to an XOR base unit. */
function net(rows: ExecutionRow[], key: 'cash' | 'marked' = 'cash') {
  return rows.reduce((sum, r) => sum + r.candidate[key] - r.baseline[key], 0n);
}

describe('Smart trapped inventory study', () => {
  const current = archive('trapped');
  const prior = archive('opening');
  const daily = current.group('direct');
  const primary = current.primary('direct');

  it('retains every v22 control and enforces the lookback, grant horizon and embargo', () => {
    assert.deepEqual(current.controls, prior.controls);
    assert.equal(daily.length, 177);
    assert.equal(primary.length, 14);
    const folds = primary.slice(-4).map(({ startMs }) => {
      const train = daily.filter((r) => startMs - r.startMs >= (PRIOR + HOURS + 24) * HOUR);
      return {
        test: new Date(startMs).toISOString(),
        eligible: train.length,
        accepted: train.filter((r) => r.review === 'accepted').length,
        lastExclusive: new Date(train.at(-1)!.startMs + HOURS * HOUR).toISOString(),
      };
    });
    for (const s of [current, prior]) assert.deepEqual(s.summary.folds, folds);
  });

  for (const study of [current, prior]) {
    const { arm, group, primary: disjoint, summary, clocks } = study;
    it('checks each period, alignment, bootstrap plan, liquidity and quote schedule for ' + arm, () => {
      assert.deepEqual(Object.keys(summary.scenarios), Object.keys(prior.summary.scenarios));
      assert.equal(Object.keys(summary.scenarios).length, 10);
      for (const [name, s] of Object.entries(summary.scenarios)) {
        const all = group(name),
          grants = disjoint(name);
        assert.equal(all.length, 177);
        assert.equal(grants.length, 14);
        assert.deepEqual(s.daily, executionMetrics(all));
        assert.deepEqual(s.primary, executionMetrics(grants));
        assert.deepEqual(s.outer, executionMetrics(grants.slice(-4)));
        assert.deepEqual(s.recent, executionMetrics(grants.slice(-1)));
        assert.deepEqual(
          s.alignments,
          Array.from({ length: 14 }, (_, phase) => executionMetrics(all.filter((r) => r.phase === phase)).delta)
        );
        const b = s.bootstrap;
        assert.deepEqual([b.grants, b.seed, b.replications], [14, 20261218, 10000]);
        assert.deepEqual(b.runs, prior.summary.scenarios[name].bootstrap.runs);
        assert.deepEqual(
          b.sensitivity.map((v) => [v.blockLength, v.draws]),
          [1, 2, 3, 4].map((n) => [n, 10000])
        );
      }
      assert.deepEqual(
        summary.depth,
        Array.from({ length: 91 }, (_, i) => ({ depth: i + 10, ...executionMetrics(group('depth' + (i + 10))) }))
      );
      const minutes = [0, 15, 30, 45];
      assert.deepEqual(
        summary.timing,
        minutes.flatMap((minute) =>
          [...minutes, 60].map((delay) => ({
            minute,
            delay,
            ...executionMetrics(group('quote' + minute + 'lag' + delay)),
          }))
        )
      );
    });

    it('recomputes all eight acceptance checks for ' + arm, () => {
      const direct = disjoint('direct');
      const { baseline, candidate } = executionMetrics(direct);
      const stress = (name: string, strict: boolean) => {
        const rows = disjoint(name);
        const { baseline: b, candidate: c } = executionMetrics(rows);
        return strict
          ? net(rows) > 0n &&
              net(rows, 'marked') > 0n &&
              c.failed < b.failed &&
              c.open <= b.open &&
              c.worstDrawdownBps < b.worstDrawdownBps
          : net(rows) >= 0n && net(rows, 'marked') >= 0n && c.failed <= b.failed;
      };
      const peak = (side: 'baseline' | 'candidate') => Math.max(...summary.depth.map((d) => d[side].worstDrawdownBps));
      const checks = {
        directCash: net(direct) >= 0n,
        outerCash: net(direct.slice(-4)) >= 0n,
        directLoss: (['cashLoss', 'markedLoss', 'losingTrips', 'open'] as const).every(
          (k) => candidate[k] <= baseline[k]
        ),
        delay: stress('delay', true),
        delayHalf: stress('delayHalf', true),
        delayHeadroom: stress('delayHeadroom', false),
        mixed: stress('mixed', false),
        depth: peak('candidate') <= peak('baseline'),
      };
      assert.deepEqual(summary.criteria, checks);
      assert.equal(summary.broadImprovement, Object.values(checks).every(Boolean));
    });

    it('reconciles all changing clocks including rejected starts for ' + arm, () => {
      assert.deepEqual(
        clocks.map((c) => [c.period, c.invert]),
        [6, 12, 24, 48, 168].flatMap((h) => [
          [h, false],
          [h, true],
        ])
      );
      for (const [i, { period, invert, sessions, ...m }] of clocks.entries()) {
        assert.deepEqual(m.baseline, prior.clocks[i].baseline);
        assert.deepEqual(
          sessions.map((s) => [s.start, s.review]),
          primary.map((r) => [new Date(r.startMs).toISOString(), r.review])
        );
        for (const s of sessions)
          if (s.review !== 'accepted') {
            assert.deepEqual(
              [units(s.cashDeltaXor), units(s.markedDeltaXor), s.failuresDelta, s.fillsDelta, s.drawdownDeltaBps],
              [0n, 0n, 0, 0, 0]
            );
          }
        const mean = (key: 'cashDeltaXor' | 'markedDeltaXor') =>
          sessions.reduce((v, s) => v + units(s[key]), 0n) / BigInt(sessions.length);
        assert.equal(mean('cashDeltaXor'), units(m.delta.meanCashXor));
        assert.equal(mean('markedDeltaXor'), units(m.delta.meanMarkedXor));
        assert.equal(
          sessions.reduce((v, s) => v + s.fillsDelta, 0),
          m.candidate.fills - m.baseline.fills
        );
        assert.equal(
          sessions.reduce((v, s) => v + s.failuresDelta, 0),
          m.candidate.failed - m.baseline.failed
        );
        if (period === 24 && !invert) assert.deepEqual(m, summary.scenarios.mixed.primary);
      }
    });
  }

  it('checks all 337 schedules, including the two constant endpoints and the midpoint switch', () => {
    assert.equal(current.transitions.length, HOURS + 1);
    assert.equal(prior.transitions.length, HOURS + 1);
    for (const [i, row] of current.transitions.entries()) {
      const old = prior.transitions[i];
      assert.deepEqual([row.firstFast, old.firstFast], [i, i]);
      assert.deepEqual(row.speed, old.speed);
      assert.deepEqual(row.trapped.baseline, old.opening.baseline);
      for (const key of counters) assert.equal(row[key].speed, old[key].speed);
      const { accepted, refused, fills } = row.trapped.candidate;
      assert.deepEqual([accepted, refused], [10, 4]);
      const now = row.fastExits.trapped,
        all = row.afterSwitch.trapped;
      assert.deepEqual([row.missed.trapped, row.deferredAfterSwitch.trapped], [0, 0]);
      assert(Number.isInteger(now) && now >= 0 && now <= accepted);
      assert(Number.isInteger(all) && now <= all && all <= fills);
      if (!i || i === HOURS) assert.equal(all, 0);
    }
    const { baseline, candidate, delta } = current.clocks.find((c) => c.period === HOURS / 2 && !c.invert)!;
    assert.deepEqual(current.transitions[0].trapped, current.summary.scenarios.direct.primary);
    assert.deepEqual(current.transitions[HOURS / 2].trapped, { baseline, candidate, delta });
    assert.deepEqual(current.transitions[HOURS].trapped, current.summary.scenarios.delay.primary);
  });
});
