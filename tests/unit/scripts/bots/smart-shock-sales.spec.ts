// @vitest-environment node
/** Independent synthetic sale arithmetic. No archive or report imports. */
import { describe, expect, it, vi } from 'vitest';
import { shockSales, shockSaleRows, shockSaleGroup } from '../../../../scripts/bots/smart-shock-sales';
import { xor } from '../../../../scripts/bots/smart-validation-replay';
const loaders = vi.hoisted(() => ({
  comparisonPanels: vi.fn(),
  smartTenForwardObservation: vi.fn(),
  panelDigest: vi.fn(),
  shockFiles: vi.fn(),
}));
vi.mock('../../../../scripts/bots/super-smart-compare', () => loaders);
vi.mock('../../../../scripts/bots/super-smart-forward', () => ({}));
vi.mock('../../../../scripts/bots/smart-shock-attribution', () => loaders);
vi.mock('../../../../scripts/bots/smart-validation-replay', async (load) => ({
  ...(await load<object>()),
  panelDigest: loaders.panelDigest,
}));

const hour = 3600000,
  u = 10n ** 18n,
  costs = { rate: u, fee: u / 10n };
type Trace = Parameters<typeof shockSaleRows>[0];

/** A stale half-depth sale, a partial retry and a depleted final leg. */
function example() {
  const m = {
    timestamps: Array.from({ length: 838 }, (_, i) => i * hour),
    xorReserves: Array<bigint>(838).fill(200n * u),
    tokenReserves: Array<bigint>(838).fill(200n * u),
  };
  m.xorReserves[506] = 198n * u;
  const event = (i: number, minimum: bigint) => ({
    at: i * hour,
    side: 'sell' as const,
    action: 'submit' as const,
    fee: String(costs.fee),
    input: String(u),
    minimum: String(minimum),
  });
  const purchase = {
    side: 'buy' as const,
    quotedAt: 502 * hour,
    timestamp: 503 * hour,
    fee: '0.1',
    input: '1',
    output: '2',
    swapFeeXor: '0',
  };
  const price = (sold: bigint) => {
    const x = (100n * u * 100n * u) / (100n * u + sold);
    const gross = (x * u) / (101n * u + sold),
      net = (gross * 99n) / 100n;
    return { out: (net * 995n) / 1000n, fee: gross - net };
  };
  const fill = (i: number, sold: bigint) => ({
    side: 'sell' as const,
    quotedAt: i * hour,
    timestamp: (i + 1) * hour,
    fee: '0.1',
    input: '1',
    output: xor(price(sold).out),
    swapFeeXor: xor(price(sold).fee),
  });
  const t: Trace = {
    arm: 'refresh',
    phase: 0,
    scenario: 'delayHalf',
    panel: 'older',
    startMs: 502 * hour,
    heldDai: '0',
    events: [
      { ...event(502, u), side: 'buy' },
      event(505, price(0n).out),
      event(507, price(0n).out),
      event(509, price(u).out),
    ],
    fills: [purchase, { ...fill(507, 0n), partial: true }, fill(509, u)],
    failed: [{ side: 'sell', quotedAt: 505 * hour, timestamp: 506 * hour, reason: 'slippage', fee: '0.1' }],
  };
  return { m, t };
}

describe('Shock delayed sale calibration', () => {
  it('reconciles a failed first sale, paid retry and subsequent leg with exact fees', () => {
    const { m, t } = example();
    const { rows, pending } = shockSaleRows(t, m, costs);
    expect(pending).toBe(0);
    expect(rows.map((r) => r.kind)).toEqual(['first', 'retry', 'continuation']);
    expect(rows[0]).toMatchObject({
      state: 'idle',
      update: true,
      fill: false,
      refresh: { update: 202, adverse: 5000, fill: 9898 },
    });
    expect(rows[1]).toMatchObject({ state: 'rapidUp', update: false, fill: true });
    expect(rows[2].state).toBe('idle');
    expect(shockSaleGroup(rows)).toMatchObject({
      networkFeesXor: '0.3',
      failedFeesXor: '0.1',
      settled: 3,
      changed: 1,
      failures: 1,
      adverse: { abstained: 1, refreshAll: { decision: { n: 1, brier: 0.25 } } },
    });
    t.scenario = 'delay';
    expect(() => shockSaleRows(t, m, costs)).toThrow(/minimum/);
  });

  it('uses an equal weight per quote hour, retaining order-level errors inside each hour', () => {
    const { m, t } = example();
    const [failure, filled] = shockSaleRows(t, m, costs).rows;
    const g = shockSaleGroup([failure, failure, filled]);
    expect(g.fill.refresh.decision.observed).toBe(1 / 3);
    expect(g.fill.refresh.hour.observed).toBe(0.5);
    expect(g.fill.refresh.hour.brier).toBeCloseTo((0.9898 ** 2 + (1 - filled.refresh.fill / 10000) ** 2) / 2, 12);
    expect(g.fill.shock.hour.brier).toBeCloseTo(
      ((failure.shock.fill / 10000) ** 2 + (1 - filled.shock.fill / 10000) ** 2) / 2,
      12
    );
    expect(g.adverse.shockAll.hour.observed).toBe(1);
    expect(g.adverse.shock.hour.n).toBe(0);
    expect(g.failedHours).toBe(1);
    expect(g.failedFeesXor).toBe('0.2');
  });
  it('measures extremes in protected XOR received and uses the current sign for back-to-back shocks', () => {
    const { m, t } = example();
    m.xorReserves[504] = 320n * u;
    m.xorReserves[506] = 100n * u;
    const { rows } = shockSaleRows(t, m, costs);
    expect(rows.map((r) => r.regime)).toEqual(['extremeDown', 'extremeUp', 'ordinary']);
    expect(rows.map((r) => r.rapid)).toEqual([true, true, false]);
    m.xorReserves[506] = 190n * u;
    expect(shockSaleRows(t, m, costs).rows[0].shock).toEqual(rows[0].shock);
  });
  it('checks pending sale terms without a receipt beyond expiry and rejects invented fills', () => {
    const { m, t } = example();
    t.fills.pop();
    t.heldDai = '1';
    t.events[3].at = 837 * hour;
    const pending = shockSaleRows(t, m, costs);
    expect(pending.pending).toBe(1);
    expect(pending.rows).toHaveLength(2);
    m.xorReserves[506] = 200n * u;
    expect(() => shockSaleRows(t, m, costs)).toThrow(/failure/);
  });
  it('verifies the pinned roster for each arm, depth and schedule with synthetic ledgers', () => {
    const { m } = example();
    const n = 838 + 116 * 24;
    const panel = {
      ...m,
      timestamps: Array.from({ length: n }, (_, i) => i * hour),
      xorReserves: Array<bigint>(n).fill(200n * u),
      tokenReserves: Array<bigint>(n).fill(200n * u),
    };
    loaders.comparisonPanels.mockReturnValue({ older: panel, recent: panel });
    loaders.panelDigest.mockReturnValueOnce('wrong');
    expect(() => shockSales('dummy')).toThrow();
    loaders.panelDigest
      .mockReturnValueOnce('25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9')
      .mockReturnValueOnce('15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
    loaders.smartTenForwardObservation.mockReturnValue({ fees: { sellNetworkFeeXor: '0.1', sellSwapFeePercent: '1' } });
    loaders.shockFiles.mockImplementation((_: string, arm: string) => {
      const traces = ['delay', 'delayHalf'].flatMap((scenario) =>
        Array.from({ length: 117 }, (_, i) => ({
          arm,
          phase: i < 10 ? 0 : 1,
          scenario,
          panel: 'older',
          startMs: (502 + 24 * i) * hour,
          heldDai: '0',
          events: [],
          fills: [],
          failed: [],
        }))
      );
      const csv = [
        'header',
        ...traces.map((t) =>
          [
            new Date(t.startMs).toISOString(),
            'older',
            t.phase,
            t.scenario,
            arm,
            'accepted',
            0,
            0,
            0,
            0,
            0,
            0,
            false,
            0,
            false,
          ].join()
        ),
      ].join('\n');
      return { csv, fills: JSON.stringify(traces) };
    });
    const report = shockSales('dummy');
    expect(report).toHaveLength(20);
    expect(report.every((r) => r.starts === (r.daily ? 117 : 10) && r.submitted === 0)).toBe(true);
    expect(loaders.shockFiles).toHaveBeenCalledTimes(5);
  });
});
