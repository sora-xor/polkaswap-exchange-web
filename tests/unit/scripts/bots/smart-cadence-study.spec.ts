/** Audit the frozen cadence artifacts. These checks never invoke the trading ledger. */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { withCadenceLedger } from '../../../../scripts/bots/smart-cadence-ledger';
import { cadenceStudy, mixedCadence } from '../../../../scripts/bots/smart-cadence-study';
import { verifyCapacityControls } from '../../../../scripts/bots/smart-capacity-study';
import {
  executionBootstrap,
  executionMetrics,
  type ExecutionRow,
} from '../../../../scripts/bots/smart-execution-metrics';
import { EMBARGO_HOURS } from '../../../../scripts/bots/smart-validation-folds';
import { HOUR, HOURS, PRIOR, units, type Result } from '../../../../scripts/bots/smart-validation-replay';

vi.mock('../../../../scripts/bots/smart-cadence-ledger', () => ({
  cadenceSources: () => ({}),
  withCadenceLedger: vi.fn(),
}));

const study = 'docs/reports/smart-cadence/';
type Pair = ExecutionRow & { scenario: string };

/** Preserve exact amounts when recovering the metrics from the published CSV. */
function result(fields: string[]): Result {
  assert.equal(fields.length, 15);
  assert.match(fields[12], /^(true|false)$/);
  assert.match(fields[14], /^(true|false)$/);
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

/** Include every refusal and require a matching cadence row for every control. */
function pairedGrants() {
  const lines = readFileSync(study + 'grants.csv', 'utf8')
    .trimEnd()
    .split('\n');
  verifyCapacityControls(lines.filter((line) => line.split(',')[3] !== 'mixed').join('\n'));
  assert.equal(lines.length, 1 + 2 * (2887 + 177));
  const rows: Pair[] = [];
  for (let i = 1; i < lines.length; i += 2) {
    const control = lines[i].split(',');
    const candidate = lines[i + 1].split(',');
    const [start, panel, phase, scenario, arm, review] = control;
    assert.equal(arm, 'control');
    assert.deepEqual(candidate.slice(0, 6), [start, panel, phase, scenario, 'cadence', review]);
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

describe('historical Smart cadence study', () => {
  it('uses UTC epoch days across overlapping windows, independently of ordering or trading activity', () => {
    const closes = [22, 23, 24, 47, 48].map((hour) => hour * HOUR);
    const schedule = mixedCadence(closes);
    expect([...schedule.values()].map((s) => s.inclusionMinutes)).toEqual([60, 60, 0, 0, 60]);
    for (const [close, stress] of mixedCadence(closes.slice(1).reverse())) expect(stress).toEqual(schedule.get(close));
    expect(() => mixedCadence([HOUR + 1])).toThrow();
  });

  it('refuses an existing output directory before invoking the ledger', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cadence-existing-'));
    const path = join(dir, 'summary.json');
    try {
      writeFileSync(path, 'original');
      assert.throws(() => cadenceStudy(dir), { code: 'EEXIST' });
      expect(readFileSync(path, 'utf8')).toBe('original');
      expect(withCadenceLedger).not.toHaveBeenCalled();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('assigns identical delays to both arms at each observed mixed close, including paid failures', () => {
    type Receipt = { decisionAt: number; quotedAt: number; timestamp: number };
    const traces: { scenario: string; arm: string; fills: Receipt[]; failed?: Receipt[]; events?: unknown[] }[] =
      JSON.parse(readFileSync(study + 'fills.json', 'utf8'));
    const mixed = traces.filter((r) => r.scenario === 'mixed');
    expect(new Set(mixed.map((r) => r.arm))).toEqual(new Set(['control', 'cadence']));
    for (const t of mixed) {
      expect(Array.isArray(t.events)).toBe(t.arm === 'cadence');
      for (const fill of [...t.fills, ...(t.failed ?? [])]) {
        expect(fill.quotedAt).toBe(fill.decisionAt);
        expect(fill.timestamp - fill.quotedAt).toBe(Math.floor(fill.decisionAt / (24 * HOUR)) % 2 ? 0 : HOUR);
      }
    }
  });

  it('matches every launch, verifies chronological purging and recomputes the paired acceptance criteria', () => {
    const rows = pairedGrants();
    const summary = JSON.parse(readFileSync(study + 'summary.json', 'utf8'));
    const daily = (name: string) => rows.filter((r) => r.scenario === name);
    const primary = (name: string) => daily(name).filter((r) => r.phase === 0);
    const key = ({ panel, phase, startMs, review }: Pair) => [panel, phase, startMs, review];
    const launches = daily('direct');
    expect(launches).toHaveLength(177);
    expect(daily('mixed').map(key)).toEqual(launches.map(key));
    expect(summary.scenarios.mixed.daily).toEqual(executionMetrics(daily('mixed')));
    expect(Object.keys(summary.scenarios)).toHaveLength(10);
    for (const name of Object.keys(summary.scenarios)) {
      const group = primary(name);
      expect(group).toHaveLength(14);
      expect(summary.scenarios[name].primary).toEqual(executionMetrics(group));
      expect(summary.scenarios[name].bootstrap).toEqual(executionBootstrap(group));
    }

    const direct = primary('direct');
    const outer = direct.slice(-4);
    expect(summary.folds).toEqual(
      outer.map(({ startMs }) => {
        const prior = launches.filter((r) => r.startMs + (HOURS + EMBARGO_HOURS + PRIOR) * HOUR <= startMs);
        return {
          test: new Date(startMs).toISOString(),
          eligible: prior.length,
          accepted: prior.filter((r) => r.review === 'accepted').length,
          lastExclusive: new Date(prior.at(-1)!.startMs + HOURS * HOUR).toISOString(),
        };
      })
    );

    // Paired sums retain differences smaller than a base unit per grant after averaging.
    const delta = (group: Pair[], field: 'cash' | 'marked') =>
      group.reduce((total, r) => total + r.candidate[field] - r.baseline[field], 0n);
    const stress = (name: string, strict: boolean) => {
      const group = primary(name);
      const { baseline: a, candidate: b } = executionMetrics(group);
      const cash = delta(group, 'cash');
      const mark = delta(group, 'marked');
      return strict
        ? b.failed < a.failed && b.open <= a.open && b.worstDrawdownBps < a.worstDrawdownBps && cash > 0n && mark > 0n
        : b.failed <= a.failed && cash >= 0n && mark >= 0n;
    };
    const { baseline, candidate } = executionMetrics(direct);
    const depth = rows.filter((r) => r.scenario.startsWith('depth'));
    const worst = (side: 'baseline' | 'candidate') =>
      depth.reduce((max, r) => (r[side].drawdown > max ? r[side].drawdown : max), 0n);
    const criteria = {
      directCash: delta(direct, 'cash') >= 0n,
      outerCash: delta(outer, 'cash') >= 0n,
      directLoss: (['cashLoss', 'markedLoss', 'losingTrips', 'open'] as const).every(
        (k) => candidate[k] <= baseline[k]
      ),
      delay: stress('delay', true),
      delayHalf: stress('delayHalf', true),
      delayHeadroom: stress('delayHeadroom', false),
      mixed: stress('mixed', false),
      depth: worst('candidate') <= worst('baseline'),
    };
    expect(summary.criteria).toEqual(criteria);
    expect(summary.broadImprovement).toBe(Object.values(criteria).every(Boolean));
  });
});
