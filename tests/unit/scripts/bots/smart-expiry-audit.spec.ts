// @vitest-environment node
/** Synthetic receipt clocks and injected report readers only. */
import assert from 'node:assert/strict';
import { it } from 'vitest';
import {
  byRemainingHours,
  compareExpiry,
  expiryAudit,
  saleEpisodes,
} from '../../../../scripts/bots/smart-expiry-audit';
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
  assert.equal(first.remainingHours, 331);
  assert.equal(second.remainingHours, 317);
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
  assert.equal(before.remainingHours, 5);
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

/** A shared first failure occurs at hour 101. Each paired start is omitted at most once per group. */
function fixtures(arm: 'wait' | 'expiry') {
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
    const first = phase === 0 || (phase === 1 && arm === 'expiry') ? 100 : 120;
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
    expiry = fixtures('expiry');
  expiry.traces.reverse();
  const report = compareExpiry(wait, expiry);
  assert.equal(report.length, 6);
  const [primary, daily] = report.filter((r) => r.scenario === 'delay');
  assert.equal(primary.accepted, 1);
  assert.equal(primary.omitEither.length, 1);
  assert.equal(daily.refused, 1);
  assert.equal(daily.accepted, 3);
  assert.equal(daily.wait.firstStale, 3);
  assert.equal(daily.wait.remainingHours, 235 + 239 + 263);
  assert.equal(daily.expiry.remainingHours, 235 + 259 + 263);
  assert.deepEqual(
    daily.wait.details.map((e) => e.remainingHours),
    [235, 239, 263]
  );
  assert.equal(daily.expiry.byRemainingHours['>168'].remainingHours, daily.expiry.remainingHours);
  assert.equal(daily.wait.byRemainingHours['<=24'].episodes, 0);
  assert.deepEqual(
    daily.wait.bounds.map((b) => b.minimumRecoveries),
    [3, 3, 3]
  );
  assert.deepEqual(daily.wait.retries, { submitted: 6, stale: 0, failed: 3, partial: 0, closed: 3, pending: 0 });
  assert.deepEqual(daily.wait.firstRetry, { observed: 3, hours: 3, censored: 0 });
  assert.deepEqual(daily.expiry.firstRetry, { observed: 3, hours: 9, censored: 0 });
  assert.deepEqual(daily.wait.recovered, { count: 3, hours: 12 });
  assert.equal(daily.wait.failedRetryFeesXor, '0.3');
  assert.equal(daily.wait.failedSaleFeesXor, '0.6');
  assert.equal(daily.expiry.failedSaleFeesXor, '0.3');
  assert.equal(daily.expiry.totalFeesXor, '1.2');
  assert.equal(daily.cashDeltaXor, '0.3');
  assert.equal(daily.omitEither.length, 2);
  for (const group of daily.omitEither) {
    assert.equal(group.removed, 2);
    assert.equal(group.kept, 2);
    assert.deepEqual(group.wait, { failures: 2, failedSales: 2, exposureHours: 4 });
    assert.deepEqual(group.expiry, { failures: 1, failedSales: 1, exposureHours: 4 });
    assert.equal(group.cashDeltaXor, '0.1');
  }
});

it('synthetic calendar audits reject inventory and control drift, missing traces and fee errors', () => {
  const a = fixtures('wait'),
    b = fixtures('expiry');
  assert.throws(
    () => compareExpiry(a, { ...b, inventory: b.inventory.replace(String(4 * hour), '0') }),
    /Inventory mismatch exposedMs/
  );
  assert.throws(
    () => compareExpiry(a, { ...b, csv: b.csv.replace('control,accepted,0', 'control,accepted,1') }),
    /Different controls/
  );
  assert.throws(() => compareExpiry(a, { ...b, csv: b.csv.replace(',0.4,', ',0.3,') }), /Fee mismatch/);
  assert.throws(() => compareExpiry(a, { ...b, traces: b.traces.slice(1) }), /Missing evidence/);
  assert.throws(() => compareExpiry(a, { ...b, traces: b.traces.concat(b.traces[0]) }), /duplicate trace/);
});

it('groups the exact boundary receipts once, retaining realized losses and unresolved final marks', () => {
  const rows = [1, 24, 25, 72, 73, 168, 169, 335].map((left) => {
    const { t, add } = stream('expiry', 0, 'direct');
    add(0, 'buy');
    add(336 - left, 'failed');
    if (left !== 1 && left !== 168) add(337 - left, 'close', left === 73 || left === 25 ? '1.2' : '1.5');
    const [episode] = saleEpisodes(t).episodes;
    assert.equal(episode.remainingHours, left);
    return episode;
  });
  const groups = byRemainingHours(rows);
  assert.deepEqual(Object.keys(groups), ['<=24', '25-72', '73-168', '>168']);
  assert.deepEqual(
    Object.values(groups).map((g) => g.episodes),
    [2, 2, 2, 2]
  );
  assert.deepEqual(
    Object.values(groups).map((g) => g.remainingHours),
    [25, 97, 241, 504]
  );
  assert.deepEqual(
    Object.values(groups).map((g) => g.exposureHours),
    [2, 2, 169, 2]
  );
  assert.deepEqual(
    Object.values(groups).map((g) => g.recovered.count),
    [1, 1, 0, 2]
  );
  assert.deepEqual(
    Object.values(groups).map((g) => g.soldAtLoss.count),
    [0, 1, 1, 0]
  );
  assert.deepEqual(
    Object.values(groups).map((g) => g.censored.count),
    [1, 0, 1, 0]
  );
  assert.deepEqual(groups['73-168'].censored, { count: 1, hours: 168 });
});

/** Generate just the expected cohort dimensions, with no orders or market observations. */
function flatCalendar(arm: 'wait' | 'expiry') {
  const csv = [header],
    metrics = [inventory],
    traces: Trace[] = [];
  for (const clock of ['direct', 'delay', 'delayHalf']) {
    for (let i = 0; i < 177; i++) {
      const phase = i < 14 ? 0 : 1 + ((i - 14) % 13);
      const { t } = stream(arm, phase, clock);
      t.startMs = (i < 14 ? i * 14 : i - 13 + Math.floor((i - 14) / 13)) * 24 * hour;
      const start = new Date(t.startMs).toISOString();
      const prefix = [start, t.panel, phase, clock];
      const review = i < 10 || (i >= 14 && i < 121) ? 'accepted' : 'impact-limit';
      csv.push([...prefix, 'control', review, flat].join(), [...prefix, arm, review, flat].join());
      if (review !== 'accepted') continue;
      traces.push(t);
      metrics.push([start, phase, clock, arm, ...Array<number>(10).fill(0)].join());
    }
  }
  const root = 'docs/reports/smart-' + arm + '/';
  return {
    [root + 'grants.csv']: csv.join('\n'),
    [root + 'inventory.csv']: metrics.join('\n'),
    [root + 'fills.json']: JSON.stringify(traces),
  };
}

it('loads only the paired report files through the injected reader and checks all six calendar sizes', () => {
  const evidence = { ...flatCalendar('wait'), ...flatCalendar('expiry') };
  const requested: string[] = [];
  const result = expiryAudit((path, encoding) => {
    assert.equal(encoding, 'utf8');
    assert(path in evidence);
    requested.push(path);
    return evidence[path];
  });
  assert.deepEqual(requested.sort(), Object.keys(evidence).sort());
  assert.equal(result.length, 6);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
  for (const row of result) {
    assert.equal(row.accepted, row.daily ? 117 : 10);
    assert.equal(row.refused, row.daily ? 60 : 4);
    assert.equal(row.expiry.remainingHours, 0);
    assert.equal(row.wait.episodes, 0);
    assert.equal(row.cashDeltaXor, '0');
  }
});
