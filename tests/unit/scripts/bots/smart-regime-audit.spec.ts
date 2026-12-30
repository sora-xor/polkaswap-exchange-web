// @vitest-environment node
/** Synthetic receipt clocks and injected report readers only. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { compareRegime, regimeAudit, saleEpisodes } from '../../../../scripts/bots/smart-regime-audit';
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
    const side = action === 'buy' || action === 'miss' || action === 'pending' ? 'buy' : 'sell';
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

/** Two shared quote groups and a final pending bid. Phase 3 is refused in both arms. */
function fixtures(arm: 'regime' | 'wait') {
  const csv = [header],
    metrics = [inventory],
    traces: Trace[] = [];
  for (const phase of [0, 1, 2, 3, 4]) {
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
    const wait = arm === 'wait';
    const pending = phase === 4;
    const failedSale = phase === 0 && wait;
    const failedBid = (phase === 0 && wait) || (phase === 1 && !wait) || (phase === 2 && wait);
    let result = flat;
    if (pending) {
      add(335 + 24 * phase, 'pending');
      result = '0,0,0,0,0,0,false,0,true';
    } else if (phase === 2) {
      if (wait) {
        add(120, 'miss');
        result = '-0.1,-0.1,0.1,100,0,0,false,1,false';
      }
    } else {
      const at = phase === 1 && wait ? 120 : 80;
      if (failedBid) add(at, 'miss');
      add(at + (failedBid ? 2 : 0), 'buy');
      if (failedSale) add(at + 4, 'stale');
      add(at + 6, 'close');
      result = failedSale
        ? '0.1,0.1,0.5,0,2,0,false,2,false'
        : failedBid
          ? '0.2,0.2,0.4,0,2,0,false,1,false'
          : '0.3,0.3,0.3,0,2,0,false,0,false';
    }
    csv.push([...id, arm, review, result].join());
    const e = Number(failedSale);
    metrics.push(
      [
        start,
        phase,
        t.scenario,
        arm,
        e,
        0,
        e * 2 * hour,
        e * 2 * hour,
        e,
        e * 2 * hour,
        0,
        Number(failedBid),
        e,
        Number(pending),
      ].join()
    );
  }
  return { csv: csv.join('\n'), inventory: metrics.join('\n'), traces };
}

it('keeps failed first bids when a later buy fills and reconciles paid fees separately from pending bids', () => {
  const regime = fixtures('regime');
  regime.traces.reverse();
  const [primary, daily] = compareRegime(fixtures('wait'), regime).filter((r) => r.scenario === 'delay');
  assert.equal(primary.accepted, 1);
  assert.equal(primary.wait.exposureHours, 2);
  assert.equal(primary.wait.failedSaleFeesXor, '0.1');
  assert.equal(primary.regime.failedSaleFeesXor, '0');
  assert.equal(daily.wait.failedFirstBids, 2);
  assert.equal(daily.wait.failedFirstBidFeesXor, '0.2');
  assert.equal(daily.wait.failedBidFeesXor, '0.2');
  assert.equal(daily.wait.laterFilled, 1);
  assert.equal(daily.wait.networkFeesXor, '0.7');
  assert.equal(daily.wait.totalFeesXor, '0.9');
  assert.equal(daily.wait.feeOnly, 1);
  assert.equal(daily.regime.failedFirstBids, 1);
  assert.equal(daily.regime.idle, 1);
  assert.equal(daily.regime.pendingFirstBids, 1);
  assert.equal(daily.regime.totalFeesXor, '0.7');
  assert.equal(daily.cashDeltaXor, '0.2');
  assert.deepEqual(
    daily.openings.map((o) => [o.wait?.lagMs, o.regime?.lagMs]),
    [
      [hour, hour],
      [hour, hour],
      [hour, undefined],
      [null, null],
    ]
  );
});

it('omits the entire paired group for either first quote or failed receipt, preserving refusals', () => {
  const daily = compareRegime(fixtures('wait'), fixtures('regime')).find((r) => r.daily && r.scenario === 'delay')!;
  assert.equal(daily.accepted, 4);
  assert.equal(daily.refused, 1);
  const totals = (rows: typeof daily.omitEither) =>
    rows.map((r) => [Date.parse(r.hourUtc) / hour, r.removed, r.kept, r.cashDeltaXor]);
  assert.deepEqual(totals(daily.omitEither), [
    [80, 2, 3, '0.1'],
    [120, 2, 3, '0.2'],
    [431, 1, 4, '0.2'],
  ]);
  assert.deepEqual(totals(daily.omitFailedReceipt), [
    [81, 2, 3, '0.1'],
    [121, 1, 4, '0.1'],
  ]);
});

it('rejects inconsistent controls, inventory, cash, missing receipts and fees', () => {
  const a = fixtures('wait'),
    b = fixtures('regime');
  assert.throws(
    () => compareRegime(a, { ...b, csv: b.csv.replace('control,accepted,0', 'control,accepted,1') }),
    /Different controls/
  );
  assert.throws(
    () => compareRegime(a, { ...b, inventory: b.inventory.replace(',1,0,0\n', ',0,0,0\n') }),
    /Inventory mismatch/
  );
  assert.throws(() => compareRegime(a, { ...b, csv: b.csv.replace('accepted,0.3', 'accepted,0.2') }), /Cash mismatch/);
  assert.throws(() => compareRegime(a, { ...b, csv: b.csv.replace(',0.4,', ',0.3,') }), /Fee mismatch/);
  assert.throws(() => compareRegime(a, { ...b, traces: b.traces.slice(1) }), /Missing evidence/);
  assert.throws(() => compareRegime(a, { ...b, traces: b.traces.concat(b.traces[0]) }), /duplicate trace/);
  b.traces[1].failed[0].timestamp++;
  assert.throws(() => compareRegime(a, b), /Unmatched receipt/);
});
/** Generate just the expected cohort dimensions, with no orders or market observations. */
function flatCalendar(arm: 'wait' | 'regime') {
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
  const evidence = { ...flatCalendar('wait'), ...flatCalendar('regime') };
  const requested: string[] = [];
  const result = regimeAudit((path, encoding) => {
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
    assert.equal(row.regime.idle, row.accepted);
    assert.equal(row.wait.submittedFirstBids, 0);
    assert.deepEqual(row.omitEither, []);
    assert.deepEqual(row.omitFailedReceipt, []);
    assert.equal(row.cashDeltaXor, '0');
  }
});

it('matches the archived Regime audit', () => {
  assert.deepEqual(regimeAudit(), JSON.parse(readFileSync('docs/reports/smart-regime/regime-audit.json', 'utf8')));
});
