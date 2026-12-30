// @vitest-environment node
/** Synthetic books and receipts only. No account replay, development inputs or scored files. */
import { expect, it, vi } from 'vitest';
import type { QuantFailedFill, QuantFill } from '@/features/bot-trading/quant-loop';
import { forecastMs, type ContinuationEvent } from '../../../../scripts/bots/smart-continuation-rule';
import {
  compareRetry,
  gradeRetryForks,
  reboundForks,
  retryForecast,
} from '../../../../scripts/bots/smart-rebound-forks';
import * as files from '../../../../scripts/bots/smart-rebound-attribution';
import * as ledger from '../../../../scripts/bots/smart-unwind-ledger';
import * as validation from '../../../../scripts/bots/smart-validation-replay';
import * as source from '../../../../scripts/bots/super-smart-compare';
import { HOUR, units } from '../../../../scripts/bots/smart-validation-replay';

type Trace = Parameters<typeof retryForecast>[0];
const start = 502 * HOUR;
const at = (n: number) => start + n * HOUR;
const unit = (s: string) => String(units(s));
const fee = units('0.1');
const score = {
  hours: 10,
  submitRetries: '0',
  waitRetries: '0',
  submitSold: '0',
  waitSold: '0',
  mass: '1',
  pairs: 1,
  submitFailures: '0',
  waitFailures: '0',
  submitShortfall: '0',
  waitShortfall: '0',
  submitSquared: '0',
  waitSquared: '0',
  worstOmissionSaving: '0',
  worstOmissionSquaredSaving: '0',
  wait: false,
};
const clock = { count: 3, lastMs: HOUR, totalMs: 3 * HOUR, at: at(5) };
const receipt = (h: number) => ({ quotedAt: at(h), timestamp: at(h + 1), decisionAt: at(h), fee: '0.1' });
const failed = (h: number, side: 'buy' | 'sell'): QuantFailedFill => ({ ...receipt(h), side, reason: 'slippage' });
const fill = (h: number, input: string, output: string, net?: string): QuantFill => ({
  ...receipt(h),
  input,
  output,
  side: 'sell',
  price: '1',
  impactPercent: '1',
  pnlPercent: '0',
  swapFeeXor: '0.01',
  ...(net === undefined ? { partial: true as const } : { roundTripNetXor: net }),
});
const sale = (h: number, input = '10', minimum = '1.5'): ContinuationEvent => ({
  at: at(h),
  input: unit(input),
  minimum: unit(minimum),
  fee: String(fee),
  action: 'submit',
  side: 'sell',
  lagMs: HOUR,
  settled: 3,
  originalTarget: unit('1.4'),
  forecastMs: forecastMs(clock, at(h)),
  score,
});

/** Paid failed buy, replacement, paid sale failure and a fresh quote. */
function example(half = false) {
  const t: Trace = {
    arm: 'screen',
    startMs: start,
    phase: 0,
    scenario: half ? 'delayHalf' : 'delay',
    panel: 'older',
    history: [],
    fills: [
      {
        ...receipt(2),
        side: 'buy',
        price: '1',
        impactPercent: '1',
        pnlPercent: '0',
        swapFeeXor: '0.01',
        input: '1',
        output: '10',
      },
    ],
    failed: [failed(0, 'buy'), failed(4, 'sell')],
    events: [],
  };
  const books = {
    timestamps: Array.from({ length: 838 }, (_, i) => i * HOUR),
    xorReserves: Array<bigint>(838).fill(units('200')),
    tokenReserves: Array<bigint>(838).fill(units('1000')),
  };
  const d = half ? 2n : 1n,
    held = units('10');
  const minimum = (((held * (units('200') / d)) / (held + units('1000') / d)) * 9950n) / 10000n;
  const e = { ...sale(8), minimum: String(minimum) };
  const quote = retryForecast(t, e, books, fee, 0n)!;
  const previous = [t.failed[0], t.fills[0], t.failed[1]];
  const wait: ContinuationEvent = { ...e, action: 'wait' };
  const submit = { events: [e, sale(11)], receipts: [...previous, failed(8, 'sell'), fill(11, '10', '2', '0.5')] };
  return { t, books, e, wait, quote, previous, submit };
}

it('only uses historical receipts and visible depth for a funded full retry on this lot', () => {
  for (const half of [false, true]) {
    const { t, books, e, quote } = example(half);
    expect(quote.forecast).toMatchObject({
      misses: 1,
      waited: false,
      basis: unit('1.3'),
      available: unit('1.7'),
      lagMs: e.forecastMs,
    });
    expect(quote.forecast.paths).toBeGreaterThan(0);
    books.xorReserves.fill(1n, 511);
    t.failed.push(failed(8, 'sell'));
    expect(retryForecast(t, e, books, fee, 0n)).toEqual(quote);
    expect(retryForecast(t, { ...e, score: undefined }, books, fee, 0n)).toBeUndefined();
    expect(() => retryForecast(t, { ...e, minimum: unit('2') }, books, fee, 0n)).toThrow(/Wrong signed quote/);
    t.failed = [t.failed[0]];
    expect(retryForecast(t, e, books, fee, 0n)).toBeUndefined();
    t.failed.push(failed(4, 'sell'));
    t.fills.push(fill(6, '10', '1.6', '0.2'));
    expect(retryForecast(t, e, books, fee, 0n)).toBeUndefined();
  }
});

it('separates recovery from a realized loss, future fees from the all-in basis, and excludes later lots', () => {
  const { quote, wait, previous, submit } = example();
  const skip = {
    events: [wait, sale(10, '5', '0.7'), sale(12, '5', '0.6')],
    receipts: [...previous, fill(10, '5', '0.7'), fill(12, '5', '0.6', '-0.2'), failed(14, 'buy')],
  };
  const pair = compareRetry(quote, submit, skip);
  expect(pair).toMatchObject({
    now: {
      firstFailed: true,
      profitable: true,
      netXor: '0.5',
      failedFeesXor: '0.1',
      feesXor: '0.21',
      exposureHours: 4,
      restrictedHours: 4,
    },
    later: {
      firstFailed: false,
      loss: true,
      partials: 1,
      netXor: '-0.2',
      feesXor: '0.22',
      exposureHours: 5,
      restrictedHours: 328,
    },
    netDeltaXor: '-0.7',
    failureDelta: -1,
    feesDeltaXor: '0.01',
    failedFeesDeltaXor: '-0.1',
  });
  expect(() => compareRetry(quote, submit, { ...skip, receipts: skip.receipts.slice(1) })).toThrow();
  expect(() => compareRetry(quote, submit, { ...skip, events: [...skip.events, wait] })).toThrow();
});

it('never credits an unpaid pending order, never charges the skipped quote, and weights hours separately', () => {
  const { quote, wait, previous, submit } = example();
  const skip = { events: [wait, sale(335)], receipts: previous };
  const a = { start, ...compareRetry(quote, submit, skip) };
  expect(a.later).toMatchObject({
    pending: true,
    open: true,
    netXor: '-1.3',
    exposureHours: 328,
    feesXor: '0',
    firstFailed: null,
  });
  const better = { events: [wait, sale(9)], receipts: [...previous, fill(9, '10', '2.2', '0.8')] };
  const b = { start, ...compareRetry(quote, submit, better), at: at(9) };
  const rows = [a, { ...a, start: start - HOUR * 24 }, b];
  const summary = gradeRetryForks(rows);
  expect(summary).toMatchObject({
    quoteHours: 2,
    decisions: 3,
    starts: 2,
    lots: 2,
    higher: 1,
    lower: 2,
    failedAgain: 3,
    recoveredAfterFailure: 3,
    perDecision: { later: { profitableBps: 3333 }, netDeltaXor: '-1.1' },
    perHour: { later: { profitableBps: 5000 }, netDeltaXor: '-0.75' },
  });
  expect(gradeRetryForks([]).perHour).toBeNull();
});

it('keeps unsupported calendars empty while enforcing the pinned book identities', () => {
  const market = { timestamps: [], xorReserves: [], tokenReserves: [] };
  const traces = ['delay', 'delayHalf'].flatMap((scenario) =>
    Array.from({ length: 117 }, (_, i) => ({
      startMs: i * 24 * HOUR,
      scenario,
      panel: 'older',
      arm: 'screen',
      history: [],
      events: [],
    }))
  );
  vi.spyOn(source, 'comparisonPanels').mockReturnValue({ older: market, recent: market } as unknown as ReturnType<
    typeof source.comparisonPanels
  >);
  const digest = vi
    .spyOn(validation, 'panelDigest')
    .mockReturnValueOnce('25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9')
    .mockReturnValueOnce('15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd')
    .mockReturnValue('changed');
  vi.spyOn(source, 'smartTenForwardObservation').mockReturnValue({
    fees: { sellNetworkFeeXor: '0.1', sellSwapFeePercent: '0' },
  } as ReturnType<typeof source.smartTenForwardObservation>);
  vi.spyOn(files, 'reboundFiles').mockReturnValue({ csv: 'header', fills: JSON.stringify(traces) });
  const run = vi.fn();
  vi.spyOn(ledger, 'withUnwindLedger').mockImplementation((fn) => fn(run, vi.fn()));
  try {
    const output = reboundForks('unused');
    expect(output).toHaveLength(2);
    expect(output.every((o) => o.daily.all.decisions === 0 && o.disjoint.recommended.perHour === null)).toBe(true);
    expect(() => reboundForks('unused')).toThrow();
    expect(digest).toHaveBeenCalledTimes(3);
    expect(run).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
  }
});
