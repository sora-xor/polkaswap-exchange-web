// @vitest-environment node
/** Synthetic ledgers only. The archive reader is always stubbed. */
import assert from 'node:assert/strict';
import { it } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import {
  relapseOrders,
  attributeRelapse,
  relapseAttribution,
  relapseFiles,
} from '../../../../scripts/bots/smart-relapse-attribution';

type Data = Parameters<typeof attributeRelapse>[0];
const flat = '0,0,0,0,0,0,false,0,false';
const title =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';

/** A stale archived bid, pending risk bid and newly idle candidate exercise the overlapping names. */
function fixture(): Data {
  const names = ['next', 'screen', 'relapseScreen', 'relapseRisk', 'relapse', 'recheck'] as const;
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
      const pending = arm === 'relapseRisk';
      if (arm === 'next' || arm === 'recheck' || pending) {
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
  const rows = attributeRelapse(d),
    names = Object.keys(d).slice(0, 5);
  assert.deepEqual(d, before);
  assert.equal(rows.length, 6);
  for (const r of rows) {
    assert.deepEqual(Object.keys(r.summary), Object.keys(d));
    assert.deepEqual(
      r.comparisons.map((p) => [p.baseline, p.candidate]),
      names.flatMap((b, i) => names.slice(0, i).map((a) => [a, b]))
    );
    assert.deepEqual([r.recheckComparison.baseline, r.recheckComparison.candidate], ['recheck', 'relapse']);
  }
  const r = rows.find((r) => r.scenario === 'delay' && r.daily)!;
  assert.equal(r.summary.next.failedFirst, 1);
  assert.equal(r.summary.relapseRisk.pending, 1);
  assert.equal(r.summary.relapse.idle, 1);
  assert.equal(r.recheckComparison.cashDeltaXor, '0.1');
  assert.equal(r.comparisons.find((p) => p.baseline === 'next' && p.candidate === 'relapse')?.cashDeltaXor, '0.1');
  assert.equal(r.summary.next.failedBuyFeesXor, '0.1');
});

it('rejects relabeled ledgers, waits, different controls and changed archived grants', () => {
  const d = fixture();
  assert.throws(() => attributeRelapse({ ...d, relapse: d.next }), /Unexpected grant arm/);
  assert.throws(
    () => attributeRelapse({ ...d, relapse: { ...d.relapse, traces: d.screen.traces } }),
    /Unexpected trace arm/
  );
  d.relapse.traces[0].events.push({ at: 3600000, action: 'wait', side: 'sell', input: '1', minimum: '1', fee: '1' });
  assert.throws(() => attributeRelapse(d), /Unexpected deferred submission/);
  d.relapse.traces[0].events = [];
  d.relapse.csv = d.relapse.csv.replace('control,accepted,0', 'control,accepted,1');
  assert.throws(() => attributeRelapse(d), /Different controls/);
  assert.throws(() => relapseAttribution('study', () => ''), /Changed Next grants/);
  assert.deepEqual(
    relapseFiles('study', 'relapse', (path) => path),
    { csv: 'study/relapse/grants.csv', fills: 'study/relapse/fills.json' }
  );
});

type Trace = Data['screen']['traces'][number];
const h = 3600000;

/** A paid buy, an optional failed sale, an unsigned wait and one settled retry. */
function waited(retry = true): Trace {
  const t = fixture().relapse.traces[0];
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
    {
      ...sale,
      at: 4 * h,
      action: 'wait',
      calibration: {
        wait: true,
        mode: t.arm,
        previousWait: false,
        signal: true,
        misses: 1,
        available: toCodec('1.8', 18),
      },
    },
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

it('reports waits after a failed sale apart from receipts without double charging', () => {
  const d = fixture(),
    t = waited(true);
  d.relapse.traces = [t];
  d.relapse.csv = d.relapse.csv.replace(
    'relapse,accepted,' + flat,
    'relapse,accepted,0.2,0.2,0.32,100,2,0,false,1,false'
  );
  const results = attributeRelapse(d);
  const r = results.find((r) => r.scenario === 'delay' && r.daily)!;
  assert.equal(r.summary.relapse.feesXor, '0.32');
  assert.equal(r.summary.relapse.saleSubmissions, 2);
  assert.equal(r.summary.relapse.failedSales, 1);
  assert.equal(r.summary.relapse.saleRetryWaits, 1);
  assert.equal(r.summary.relapse.saleFirstWaits, 0);
  assert.equal(r.summary.relapse.afterWait.filled, 1);
  assert.equal(r.summary.relapse.afterWait.hoursToNextSaleOrExpiry, 8);
  assert.equal(r.recheckComparison.saleWaits, 1);
  assert.equal(t.events.length, 4);
  const noSale = waited();
  noSale.events.pop();
  noSale.fills.pop();
  noSale.heldDai = '10';
  const { waits } = relapseOrders(noSale);
  assert.equal(waits[0].outcome, 'expired');
  assert.equal(waits[0].retry, true);
  assert.equal(waits[0].hoursToNextSaleOrExpiry, 332);
});

it('requires a prior paid miss on this whole lot, the correct balance and the original mode', () => {
  assert.throws(() => relapseOrders(waited(false)), /paid failure/);
  const bad: ((t: Trace) => void)[] = [
    (t) => {
      t.arm = 'next';
    },
    (t) => {
      t.events[2].calibration = undefined;
    },
    (t) => {
      t.events[2].calibration!.misses = 2;
    },
    (t) => {
      t.events[2].calibration!.mode = 'relapseRisk';
    },
    (t) => {
      t.events[2].calibration!.available = toCodec('1.7', 18);
    },
    (t) => {
      t.events[2].calibration!.previousWait = true;
    },
    (t) => {
      t.events[2].calibration!.signal = false;
    },
    (t) => {
      t.events[2].at = 3 * h;
    },
    (t) => {
      t.events[2].at = 330 * h;
    },
    (t) => {
      t.events[2].action = 'submit';
    },
    (t) => {
      t.events[2].fee = toCodec('1', 18);
    },
    (t) => {
      t.events[2].input = toCodec('2', 18);
    },
    (t) => {
      t.events[2].partial = true;
    },
    (t) => {
      t.events[2].side = 'buy';
    },
    (t) => {
      t.fills[1].quotedAt = 4 * h;
    },
    (t) => {
      t.events.splice(3, 0, { ...t.events[2], at: 6 * h });
    },
    (t) => {
      t.fills.push({ ...t.fills[1], side: 'buy', timestamp: 3 * h + 1 });
    },
  ];
  for (const change of bad) {
    const t = waited();
    change(t);
    assert.throws(() => relapseOrders(t));
  }
});

it('allows an annotated submission after a wait only if its previousWait flag is true', () => {
  const t = waited();
  t.events[3].calibration = { ...t.events[2].calibration!, wait: false, previousWait: true };
  assert.equal(relapseOrders(t).waits.length, 1);
  t.events[3].calibration.previousWait = false;
  assert.throws(() => relapseOrders(t), /prior wait/);
});
