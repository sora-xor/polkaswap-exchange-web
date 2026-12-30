/** Independent checks of the archived continuation results. No replay or market inputs. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { verifyContinuationControls } from '../../../../scripts/bots/smart-continuation-ledger';
import { units } from '../../../../scripts/bots/smart-validation-replay';

const study = 'docs/reports/smart-continuation/';

/** Keep fees, receipts and flags in their original representation for whole-row parity. */
function calendar(csv: string, arm: 'continuation' | 'opportunity') {
  const lines = csv.trimEnd().split('\n').slice(1);
  assert.equal(lines.length, 2 * 3064);
  return Array.from({ length: 3064 }, (_, i) => {
    const control = lines[2 * i].split(',');
    const candidate = lines[2 * i + 1].split(',');
    const [start, panel, phase, scenario, role, review] = control;
    assert.equal(role, 'control');
    assert.equal(candidate.length, 15);
    assert.match(candidate[12], /^(true|false)$/);
    assert.deepEqual(candidate.slice(0, 6), [start, panel, phase, scenario, arm, review]);
    if (scenario === 'direct' || review !== 'accepted') assert.deepEqual(candidate.slice(6), control.slice(6));
    return { control, candidate, scenario, primary: phase === '0', start, panel, review };
  });
}

type Grant = ReturnType<typeof calendar>[number];

/** Compare paired sums before rounding the mean, including refusals at zero. */
function difference(rows: Grant[]) {
  const sum = (value: (row: string[]) => bigint) =>
    rows.reduce((total, r) => total + value(r.candidate) - value(r.control), 0n);
  const worst = (arm: 'control' | 'candidate') =>
    rows.reduce((max, r) => (BigInt(r[arm][9]) > max ? BigInt(r[arm][9]) : max), 0n);
  return {
    cash: sum((r) => units(r[6])),
    marked: sum((r) => units(r[7])),
    cashLoss: sum((r) => BigInt(units(r[6]) < 0n)),
    markedLoss: sum((r) => BigInt(units(r[7]) < 0n)),
    losingTrips: sum((r) => BigInt(r[11])),
    open: sum((r) => BigInt(r[12] === 'true')),
    failed: sum((r) => BigInt(r[13])),
    worst: worst('candidate') - worst('control'),
  };
}

describe('historical Smart continuation study', () => {
  it('keeps all controls, refuses altered rows and preserves direct fill and fee records', () => {
    const csv = readFileSync(study + 'grants.csv', 'utf8');
    verifyContinuationControls(csv);
    const rows = calendar(csv, 'continuation');
    const direct = rows.filter((r) => r.scenario === 'direct');
    expect(direct).toHaveLength(177);
    const first = rows.find((r) => r.scenario === 'mixed')!.control.join(',');
    expect(() => verifyContinuationControls(csv.replace(first + '\n', ''))).toThrow();
    expect(() => verifyContinuationControls(csv.replace(first, first + ',extra'))).toThrow();

    type Trace = {
      panel: string;
      startMs: number;
      scenario: string;
      arm: string;
      fills: unknown[];
      failed?: unknown[];
      heldDai: string;
    };
    const traces: Trace[] = JSON.parse(readFileSync(study + 'fills.json', 'utf8'));
    const receipts = (arm: string) =>
      traces
        .filter((r) => r.arm === arm && r.scenario === 'direct')
        .map(({ panel, startMs, fills, failed, heldDai }) => ({ panel, startMs, fills, failed, heldDai }));
    const control = receipts('control');
    expect(control.map((r) => [r.panel, r.startMs])).toEqual(
      direct.filter((r) => r.primary && r.review === 'accepted').map((r) => [r.panel, Date.parse(r.start)])
    );
    expect(receipts('continuation')).toEqual(control);
  });

  it('recomputes all eight criteria and pairs delay and mixed changes with the previous candidate', () => {
    const rows = calendar(readFileSync(study + 'grants.csv', 'utf8'), 'continuation');
    const prior = calendar(readFileSync('docs/reports/smart-opportunity/grants.csv', 'utf8'), 'opportunity');
    const summary = JSON.parse(readFileSync(study + 'summary.json', 'utf8'));
    const primary = (name: string) => rows.filter((r) => r.primary && r.scenario === name);
    const direct = primary('direct');
    expect(direct).toHaveLength(14);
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
      directLoss: d.cashLoss <= 0n && d.markedLoss <= 0n && d.losingTrips <= 0n && d.open <= 0n,
      delay: stress('delay', true),
      delayHalf: stress('delayHalf', true),
      delayHeadroom: stress('delayHeadroom', false),
      mixed: stress('mixed', false),
      depth: difference(rows.filter((r) => r.scenario.startsWith('depth'))).worst <= 0n,
    };
    expect(summary.criteria).toEqual(criteria);
    expect(summary.broadImprovement).toBe(Object.values(criteria).every(Boolean));

    // The change between candidates plus the prior advantage must reconcile to the new v22 comparison.
    for (const name of ['delay', 'mixed']) {
      const previous = prior.filter((r) => r.scenario === name);
      const current = rows.filter((r) => r.scenario === name);
      expect(previous).toHaveLength(177);
      expect(current.map((r) => r.control)).toEqual(previous.map((r) => r.control));
      const sideBySide = current.map((r, i) => ({ ...r, control: previous[i].candidate }));
      for (const period of ['primary', 'daily']) {
        const include = (r: Grant) => period === 'daily' || r.primary;
        const selected = sideBySide.filter(include);
        const n = BigInt(selected.length);
        const change = difference(selected);
        const old = difference(previous.filter(include));
        const report = summary.scenarios[name][period];
        expect((old.cash + change.cash) / n).toBe(units(report.delta.meanCashXor));
        expect((old.marked + change.marked) / n).toBe(units(report.delta.meanMarkedXor));
        expect(old.failed + change.failed).toBe(BigInt(report.candidate.failed - report.baseline.failed));
      }
    }
  });
});
