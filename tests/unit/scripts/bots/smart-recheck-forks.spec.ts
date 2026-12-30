// @vitest-environment node
/** Synthetic paired grants only. No market replay or scored output is needed. */
import assert from 'node:assert/strict';
import { it } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import { forkSummary, matchFork, recheckForks } from '../../../../scripts/bots/smart-recheck-forks';

const HOUR = 3_600_000;
const at = 50 * HOUR;
const amount = (s: string) => toCodec(s, 18);
const terms = { input: amount('1'), minimum: amount('10'), fee: amount('0.1') };
type Trace = Parameters<typeof matchFork>[0];
type Branch = Parameters<typeof matchFork>[2];

/** A failed immediate bid and a confirmed replacement with an extra base unit of profit. */
function sample() {
  const startMs = HOUR;
  const timing = { state: 'shock', fast: false, incumbent: true };
  const decision = (action: 'pass' | 'now' | 'watch' | 'confirmed', time: number) => ({
    ...terms,
    at: time,
    timing: { ...timing, action },
  });
  const none: Branch = {
    decisions: [decision('pass', at - HOUR)],
    events: [],
    replay: {
      trades: 0,
      fills: [],
      failedFills: [],
      equity: [{ timestamp: startMs + 335 * HOUR, value: '10' }],
      maxImpactPercent: '0.00',
      drawdownPercent: '0.00',
      returnPercent: '0.00',
    },
  };
  const now = structuredClone(none),
    hour = structuredClone(none);
  const buy = { ...terms, side: 'buy', action: 'submit', at, lagMs: 0 } as const;
  now.decisions.push(decision('now', at));
  now.events.push(buy);
  now.replay.failedFills = [
    { side: 'buy', reason: 'slippage', quotedAt: at, decisionAt: at, timestamp: at + HOUR, fee: '0.1' },
  ];
  now.replay.failedSwaps = 1;
  now.replay.failedFeesXor = '0.1';
  now.replay.equity[0].value = '9.9';
  now.replay.drawdownPercent = '1.00';

  const sell = at + 4 * HOUR;
  hour.decisions.push(decision('watch', at), decision('confirmed', at + HOUR));
  hour.events.push(
    { ...buy, at: at + HOUR },
    { ...buy, side: 'sell', at: sell, input: amount('10'), minimum: amount('1.5') }
  );
  const fee = { fee: '0.1', swapFeeXor: '0.01', price: '0.1', impactPercent: '0.20', pnlPercent: '0' };
  hour.replay.fills.push(
    { ...fee, side: 'buy', input: '1', output: '10', quotedAt: at + HOUR, timestamp: at + 2 * HOUR },
    { ...fee, side: 'sell', input: '10', output: '1.500000000000000001', quotedAt: sell, timestamp: sell + HOUR }
  );
  hour.replay.equity[0].value = '10.300000000000000001';
  hour.replay.trades = 2;
  hour.replay.drawdownPercent = '3.14';
  const archive = ({ decisions, events, replay }: Branch): Trace =>
    structuredClone({
      panel: 'older',
      scenario: 'delay',
      phase: 0,
      startMs,
      arm: 'recheck',
      decisions,
      events,
      history: [],
      fills: replay.fills,
      failed: replay.failedFills ?? [],
    });
  const prefix = new Date(startMs).toISOString() + ',older,0,delay,recheck,accepted,';
  return {
    none,
    now,
    hour,
    archive,
    nowCsv: prefix + '-0.1,-0.1,0.1,100,0,0,false,1,false',
    hourCsv: prefix + '0.300000000000000001,0.300000000000000001,0.22,314,2,0,false,0,false',
    noneCsv: prefix + '0,0,0,0,0,0,false,0,false',
  };
}

it('matches the scored branch in either direction and counts failures once', () => {
  const { now, hour, archive, nowCsv, hourCsv } = sample();
  for (const trial of [matchFork(archive(now), nowCsv, now, hour), matchFork(archive(hour), hourCsv, now, hour)]) {
    assert.equal(trial.timing?.at, at);
    assert.equal(trial.cashDeltaXor, '0.400000000000000001');
    assert(trial.now.firstFailed && trial.now.feeOnly && !trial.now.idle);
    assert.equal(trial.hour.attempts, 2);
    assert.equal(trial.hour.closures, 1);
    assert.equal(trial.hour.feesXor, '0.22');
    assert.equal(trial.hour.drawdownBps, 314);
  }
});

it('retains idle approvals and counts a shared event only once on the daily calendar', () => {
  const { none, now, hour, archive, nowCsv, noneCsv } = sample();
  const trial = matchFork(archive(now), nowCsv, now, hour);
  const overlap = { ...trial, phase: 1, startMs: trial.startMs + 24 * HOUR };
  const idle = { ...matchFork(archive(none), noneCsv, none, none), phase: 2, startMs: trial.startMs + 48 * HOUR };
  const [primary, daily] = forkSummary([trial, overlap, idle]).filter((s) => s.scenario === 'delay');
  assert(!primary.daily && daily.daily);
  assert.equal(primary.all.accounts, 1);
  assert.equal(daily.all.accounts, 3);
  assert.equal(daily.all.decisionHours, 1);
  assert.equal(daily.all.confirmedInOneHour, 2);
  assert.equal(daily.all.adaptive.idle, 1);
  assert.equal(daily.noCommitment, 1);
  assert.equal(daily.byState.shock.hourBetter, 2);
  assert.equal(daily.byIncumbent.true.now.feeOnly, 2);
  assert.equal(daily.byFast.false.hour.exitHours, 1);
  assert.equal(daily.byAction.now.cashDeltaXor, '0.800000000000000002');
  assert.throws(() => forkSummary([trial, trial]), /Duplicate paired grant/);
});

it('distinguishes a new unconfirmed watch from a submitted order and rejects stale confirmation records', () => {
  const { now, hour, archive, nowCsv } = sample();
  hour.decisions.pop();
  assert.throws(() => matchFork(archive(now), nowCsv, now, hour), /No fresh confirmation/);
  const { none } = sample();
  const idle = matchFork(archive(now), nowCsv, now, { ...none, decisions: hour.decisions });
  assert(idle.hour.idle && !idle.hour.feeOnly && !idle.hour.pending);
  assert.equal(idle.hour.feesXor, '0');
  assert.equal(idle.cashDeltaXor, '0.1');
});

it('rejects inconsistent choices, signed quotes, receipts and grant economics', () => {
  const { now, hour, archive, nowCsv } = sample();
  const recorded = archive(now);
  assert.throws(() => matchFork(recorded, nowCsv, now, now), /First intervention missing/);
  assert.throws(() => matchFork(recorded, nowCsv + '0', now, hour), /Adaptive economics changed/);
  recorded.failed[0].fee = '1';
  assert.throws(() => matchFork(recorded, nowCsv, now, hour), /Failure mismatch/);
  const changed = archive(now);
  changed.events[0].fee = amount('1');
  assert.throws(() => matchFork(changed, nowCsv, now, hour), /Submitted orders changed/);
  hour.decisions[1].minimum = '1';
  assert.throws(() => matchFork(archive(now), nowCsv, now, hour), /Mismatched initial opportunity/);
});

it('requires a completed adaptive study before loading any replay', () => {
  assert.throws(() => recheckForks('tests/unit/scripts/bots'), /recheck[/\\\\]summary\.json/);
});
