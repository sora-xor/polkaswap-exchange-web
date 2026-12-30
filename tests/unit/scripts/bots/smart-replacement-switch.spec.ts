// @vitest-environment node
/** Reconcile separate receipt histories against the primary replay. */
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { it, vi } from 'vitest';
import { MODES } from '../../../../scripts/bots/smart-replacement-validation';
import { replacementSwitch } from '../../../../scripts/bots/smart-replacement-switch';

it('matches each constant path to the rolling replay on both calendars', () => {
  const root = 'docs/reports/smart-replacement/';
  const rows: ReturnType<typeof replacementSwitch> = JSON.parse(readFileSync(root + 'switch.json', 'utf8'));
  const study = JSON.parse(readFileSync(root + 'replacement/summary.json', 'utf8')).replacement.scenarios;
  const previous = JSON.parse(readFileSync('docs/reports/smart-unwind/screen/summary.json', 'utf8')).screen.scenarios;
  assert.deepEqual(
    rows.map((r) => r.scenario),
    ['direct', 'delay', 'delayHalf', 'fastFirst', 'slowFirst']
  );
  for (const r of rows) {
    for (const calendar of ['primary', 'daily'] as const) {
      const { baseline, candidate } = r[calendar];
      assert.equal(baseline.grants, calendar === 'daily' ? 177 : 14);
      assert.equal(candidate.refused, calendar === 'daily' ? 60 : 4);
      assert.equal(candidate.accepted, baseline.accepted);
      if (['direct', 'delay', 'delayHalf'].includes(r.scenario)) {
        assert.deepEqual(baseline, previous[r.scenario][calendar].candidate);
        assert.deepEqual(candidate, study[r.scenario][calendar].candidate);
      }
    }
  }
});

type SwitchPoint = {
  firstFast: number;
  fastExits: number;
  missed: number;
  afterSwitch: number;
  deferredAfterSwitch: number;
  baseline: ReturnType<typeof replacementSwitch>[number]['primary']['baseline'];
  candidate: ReturnType<typeof replacementSwitch>[number]['primary']['candidate'];
};
it.each(MODES)('reconciles every possible hourly acceleration for %s and counts only real missed exits', (mode) => {
  const transitions = (folder: string): SwitchPoint[] =>
    JSON.parse(readFileSync('docs/reports/smart-' + folder + '/transitions.json', 'utf8'));
  const previous = transitions('unwind/screen');
  const actual = transitions('replacement/' + mode);
  assert.equal(actual.length, 337);
  for (const [i, r] of actual.entries()) {
    assert.equal(r.firstFast, i);
    assert.deepEqual(r.baseline, previous[i].baseline);
    assert.equal(r.candidate.grants, 14);
    assert.equal(r.candidate.accepted, 10);
    assert(0 <= r.missed && r.missed <= r.fastExits && r.fastExits <= r.afterSwitch);
    assert(r.missed <= r.deferredAfterSwitch && r.deferredAfterSwitch <= r.afterSwitch);
    if (i === 336) assert.equal(r.afterSwitch, 0);
    // A wait requires both a failed sale and a later quote. No such retry
    // can occur when the account had immediate inclusion from its start.
    if (!i) assert.equal(r.deferredAfterSwitch, 0);
  }
});

/** Synthetic approvals exercise alternating inclusion and the actual history reset boundary. */
const simulation = vi.hoisted(() => {
  const hour = 3600000;
  const makePanel = (count: number, end: number, digest: string) => ({
    timestamps: Array.from({ length: count }, (_, i) => end - (count - i - 1) * 336 * hour),
    digest,
  });
  const panels = {
    older: makePanel(88, Date.UTC(2025, 1, 1), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9'),
    recent: makePanel(
      89,
      Date.UTC(2026, 11, 16, 6),
      '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd'
    ),
  };
  type Panel = typeof panels.older;
  const calendar = (m: Panel) => m.timestamps.map((_, index) => ({ index, phase: 0 }));
  const boundedMarket = (m: Panel, index: number) => ({ at: m.timestamps[index], index });
  type Options = {
    production: { inclusionMinutes: number };
    bidObservations: { failed: boolean }[];
    exitDepthPercent: bigint;
  };
  const replay =
    (miss: boolean) =>
    (
      market: { at: number; index: number },
      _s: unknown,
      _a: number,
      _b: number,
      _rates: unknown,
      _c: unknown,
      options: Options
    ) => {
      const {
        bidObservations: history,
        production: { inclusionMinutes: minutes },
      } = options;
      assert.equal(history.length, market.index === 0 || market.index === 2 ? 0 : 1);
      if (history.length) assert.equal(history[0].failed, miss);
      const quotedAt = market.at + hour;
      const order = { side: 'buy', quotedAt, timestamp: quotedAt + minutes * 60000 };
      return {
        fills: miss ? [] : [order],
        failedFills: miss ? [{ ...order, reason: 'failed' }] : [],
        slow: Number(minutes === 60),
        half: Number(options.exitDepthPercent === 50n),
      };
    };
  return { panels, calendar, boundedMarket, replay };
});
vi.mock('../../../../scripts/bots/smart-validation-replay', () => ({
  calendar: simulation.calendar,
  boundedMarket: simulation.boundedMarket,
  validationCandidate: () => ({}),
  CASH: { slow: 0, half: 0 },
  HOURS: 336,
  PRIOR: 0,
  panelDigest: (m: { digest: string }) => m.digest,
}));
vi.mock('../../../../scripts/bots/super-smart-compare', () => ({
  comparisonPanels: () => simulation.panels,
  smartTenForwardObservation: () => ({ fees: {} }),
}));
vi.mock('../../../../scripts/bots/super-smart-forward', () => ({
  launchReview: (m: { index: number }) => (m.index === 1 ? { rejection: 'skip' } : { impactLimit: '5' }),
}));
vi.mock('../../../../scripts/bots/smart-execution', () => ({ executionResult: (r: unknown) => r }));
vi.mock('../../../../scripts/bots/smart-unwind-ledger', () => ({
  withUnwindLedger: (fn: (r: unknown) => unknown) => fn(simulation.replay(false)),
}));
vi.mock('../../../../scripts/bots/smart-replacement-ledger', () => ({
  withReplacementLedger: (fn: (r: unknown) => unknown) => fn(simulation.replay(true)),
}));
vi.mock('../../../../scripts/bots/smart-execution-metrics', () => ({
  executionMetrics: (rows: { baseline: { slow: number; half: number }; candidate: { slow: number; half: number } }[]) =>
    rows.reduce(
      ([slow, half], { baseline, candidate }) => {
        assert.equal(baseline.slow, candidate.slow);
        assert.equal(baseline.half, candidate.half);
        return [slow + candidate.slow, half + candidate.half];
      },
      [0, 0]
    ),
}));
it('resets histories per policy and panel, counting a refused start in alternating clock parity', () => {
  const rows = replacementSwitch();
  assert.deepEqual(
    rows.map((r) => r.daily),
    [
      [0, 0],
      [175, 0],
      [175, 175],
      [86, 0],
      [89, 0],
    ]
  );
});
