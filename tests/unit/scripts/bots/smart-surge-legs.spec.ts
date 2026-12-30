// @vitest-environment node
/** Generated account records and synthetic execution clocks only. */
import assert from 'node:assert/strict';
import { expect, it, vi } from 'vitest';
import { fromCodec, toCodec } from '@/features/bot-trading/amounts';
import { delayEffect, matchBids, surgeLegs } from '../../../../scripts/bots/smart-surge-legs';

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
const open = {
  ...control,
  actualXor: '-1.02',
  outcome: 'open' as const,
  closeAt: null,
  failedSales: 1,
  failedAt: [3 * hour],
};
const row = {
  start: 0,
  phase: 0,
  at: hour,
  input: signed.input,
  fee: signed.fee,
  minimum: signed.minimum,
  rapid: true,
  hourBps: 99,
  added: false,
  branches: {
    both: open,
    buy: control,
    sale: { ...control, bidReceipt: hour },
    neither: { ...control, bidReceipt: hour },
  },
};
const flags = { changeOrder: false, changeControl: false, changeRapid: false };
const invoked: string[] = [];
type Simulated = {
  production: { inclusionMinutes: number; byClose: Map<number, { inclusionMinutes: number }> };
  observeOpportunity: (e: typeof signed) => void;
};
function run(
  _market: unknown,
  _strategy: unknown,
  _from: number,
  _to: number,
  _rates: unknown,
  _prefix: unknown,
  opts: Simulated
) {
  const bid = opts.production.byClose.get(hour)!.inclusionMinutes;
  const after = opts.production.inclusionMinutes;
  opts.observeOpportunity(!bid && flags.changeOrder ? { ...signed, input: '2' } : signed);
  const receipt = { ...control, bidReceipt: bid ? 2 * hour : hour, closeAt: (after ? 5 : 4) * hour };
  return { fills: [flags.changeControl ? stale : receipt] };
}
function ledger(work: (replay: typeof run) => unknown, mode: string) {
  invoked.push(mode);
  return work(run);
}
vi.mock('../../../../scripts/bots/smart-horizon-ledger', () => ({
  withHorizonLedger: (work: Parameters<typeof ledger>[0], mode: string) => ledger(work, mode),
}));
vi.mock('../../../../scripts/bots/smart-unwind-ledger', () => ({
  withUnwindLedger: (work: Parameters<typeof ledger>[0], mode: string) => ledger(work, mode),
}));
vi.mock('../../../../scripts/bots/smart-surge-ledger', () => ({
  withSurgeLedger: (work: Parameters<typeof ledger>[0], mode: string) => ledger(work, mode),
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
vi.mock('../../../../scripts/bots/smart-surge-attribution', () => ({
  surgeFiles: (_: string, arm: string) => {
    const opening = {
      at: hour,
      action: 'opening',
      ...(arm.startsWith('surge')
        ? { surge: { rapid: !flags.changeRapid, hourBps: 99, add: arm !== 'surgeRisk' } }
        : {}),
    };
    const delayed = ['delay', 'delayHalf'].flatMap((scenario) =>
      Array.from({ length: 117 }, (_, i) => ({
        arm,
        scenario,
        panel: 'older',
        startMs: i * hour,
        phase: i < 10 ? 0 : 1,
        history: [],
        failed: [],
        decisions: i ? [] : [opening],
        events: i ? [] : [signed],
        fills: i ? [] : [control],
      }))
    );
    return { fills: JSON.stringify([...delayed, ...Array.from({ length: 207 }, () => ({ arm, scenario: 'other' }))]) };
  },
}));

it('attributes delayed purchases, delayed sales and stale receipts separately through expiry', () => {
  const effect = delayEffect([row], 'sale', 'both');
  expect(effect).toMatchObject({ winsLost: 1, openAdded: 1, failedSales: 1, exposureHours: 330, cashXor: '-1.12' });
  const miss = { ...row, branches: { ...row.branches, both: stale, buy: stale } };
  expect(delayEffect([miss], 'sale', 'both')).toMatchObject({
    exposureHours: -4,
    winsLost: 1,
    cashXor: '-0.11',
    openAdded: 0,
  });
  expect(delayEffect([miss], 'buy', 'both')).toMatchObject({ exposureHours: 0, cashXor: '0' });
  assert.equal(delayEffect([], 'neither', 'both').cashXor, '0');
});

it('separates changed admissions, retiming and size from identical signed bids', () => {
  const earlier = { ...row, start: -hour };
  const onlyHere = { ...row, start: -2 * hour };
  const onlyPrior = { ...row, start: -3 * hour };
  const resized = { ...row, start: -4 * hour };
  const baseline = { ...row, branches: { ...row.branches, both: control } };
  const match = matchBids(
    [row, earlier, onlyHere, resized],
    [onlyPrior, baseline, { ...resized, input: '123' }, { ...earlier, at: 2 * hour, rapid: false }],
    6
  );
  expect(match).toMatchObject({
    neither: 1,
    onlyHere: 1,
    onlyPrior: 1,
    common: 3,
    earlier: 1,
    later: 0,
    rapidAdded: 1,
    changedTerms: 1,
    sameBid: 1,
    sameBidEffect: { cashXor: '-1.12', openAdded: 1, winsLost: 1 },
  });
  assert.throws(() => matchBids([row], [{ ...row, rapid: false }], 1));
  assert.throws(() => matchBids([row, row], [], 2));
});

it('replays four synthetic clocks on both depths for every arm and verifies the rapid move', () => {
  invoked.length = 0;
  const reports = surgeLegs('synthetic');
  assert.deepEqual(invoked, ['screen', 'horizon', 'surgeEntry', 'surgeRisk', 'surge']);
  assert.equal(reports.length, 10);
  for (const report of reports) {
    assert.equal(report.rows[0].hourBps, 99);
    assert.equal(report.disjoint.all.bids, 1);
    assert.equal(report.daily.rapid.bids, 1);
    assert.equal(report.daily.quiet.bids, 0);
    assert.equal(report.daily.added.bids, Number(['surgeEntry', 'surge'].includes(report.arm)));
    assert.equal(report.daily.all.saleDelay.exposureHours, 1);
    assert.equal(report.daily.all.buyDelay.exposureHours, -1);
    assert.equal(report.daily.vsScreen.sameBid, 1);
    assert.equal(report.daily.vsHorizon.sameBidEffect.cashXor, '0');
  }
  assert.doesNotThrow(() => JSON.stringify(reports));
});
it('rejects changes to the signed order, observed control or rapid signal', () => {
  for (const flag of ['changeOrder', 'changeControl', 'changeRapid'] as const) {
    flags[flag] = true;
    try {
      assert.throws(() => surgeLegs('synthetic'));
    } finally {
      flags[flag] = false;
    }
  }
});
