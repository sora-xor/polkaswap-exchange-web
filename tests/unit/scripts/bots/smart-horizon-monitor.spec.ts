// @vitest-environment node
/** Synthetic reserves and receipts only. Stub all readers before importing the monitoring code. */
import { expect, it, vi } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import {
  gradeMonitor,
  horizonMonitor,
  monitorAccount,
  monitorRisk,
} from '../../../../scripts/bots/smart-horizon-monitor';
import { horizonFiles } from '../../../../scripts/bots/smart-horizon-attribution';
import { panelDigest } from '../../../../scripts/bots/smart-validation-replay';
import { comparisonPanels } from '../../../../scripts/bots/super-smart-compare';

vi.mock('../../../../scripts/bots/super-smart-compare', () => ({
  comparisonPanels: vi.fn(),
  smartTenForwardObservation: () => ({ fees: { sellNetworkFeeXor: '0.1', sellSwapFeePercent: '0' } }),
}));
vi.mock('../../../../scripts/bots/smart-validation-replay', async () => {
  const { fromCodec, toCodec } = await import('@/features/bot-trading/amounts');
  return {
    HOUR: 3600000,
    HOURS: 336,
    panelDigest: vi.fn(),
    units: (v: string) => (v.startsWith('-') ? -BigInt(toCodec(v.slice(1), 18)) : BigInt(toCodec(v, 18))),
    xor: (n: bigint) => (n < 0n ? '-' : '') + fromCodec(String(n < 0n ? -n : n), 18),
  };
});
vi.mock('../../../../scripts/bots/smart-horizon-attribution', () => ({ horizonFiles: vi.fn() }));
vi.mock('../../../../scripts/bots/smart-rebound-attribution', () => ({ reboundFiles: vi.fn() }));
vi.mock('../../../../scripts/bots/smart-rebound-validation', () => ({ MODES: [] }));
vi.mock('../../../../scripts/bots/smart-rebound-rule', () => ({ reboundRetry: vi.fn() }));
vi.mock('../../../../scripts/bots/smart-cadence-audit', () => ({ quotedCredit: vi.fn() }));

const hour = 3_600_000;
const codec = (x: string) => toCodec(x, 18);
const value = (x: string) => BigInt(codec(x));
const fee = value('0.1');
const books = (hours = 336) => ({
  timestamps: Array.from({ length: 502 + hours }, (_, i) => (i - 502) * hour),
  xorReserves: Array<bigint>(502 + hours).fill(value('23')),
  tokenReserves: Array<bigint>(502 + hours).fill(value('200')),
});
type Trace = Parameters<typeof monitorAccount>[0];
function account(): Trace {
  return {
    arm: 'screen',
    panel: 'older',
    scenario: 'delay',
    phase: 0,
    startMs: 0,
    events: [],
    heldDai: '0',
    fills: [],
    failed: [],
  };
}

/** Issue an order on the hour with a one-hour settlement clock. */
function order(
  t: Trace,
  h: number,
  side: 'buy' | 'sell',
  status: 'failed' | 'filled' | 'pending' | 'partial',
  out = '10',
  net?: string
) {
  const at = h * hour;
  const input = side === 'buy' ? '1' : status === 'partial' ? '5' : t.heldDai;
  t.events.push({ at, action: 'submit', side, input: codec(input), minimum: codec(out), fee: String(fee) });
  const receipt = { side, timestamp: at + hour, quotedAt: at, decisionAt: at, fee: '0.1' };
  if (status === 'pending') return;
  if (status === 'failed') {
    t.failed.push({ ...receipt, reason: 'slippage' });
    return;
  }
  t.fills.push({
    ...receipt,
    input,
    output: out,
    price: '1',
    pnlPercent: '0',
    impactPercent: '1',
    swapFeeXor: '0.01',
    ...(status === 'partial' ? { partial: true as const } : { roundTripNetXor: net }),
  });
  t.heldDai = side === 'buy' ? out : status === 'partial' ? '5' : '0';
}

it('uses complete prior windows at the available sale depth and separates terminal losses from unsold balances', () => {
  const terms = {
    principal: value('1'),
    basis: value('1.1'),
    fee,
    available: value('1.9'),
    sellRate: 0n,
    ageMs: 100 * hour,
    remainingMs: 6 * hour,
    held: value('10'),
  };
  const m = books(1);
  const forecast = (depth: 1n | 2n) => monitorRisk(terms, m.xorReserves, m.tokenReserves, depth);
  const full = forecast(1n);
  expect(full).toMatchObject({
    paths: 21,
    unclosed: 0,
    openProbability: 0,
    noProfitProbability: 1,
    debitXor: '0',
    stats: { settledBps: 10000, meanMs: hour },
  });
  expect(forecast(2n)).toMatchObject({
    paths: 21,
    unclosed: 21,
    openProbability: 1,
    debitXor: '1.1',
    stats: { blockedBps: 10000 },
  });
  m.xorReserves[502] = value('999');
  expect(forecast(1n)).toEqual(full);
  terms.remainingMs = 334 * hour;
  expect(forecast(1n).paths).toBe(8);
  terms.remainingMs = hour;
  expect(forecast(1n).openProbability).toBe(1);
  terms.remainingMs = 6 * hour;
  terms.available = 0n;
  expect(forecast(1n).stats.budgetBps).toBe(10000);
});

it('excludes boundary receipts and partial balances but retains every observed debit through expiry', () => {
  const t = account();
  order(t, 0, 'buy', 'failed');
  order(t, 2, 'buy', 'filled');
  order(t, 4, 'sell', 'failed');
  order(t, 167, 'sell', 'failed');
  order(t, 180, 'sell', 'partial', '0.7');
  order(t, 335, 'sell', 'pending', '0.8');
  const rows = monitorAccount(t, books(), fee, 0n);
  expect(rows).toHaveLength(5);
  expect(rows[0]).toMatchObject({
    check: 'purchase',
    at: 4 * hour,
    ageHours: 1,
    basisXor: '1.2',
    availableXor: '1.8',
    priorMisses: 0,
    pending: false,
    observed: {
      open: true,
      cashXor: '-0.8',
      debitXor: '0.8',
      exposureHours: 332,
      heldDai: '5',
      partials: 1,
      failures: 2,
      pending: true,
    },
  });
  expect(rows[0].forecast).not.toBeNull();
  expect(rows[1]).toMatchObject({
    check: 168,
    pending: true,
    partial: false,
    forecast: null,
    basisXor: '1.3',
    priorMisses: 1,
    observed: { cashXor: '-0.8' },
  });
  expect(gradeMonitor([rows[1]])).toMatchObject({
    excluded: { pendingSale: 1, unclosed: 1, debitXor: '0.8' },
    calibrated: { lots: 0 },
    perLot: null,
    perHour: null,
  });
  for (const r of rows.slice(2)) {
    expect(r).toMatchObject({
      forecast: null,
      partial: true,
      basisXor: '0.8',
      heldDai: '5',
      observed: { open: true, cashXor: '-0.8' },
    });
    expect(gradeMonitor([r]).excluded.partial).toBe(1);
  }
});

it('keeps a paid loss separate from a later unsold purchase without letting later books affect forecasts', () => {
  const t = account();
  order(t, 0, 'buy', 'filled');
  order(t, 2, 'sell', 'filled', '1.1', '-0.1');
  order(t, 263, 'buy', 'filled');
  const m = books();
  const rows = monitorAccount(t, m, fee, 0n);
  expect(rows[0]).toMatchObject({
    check: 'purchase',
    pending: false,
    sessionUnsold: true,
    observed: { loss: true, open: false, cashXor: '-0.1', debitXor: '0', exposureHours: 1 },
  });
  expect(rows[1]).toMatchObject({
    check: 'purchase',
    at: 265 * hour,
    basisXor: '1.1',
    observed: { open: true, cashXor: '-1.1' },
  });
  expect(rows[2]).toMatchObject({ check: 72, buyAt: null, pending: true, observed: null, forecast: null });
  expect(gradeMonitor([rows[2]])).toMatchObject({ pendingBuy: 1, held: { lots: 0 }, calibrated: { lots: 0 } });
  m.xorReserves.fill(value('1000'), 504);
  expect(monitorAccount(t, m, fee, 0n)[0].forecast).toEqual(rows[0].forecast);
  t.fills[1].roundTripNetXor = '0';
  expect(() => monitorAccount(t, m, fee, 0n)).toThrow(/Lot cash/);
});

it('counts late unpaid exposure without accessing any book at or after expiry', () => {
  const t = account();
  order(t, 334, 'buy', 'filled');
  const rows = monitorAccount(t, books(0), fee, 0n);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    check: 'purchase',
    cutoff: true,
    forecast: null,
    observed: { open: true, debitXor: '1.1' },
  });
  expect(gradeMonitor(rows).excluded).toMatchObject({ cutoff: 1, unclosed: 1, cashXor: '-1.1' });
});

it('weights distinct review hours independently of repeated purchases', () => {
  const t = account();
  order(t, 0, 'buy', 'filled');
  const a = monitorAccount(t, books(), fee, 0n)[0];
  const u = account();
  order(u, 7, 'buy', 'filled');
  order(u, 15, 'sell', 'filled', '1.6', '0.4');
  const b = monitorAccount(u, books(), fee, 0n)[0];
  const result = gradeMonitor([a, { ...a, start: -24 * hour }, b]);
  expect(result).toMatchObject({
    hours: 2,
    calibrated: { lots: 3, unclosed: 2, cashXor: '-1.8', debitXor: '2.2' },
    perHour: {
      observed: 0.5,
      terminal: { predicted: 0, brier: 0.5 },
      absenceOfProfit: { predicted: 1, brier: 0.5 },
      debitXor: { observed: '0.55' },
    },
  });
  expect(result.perLot?.observed).toBeCloseTo(2 / 3);
});

it('requires pinned panel identities, two delay depths, five checkpoints and both calendars per arm', () => {
  const m = books(336 + 117 * 24);
  vi.mocked(comparisonPanels).mockReturnValue({ older: m, recent: m } as unknown as ReturnType<
    typeof comparisonPanels
  >);
  vi.mocked(panelDigest)
    .mockReturnValueOnce('25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9')
    .mockReturnValueOnce('15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd')
    .mockReturnValue('changed');
  vi.mocked(horizonFiles).mockImplementation((_root, arm) => {
    const traces = ['delay', 'delayHalf'].flatMap((scenario) =>
      Array.from({ length: 117 }, (_, i) => {
        const t = { ...account(), arm, scenario, phase: i < 10 ? 0 : 1, startMs: 24 * i * hour };
        if (!i) order(t, 0, 'buy', 'filled');
        return t;
      })
    );
    return { fills: JSON.stringify(traces), csv: 'header' };
  });
  const report = horizonMonitor('unused');
  expect(report.summary).toHaveLength(40);
  expect(report.rows).toHaveLength(20);
  expect(report.summary.every((s) => s.calibrated.lots === 1 && s.hours === 1)).toBe(true);
  expect(() => horizonMonitor('unused')).toThrow();
});
