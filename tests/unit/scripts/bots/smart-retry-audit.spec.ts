// @vitest-environment node
/** Synthetic receipts and calendar pairs, plus an independent postscore reconstruction. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { recoveryBounds, compareRetries, retryAudit, saleEpisodes } from '../../../../scripts/bots/smart-retry-audit';
import { toCodec } from '@/features/bot-trading/amounts';

const hour = 3_600_000;
const header =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';
const inventory =
  'startUtc,phase,scenario,arm,episodes,unresolved,exposedMs,postFailureLongestMs,postFailureRecovered,postFailureRecoveryMs,postFailureSoldAtLoss,failedBuys,failedSells,pending';
const flat = '0,0,0,0,0,0,false,0,false';
type Trace = Parameters<typeof saleEpisodes>[0];
type Action = 'buy' | 'miss' | 'stale' | 'failed' | 'partial' | 'close' | 'pending';

/** A submitted buy costs 1 XOR. All settled attempts cost 0.1 XOR each in network fees. */
function stream(arm = 'wait', phase = 0, scenario = 'delay') {
  const t: Trace = {
    arm,
    scenario,
    phase,
    startMs: phase * 24 * hour,
    panel: 'older',
    events: [],
    fills: [],
    failed: [],
    heldDai: '0',
  };
  const add = (at: number, action: Action, proceeds = '1.5') => {
    const side = action === 'buy' || action === 'miss' ? 'buy' : 'sell';
    const input = side === 'buy' ? '1' : action === 'partial' ? '5' : t.heldDai;
    const output = side === 'buy' ? '10' : proceeds;
    const quotedAt = at * hour;
    const receipt = { side, quotedAt, timestamp: quotedAt + (scenario === 'direct' ? 0 : hour), fee: '0.1' } as const;
    t.events.push({
      side,
      action: 'submit',
      at: quotedAt,
      minimum: toCodec(output, 18),
      input: toCodec(input, 18),
      fee: toCodec('0.1', 18),
    });
    if (action === 'pending') return;
    if (action === 'stale' || action === 'failed' || action === 'miss') {
      t.failed.push({ ...receipt, reason: action === 'failed' ? 'failed' : 'slippage' });
      return;
    }
    t.fills.push({
      ...receipt,
      input,
      output,
      swapFeeXor: '0.05',
      ...(action === 'partial' && { partial: true as const }),
    });
    t.heldDai = side === 'buy' ? '10' : action === 'partial' ? '5' : '0';
  };
  return { t, add };
}

it('synthetic partial sales and repeated stale minima stay in the same episode until fully sold', () => {
  const { t, add } = stream();
  add(0, 'miss');
  add(2, 'buy');
  add(4, 'stale');
  add(7, 'failed');
  add(9, 'partial', '0.7');
  add(12, 'stale');
  add(14, 'close', '0.999999999999999999');
  add(16, 'buy');
  add(18, 'failed');
  add(20, 'close', '1.3');
  const r = saleEpisodes(t);
  assert.equal(r.episodes.length, 2);
  const [first, second] = r.episodes;
  assert.equal(first.cause, 'stale');
  assert.deepEqual(
    first.retries.map((e) => e.outcome),
    ['failed', 'partial', 'stale', 'closed']
  );
  assert.equal(first.firstRetryHours, 2);
  assert.equal(first.exposureHours, 10);
  assert.equal(first.outcome, 'soldAtLoss');
  assert.equal(first.closedNetXor, '-0.000000000000000001');
  assert.equal(second.outcome, 'recovered');
  assert.equal(second.exposureHours, 2);
  assert.equal(second.closedNetXor, '0');
  assert.equal(r.failedBuys, 1);
  assert.equal(r.cash, -1n);
  assert.equal(r.network, 10n ** 18n);
  assert.equal(r.pool, 25n * 10n ** 16n);
});

it('synthetic unresolved exposure includes the final mark and an uncharged pending retry', () => {
  const { t, add } = stream();
  add(0, 'buy');
  add(330, 'stale');
  t.events.push({ ...t.events[1], at: 332 * hour, action: 'wait' });
  const [before] = saleEpisodes(t).episodes;
  assert.equal(before.firstRetryHours, null);
  assert.equal(before.exposureHours, 5);
  assert.equal(before.outcome, 'censored');
  add(335, 'pending');
  const {
    pending,
    episodes: [after],
    cash,
  } = saleEpisodes(t);
  assert.equal(pending, 1);
  assert.equal(after.exposureHours, 5);
  assert.equal(after.firstRetryHours, 4);
  assert.equal(after.closedNetXor, null);
  assert.deepEqual(
    after.retries.map((r) => [r.outcome, r.feeXor]),
    [['pending', '0']]
  );
  assert.equal(cash, -12n * 10n ** 17n);
});

it('synthetic same-hour receipts require signed terms, matched inventory and a whole position to close', () => {
  const { t, add } = stream('wait', 0, 'direct');
  add(0, 'buy');
  add(1, 'failed');
  add(2, 'close');
  assert.equal(saleEpisodes(t).episodes[0].firstRetryHours, 1);
  assert.throws(() => saleEpisodes({ ...t, heldDai: '1' }), /Held DAI/);
  assert.throws(() => saleEpisodes({ ...t, events: t.events.slice(1) }), /Unmatched submission/);
  assert.throws(
    () => saleEpisodes({ ...t, fills: [t.fills[0], { ...t.fills[1], partial: true }] }),
    /Partial mismatch/
  );
  t.events[2].minimum = toCodec('1.500000000000000001', 18);
  assert.throws(() => saleEpisodes(t), /Below signed minimum/);
});

/** A shared first failure occurs at hour 101. Each paired start is omitted at most once per group. */
function fixtures(arm: 'wait' | 'retry') {
  const csv = [header],
    metrics = [inventory],
    traces: Trace[] = [];
  for (const phase of [0, 1, 2, 3]) {
    const { t, add } = stream(arm, phase);
    const start = new Date(t.startMs).toISOString();
    const id = [start, t.panel, phase, t.scenario];
    const review = phase === 3 ? 'impact-limit' : 'accepted';
    csv.push([...id, 'control', review, flat].join());
    if (phase === 3) {
      csv.push([...id, arm, review, flat].join());
      continue;
    }
    traces.push(t);
    add(80, 'buy');
    const first = phase === 0 || (phase === 1 && arm === 'retry') ? 100 : 120;
    add(first, 'stale');
    const again = arm === 'wait';
    if (again) add(first + 2, 'failed');
    add(first + 4, 'close');
    const amount = again ? '0.1' : '0.2';
    csv.push([...id, arm, review, amount, amount, again ? '0.5' : '0.4', 0, 2, 0, false, again ? 2 : 1, false].join());
    metrics.push([start, phase, t.scenario, arm, 1, 0, 4 * hour, 4 * hour, 1, 4 * hour, 0, 0, again ? 2 : 1, 0].join());
  }
  return { csv: csv.join('\n'), inventory: metrics.join('\n'), traces };
}

it('synthetic paired deletions use the union of first failure hours and preserve refused reviews', () => {
  const wait = fixtures('wait'),
    retry = fixtures('retry');
  retry.traces.reverse();
  const report = compareRetries(wait, retry);
  assert.equal(report.length, 6);
  const [primary, daily] = report.filter((r) => r.scenario === 'delay');
  assert.equal(primary.accepted, 1);
  assert.equal(primary.omitEither.length, 1);
  assert.equal(daily.refused, 1);
  assert.equal(daily.accepted, 3);
  assert.equal(daily.wait.firstStale, 3);
  assert.deepEqual(daily.wait.retries, { submitted: 6, stale: 0, failed: 3, partial: 0, closed: 3, pending: 0 });
  assert.deepEqual(daily.wait.firstRetry, { observed: 3, hours: 3, censored: 0 });
  assert.deepEqual(daily.retry.firstRetry, { observed: 3, hours: 9, censored: 0 });
  assert.deepEqual(daily.wait.recovered, { count: 3, hours: 12 });
  assert.equal(daily.wait.failedRetryFeesXor, '0.3');
  assert.equal(daily.wait.failedSaleFeesXor, '0.6');
  assert.equal(daily.retry.failedSaleFeesXor, '0.3');
  assert.equal(daily.retry.totalFeesXor, '1.2');
  assert.equal(daily.cashDeltaXor, '0.3');
  assert.equal(daily.omitEither.length, 2);
  for (const group of daily.omitEither) {
    assert.equal(group.removed, 2);
    assert.equal(group.kept, 2);
    assert.deepEqual(group.wait, { failures: 2, failedSales: 2, exposureHours: 4 });
    assert.deepEqual(group.retry, { failures: 1, failedSales: 1, exposureHours: 4 });
    assert.equal(group.cashDeltaXor, '0.1');
  }
});

it('synthetic calendar audits reject inventory and control drift, missing traces and fee errors', () => {
  const a = fixtures('wait'),
    b = fixtures('retry');
  assert.throws(
    () => compareRetries(a, { ...b, inventory: b.inventory.replace(String(4 * hour), '0') }),
    /Inventory mismatch exposedMs/
  );
  assert.throws(
    () => compareRetries(a, { ...b, csv: b.csv.replace('control,accepted,0', 'control,accepted,1') }),
    /Different controls/
  );
  assert.throws(() => compareRetries(a, { ...b, csv: b.csv.replace(',0.4,', ',0.3,') }), /Fee mismatch/);
  assert.throws(() => compareRetries(a, { ...b, traces: b.traces.slice(1) }), /Missing evidence/);
  assert.throws(() => compareRetries(a, { ...b, traces: b.traces.concat(b.traces[0]) }), /duplicate trace/);
});

it('reconstructs the archived report on six paired calendars', () => {
  const rows = retryAudit();
  assert.deepEqual(rows, JSON.parse(readFileSync('docs/reports/smart-retry/retry-audit.json', 'utf8')));
  for (const row of rows) {
    for (const side of [row.wait, row.retry]) {
      assert.equal(side.episodes, side.recovered.count + side.soldAtLoss.count + side.censored.count);
      assert.equal(side.failedSales, side.episodes + side.retries.stale + side.retries.failed);
      assert.equal(side.exposureHours, side.recovered.hours + side.soldAtLoss.hours + side.censored.hours);
    }
    assert(row.omitEither.every((g) => g.kept >= row.refused && g.kept + g.removed === row.scheduled));
  }
});

it('bounds recovery and holding time without treating a realized loss as a possible future recovery', () => {
  const observations = [
    { outcome: 'recovered', exposureHours: 24 },
    { outcome: 'recovered', exposureHours: 25 },
    { outcome: 'soldAtLoss', exposureHours: 12 },
    { outcome: 'censored', exposureHours: 6 },
    { outcome: 'censored', exposureHours: 24 },
  ] as const;
  assert.deepEqual(recoveryBounds(observations, 24), {
    hours: 24,
    episodes: 5,
    lost: 1,
    unknown: 1,
    minimumRecoveries: 1,
    maximumRecoveries: 2,
    minimumHoldingHours: 90,
    maximumHoldingHours: 108,
  });
  assert.throws(() => recoveryBounds(observations, 0));
});
