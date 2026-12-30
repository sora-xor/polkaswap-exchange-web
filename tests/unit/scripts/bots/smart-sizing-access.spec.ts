import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { fromCodec } from '@/features/bot-trading/amounts';
import { accessForStart, accessSummary, sizingAccess } from '../../../../scripts/bots/smart-sizing-access';
import { panelDigest } from '../../../../scripts/bots/smart-validation-replay';

vi.mock('node:fs', () => ({ readFileSync: vi.fn() }));
vi.mock('../../../../scripts/bots/smart-validation-replay', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  panelDigest: vi.fn(),
}));
vi.mock('../../../../scripts/bots/super-smart-compare', () => ({
  comparisonPanels: (name: string) => {
    expect(name).toBe('smart-ten-forward');
    const m = {
      timestamps: Array.from({ length: 960 }, (_, i) => i * hour),
      xorReserves: Array(960).fill(base.x),
      tokenReserves: Array(960).fill(base.t),
      closeUnits: Array(960).fill(10n ** 36n),
    };
    return { older: m, recent: m };
  },
  smartTenForwardObservation: () => ({
    fees: {
      swapFeePercent: '0',
      sellSwapFeePercent: '0',
      networkFeeXor: natural('100'),
      sellNetworkFeeXor: natural('100'),
    },
  }),
}));

type Trace = Parameters<typeof accessForStart>[0];
const hour = 3_600_000;
const costs = { buyRate: 0n, sellRate: 0n, buyFee: 100n, sellFee: 100n };
const base = { x: 100000n, t: 100000n };
const thin = { x: 50000n, t: 30000n };
const high = { x: 180000n, t: 100000n };
const books = () => Array<typeof base>(336).fill(base);
const natural = (units: string) => fromCodec(units, 18);

/** Fixed synthetic minima at a one-to-one reserve ratio with a 50 bps haircut. */
function opening(reason: string, at = 0) {
  const admitted = ['resize', 'confirmed', 'release', 'preserve'].includes(reason);
  const small = (admitted && reason !== 'preserve') || reason === 'watch';
  return {
    at,
    admitted,
    action: 'opening',
    input: small ? '1000' : '2000',
    minimum: small ? '985' : '1950',
    fee: '100',
    sizing: {
      mode: 'sized',
      reason,
      original: '2000',
      originalMinimum: '1950',
      proposed: '1000',
      originalAdmitted: ['resize', 'preserve'].includes(reason),
    },
  };
}

/** A single submitted bid has exactly one receipt and no subsequent action. */
function trace(reason = 'resize', stale = false): Trace {
  const d = opening(reason);
  const { input, minimum, fee } = d;
  const filled = d.admitted && !stale;
  const receipt = { side: 'buy' as const, timestamp: hour, quotedAt: 0, fee: natural(fee) };
  return {
    scenario: 'delay',
    arm: 'sized',
    phase: 0,
    startMs: 0,
    panel: 'older',
    decisions: [d],
    heldDai: filled ? natural(minimum) : '0',
    events: d.admitted ? [{ at: 0, side: 'buy', action: 'submit', input, minimum, fee }] : [],
    fills: filled ? [{ ...receipt, input: natural(input), output: natural(minimum), swapFeeXor: '0' }] : [],
    failed: stale && d.admitted ? [{ ...receipt, reason: 'slippage' }] : [],
  };
}

describe('Sized paired access through expiry', () => {
  it('requires both panel hashes before reading the sized receipts and preserves the two denominators', () => {
    const rows = ['delay', 'delayHalf'].flatMap((scenario) =>
      Array.from({ length: 117 }, (_, i) => {
        const t = trace('weak');
        const startMs = (502 + i) * hour;
        return { ...t, scenario, startMs, phase: i < 10 ? 0 : 1, decisions: [opening('weak', startMs)] };
      })
    );
    const digest = vi.mocked(panelDigest);
    digest.mockReturnValueOnce('wrong');
    expect(() => sizingAccess('synthetic')).toThrow();
    expect(readFileSync).not.toHaveBeenCalled();
    digest
      .mockReturnValueOnce('25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9')
      .mockReturnValueOnce('15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
    vi.mocked(readFileSync).mockReturnValueOnce(JSON.stringify(rows));
    const output = sizingAccess('synthetic');
    expect(readFileSync).toHaveBeenCalledWith('synthetic/sized/fills.json', 'utf8');
    expect(output.map((r) => r.idle.smaller.belowCost)).toEqual([10, 117, 10, 117]);
    expect(output[3]).toMatchObject({
      scenario: 'delayHalf',
      daily: true,
      submitted: 0,
      signed: { starts: 0 },
      idle: { quotes: 117 },
    });
  });
  it.each(['resize', 'confirmed', 'release'])(
    'binds a %s to its receipt and applies the actual sale depth',
    (reason) => {
      const panel = books();
      panel[2] = panel[3] = thin;
      const t = trace(reason);
      expect(accessForStart(t, panel, 3000n, costs)).toMatchObject({
        idle: false,
        pairs: [
          {
            at: 0,
            reason,
            original: { status: 'belowCost', exitAt: null },
            smaller: { status: 'possible', exitAt: 3 * hour },
          },
        ],
      });
      t.scenario = 'delayHalf';
      expect(accessForStart(t, panel, 3000n, costs).pairs[0].smaller.status).toBe('belowCost');
    }
  );

  it('distinguishes stale bids, reversals and quotes with too little time to settle', () => {
    const panel = books();
    panel[1] = high;
    expect(accessForStart(trace('release', true), panel, 3000n, costs).pairs[0].smaller.status).toBe('stale');
    expect(() => accessForStart(trace(), panel, 3000n, costs)).toThrow('Missing stale receipt');
    panel[1] = base;
    panel[335] = high;
    expect(accessForStart(trace(), panel, 3000n, costs).pairs[0].original.status).toBe('belowCost');
    panel[2] = high;
    expect(accessForStart(trace(), panel, 3000n, costs).pairs[0].original.status).toBe('reversed');
  });

  it('distinguishes losing a fee-covering full sale from gaining access at thinner depth', () => {
    const panel = books();
    panel[2] = panel[3] = { x: 120000n, t: 100000n };
    const idle = trace('weak');
    expect(accessSummary([accessForStart(idle, panel, 3000n, costs)])).toMatchObject({
      originalOnlyStart: 1,
      originalOnlySameHour: 1,
    });
    panel[6] = panel[7] = thin;
    idle.decisions.push(opening('watch', 4 * hour), opening('timing', 5 * hour), opening('unsupported', 8 * hour));
    expect(accessSummary([accessForStart(idle, panel, 3000n, costs)])).toMatchObject({
      starts: 1,
      quotes: 4,
      quoteHours: 4,
      original: { possible: 1 },
      smaller: { possible: 1 },
      smallerOnlySameHour: 1,
      smallerOnlyStart: 0,
      originalOnlyStart: 0,
      originalExitHours: 1,
      smallerExitHours: 1,
    });
  });

  it('keeps idle starts without repriced lots separate from unchanged submissions', () => {
    const t = trace('floor');
    t.decisions.push(opening('unavailable', hour));
    const idle = accessForStart(t, books(), 3000n, costs);
    expect(idle.idle).toBe(true);
    expect(accessSummary([idle])).toMatchObject({
      starts: 1,
      quotes: 0,
      original: { absent: 1 },
      smaller: { absent: 1 },
    });
    expect(accessForStart(trace('preserve'), books(), 3000n, costs)).toMatchObject({ idle: false, pairs: [] });
  });

  it('rejects altered minima, fees, submissions and unmatched receipts', () => {
    const check = (t: Trace) => accessForStart(t, books(), 3000n, costs);
    const t = trace();
    t.decisions[0].sizing!.originalMinimum = '1949';
    expect(() => check(t)).toThrow('Incorrect original minimum');
    t.decisions[0] = { ...opening('resize'), minimum: '984' };
    expect(() => check(t)).toThrow('Incorrect opening minimum');
    expect(() => accessForStart(trace(), books(), 3000n, { ...costs, buyFee: 99n })).toThrow('Wrong order fee');
    const extra = trace();
    extra.fills[0].swapFeeXor = natural('1');
    expect(() => check(extra)).toThrow('Wrong opening pool fee');
    t.decisions[0] = opening('resize');
    t.events[0].input = '999';
    t.fills[0].input = natural('999');
    expect(() => check(t)).toThrow('Wrong submitted input');
    t.fills = [];
    expect(() => check(t)).toThrow('Missing receipt');
  });

  it('checks the cap on both hypothetical fills and the recorded smaller minimum for idle watches', () => {
    const panel = books();
    panel[1] = { x: 80000n, t: 100000n };
    const idle = trace('watch');
    expect(() => accessForStart(idle, panel, 2000n, costs)).toThrow('Outside approved lot');
    idle.decisions[0].minimum = '986';
    expect(() => accessForStart(idle, panel, 3000n, costs)).toThrow('Incorrect opening minimum');
  });
});
