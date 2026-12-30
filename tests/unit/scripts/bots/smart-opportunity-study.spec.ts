/** Check the archived opportunity study independently of the execution simulator. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { verifyOpportunityControls } from '../../../../scripts/bots/smart-opportunity-ledger';
import { units } from '../../../../scripts/bots/smart-validation-replay';

const study = 'docs/reports/smart-opportunity/';

/** Totals preserve exact paired mean comparisons even below the displayed precision. */
function totals(rows: string[][]) {
  const value = { cash: 0n, marked: 0n, worst: 0n, cashLoss: 0, markedLoss: 0, losses: 0, open: 0, failed: 0 };
  for (const row of rows) {
    const cash = units(row[6]);
    const marked = units(row[7]);
    const drawdown = BigInt(row[9]);
    value.cash += cash;
    value.marked += marked;
    if (drawdown > value.worst) value.worst = drawdown;
    value.cashLoss += Number(cash < 0n);
    value.markedLoss += Number(marked < 0n);
    value.losses += Number(row[11]);
    value.open += Number(row[12] === 'true');
    value.failed += Number(row[13]);
  }
  return value;
}

describe('historical Smart opportunity study', () => {
  it('matches every cadence control and rejects a missing or altered mixed control', () => {
    const csv = readFileSync(study + 'grants.csv', 'utf8');
    const controls = (text: string) => text.split('\n').filter((line) => line.split(',')[4] === 'control');
    const original = controls(readFileSync('docs/reports/smart-cadence/grants.csv', 'utf8'));
    expect(original).toHaveLength(3064);
    expect(controls(csv)).toEqual(original);
    expect(() => verifyOpportunityControls(csv)).not.toThrow();
    const mixed = original.filter((line) => line.includes(',mixed,control,'));
    expect(mixed).toHaveLength(177);
    const changed = mixed[0].split(',');
    changed[6] = '-99';
    expect(() => verifyOpportunityControls(csv.replace(mixed[0] + '\n', ''))).toThrow();
    expect(() => verifyOpportunityControls(csv.replace(mixed[0], changed.join(',')))).toThrow();
  });

  it('preserves every direct receipt, including fee debits and the residual lot', () => {
    type Trace = {
      arm: string;
      scenario: string;
      panel: string;
      startMs: number;
      fills: unknown[];
      failed?: unknown[];
      heldDai: string;
    };
    const traces: Trace[] = JSON.parse(readFileSync(study + 'fills.json', 'utf8'));
    const direct = (arm: string) =>
      traces
        .filter((r) => r.arm === arm && r.scenario === 'direct')
        .map(({ panel, startMs, fills, failed, heldDai }) => ({ panel, startMs, fills, failed, heldDai }));
    const control = direct('control');
    expect(control.length).toBeGreaterThan(0);
    expect(direct('opportunity')).toEqual(control);
  });

  it('pairs the full calendar including refusals and independently computes all eight criteria', () => {
    const lines = readFileSync(study + 'grants.csv', 'utf8')
      .trimEnd()
      .split('\n')
      .slice(1);
    assert.equal(lines.length, 2 * 3064);
    const pairs: { control: string[]; candidate: string[]; scenario: string; phase: string }[] = [];
    for (let i = 0; i < lines.length; i += 2) {
      const control = lines[i].split(',');
      const candidate = lines[i + 1].split(',');
      const [start, panel, phase, scenario, arm, review] = control;
      assert.equal(arm, 'control');
      assert.equal(candidate.length, 15);
      assert.match(candidate[12], /^(true|false)$/);
      assert.deepEqual(candidate.slice(0, 6), [start, panel, phase, scenario, 'opportunity', review]);
      if (scenario === 'direct' || review !== 'accepted') assert.deepEqual(candidate.slice(6), control.slice(6));
      pairs.push({ control, candidate, scenario, phase });
    }
    expect(pairs.filter((r) => r.scenario === 'direct')).toHaveLength(177);
    const compare = (group: typeof pairs) => ({
      before: totals(group.map((r) => r.control)),
      after: totals(group.map((r) => r.candidate)),
    });
    const primary = (name: string) => pairs.filter((r) => r.phase === '0' && r.scenario === name);
    const direct = primary('direct');
    expect(direct).toHaveLength(14);
    const { before, after } = compare(direct);
    const outer = compare(direct.slice(-4));
    const depth = compare(pairs.filter((r) => r.scenario.startsWith('depth')));
    const stress = (name: string, strict: boolean) => {
      const { before: a, after: b } = compare(primary(name));
      return strict
        ? b.cash > a.cash && b.marked > a.marked && b.failed < a.failed && b.open <= a.open && b.worst < a.worst
        : b.cash >= a.cash && b.marked >= a.marked && b.failed <= a.failed;
    };
    const criteria = {
      directCash: after.cash >= before.cash,
      outerCash: outer.after.cash >= outer.before.cash,
      directLoss: (['cashLoss', 'markedLoss', 'losses', 'open'] as const).every((key) => after[key] <= before[key]),
      delay: stress('delay', true),
      delayHalf: stress('delayHalf', true),
      delayHeadroom: stress('delayHeadroom', false),
      mixed: stress('mixed', false),
      depth: depth.after.worst <= depth.before.worst,
    };
    const summary = JSON.parse(readFileSync(study + 'summary.json', 'utf8'));
    expect(summary.criteria).toEqual(criteria);
    expect(summary.broadImprovement).toBe(Object.values(criteria).every(Boolean));
  });
});
