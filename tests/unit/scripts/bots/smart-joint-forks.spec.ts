// @vitest-environment node
/** Synthetic settlements and saved-report reconciliation only. No market replay. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it, vi } from 'vitest';
import { forkSource, forkSummary, settleFork, type jointForks } from '../../../../scripts/bots/smart-joint-forks';
import type { auditJoint } from '../../../../scripts/bots/smart-joint-forecast';
import { HOUR, units } from '../../../../scripts/bots/smart-validation-replay';

vi.mock('../../../../scripts/bots/smart-execution', () => ({}));
vi.mock('../../../../scripts/bots/smart-joint-ledger', () => ({}));
vi.mock('../../../../scripts/bots/super-smart-compare', () => ({}));
vi.mock('../../../../scripts/bots/super-smart-forward', () => ({}));

type Forecast = Parameters<typeof settleFork>[1];
type Report = ReturnType<typeof jointForks>;
const quote = {
  action: 'opening',
  admitted: false,
  at: 2 * HOUR,
  input: String(units('1')),
  minimum: String(units('10')),
  fee: String(units('0.1')),
};
const prefix = [{ ...quote, at: HOUR }, quote];
const forecast: Forecast = {
  at: quote.at,
  start: HOUR,
  phase: 0,
  idle: true,
  signed: false,
  filled: true,
  won: false,
  signal: false,
  barrier: 'sale',
  possible: false,
  actualXor: '-1.1',
  expectedXor: '-0.5',
  paths: 10,
  conditional: 5000,
  windowConditional: 6000,
  jointFill: 5000,
  separateFill: 6000,
  joint: 2500,
  separate: 3600,
  product: 3000,
  paired: 3400,
};
const stale = { ...forecast, filled: false, actualXor: '-0.1' };

/** A failed sale, partial liquidation, whole settlement and an unrelated later buy. */
function branch(): ReturnType<Parameters<typeof settleFork>[2]> {
  const common = { fee: '0.1', swapFeeXor: '0.01', price: '0.1', impactPercent: '0.2', pnlPercent: '0' };
  const buy = { ...common, side: 'buy' as const, input: '1', output: '10', quotedAt: quote.at, timestamp: 3 * HOUR };
  return {
    decisions: [prefix[0], { ...quote, admitted: true }],
    events: [{ ...quote, action: 'submit', side: 'buy', lagMs: 0 }],
    replay: {
      fills: [
        buy,
        { ...common, side: 'sell', input: '4', output: '0.5', quotedAt: 6 * HOUR, timestamp: 7 * HOUR, partial: true },
        {
          ...common,
          side: 'sell',
          input: '6',
          output: '1',
          quotedAt: 8 * HOUR,
          timestamp: 9 * HOUR,
          roundTripNetXor: '0.1',
        },
        { ...buy, quotedAt: 10 * HOUR, timestamp: 11 * HOUR },
      ],
      failedFills: [
        { side: 'sell', reason: 'slippage', fee: '0.1', decisionAt: 4 * HOUR, quotedAt: 4 * HOUR, timestamp: 5 * HOUR },
      ],
      trades: 4,
      returnPercent: '0',
      drawdownPercent: '0',
      maxImpactPercent: '0.1',
      equity: [],
    },
  };
}

describe('synthetic Joint forks', () => {
  it('injects one admission-only override and refuses an ambiguous or missing anchor', () => {
    const anchor = 'watch = opening.admitted ? undefined : choice.watch;';
    const source = forkSource(anchor);
    assert(source.includes('scenario?.forceAt === decision.at') && source.endsWith(anchor));
    assert(source.includes('opening = { ...decision, admitted: true }'));
    assert.throws(() => forkSource(''), /Unexpected/);
    assert.throws(() => forkSource(anchor + anchor), /Unexpected/);
  });
  it('charges stale bids once without looking for a substitute and validates the exact signed prefix', () => {
    const result = settleFork(prefix, stale, () => assert.fail('stale fork ran'));
    assert.equal(result.actualXor, '-0.1');
    assert.equal(result.feesXor, '0.1');
    assert.equal(result.outcome, 'stale');
    assert.throws(() => settleFork(prefix, { ...stale, actualXor: '0' }, branch), /stale fee/);
    const b = branch();
    b.decisions[0] = { ...b.decisions[0], admitted: true };
    assert.throws(() => settleFork(prefix, forecast, () => b), /prefix/);
    const repriced = branch();
    repriced.events[0].minimum = '1';
    assert.throws(() => settleFork(prefix, forecast, () => repriced));
  });
  it('includes paid failures and partial receipts while excluding subsequent lots', () => {
    const result = settleFork(prefix, forecast, branch);
    assert.partialDeepStrictEqual(result, {
      outcome: 'won',
      actualXor: '0.1',
      feesXor: '0.43',
      failedSales: 1,
      failedSaleFeesXor: '0.1',
      closeAt: 9 * HOUR,
    });
    const open = branch();
    open.replay.fills.splice(2);
    open.replay.pendingSwap = true;
    assert.partialDeepStrictEqual(
      settleFork(prefix, forecast, () => open),
      { outcome: 'open', actualXor: '-0.8', feesXor: '0.32', closeAt: null, pending: true }
    );
    open.replay.fills[1].timestamp = forecast.start + 336 * HOUR;
    assert.throws(() => settleFork(prefix, forecast, () => open), /expiry/);
  });
  it('grades true labels including stale losses and separates repeated hours, signal wins and barriers', () => {
    const won = settleFork(prefix, forecast, branch);
    const missed = settleFork(prefix, stale, branch);
    const predictions: Forecast[] = [
      forecast,
      { ...forecast, start: 0, signal: true, barrier: 'qualified' },
      { ...forecast, at: 3 * HOUR, won: true, actualXor: '1' },
      { ...stale, at: 4 * HOUR },
    ];
    const rows: Report['rows'] = predictions.map((p, i) => ({
      start: p.start,
      at: p.at,
      phase: p.phase,
      panel: 'older',
      scenario: 'delay',
      signal: p.signal,
      barrier: p.barrier,
      proxyXor: p.actualXor,
      proxyWin: p.won,
      ...(i === 3 ? missed : i === 2 ? { ...won, outcome: 'lost', actualXor: '-0.1' } : won),
    }));
    const result = forkSummary(rows, predictions);
    assert.partialDeepStrictEqual(result, {
      quotes: 4,
      filled: 3,
      won: 2,
      wonStarts: 2,
      wonHours: 1,
      lost: 1,
      stale: 1,
      signalWins: 1,
      signals: 1,
      falsePositive: 1,
      falseNegative: 2,
      rejectedWins: { sale: 1 },
    });
    assert.equal(result.perQuote!.success.joint.brier, 0.3125);
    assert.equal(result.perHour!.success.joint.brier, (0.5625 + 2 * 0.0625) / 3);
    assert.throws(() => forkSummary(rows.slice(1), predictions), /Unsettled/);
    assert.throws(() => forkSummary([...rows, rows[0]], predictions), /Missing/);
  });
});

it('reconciles every archived idle Screen offer and reconstructs all four reported grades without replay', () => {
  const read = (name: string) => JSON.parse(readFileSync('docs/reports/smart-' + name + '.json', 'utf8'));
  const report: Report = read('joint/forks');
  const original: ReturnType<typeof auditJoint>['original'] = read('joint/forecast').original;
  const screen: {
    scenario: string;
    startMs: number;
    phase: number;
    panel: string;
    events: unknown[];
    decisions: (typeof quote)[];
  }[] = read('unwind/screen/fills');
  assert.equal(report.controls, 234);
  assert.equal(report.summary.length, 4);
  const offers = new Map(
    screen
      .filter((t) => !t.events.length && ['delay', 'delayHalf'].includes(t.scenario))
      .flatMap((t) =>
        t.decisions
          .filter((d) => d.action === 'opening')
          .map((d) => [[t.scenario, t.startMs, d.at].join(), { d, t }] as const)
      )
  );
  for (const r of report.rows) {
    const key = [r.scenario, r.start, r.at].join();
    const prior = offers.get(key);
    assert(prior && !prior.d.admitted && offers.delete(key));
    assert.deepEqual(
      [r.input, r.fee, r.minimum, r.phase, r.panel],
      [prior.d.input, prior.d.fee, prior.d.minimum, prior.t.phase, prior.t.panel]
    );
    assert.equal(r.closeAt === null, r.outcome === 'open' || r.outcome === 'stale');
    if (r.closeAt !== null) {
      assert(r.closeAt > r.at + HOUR && r.closeAt < r.start + 336 * HOUR);
      const cash = units(r.actualXor);
      assert.equal(r.outcome, cash > 0n ? 'won' : cash < 0n ? 'lost' : 'flat');
    }
    if (r.outcome === 'stale') assert.equal(units(r.actualXor), -BigInt(r.fee));
    assert.equal(r.failedSales > 0, units(r.failedSaleFeesXor) > 0n);
    assert(units(r.feesXor) >= BigInt(r.fee) + units(r.failedSaleFeesXor));
  }
  assert.equal(offers.size, 0);
  for (const { scenario, rows } of original)
    for (const daily of [false, true]) {
      const sample = report.rows.filter((r) => r.scenario === scenario && (daily || !r.phase));
      const forecasts = rows.filter((f) => f.idle && (daily || !f.phase));
      const approved = screen.filter((t) => t.scenario === scenario && (daily || !t.phase));
      assert.deepEqual(
        report.summary.find((s) => s.scenario === scenario && s.daily === daily),
        {
          scenario,
          daily,
          approvals: approved.length,
          idle: approved.filter((t) => !t.events.length).length,
          ...forkSummary(sample, forecasts),
        }
      );
    }
});
