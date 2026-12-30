// @vitest-environment node
/** Generated account records and synthetic execution clocks only. */
import assert from 'node:assert/strict';
import { it, vi } from 'vitest';
import { fromCodec, toCodec } from '@/features/bot-trading/amounts';
import { calibrateLegs } from '../../../../scripts/bots/smart-calibrate-legs';

const hour = 3_600_000;
const unit = 10n ** 18n;
const signed = {
  at: hour,
  side: 'buy',
  action: 'submit',
  input: String(unit),
  minimum: '1004950000000000000',
  fee: String(unit / 100n),
};
const panel = {
  timestamps: Array.from({ length: 1000 }, (_, i) => (i - 502) * hour),
  xorReserves: Array<bigint>(1000).fill(99n * unit),
  tokenReserves: Array.from({ length: 1000 }, (_, i) => (i < 503 ? 100n : 101n) * unit),
};
const control = {
  bidReceipt: 2 * hour,
  closeAt: 5 * hour,
  actualXor: '0.1',
  outcome: 'won' as const,
  failedSales: 0,
  failedAt: [],
  staleThenWon: false,
};
const stale = { ...control, actualXor: '-0.01', outcome: 'stale' as const, closeAt: null };
const flags = {
  changeOrder: false,
  changeControl: false,
  changeRapid: false,
  changeSpeed: false,
  skipSplit: false,
  mixed: false,
  reprice: false,
};
const invoked: string[] = [];
type Simulated = {
  production: { inclusionMinutes: number; byClose: Map<number, { inclusionMinutes: number }> };
  observeOpportunity: (e: typeof signed) => void;
};
/** Simulate a clock change while retaining the original quote. */
function run(
  _market: unknown,
  _strategy: unknown,
  _from: number,
  _to: number,
  _rates: unknown,
  _prefix: unknown,
  opts: Simulated
) {
  const [[at, { inclusionMinutes: bid }]] = opts.production.byClose;
  const after = opts.production.inclusionMinutes;
  opts.observeOpportunity({ ...signed, at, input: !bid && flags.changeOrder ? '2' : signed.input });
  const receipt = { ...control, bidReceipt: at + (bid ? hour : 0), closeAt: at + (after ? 4 : 3) * hour };
  return { fills: [flags.changeControl ? stale : receipt] };
}
/** Track every strategy replayed by the audit. */
function ledger(work: (replay: typeof run) => unknown, mode: string) {
  invoked.push(mode);
  return work(run);
}
vi.mock('../../../../scripts/bots/smart-horizon-ledger', () => ({}));
vi.mock('../../../../scripts/bots/smart-calibrate-ledger', () => ({
  withCalibrateLedger: (work: Parameters<typeof ledger>[0], mode: string) => ledger(work, mode),
}));
vi.mock('../../../../scripts/bots/smart-unwind-ledger', () => ({
  withUnwindLedger: (work: Parameters<typeof ledger>[0], mode: string) => ledger(work, mode),
}));
vi.mock('../../../../scripts/bots/smart-surge-ledger', () => ({}));
vi.mock('../../../../scripts/bots/smart-split-ledger', () => ({
  withSplitLedger: (work: Parameters<typeof ledger>[0], mode: string) => ledger(work, mode),
}));
vi.mock('../../../../scripts/bots/smart-horizon-attribution', () => ({}));
vi.mock('../../../../scripts/bots/smart-rebound-entry', () => ({
  addedReceipt: (_: unknown, data: { fills: (typeof control)[] }) => data.fills[0],
}));
vi.mock('../../../../scripts/bots/smart-validation-replay', () => ({
  HOURS: 336,
  HOUR: 3_600_000,
  PRIOR: 502,
  panelDigest: (m: { digest: string }) => m.digest,
  units: (v: string) => (v.startsWith('-') ? -BigInt(toCodec(v.slice(1), 18)) : BigInt(toCodec(v, 18))),
  xor: (n: bigint) => (n < 0n ? '-' : '') + fromCodec(String(n < 0n ? -n : n), 18),
  validationCandidate: () => ({}),
  boundedMarket: () => ({}),
}));
vi.mock('../../../../scripts/bots/super-smart-compare', () => ({
  comparisonPanels: () => ({
    older: { ...panel, digest: '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9' },
    recent: { ...panel, digest: '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd' },
  }),
  smartTenForwardObservation: () => ({ fees: { swapFeePercent: '0' } }),
}));
vi.mock('../../../../scripts/bots/super-smart-forward', () => ({ launchReview: () => ({ impactLimit: '5' }) }));
vi.mock('../../../../scripts/bots/smart-surge-attribution', () => ({}));
vi.mock('../../../../scripts/bots/smart-calibrate-attribution', () => ({
  calibrateFiles: (_: string, arm: string) => {
    const later = flags.reprice && arm === 'calibrate';
    const at = later ? 2 * hour : hour;
    const opening = {
      at,
      action: 'opening',
      ...((arm === 'splitBoth' || (flags.mixed && arm === 'calibrate')) && {
        split: { add: false, hourBps: 99, rapid: true },
      }),
      ...(arm.startsWith('calibrate')
        ? {
            calibrate: {
              rapid: !later && !flags.changeRapid,
              hourBps: later ? 0 : flags.changeSpeed ? -99 : 99,
              add: arm !== 'calibrateSale',
            },
          }
        : {}),
    };
    const idle = flags.skipSplit && arm === 'splitBoth';
    const delayed = ['delay', 'delayHalf'].flatMap((scenario) =>
      Array.from({ length: 117 }, (_, i) => ({
        arm,
        scenario,
        panel: 'older',
        startMs: i * hour,
        phase: i < 10 ? 0 : 1,
        history: [],
        failed: [],
        decisions: i || idle ? [] : [opening],
        events: i || idle ? [] : [{ ...signed, at }],
        fills: i || idle ? [] : [{ ...control, bidReceipt: at + hour, closeAt: at + 4 * hour }],
      }))
    );
    return { fills: JSON.stringify([...delayed, ...Array.from({ length: 207 }, () => ({ arm, scenario: 'other' }))]) };
  },
}));

it('replays four synthetic clocks on both depths for every arm and verifies the rapid move', () => {
  invoked.length = 0;
  const reports = calibrateLegs('synthetic');
  assert.deepEqual(invoked, ['screen', 'splitBoth', 'calibrateEntry', 'calibrateSale', 'calibrate']);
  assert.equal(reports.length, 10);
  for (const report of reports) {
    assert.equal(report.rows[0].hourBps, 99);
    assert.equal(report.disjoint.all.bids, 1);
    assert.equal(report.daily.rapid.bids, 1);
    assert.equal(report.daily.quiet.bids, 0);
    assert.equal(report.daily.added.bids, Number(['calibrateEntry', 'calibrate'].includes(report.arm)));
    assert.equal(report.daily.all.saleDelay.exposureHours, 1);
    assert.equal(report.daily.all.buyDelay.exposureHours, -1);
    assert.equal(report.daily.vsScreen.sameBid, 1);
    assert.equal(report.daily.vsSplit.sameBidEffect.cashXor, '0');
  }
  assert.doesNotThrow(() => JSON.stringify(reports));
});
it('rejects changes to the signed order, observed control or rapid signal', () => {
  for (const flag of ['changeOrder', 'changeControl', 'changeRapid', 'changeSpeed', 'mixed'] as const) {
    flags[flag] = true;
    try {
      assert.throws(() => calibrateLegs('synthetic'));
    } finally {
      flags[flag] = false;
    }
  }
});

it('retains the original Screen admission when the Split comparator stays idle', () => {
  flags.skipSplit = true;
  try {
    const rows = calibrateLegs('synthetic').filter((r) => r.arm === 'calibrate');
    assert.equal(rows.length, 2);
    for (const { daily, disjoint } of rows) {
      assert.equal(daily.vsSplit.onlyHere, 1);
      assert.equal(daily.vsSplit.rapidOnlyHere, 1);
      assert.equal(disjoint.vsScreen.sameBid, 1);
      assert.equal(disjoint.vsSplit.neither, 9);
    }
  } finally {
    flags.skipSplit = false;
  }
});

it('attributes a one-hour deferral to a later quiet bid on the same grant', () => {
  flags.reprice = true;
  try {
    const rows = calibrateLegs('synthetic').filter((r) => r.arm === 'calibrate');
    assert.equal(rows.length, 2);
    for (const { disjoint } of rows) {
      assert.equal(disjoint.quiet.bids, 1);
      assert.equal(disjoint.rapid.bids, 0);
      assert.equal(disjoint.vsSplit.later, 1);
      assert.equal(disjoint.vsSplit.rapidRemoved, 1);
      assert.equal(disjoint.vsSplit.onlyHere, 0);
      assert.equal(disjoint.vsScreen.sameBid, 0);
    }
  } finally {
    flags.reprice = false;
  }
});
