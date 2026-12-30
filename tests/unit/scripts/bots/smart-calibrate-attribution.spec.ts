// @vitest-environment node
/** Synthetic ledgers only. The archive reader is always stubbed. */
import assert from 'node:assert/strict';
import { it } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import {
  calibrateOrders,
  calibrateWaitTotals,
  attributeCalibrate,
  calibrateAttribution,
  calibrateFiles,
} from '../../../../scripts/bots/smart-calibrate-attribution';

type Data = Parameters<typeof attributeCalibrate>[0];
const flat = '0,0,0,0,0,0,false,0,false';
const title =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';

/** A stale archived bid, pending risk bid and newly idle candidate exercise the overlapping names. */
function fixture(): Data {
  const names = ['splitBoth', 'screen', 'calibrateEntry', 'calibrateSale', 'calibrate', 'recheck'] as const;
  const id = '1970-01-01T00:00:00.000Z,older,0,delay,';
  return Object.fromEntries(
    names.map((arm) => {
      const t: Data['screen']['traces'][number] = {
        arm,
        phase: 0,
        scenario: 'delay',
        panel: 'older',
        startMs: 0,
        events: [],
        fills: [],
        failed: [],
        heldDai: '0',
      };
      let result = flat;
      const pending = arm === 'calibrateSale';
      if (arm === 'splitBoth' || arm === 'recheck' || pending) {
        const at = (pending ? 335 : 24) * 3600000;
        t.events.push({
          at,
          side: 'buy',
          action: 'submit',
          input: toCodec('1', 18),
          minimum: toCodec('10', 18),
          fee: toCodec('0.1', 18),
        });
        if (!pending)
          t.failed.push({ side: 'buy', timestamp: at + 3600000, quotedAt: at, fee: '0.1', reason: 'slippage' });
        result = pending ? '0,0,0,0,0,0,false,0,true' : '-0.1,-0.1,0.1,100,0,0,false,1,false';
      }
      return [
        arm,
        { csv: [title, id + 'control,accepted,' + flat, id + arm + ',accepted,' + result].join('\n'), traces: [t] },
      ];
    })
  ) as Data;
}

it('preserves archived and current labels across all pairs on six calendars without mutating inputs', () => {
  const d = fixture(),
    before = structuredClone(d);
  const rows = attributeCalibrate(d),
    names = Object.keys(d).slice(0, 5);
  assert.deepEqual(d, before);
  assert.equal(rows.length, 6);
  for (const r of rows) {
    assert.deepEqual(Object.keys(r.summary), Object.keys(d));
    assert.deepEqual(
      r.comparisons.map((p) => [p.baseline, p.candidate]),
      names.flatMap((b, i) => names.slice(0, i).map((a) => [a, b]))
    );
    assert.deepEqual([r.recheckComparison.baseline, r.recheckComparison.candidate], ['recheck', 'calibrate']);
  }
  const r = rows.find((r) => r.scenario === 'delay' && r.daily)!;
  assert.equal(r.summary.splitBoth.failedFirst, 1);
  assert.equal(r.summary.calibrateSale.pending, 1);
  assert.equal(r.summary.calibrate.idle, 1);
  assert.equal(r.recheckComparison.cashDeltaXor, '0.1');
  assert.equal(
    r.comparisons.find((p) => p.baseline === 'splitBoth' && p.candidate === 'calibrate')?.cashDeltaXor,
    '0.1'
  );
  assert.equal(r.summary.splitBoth.failedBuyFeesXor, '0.1');
});

it('rejects relabeled ledgers, waits, different controls and changed archived grants', () => {
  const d = fixture();
  assert.throws(() => attributeCalibrate({ ...d, calibrate: d.splitBoth }), /Unexpected grant arm/);
  assert.throws(
    () => attributeCalibrate({ ...d, calibrate: { ...d.calibrate, traces: d.screen.traces } }),
    /Unexpected trace arm/
  );
  d.calibrate.traces[0].events.push({ at: 3600000, action: 'wait', side: 'sell', input: '1', minimum: '1', fee: '1' });
  assert.throws(() => attributeCalibrate(d), /Unexpected deferred submission/);
  d.calibrate.traces[0].events = [];
  d.calibrate.csv = d.calibrate.csv.replace('control,accepted,0', 'control,accepted,1');
  assert.throws(() => attributeCalibrate(d), /Different controls/);
  assert.throws(() => calibrateAttribution('study', () => ''), /Changed Split grants/);
  assert.deepEqual(
    calibrateFiles('study', 'calibrate', (path) => path),
    { csv: 'study/calibrate/grants.csv', fills: 'study/calibrate/fills.json' }
  );
});

type Trace = Data['screen']['traces'][number];
const h = 3600000;

/** A paid buy, a skipped first exit or retry and one later settled sale. */
function waited(retry = false): Trace {
  const t = fixture().calibrate.traces[0];
  const fee = toCodec('0.1', 18);
  const sale = {
    side: 'sell' as const,
    fee,
    input: toCodec('10', 18),
    minimum: toCodec('1.5', 18),
    originalTarget: toCodec('1.4', 18),
  };
  t.events.push({ at: 0, side: 'buy', action: 'submit', fee, input: toCodec('1', 18), minimum: toCodec('10', 18) });
  t.fills.push({ side: 'buy', timestamp: h, quotedAt: 0, input: '1', output: '10', fee: '0.1', swapFeeXor: '0.01' });
  if (retry) {
    t.events.push({ ...sale, at: 2 * h, action: 'submit' });
    t.failed.push({ side: 'sell', timestamp: 3 * h, quotedAt: 2 * h, fee: '0.1', reason: 'slippage' });
  }
  t.events.push(
    { ...sale, at: 4 * h, action: 'wait', calibration: { wait: true, mode: t.arm, previousWait: false, signal: true } },
    { ...sale, at: 12 * h, action: 'submit' }
  );
  t.fills.push({
    side: 'sell',
    timestamp: 13 * h,
    quotedAt: 12 * h,
    input: '10',
    output: '1.5',
    fee: '0.1',
    swapFeeXor: '0.01',
    roundTripNetXor: retry ? '0.2' : '0.3',
  });
  return t;
}

it('reports unsigned first sales and retries apart from receipts without double charging', () => {
  const d = fixture(),
    t = waited(true);
  d.calibrate.traces = [t];
  d.calibrate.csv = d.calibrate.csv.replace(
    'calibrate,accepted,' + flat,
    'calibrate,accepted,0.2,0.2,0.32,100,2,0,false,1,false'
  );
  const results = attributeCalibrate(d);
  const r = results.find((r) => r.scenario === 'delay' && r.daily)!;
  assert.equal(r.summary.calibrate.feesXor, '0.32');
  assert.equal(r.summary.calibrate.saleSubmissions, 2);
  assert.equal(r.summary.calibrate.failedSales, 1);
  assert.equal(r.summary.calibrate.saleRetryWaits, 1);
  assert.equal(r.summary.calibrate.saleFirstWaits, 0);
  assert.equal(r.summary.calibrate.afterWait.filled, 1);
  assert.equal(r.summary.calibrate.afterWait.hoursToNextSaleOrExpiry, 8);
  assert.equal(r.recheckComparison.saleWaits, 1);
  assert.equal(t.events.length, 4);
  const noSale = waited();
  noSale.events.pop();
  noSale.fills.pop();
  noSale.heldDai = '10';
  const waits = calibrateWaitTotals(calibrateOrders(noSale).waits);
  assert.equal(waits.afterWait.expired, 1);
  assert.equal(waits.saleFirstWaits, 1);
  assert.equal(waits.afterWait.hoursToNextSaleOrExpiry, 332);
});

it('rejects an unsigned purchase, a paid or repeated wait, protective quotes and mismatched lots', () => {
  for (const change of [
    (t: Trace) => {
      t.arm = 'calibrateEntry';
    },
    (t: Trace) => {
      t.events[1].calibration!.previousWait = true;
    },
    (t: Trace) => {
      t.events[1].calibration!.signal = false;
    },
    (t: Trace) => {
      t.events[1].calibration!.mode = 'wrong';
    },
    (t: Trace) => {
      t.events[1].calibration = undefined;
    },
    (t: Trace) => {
      t.events[1].side = 'buy';
    },
    (t: Trace) => {
      t.events[1].input = toCodec('5', 18);
    },
    (t: Trace) => {
      t.events[1].partial = true;
    },
    (t: Trace) => {
      t.events[1].protectedExit = true;
    },
    (t: Trace) => {
      t.events[1].action = 'submit';
    },
    (t: Trace) => {
      t.events[1].at = h;
    },
    (t: Trace) => {
      t.events[1].at = 330 * h;
    },
    (t: Trace) => {
      t.fills[1].quotedAt = 4 * h;
    },
    (t: Trace) => {
      t.events.splice(2, 0, { ...t.events[1], at: 8 * h });
    },
    (t: Trace) => {
      t.events[2].at = t.events[1].at;
    },
    (t: Trace) => {
      t.events[2].side = 'buy';
    },
    (t: Trace) => {
      t.fills[0].side = 'sell';
    },
  ]) {
    const t = waited();
    change(t);
    assert.throws(() => calibrateOrders(t));
  }
  const repeated = waited(true);
  repeated.events.splice(1, 0, { ...repeated.events[2], at: 1.5 * h });
  assert.throws(() => calibrateOrders(repeated), /Repeated wait/);
});
