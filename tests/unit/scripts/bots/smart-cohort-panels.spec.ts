// @vitest-environment node
/** Exercise the real calendar and window slicing with synthetic observations only. */
import { createHash } from 'node:crypto';
import { beforeEach, expect, it, vi } from 'vitest';
import { cohortPanels } from '../../../../scripts/bots/smart-cohort-panels';
import { HOUR, HOURS, PRIOR } from '../../../../scripts/bots/smart-validation-replay';

const mock = vi.hoisted(() => ({
  read: vi.fn(),
  panels: vi.fn(),
  intrahour: vi.fn(),
  review: vi.fn(),
  digest: vi.fn(),
}));
vi.mock('node:fs', () => ({ readFileSync: mock.read }));
vi.mock('../../../../scripts/bots/smart-intrahour', () => ({ smartIntrahour: mock.intrahour }));
vi.mock('../../../../scripts/bots/super-smart-forward', () => ({ launchReview: mock.review }));
vi.mock('../../../../scripts/bots/super-smart-compare', () => ({
  comparisonPanels: mock.panels,
  smartNineForwardObservation: () => ({ quarter: 'Nine' }),
  smartTenForwardObservation: () => ({ fees: { networkFeeXor: '0.01' }, quarter: 'Ten' }),
}));
vi.mock('../../../../scripts/bots/smart-validation-replay', async (load) => ({
  ...(await load<typeof import('../../../../scripts/bots/smart-validation-replay')>()),
  panelDigest: mock.digest,
}));

const end = Date.UTC(2026, 11, 16, 6);
const start = end - (HOURS - 1) * HOUR;
const pools = new Map<number, readonly [bigint, bigint]>();
const rates = { networkFeeXor: '0.01', slippagePercent: '0.5' };
beforeEach(() => {
  vi.resetAllMocks();
  const panel = (length: number, last: number) => ({
    timestamps: Array.from({ length }, (_, i) => last - (length - 1 - i) * HOUR),
    xorReserves: Array<bigint>(length).fill(2n),
    tokenReserves: Array<bigint>(length).fill(1n),
    closeUnits: Array<bigint>(length).fill(2n),
    closes: Array<number>(length).fill(2),
  });
  mock.panels.mockReturnValue({ older: panel(4872, end - 2000 * HOUR), recent: panel(1008, end) });
  mock.digest
    .mockReturnValueOnce('25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9')
    .mockReturnValueOnce('15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const hash = createHash('sha256');
  pools.clear();
  pools.set(start - HOUR / 4, [9n, 9n]);
  for (let t = start; t <= end; t += HOUR / 4) {
    pools.set(t, [2n, 1n]);
    hash.update(t + ',2,1\n');
  }
  const quarterSha256 = hash.digest('hex');
  mock.intrahour.mockReturnValue({ pools });
  mock.read.mockImplementation((path: string) => {
    if (path === 'docs/reports/smart-execution/summary.json') return JSON.stringify({ rates, quarterSha256 });
    const extension = /^tests\/fixtures\/bot-trading\/xorDaiSmart(Timing|Six|Eight)20261216\.json$/.exec(path);
    if (!extension) throw new Error('Unexpected input');
    return JSON.stringify({ quarter: extension[1] });
  });
  // Refuse 60 starts, four of them on the disjoint calendar.
  let index = 0;
  mock.review.mockImplementation(() =>
    ++index >= 2 && index <= 61 ? { rejection: 'impact-limit' } : { impactLimit: '5' }
  );
});

it('reviews each opening once and reuses the final phase-zero grant for the timing tape', () => {
  const data = cohortPanels();
  expect(mock.panels).toHaveBeenCalledExactlyOnceWith('smart-ten-forward');
  expect(mock.intrahour).toHaveBeenCalledExactlyOnceWith(15, 'Timing', 'Six', 'Eight', 'Nine', 'Ten');
  expect(data.pools.size).toBe(1341);
  expect(data.pools.has(start - HOUR / 4)).toBe(false);
  expect(data.rates).toEqual(rates);
  expect(data.strategy.quotePolicy).toBe('smart-v22');
  expect(data.grants).toHaveLength(177);
  expect(data.latest).toBe(data.grants.at(-1));
  expect(data.latest).toMatchObject({ panel: 'recent', phase: 0, startMs: start });
  expect(mock.review).toHaveBeenCalledTimes(data.grants.length);
  for (const [i, g] of data.grants.entries()) {
    const [review, strategy, fees] = mock.review.mock.calls[i];
    expect(strategy).toBe(data.strategy);
    expect(fees).toBe(data.rates);
    expect(review.timestamps).toHaveLength(PRIOR + 1);
    expect(review.timestamps.at(-1)).toBe(g.startMs);
    expect(g.market.timestamps).toHaveLength(PRIOR + HOURS);
    expect(g.market.timestamps[PRIOR]).toBe(g.startMs);
  }
});
it('rejects a missing quarter before any launch review', () => {
  pools.delete(start + HOUR / 4);
  expect(cohortPanels).toThrow(/Missing timing/);
  expect(mock.review).not.toHaveBeenCalled();
});
it('rejects a single changed reserve in the timing tape', () => {
  pools.set(end, [3n, 1n]);
  expect(cohortPanels).toThrow(/Historical timing/);
  expect(mock.review).not.toHaveBeenCalled();
});
it('rejects changed fee terms before assembling the timing tape', () => {
  mock.read.mockReturnValueOnce(JSON.stringify({ rates: { ...rates, networkFeeXor: '0.02' } }));
  expect(cohortPanels).toThrow();
  expect(mock.intrahour).not.toHaveBeenCalled();
});
