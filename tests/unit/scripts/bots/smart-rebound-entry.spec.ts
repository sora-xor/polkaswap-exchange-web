// @vitest-environment node
/** Check the retrospective entry diagnostic independently of strategy replay. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, it, vi } from 'vitest';
import {
  addedReceipt,
  entryCoverage,
  entryGate,
  entryResults,
  type reboundEntry,
} from '../../../../scripts/bots/smart-rebound-entry';
import { HOUR, units } from '../../../../scripts/bots/smart-validation-replay';

vi.mock('../../../../scripts/bots/smart-intrahour', () => ({}));
vi.mock('../../../../scripts/bots/super-smart-compare', () => ({}));
vi.mock('../../../../scripts/bots/super-smart-forward', () => ({}));

type Signal = NonNullable<Parameters<typeof entryGate>[2]>;
type Row = Parameters<typeof entryCoverage>[0][number];
const depth: Signal['full'] = {
  paths: 8,
  hours: 168,
  sold: 6,
  failed: 3,
  recovered: 2,
  attempts: 4,
  exposed: 9,
  stressSold: 5,
  days: 2,
  cash: String(units('0.1')),
  stressCash: String(units('-0.4')),
  afterMiss: '1',
  supported: true,
};
const estimate: Signal = { mode: 'rebound', examples: 8, fillBps: 7000, full: depth, half: depth, add: true };
const quote = { at: 2 * HOUR, minimum: String(units('10')), fee: String(units('0.1')), input: String(units('1')) };

/** Keep a second profitable purchase after a miss separate from the failed bid itself. */
function fixture(): Parameters<typeof addedReceipt>[1] {
  const base = { price: '1', pnlPercent: '0', impactPercent: '0.1', fee: '0.1', swapFeeXor: '0.01' };
  return {
    fills: [
      { ...base, side: 'buy', input: '1', output: '10', quotedAt: 2 * HOUR, timestamp: 3 * HOUR },
      { ...base, side: 'sell', input: '4', output: '0.6', quotedAt: 6 * HOUR, timestamp: 7 * HOUR, partial: true },
      {
        ...base,
        side: 'sell',
        input: '6',
        output: '0.9',
        quotedAt: 8 * HOUR,
        timestamp: 9 * HOUR,
        roundTripNetXor: '0.1',
      },
      { ...base, side: 'buy', input: '2', output: '20', quotedAt: 10 * HOUR, timestamp: 11 * HOUR },
    ],
    failed: [
      { side: 'sell', fee: '0.1', reason: 'slippage', decisionAt: 4 * HOUR, quotedAt: 4 * HOUR, timestamp: 5 * HOUR },
    ],
  };
}
describe('synthetic Rebound entry audit', () => {
  it('distinguishes price, access and stress gates, including the unselected depth', () => {
    assert.equal(entryGate('reversal', false), 'state');
    assert.equal(entryGate('pause', true), 'falling');
    assert.equal(entryGate('quiet', false, estimate), 'signal');
    const gate = (over: Partial<Signal>) => entryGate('pause', false, { ...estimate, add: false, ...over });
    assert.equal(gate({ examples: 0 }), 'examples');
    assert.equal(gate({ fillBps: 5000 }), 'access');
    assert.equal(gate({ full: { ...depth, cash: '-1' } }), 'cash');
    assert.equal(gate({ half: { ...depth, stressSold: 4 } }), 'forced');
    assert.equal(gate({ half: { ...depth, days: 1 } }), 'days');
    assert.throws(() => entryGate('quiet', false), /Missing eligible forecast/);
  });

  it('counts paid sale misses only through the first full close, including partial proceeds and actual lag', () => {
    const trace = fixture();
    const label = addedReceipt(quote, trace);
    assert.partialDeepStrictEqual(label, {
      outcome: 'won',
      actualXor: '0.1',
      closeAt: 9 * HOUR,
      failedSales: 1,
      failedAt: [5 * HOUR],
    });
    trace.fills[0].timestamp = quote.at + HOUR / 4;
    assert.equal(addedReceipt(quote, trace).actualXor, label.actualXor);
    trace.fills.splice(2);
    assert.partialDeepStrictEqual(addedReceipt(quote, trace), { outcome: 'open', actualXor: '-0.7', closeAt: null });
    trace.fills[0].output = '9.99';
    assert.throws(() => addedReceipt(quote, trace));
  });

  it('does not credit a later profitable round to the stale first bid', () => {
    const trace = fixture();
    trace.fills[0].timestamp = 4 * HOUR;
    trace.fills[0].quotedAt = 3 * HOUR + HOUR / 2;
    trace.failed.unshift({
      side: 'buy',
      fee: '0.1',
      reason: 'slippage',
      decisionAt: quote.at,
      quotedAt: quote.at,
      timestamp: 3 * HOUR,
    });
    const stale = addedReceipt(quote, trace);
    assert.partialDeepStrictEqual(stale, {
      outcome: 'stale',
      actualXor: '-0.1',
      failedSales: 0,
      closeAt: null,
      staleThenWon: true,
    });
    assert.equal(entryResults([{ ...stale, start: HOUR, at: quote.at }]).profitableRecoveries, 0);
  });

  it('retains skipped quotes, separates the first signal and counts a repeated exit hour just once', () => {
    const win: Row = {
      ...addedReceipt(quote, fixture()),
      estimate: depth,
      gate: 'signal',
      state: 'quiet',
      evaluated: true,
      signal: true,
      fillBps: 6500,
      scenario: 'delay',
      phase: 1,
      panel: 'older',
      start: 0,
      at: 2 * HOUR,
    };
    const rows: Row[] = [
      { ...win, at: 4 * HOUR },
      { ...win, at: 3 * HOUR, closeAt: null, outcome: 'stale', actualXor: '-0.1', failedSales: 0 },
      { ...win, gate: 'falling', signal: false, evaluated: false },
      { ...win, start: HOUR },
    ];
    const coverage = entryCoverage(rows);
    assert.partialDeepStrictEqual(coverage.all.observed, {
      quotes: 4,
      starts: 2,
      won: 3,
      wonHours: 1,
      profitableRecoveries: 3,
      recoveryReceiptHours: 1,
    });
    assert.partialDeepStrictEqual(coverage.firstSignal.observed, { quotes: 2, stale: 1, won: 1 });
    assert.equal(coverage.laterSignals.observed.won, 1);
    assert.equal(coverage.byGate.falling.won, 1);
    assert.equal(coverage.staleThenLaterWin, 1);
    assert.equal(coverage.earlierWins, 1);
    assert.equal(coverage.firstSignal.naturalRate, 2 / 3);
    assert.equal(coverage.firstSignal.forcedRate, 5 / 8);
    assert.equal(coverage.all.meanForcedCashXor, '-0.4');
    assert.equal(entryCoverage([]).firstSignal.naturalRate, null);
    assert.throws(() => entryCoverage([win, win]));
  });
});

it('reproduces the saved diagnostic by repricing visible quotes only and reconciling the pinned original forks', () => {
  const root = 'docs/reports/smart-rebound';
  const output = execFileSync(process.execPath, ['--import', 'tsx', 'scripts/bots/smart-rebound-entry.ts', root], {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 ** 2,
  });
  assert.equal(output, readFileSync(root + '/entry.json', 'utf8'), 'Rebound entry report changed');
  const report: ReturnType<typeof reboundEntry> = JSON.parse(output);
  assert.equal(report.summary.length, 4);
  assert.equal(report.rows.filter((r) => r.gate !== 'signed').length, 2566);
  for (const s of report.summary) {
    assert.equal(s.approvals, s.daily ? 117 : 10);
    assert.equal(s.idle, s.noProposal + s.all.observed.starts);
    assert.equal(s.approvals, s.signed.observed.quotes + s.idle);
    assert.equal(s.signals.observed.starts, s.firstSignal.observed.quotes);
    assert.equal(s.signals.observed.quotes, s.firstSignal.observed.quotes + s.laterSignals.observed.quotes);
    assert.equal(
      s.all.observed.quotes,
      Object.values(s.byGate).reduce((n, r) => n + r.quotes, 0)
    );
  }
  assert.deepEqual(
    report.checked.map((c) => c.arm),
    ['reboundEntry', 'reboundRetry', 'rebound']
  );
  for (const arm of report.checked) {
    assert.equal(arm.traces, 441);
    assert.equal(arm.added, arm.additions.length);
    if (arm.arm === 'reboundRetry') assert.equal(arm.added, 0);
    for (const r of arm.additions) {
      assert(r.forecast.add && r.forecast.full.supported && r.forecast.half.supported);
      assert.equal(r.timing === 'extra', r.screenAt === null);
    }
  }
}, 180000);
