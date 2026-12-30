// @vitest-environment node
/** Synthetic paired controls only. Run the same TypeScript loader as the development ledger. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { describe, it } from 'vitest';
import type { regimeValidation } from '../../../../scripts/bots/smart-regime-validation';

const family = [
  'timing',
  'nativeNow',
  'nativeBoth',
  'anchorNow',
  'anchorBoth',
  'costNone',
  'costNow',
  'costBoth',
  'ruleNone',
  'ruleNow',
  'patience',
  'resilience',
  'arrival',
  'tempo',
  'latency',
  'margin',
  'confirm',
  'wait',
  'retry',
  'expiry',
  'regime',
] as const;
const trials = [
  'cadence',
  'opportunity',
  'continuation',
  'speed',
  'opening',
  'opening/loss',
  'trapped',
  'recovery',
  'anchor',
  ...family,
] as const;
type Arm = (typeof trials)[number];
const scenarios = [
  'direct',
  'delay',
  'half',
  'quarter',
  'fees',
  'thin',
  'delayHalf',
  'failure',
  'delayHeadroom',
  'mixed',
];
const columns =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';

/** The last start is exactly one 502-hour lookback and a 24-hour embargo beyond the prior end. */
function ledgers(cash: (arm: Arm, scenario: string, index: number) => string, refusal?: number) {
  const rows = (arm: Arm) => {
    const lines = [columns];
    for (let i = 0; i < 14; i++) {
      const utc = new Date((336 * i + (i === 13 ? 526 : 0)) * 3600000).toISOString();
      const review = i === refusal ? 'impact-limit' : 'accepted';
      for (const clock of scenarios) {
        const key = [utc, i === 13 ? 'late' : 'early', 0, clock].join();
        const amount = i === refusal ? '0' : cash(arm, clock, i);
        lines.push([key, 'control', review, '0,0,0,0,0,0,false,0,false'].join());
        lines.push(
          [key, arm === 'opening/loss' ? 'opening' : arm, review, amount, amount, '0,0,0,0,false,0,false'].join()
        );
      }
    }
    return lines.join('\n') + '\n';
  };
  return { csv: rows('regime'), supplied: Object.fromEntries(trials.slice(0, -1).map((t) => [t, rows(t)])) };
}

/** Never fall back to historical comparator files if a synthetic input is incomplete. */
function run(data: ReturnType<typeof ledgers>): ReturnType<typeof regimeValidation> {
  return JSON.parse(
    execFileSync(process.execPath, ['--import', 'tsx', 'scripts/bots/smart-regime-validation.ts'], {
      input: JSON.stringify(data),
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 12_000,
    })
  );
}

describe('regime chronological validation', () => {
  it('keeps Expiry on a tie until evidence favoring Regime clears the embargo', () => {
    const data = ledgers((arm, clock, i) => {
      if (arm === 'expiry') return '1';
      if (arm === 'regime') return i < 5 ? '1' : '2';
      if (arm === 'nativeNow') return clock === 'delayHalf' ? '-1' : '10';
      return '0';
    }, 1);
    for (const [phase, clock] of [
      [1, 'direct'],
      [0, 'depth50'],
      [0, 'quote30lag60'],
    ]) {
      const key = ['1970-01-01T00:00:00.000Z', 'early', phase, clock].join();
      data.csv +=
        key +
        ',control,accepted,0,0,0,0,0,0,false,0,false\n' +
        key +
        ',regime,accepted,-500,-500,0,0,0,0,false,0,false\n';
    }
    const report = run(data);
    assert.deepEqual(report.trials, trials);
    assert.equal(report.starts, 14);
    assert.equal(report.columns, 1200);
    const { folds, allEligible, lastFour, separationHours } = report.chronology;
    assert.equal(separationHours, 862);
    assert.equal(folds.length, 11);
    assert.deepEqual(
      folds.map((r) => r.selected),
      [...Array(5).fill('expiry'), ...Array(6).fill('regime')]
    );
    assert.deepEqual([folds[1].accepted, folds[1].train], [1, 2]);
    assert.equal(folds.at(-1)?.gapHours, 24);
    for (const row of allEligible) {
      assert.equal(row.patience.meanCashXor, '0');
      assert.equal(row.resilience.meanCashXor, '0');
      assert.equal(row.arrival.meanCashXor, '0');
      assert.equal(row.tempo.meanCashXor, '0');
      assert.equal(row.latency.meanCashXor, '0');
      assert.equal(row.margin.meanCashXor, '0');
      assert.equal(row.confirm.meanCashXor, '0');
      assert.equal(row.wait.meanCashXor, '0');
      assert.equal(row.retry.meanCashXor, '0');
      assert.equal(row.expiry.meanCashXor, '1');
      assert.equal(row.selected.meanCashXor, '1.545454545454545454');
      assert.equal(row.regime.meanCashXor, '1.818181818181818181');
      assert.equal(row.nativeNow.meanCashXor, row.scenario === 'delayHalf' ? '-1' : '10');
    }
    assert(lastFour.every((r) => r.regime.meanCashXor === '2'));
  });
  it('keeps duplicates in the menu and applies the same sign to all 1200 columns per block', () => {
    const report = run(
      ledgers((arm, clock) => {
        if ((arm === 'arrival' || arm === 'ruleNone') && clock === 'delay') return '1';
        if (arm === 'regime' && clock === 'delayHalf') return '0.000000000000000001';
        if (arm === 'nativeNow' && clock === 'direct') return '-1';
        return '0';
      })
    );
    assert(report.matchingProfiles.some((g) => g.join() === 'ruleNone,arrival'));
    assert.deepEqual(
      report.sensitivity.map((r) => r.length),
      [1, 2, 3, 4, 'panel']
    );
    for (const block of report.sensitivity) {
      assert.equal(block.assignments, 2 ** block.blockSizes.length);
      for (const name of family) {
        assert.equal(block[name].length, 40);
        assert(block[name].every((c) => c.raw <= c.familyMax && c.familyMax <= 1));
      }
      for (const [name, scenario] of [
        ['arrival', 'delay'],
        ['regime', 'delayHalf'],
      ] as const) {
        const cash = block[name].find((c) => c.scenario === scenario && c.metric === 'cash')!;
        assert.equal(cash.raw, 1 / block.assignments);
        assert.equal(cash.familyMax, 2 / block.assignments);
      }
    }
  });
  it('rejects omissions, mismatched pairs, duplicate dates and a changed control in any new comparator', () => {
    const data = ledgers(() => '0');
    const missing = { ...data.supplied };
    delete missing.expiry;
    assert.throws(() => run({ ...data, supplied: missing }), /all 29 previous comparators/);
    assert.throws(() => run({ ...data, csv: data.csv.replace(',regime,', ',expiry,') }), /AssertionError/);
    const lines = data.csv.trimEnd().split('\n');
    lines.splice(3, 0, lines[1], lines[2]);
    assert.throws(() => run({ ...data, csv: lines.join('\n') }), /duplicate paired start/);
    for (const arm of [
      'nativeNow',
      'patience',
      'resilience',
      'arrival',
      'tempo',
      'latency',
      'margin',
      'confirm',
      'wait',
      'retry',
      'expiry',
      'regime',
    ]) {
      const current = arm === 'regime' ? data.csv : data.supplied[arm];
      const changed = current.replace(',control,accepted,0', ',control,accepted,1');
      const input =
        arm === 'regime' ? { ...data, csv: changed } : { ...data, supplied: { ...data.supplied, [arm]: changed } };
      assert.throws(() => run(input), new RegExp('Different v22 controls for ' + arm));
    }
  });
});
