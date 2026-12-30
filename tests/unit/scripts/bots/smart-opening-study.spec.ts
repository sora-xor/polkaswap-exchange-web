/** Reconcile both archived arms against the same v22 grants without running market simulations. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import type { stressClocks } from '../../../../scripts/bots/smart-continuation-clocks';
import { executionMetrics, type ExecutionRow } from '../../../../scripts/bots/smart-execution-metrics';
import { HOUR, HOURS, PRIOR, units, type Result } from '../../../../scripts/bots/smart-validation-replay';

const arms = ['opening', 'speed'] as const;
type Arm = (typeof arms)[number];
type Metrics = ReturnType<typeof executionMetrics>;
type Scenario = Record<'primary' | 'daily' | 'outer' | 'recent', Metrics> & { alignments: Metrics['delta'][] };
type Summary = {
  criteria: Record<string, boolean>;
  broadImprovement: boolean;
  folds: { test: string; eligible: number; accepted: number; lastExclusive: string }[];
  scenarios: Record<string, Scenario>;
  timing: (Metrics & { minute: number; delay: number })[];
  depth: (Metrics & { depth: number })[];
};
type Transition<A extends string> = Record<A, Metrics> &
  Record<'fastExits' | 'missed' | 'afterSwitch' | 'deferredAfterSwitch', Record<A, number>> & { firstFast: number };

/** Decode only the fixed ledger format and keep every token delta in signed base units. */
function decode(row: string[]): Result {
  assert.equal(row.length, 15);
  for (const i of [9, 10, 11, 13]) assert.match(row[i], /^\d+$/);
  for (const i of [12, 14]) assert.match(row[i], /^(true|false)$/);
  return {
    cash: units(row[6]),
    marked: units(row[7]),
    fees: units(row[8]),
    drawdown: BigInt(row[9]),
    fills: Number(row[10]),
    losses: Number(row[11]),
    unsold: row[12] === 'true',
    failures: Number(row[13]),
    pending: row[14] === 'true',
  };
}

/** Pair the full launch identity before grouping. The raw controls include the header for byte-level comparison. */
function archive<A extends Arm>(arm: A, variant = '') {
  const path = 'docs/reports/smart-' + arm + '/' + variant;
  const lines = readFileSync(path + 'grants.csv', 'utf8')
    .trimEnd()
    .split('\n');
  assert.equal(lines.length, 1 + 3064 * 2);
  const controls = lines.filter((_, i) => i === 0 || i % 2 === 1);
  const rows = controls.slice(1).map((line, i) => {
    const base = line.split(',');
    const candidate = lines[2 * i + 2].split(',');
    const [start, panel, phase, scenario, label, review] = base;
    assert.equal(label, 'control');
    assert.deepEqual(candidate.slice(0, 6), [start, panel, phase, scenario, arm, review]);
    return {
      startMs: Date.parse(start),
      panel,
      phase: Number(phase),
      scenario,
      review,
      baseline: decode(base),
      candidate: decode(candidate),
    };
  });
  const group = (name: string) => rows.filter((r) => r.scenario === name);
  const primary = (name: string) => group(name).filter((r) => r.phase === 0);
  const summary: Summary = JSON.parse(readFileSync(path + 'summary.json', 'utf8'));
  const clocks: ReturnType<typeof stressClocks> = JSON.parse(readFileSync(path + 'clocks.json', 'utf8'));
  const transitions: Transition<A | 'speed'>[] = JSON.parse(readFileSync(path + 'transitions.json', 'utf8'));
  return { arm, controls, rows, group, primary, summary, clocks, transitions };
}

/** Use exact totals for acceptance. Independently take each arm's worst drawdown before comparing it. */
function difference(rows: ExecutionRow[]) {
  assert(rows.length);
  const delta = (value: (r: Result) => bigint) =>
    rows.reduce((sum, r) => sum + value(r.candidate) - value(r.baseline), 0n);
  const worst = (side: 'baseline' | 'candidate') =>
    rows.reduce((peak, r) => (r[side].drawdown > peak ? r[side].drawdown : peak), 0n);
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

describe.each(['', 'loss/'])('Smart opening risk study %s', (variant) => {
  const opening = archive('opening', variant);
  const speed = archive('speed');

  it('preserves every v22 control and purges earlier grants from the four chronological tests', () => {
    assert.deepEqual(opening.controls, speed.controls);
    const folds = opening
      .primary('direct')
      .slice(-4)
      .map(({ startMs }) => {
        const train = opening.group('direct').filter((r) => startMs - r.startMs >= (PRIOR + HOURS + 24) * HOUR);
        return {
          test: new Date(startMs).toISOString(),
          eligible: train.length,
          accepted: train.filter((r) => r.review === 'accepted').length,
          lastExclusive: new Date(train.at(-1)!.startMs + HOURS * HOUR).toISOString(),
        };
      });
    assert.deepEqual(opening.summary.folds, folds);
    assert.deepEqual(speed.summary.folds, folds);
  });

  for (const { arm, rows, group, primary, summary } of [opening, speed]) {
    it('recomputes all eight checks independently for ' + arm, () => {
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
      assert.deepEqual(summary.criteria, criteria);
      assert.equal(summary.broadImprovement, Object.values(criteria).every(Boolean));
    });

    it('reconciles all scenario, start, timing and liquidity comparisons for ' + arm, () => {
      assert.equal(Object.keys(summary.scenarios).length, 10);
      for (const [name, s] of Object.entries(summary.scenarios)) {
        const daily = group(name);
        const grants = primary(name);
        assert.equal(daily.length, 177);
        assert.equal(grants.length, 14);
        assert.deepEqual(s.daily, executionMetrics(daily));
        assert.deepEqual(s.primary, executionMetrics(grants));
        assert.deepEqual(s.outer, executionMetrics(grants.slice(-4)));
        assert.deepEqual(s.recent, executionMetrics(grants.slice(-1)));
        assert.deepEqual(
          s.alignments,
          Array.from({ length: 14 }, (_, i) => executionMetrics(daily.filter((r) => r.phase === i)).delta)
        );
      }
      const depths = Array.from({ length: 91 }, (_, i) => i + 10);
      assert.deepEqual(
        summary.depth,
        depths.map((depth) => ({ depth, ...executionMetrics(group('depth' + depth)) }))
      );
      const quotes = [0, 15, 30, 45];
      assert.deepEqual(
        summary.timing,
        quotes.flatMap((minute) =>
          [...quotes, 60].map((delay) => ({
            minute,
            delay,
            ...executionMetrics(group('quote' + minute + 'lag' + delay)),
          }))
        )
      );
    });
  }

  it('reconstructs clock deltas, including the zero contribution of refused grants', () => {
    const starts = opening.primary('mixed').map((r) => [new Date(r.startMs).toISOString(), r.review]);
    for (const { clocks, summary } of [opening, speed]) {
      assert.deepEqual(
        clocks.map((c) => [c.period, c.invert]),
        [6, 12, 24, 48, 168].flatMap((h) => [
          [h, false],
          [h, true],
        ])
      );
      for (const [i, { period, invert, sessions, ...m }] of clocks.entries()) {
        assert.deepEqual(m.baseline, speed.clocks[i].baseline);
        assert.deepEqual(
          sessions.map((s) => [s.start, s.review]),
          starts
        );
        for (const s of sessions)
          if (s.review !== 'accepted')
            assert.deepEqual(
              [units(s.cashDeltaXor), units(s.markedDeltaXor), s.fillsDelta, s.failuresDelta, s.drawdownDeltaBps],
              [0n, 0n, 0, 0, 0]
            );
        const mean = (key: 'cashDeltaXor' | 'markedDeltaXor') =>
          sessions.reduce((total, s) => total + units(s[key]), 0n) / BigInt(sessions.length);
        assert.equal(mean('cashDeltaXor'), units(m.delta.meanCashXor));
        assert.equal(mean('markedDeltaXor'), units(m.delta.meanMarkedXor));
        assert.equal(
          sessions.reduce((sum, s) => sum + s.fillsDelta, 0),
          m.candidate.fills - m.baseline.fills
        );
        assert.equal(
          sessions.reduce((sum, s) => sum + s.failuresDelta, 0),
          m.candidate.failed - m.baseline.failed
        );
        if (period === 24 && !invert) assert.deepEqual(m, summary.scenarios.mixed.primary);
      }
    }
  });

  it('matches every previous schedule and reproduces immediate, midpoint and delayed sessions', () => {
    const { transitions } = opening;
    assert.equal(transitions.length, HOURS + 1);
    assert.equal(speed.transitions.length, transitions.length);
    for (const [i, row] of transitions.entries()) {
      const old = speed.transitions[i];
      assert.equal(row.firstFast, i);
      assert.equal(old.firstFast, i);
      assert.deepEqual(row.speed, old.speed);
      assert.deepEqual(row.opening.baseline, row.speed.baseline);
      for (const key of ['fastExits', 'missed', 'afterSwitch', 'deferredAfterSwitch'] as const)
        assert.equal(row[key].speed, old[key].speed);
      for (const arm of arms) {
        const { grants, accepted, refused, fills } = row[arm].candidate;
        assert.deepEqual([grants, accepted, refused], [14, 10, 4]);
        const now = row.fastExits[arm],
          all = row.afterSwitch[arm];
        assert(Number.isInteger(now) && now >= 0 && now <= accepted);
        assert(Number.isInteger(all) && all >= now && all <= fills);
        assert.equal(row.missed[arm], 0);
        assert.equal(row.deferredAfterSwitch[arm], 0);
        if (!i || i === HOURS) assert.equal(all, 0);
      }
    }
    for (const arm of arms) {
      const { summary, clocks } = arm === 'opening' ? opening : speed;
      const { baseline, candidate, delta } = clocks.find((c) => c.period === HOURS / 2 && !c.invert)!;
      assert.deepEqual(transitions[0][arm], summary.scenarios.direct.primary);
      assert.deepEqual(transitions[HOURS / 2][arm], { baseline, candidate, delta });
      assert.deepEqual(transitions[HOURS][arm], summary.scenarios.delay.primary);
    }
  });
});
