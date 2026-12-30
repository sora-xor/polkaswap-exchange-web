// @vitest-environment node
/** Synthetic decisions and delayed receipts, with a separate archived calibration check. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import { calibrateFirst, regimeCalibration, vetoEvidence } from '../../../../scripts/bots/smart-regime-calibration';

const hour = 3_600_000;
const units = (s: string) => toCodec(s, 18);
type Trace = Parameters<typeof calibrateFirst>[0][number];

/** A delayed opening spends 1 XOR for 10 DAI. Each receipt pays 0.1 XOR. */
function fixture(phase = 0, first = 0, day = 0) {
  const startMs = phase * 24 * hour;
  const at = startMs + first * hour;
  const forecast = {
    state: { hour: 0, day, week: 0, rank: 5000 },
    horizon: 7,
    offsets: [24, 48, 72, 96],
    full: { stale: 1, sold: 2, failures: 1, cash: '10', robust: '5' },
    half: { stale: 1, sold: 1, failures: 2, cash: '3', robust: '1' },
  };
  const idea = {
    action: 'opening',
    at,
    admitted: true,
    input: units('1'),
    fee: units('0.1'),
    minimum: units('10'),
    forecast,
  };
  const t: Trace = {
    startMs,
    phase,
    arm: 'regime',
    scenario: 'delay',
    events: [],
    decisions: [idea],
    fills: [],
    failed: [],
  };
  const submit = (
    offset: number,
    side: 'buy' | 'sell',
    input: string,
    output: string,
    result: 'partial' | 'filled' | 'slippage' | 'failed' | 'pending' = 'filled'
  ) => {
    const quotedAt = at + offset * hour;
    const fee = '0.1';
    t.events.push({
      action: 'submit',
      at: quotedAt,
      side,
      input: units(input),
      fee: units(fee),
      minimum: units(output),
    });
    const receipt = { side, quotedAt, timestamp: quotedAt + hour, fee };
    if (result === 'pending') return;
    if (result === 'slippage' || result === 'failed') t.failed.push({ ...receipt, reason: result });
    else
      t.fills.push({
        ...receipt,
        input,
        output,
        swapFeeXor: '0.02',
        ...(result === 'partial' && { partial: true as const }),
      });
  };
  return { t, submit, idea, forecast };
}

it('prices the first lot through its inclusive receipt deadline, charging each failed and partial sale once', () => {
  for (const amount of ['0.7', '0.700000000000000001']) {
    const { t, submit } = fixture();
    submit(0, 'buy', '1', '10');
    submit(2, 'sell', '10', '2', 'slippage');
    submit(4, 'sell', '4', '0.7', 'partial');
    submit(6, 'sell', '6', amount);
    const [row] = calibrateFirst([t]);
    assert.equal(row.matched, 1);
    assert.equal(row.stale.positives, 0);
    assert.equal(row.profitable.positives, amount === '0.7' ? 0 : 1);
    assert.equal(row.byDay.flat.profitable.n, 1);
    t.decisions[0].forecast!.horizon = 6;
    assert.equal(calibrateFirst([t])[0].profitable.positives, 0);
  }
});

it('keeps failed first bids stale even after a later profitable retry and ignores repeat sales after closure', () => {
  for (const reason of ['failed', 'slippage'] as const) {
    const { t, submit } = fixture();
    submit(0, 'buy', '1', '10', reason);
    submit(2, 'buy', '1', '10');
    submit(4, 'sell', '10', '3');
    const [row] = calibrateFirst([t]);
    assert.equal(row.stale.positives, 1);
    assert.equal(row.profitable.positives, 0);
  }
  const { t, submit } = fixture();
  submit(0, 'buy', '1', '10');
  submit(2, 'sell', '10', '1.21');
  submit(4, 'buy', '1', '10');
  submit(6, 'sell', '10', '0.2');
  assert.equal(calibrateFirst([t])[0].profitable.positives, 1);
});

it('scores each supported quote once, with a common baseline, horizon and day groups on each calendar', () => {
  const primary = fixture(0, 1, -10),
    other = fixture(1, 1, 10);
  primary.submit(0, 'buy', '1', '10', 'slippage');
  other.submit(0, 'buy', '1', '10');
  other.submit(2, 'sell', '10', '1.4');
  other.forecast.full.stale = 0;
  other.forecast.full.sold = 3;
  other.forecast.half.stale = 0;
  const traces = [primary.t, other.t].flatMap((t) =>
    ['delay', 'delayHalf', 'direct', 'unrelated'].map((scenario) => ({ ...t, scenario }))
  );
  const report = regimeCalibration((path, encoding) => {
    assert.equal(path, 'docs/reports/smart-regime/fills.json');
    assert.equal(encoding, 'utf8');
    return JSON.stringify(traces);
  });
  assert.equal(report.length, 4);
  const [first, daily, half, halfDaily] = report;
  assert.equal(first.daily, false);
  assert.equal(first.scenario, 'delay');
  assert.equal(first.stale.n, 1);
  assert.equal(daily.daily, true);
  assert.equal(daily.byDay.negative.stale.observed, 1);
  assert.equal(daily.byDay.positive.profitable.observed, 1);
  assert.equal(daily.byDay.flat.stale.brier, null);
  assert.deepEqual(daily.stale, {
    n: 2,
    positives: 1,
    observed: 0.5,
    predicted: 0.125,
    brier: 0.28125,
    baselineBrier: 0.25,
  });
  assert.deepEqual(daily.profitable, {
    n: 2,
    positives: 1,
    observed: 0.5,
    predicted: 0.625,
    brier: 0.15625,
    baselineBrier: 0.25,
  });
  assert.equal(half.scenario, 'delayHalf');
  assert.equal(half.depth, 'half');
  assert.equal(half.profitable.predicted, 0.25);
  assert.equal(halfDaily.profitable.brier, 0.3125);
  assert.deepEqual(JSON.parse(JSON.stringify(report)), report);
});

it('keeps declined, unsent and mismatched forecasts outside the observed sample and matches the selected terms', () => {
  const { t, submit, idea } = fixture();
  submit(0, 'buy', '1', '10');
  submit(2, 'sell', '3', '2', 'partial');
  t.decisions.push(
    { ...idea, admitted: false, at: idea.at - hour },
    { ...idea, input: units('1.1') },
    { ...idea, minimum: units('9') },
    { ...idea, fee: units('0.2') },
    { ...idea, at: idea.at + hour },
    { ...idea, action: 'repeat' }
  );
  t.events.unshift({ ...t.events[0], action: 'wait' });
  const unsent = fixture(1),
    unforecasted = fixture(2);
  unforecasted.submit(0, 'buy', '1', '10');
  unforecasted.t.decisions = [];
  const [, row] = calibrateFirst([t, unsent.t, unforecasted.t]);
  assert.equal(row.forecasts, 7);
  assert.equal(row.declined, 1);
  assert.equal(row.matched, 1);
  assert.equal(row.unmatched, 6);
  assert.equal(row.unmatchedWithoutDecline, 5);
  assert.equal(row.submitted, 2);
  assert.equal(row.unforecastedBids, 1);
  assert.equal(row.profitable.n, 1);
  assert.equal(row.profitable.observed, 0); // Positive proceeds on a partial sale leave inventory open.
});

it('does not impute probabilities for empty support or label unresolved outcomes before their deadlines', () => {
  const empty = fixture(0),
    pending = fixture(1, 335),
    truncated = fixture(2, 334);
  empty.submit(0, 'buy', '1', '10');
  empty.forecast.offsets = [];
  empty.forecast.full.stale = empty.forecast.full.sold = 0;
  pending.submit(0, 'buy', '1', '10', 'pending');
  truncated.submit(0, 'buy', '1', '10');
  const [, row] = calibrateFirst([empty.t, pending.t, truncated.t]);
  assert.equal(row.matched, 3);
  assert.equal(row.noSupport, 1);
  assert.equal(row.missingReceipt, 1);
  assert.equal(row.censored, 1);
  assert.equal(row.stale.n, 1);
  assert.deepEqual(row.profitable, {
    n: 0,
    positives: 0,
    predicted: null,
    observed: null,
    brier: null,
    baselineBrier: null,
  });
});

it('rejects inconsistent evidence and invalid forecast counts', () => {
  const { t, submit, idea } = fixture();
  submit(0, 'buy', '1', '10');
  submit(2, 'sell', '10', '1.5');
  const [buy, sell] = t.fills;
  assert.throws(() => calibrateFirst([t, t]), /duplicate trace/);
  assert.throws(() => calibrateFirst([{ ...t, decisions: [idea, idea] }]), /Multiple matching/);
  assert.throws(() => calibrateFirst([{ ...t, fills: [buy] }]), /Unmatched receipt/);
  assert.throws(() => calibrateFirst([{ ...t, fills: [buy, { ...sell, quotedAt: hour }] }]), /Unmatched receipt/);
  assert.throws(() => calibrateFirst([{ ...t, fills: [buy, { ...sell, fee: '0.2' }] }]), /Fee mismatch/);
  assert.throws(() => calibrateFirst([{ ...t, fills: [buy, { ...sell, output: '1.4' }] }]), /Below signed/);
  assert.throws(() => calibrateFirst([{ ...t, fills: [buy, { ...sell, partial: true }] }]), /Partial mismatch/);
  idea.forecast.full.sold = 4;
  assert.throws(() => calibrateFirst([t]), /Invalid path counts/);
});

it('checks vetoed bids against identical Wait signatures, keeping replacements separate', () => {
  const before = fixture(),
    after = fixture();
  before.t.arm = 'wait';
  before.submit(0, 'buy', '1', '10');
  before.submit(2, 'sell', '10', '2');
  after.t.decisions = [{ ...after.idea, admitted: false, staleVeto: true }];
  const audit = () => vetoEvidence([before.t], [after.t])[0];
  assert.equal(audit().matched, 1);
  assert.equal(audit().stayedIdle, 1);
  assert.equal(audit().waitProfitable.positives, 1);
  assert.equal(audit().waitStale.positives, 0);
  after.submit(3, 'buy', '1', '10', 'slippage');
  assert.equal(audit().laterFailure, 1);
  after.t.decisions[0].minimum = units('9');
  assert.equal(audit().matched, 0);
  assert.throws(() => vetoEvidence([before.t, before.t], [after.t, after.t]));
});

it('reconciles all delayed forecast labels and veto matches with the frozen replays', () => {
  const read = (name: string, arm = 'regime') =>
    JSON.parse(readFileSync('docs/reports/smart-' + arm + '/' + name + '.json', 'utf8'));
  const forecast = regimeCalibration();
  const matches = vetoEvidence(read('fills', 'wait'), read('fills'));
  assert.deepEqual(forecast, read('calibration'));
  assert.deepEqual(matches, read('vetoes'));
  for (const f of forecast) {
    assert.equal(f.matched + f.unforecastedBids, f.submitted);
    assert.equal(f.unmatched + f.matched, f.forecasts);
    assert.equal(f.stale.n + f.noSupport + f.missingReceipt, f.matched);
    assert.equal(f.profitable.n + f.censored, f.stale.n);
  }
});
