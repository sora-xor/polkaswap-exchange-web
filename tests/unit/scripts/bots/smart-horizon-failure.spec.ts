// @vitest-environment node
/** Generated books, paid failures and expiry labels. The panel loader and ledger readers are replaced entirely. */
import assert from 'node:assert/strict';
import { it, vi } from 'vitest';
import { fromCodec, toCodec } from '@/features/bot-trading/amounts';
import type { QuantFailedFill, QuantFill } from '@/features/bot-trading/quant-loop';
import {
  failureForecast,
  failureLabel,
  gradeFailures,
  horizonFailures,
} from '../../../../scripts/bots/smart-horizon-failure';
import { HOUR } from '../../../../scripts/bots/smart-passage-model';

vi.mock('../../../../scripts/bots/smart-validation-replay', () => ({
  HOURS: 336,
  PRIOR: 502,
  HOUR: 3_600_000,
  units: (v: string) => (v.startsWith('-') ? -BigInt(toCodec(v.slice(1), 18)) : BigInt(toCodec(v, 18))),
  xor: (n: bigint) => (n < 0n ? '-' : '') + fromCodec(String(n < 0n ? -n : n), 18),
  panelDigest: (p: { digest: string }) => p.digest,
}));
vi.mock('../../../../scripts/bots/super-smart-compare', () => ({
  comparisonPanels: () => ({
    older: { ...market, digest: '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9' },
    recent: { ...market, digest: '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd' },
  }),
  smartTenForwardObservation: () => ({ fees: { sellSwapFeePercent: '0' } }),
}));
vi.mock('../../../../scripts/bots/smart-rebound-attribution', () => ({}));
vi.mock('../../../../scripts/bots/smart-horizon-attribution', () => ({
  horizonFiles: (_: string, arm: string) => ({
    fills: JSON.stringify(
      ['delay', 'delayHalf'].flatMap((scenario) =>
        Array.from({ length: 117 }, (_, i) =>
          i === 0
            ? { ...trace, arm, scenario }
            : { arm, scenario, phase: i < 10 ? 0 : 1, startMs: i * HOUR, failed: [], fills: [] }
        )
      )
    ),
  }),
}));

const unit = 10n ** 18n;
const terms = {
  held: unit,
  basis: (102n * unit) / 100n,
  principal: unit,
  fee: unit / 100n,
  available: unit,
  sellRate: 0n,
  ageMs: 40 * HOUR,
  remainingMs: 8 * HOUR,
};
const series = (reserve: bigint, n = 503) => Array<bigint>(n).fill(reserve * unit);
const market = {
  timestamps: Array.from({ length: 838 }, (_, i) => (i - 502) * HOUR),
  xorReserves: series(100n, 838),
  tokenReserves: series(99n, 838),
};
const failed = (h: number): QuantFailedFill => ({
  timestamp: h * HOUR,
  quotedAt: (h - 1) * HOUR,
  decisionAt: (h - 1) * HOUR,
  side: 'sell',
  reason: 'slippage',
  fee: '0.01',
});
const buy: QuantFill = {
  timestamp: 280 * HOUR,
  quotedAt: 279 * HOUR,
  side: 'buy',
  input: '1',
  output: '1',
  fee: '0.01',
  price: '1',
  impactPercent: '1',
  pnlPercent: '0',
};
const sale: QuantFill = {
  ...buy,
  side: 'sell',
  timestamp: 335 * HOUR,
  quotedAt: 334 * HOUR,
  output: '1.005',
  roundTripNetXor: '-0.035',
};
const trace: Parameters<typeof failureLabel>[0] = {
  arm: 'screen',
  scenario: 'delay',
  panel: 'older',
  phase: 0,
  startMs: 0,
  fills: [buy, sale],
  failed: [failed(329), failed(331)],
};

it('prices loss settlement separately from an open debit and keeps equal paths under profit-only rules', () => {
  const r = failureForecast(terms, series(100n), series(99n), 1n);
  assert.equal(r.source, 'passage');
  assert.equal(r.terminal.lost, r.paths);
  assert.equal(r.terminal.saleLossXor, '0.035');
  assert.equal(r.terminal.debitXor, '0');
  assert.equal(r.terminal.meanMs, 3 * HOUR);
  assert.equal(r.profitOnly.open, r.paths);
  assert.equal(r.profitOnly.debitXor, '1.02');
  assert.equal(r.profitOnly.meanMs, 8 * HOUR);
  const profitable = failureForecast(terms, series(110n), series(99n), 1n);
  assert.equal(profitable.terminal.won, profitable.paths);
  assert.deepEqual(profitable.terminal, profitable.profitOnly);
  assert.throws(() => failureForecast(terms, series(100n, 504), series(99n, 504), 1n));
});

it('keeps blocked, budget-exhausted and last-hour cases with complete paths and no late receipts', () => {
  const blocked = failureForecast(terms, series(40n), series(30n), 2n);
  assert.equal(blocked.source, 'analogues');
  assert.equal(blocked.terminal.blockedBps, 10000);
  const exhausted = failureForecast({ ...terms, available: 0n }, series(200n), series(99n), 1n);
  assert.equal(exhausted.terminal.budgetBps, 10000);
  assert.deepEqual(exhausted.terminal, exhausted.profitOnly);
  const late = failureForecast({ ...terms, remainingMs: HOUR }, series(200n), series(99n), 1n);
  assert.equal(late.terminal.open, late.paths);
  assert.equal(late.terminal.meanMs, HOUR);
});

it('reprices falling books after each missed sale and does not resubmit on the receipt hour', () => {
  const falling = series(120n).map((x, i) => x + (BigInt(502 - i) * unit) / 10n);
  const r = failureForecast(terms, falling, series(99n), 1n);
  assert.equal(r.terminal.staleBps, 10000);
  assert.equal(r.terminal.failuresPer10000, 40000);
  assert.equal(r.terminal.debitXor, '1.06');
  assert.deepEqual(r.terminal, r.profitOnly);
});

it('preserves a prior partial receipt in observed basis without forecasting a new whole sale', () => {
  const part: QuantFill = {
    ...buy,
    timestamp: 310 * HOUR,
    quotedAt: 309 * HOUR,
    side: 'sell',
    input: '0.4',
    output: '0.35',
    partial: true,
  };
  const end = { ...sale, input: '0.6', output: '0.70', roundTripNetXor: '0.01' };
  const t = { ...trace, fills: [buy, part, end], failed: [failed(329)] };
  const label = failureLabel(t, t.failed[0], market, 0n);
  assert.equal(label.basisXor, '0.68');
  assert.equal(label.forecast, null);
  assert.equal(label.cashXor, '0.01');
  const grade = gradeFailures([label]);
  assert.equal(grade.partial, 1);
  assert.equal(grade.won, 1);
  assert.equal(grade.supported, 0);
});

it('isolates future books and receipts from forecasts, charges retries once and censors at expiry', () => {
  const a = failureLabel(trace, trace.failed[0], market, 0n);
  const b = failureLabel(trace, trace.failed[1], market, 0n);
  assert.equal(a.miss, 1);
  assert.equal(b.miss, 2);
  assert.equal(a.cashXor, '-0.035');
  assert.equal(a.saleLossXor, '0.035');
  assert.equal(a.extraFailedFeesXor, '0.01');
  assert.equal(b.extraFailedFeesXor, '0');
  assert.equal(a.cashXor, b.cashXor);
  assert.equal(a.restrictedHours, 5);
  const changed = {
    ...market,
    xorReserves: market.timestamps.map((time, i) => (time > a.at ? 3n * unit : market.xorReserves[i])),
  };
  const openTrace = { ...trace, fills: [buy], failed: [trace.failed[0], failed(335)] };
  const open = failureLabel(openTrace, openTrace.failed[0], changed, 0n);
  assert.deepEqual(open.forecast, a.forecast);
  assert.equal(open.debitXor, '1.03');
  assert.equal(open.restrictedHours, 6);
  const unsupported = failureLabel(openTrace, openTrace.failed[1], changed, 0n);
  assert.equal(unsupported.forecast, null);
  assert.equal(unsupported.open, true);
  assert.equal(unsupported.restrictedHours, 0);
  const grade = gradeFailures([a, { ...a, start: -HOUR }, { ...open, receipt: 331 * HOUR }, unsupported]);
  assert.equal(grade.failures, 4);
  assert.equal(grade.supported, 3);
  assert.equal(grade.supportedHours, 2);
  assert.equal(grade.noReview, 1);
  assert.equal(grade.perDecision?.terminal.openBrier, 1 / 3);
  assert.equal(grade.perHour?.terminal.openBrier, 0.5);
  assert.equal(grade.perHour?.observed.saleLossXor, '0.0175');
  assert.equal(grade.perHour?.observed.debitXor, '0.515');
  assert.equal(gradeFailures([]).perHour, null);
});

it('separates both depths, calendars, first and repeated failures across all four arms', () => {
  const report = horizonFailures('synthetic');
  assert.equal(report.summary.length, 16);
  assert.equal(report.labels.length, 16);
  for (const row of report.summary) {
    assert.equal(row.all.failures, 2);
    assert.equal(row.first.lost, 1);
    assert.equal(row.repeated.lost, 1);
    assert.equal(row.first.again, 1);
    assert.equal(row.repeated.again, 0);
  }
  assert.doesNotThrow(() => JSON.stringify(report));
});
