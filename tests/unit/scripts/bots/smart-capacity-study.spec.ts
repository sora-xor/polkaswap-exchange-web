/** Reconcile the saved capacity comparison without simulating orders or opening any other market panels. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { verifyCapacityControls } from '../../../../scripts/bots/smart-capacity-study';
import {
  executionBootstrap,
  executionMetrics,
  type ExecutionRow,
} from '../../../../scripts/bots/smart-execution-metrics';
import { units, type Result } from '../../../../scripts/bots/smart-validation-replay';

const study = 'docs/reports/smart-capacity/';
const scenarios = ['direct', 'delay', 'half', 'quarter', 'thin', 'delayHalf', 'fees', 'failure', 'delayHeadroom'];

/** Parse the fixed CSV layout with integer XOR amounts and explicit flags. */
function result(row: string[]): Result {
  assert.equal(row.length, 15);
  assert.match(row[12], /^(true|false)$/);
  assert.match(row[14], /^(true|false)$/);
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

/** Every candidate must immediately follow its matched calendar, scenario and launch decision. */
function pairs(csv: string) {
  verifyCapacityControls(csv);
  const lines = csv.trimEnd().split('\n').slice(1);
  assert.equal(lines.length, 2 * 2887);
  const rows: (ExecutionRow & { scenario: string })[] = [];
  for (let i = 0; i < lines.length; i += 2) {
    const control = lines[i].split(',');
    const candidate = lines[i + 1].split(',');
    const [start, panel, phase, scenario, arm, review] = control;
    assert.equal(arm, 'control');
    assert.deepEqual(candidate.slice(0, 6), [start, panel, phase, scenario, 'capacity', review]);
    rows.push({
      startMs: Date.parse(start),
      panel,
      phase: Number(phase),
      scenario,
      review,
      baseline: result(control),
      candidate: result(candidate),
    });
  }
  return rows;
}

describe('historical Smart capacity comparison', () => {
  it('accepts the archived controls and catches a missing depth row or an altered timing result', () => {
    const original = readFileSync('docs/reports/smart-execution/grants.csv', 'utf8');
    expect(() => verifyCapacityControls(original)).not.toThrow();
    const missing = original.replace(/^.*?,depth10,control,.*\n/m, '');
    const changed = original.replace(/(,quote45lag60,control,[^,]+,)[^,]+,/, '$1-99,');
    expect(() => verifyCapacityControls(missing)).toThrow();
    expect(() => verifyCapacityControls(changed)).toThrow(/Control mismatch/);
  });

  it('reproduces the paired metrics and every decision criterion from the saved grants', () => {
    const rows = pairs(readFileSync(study + 'grants.csv', 'utf8'));
    const summary = JSON.parse(readFileSync(study + 'summary.json', 'utf8'));
    const primary = (scenario: string) => rows.filter((r) => r.phase === 0 && r.scenario === scenario);
    expect(Object.keys(summary.scenarios).sort()).toEqual([...scenarios].sort());
    for (const scenario of scenarios) {
      const all = rows.filter((r) => r.scenario === scenario);
      const disjoint = primary(scenario);
      expect(all).toHaveLength(177);
      expect(disjoint).toHaveLength(14);
      expect(summary.scenarios[scenario]).toEqual({
        primary: executionMetrics(disjoint),
        daily: executionMetrics(all),
        outer: executionMetrics(disjoint.slice(-4)),
        recent: executionMetrics(disjoint.slice(-1)),
        bootstrap: executionBootstrap(disjoint),
        alignments: Array.from(
          { length: 14 },
          (_, phase) => executionMetrics(all.filter((r) => r.phase === phase)).delta
        ),
      });
    }
    const depths = Array.from({ length: 91 }, (_, i) => i + 10);
    expect(summary.depth).toEqual(depths.map((depth) => ({ depth, ...executionMetrics(primary('depth' + depth)) })));
    expect(summary.timing).toEqual(
      [0, 15, 30, 45].flatMap((minute) =>
        [0, 15, 30, 45, 60].map((delay) => ({
          minute,
          delay,
          ...executionMetrics(primary('quote' + minute + 'lag' + delay)),
        }))
      )
    );

    // Check strict improvements before rounding to the reported mean. A one-unit difference matters.
    const direct = primary('direct');
    const change = (group: ExecutionRow[], field: 'cash' | 'marked') =>
      group.reduce((sum, r) => sum + r.candidate[field] - r.baseline[field], 0n);
    const improved = (name: string) => change(primary(name), 'cash') > 0n && change(primary(name), 'marked') > 0n;
    const worst = (side: 'baseline' | 'candidate') =>
      rows
        .filter((r) => r.scenario.startsWith('depth'))
        .reduce((max, r) => (r[side].drawdown > max ? r[side].drawdown : max), 0n);
    const noIncrease = (loss: (r: Result) => number) =>
      direct.reduce((sum, r) => sum + loss(r.candidate) - loss(r.baseline), 0) <= 0;
    const criteria = {
      directCash: change(direct, 'cash') >= 0n,
      outerCash: change(direct.slice(-4), 'cash') >= 0n,
      directLoss:
        noIncrease((r) => Number(r.cash < 0n)) &&
        noIncrease((r) => Number(r.marked < 0n)) &&
        noIncrease((r) => r.losses) &&
        noIncrease((r) => Number(r.unsold)),
      lowerWorst: worst('candidate') < worst('baseline'),
      delay: improved('delay'),
      delayHalf: improved('delayHalf'),
      thin: improved('thin'),
    };
    expect(summary.criteria).toEqual(criteria);
    expect(summary.broadImprovement).toBe(Object.values(criteria).every(Boolean));
  });
});
