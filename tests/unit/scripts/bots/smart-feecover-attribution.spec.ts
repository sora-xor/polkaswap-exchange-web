// @vitest-environment node
/** Synthetic ledgers only. The archive reader is always stubbed. */
import assert from 'node:assert/strict';
import { it, vi } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import { attributeFeecover, feecoverAttribution } from '../../../../scripts/bots/smart-feecover-attribution';
import type { FeecoverMode } from '../../../../scripts/bots/smart-feecover-validation';
import { HOUR, HOURS } from '../../../../scripts/bots/smart-validation-replay';

type Data = Parameters<typeof attributeFeecover>[0];
type Trace = Data['screen']['traces'][number];
type Order = Trace['events'][number];
const virtual = vi.hoisted(() => new Map<string, string>());
vi.mock('node:fs', async (load) => ({
  ...(await load<typeof import('node:fs')>()),
  readFileSync: (file: string) => {
    if (!virtual.has(file)) throw new Error('Unexpected file ' + file);
    return virtual.get(file);
  },
}));
vi.mock('../../../../scripts/bots/smart-relapse-attribution', async (load) => ({
  ...(await load<typeof import('../../../../scripts/bots/smart-relapse-attribution')>()),
  relapseFiles: (_: string, arm: string) => ({
    csv: virtual.get('prior/' + arm + '/grants.csv'),
    fills: virtual.get('prior/' + arm + '/fills.json'),
  }),
}));
const flat = '0,0,0,0,0,0,false,0,false';
const title =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';

/** A failed reference bid, pending Value bid and idle candidate exercise the arm mapping. */
function fixture(): Data {
  const names = ['next', 'screen', 'feecoverScreen', 'feecoverValue', 'feecover', 'recheck'] as const;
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
      const pending = arm === 'feecoverValue';
      if (arm === 'next' || arm === 'recheck' || pending) {
        const at = (pending ? 335 : 24) * HOUR;
        t.events.push({
          at,
          side: 'buy',
          action: 'submit',
          input: toCodec('1', 18),
          minimum: toCodec('10', 18),
          fee: toCodec('0.1', 18),
        });
        if (!pending)
          t.failed.push({ side: 'buy', timestamp: at + HOUR, quotedAt: at, fee: '0.1', reason: 'slippage' });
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
  const rows = attributeFeecover(d),
    names = Object.keys(d).slice(0, 5);
  assert.deepEqual(d, before);
  assert.equal(rows.length, 6);
  for (const r of rows) {
    assert.deepEqual(Object.keys(r.summary), Object.keys(d));
    assert.deepEqual(
      r.comparisons.map((p) => [p.baseline, p.candidate]),
      names.flatMap((b, i) => names.slice(0, i).map((a) => [a, b]))
    );
    assert.deepEqual([r.recheckComparison.baseline, r.recheckComparison.candidate], ['recheck', 'feecover']);
  }
  const r = rows.find((r) => r.scenario === 'delay' && r.daily)!;
  assert.equal(r.summary.next.failedFirst, 1);
  assert.equal(r.summary.feecoverValue.pending, 1);
  assert.equal(r.summary.feecover.idle, 1);
  assert.equal(r.recheckComparison.cashDeltaXor, '0.1');
  assert.equal(r.comparisons.find((p) => p.baseline === 'next' && p.candidate === 'feecover')?.cashDeltaXor, '0.1');
  assert.equal(r.summary.next.failedBuyFeesXor, '0.1');
});

/** One paid failed sale, one unsigned wait and one receipt for a later sale.
 * Only the projected fields consumed by the account reconciliation are supplied.
 */
function waited(mode: FeecoverMode = 'feecover') {
  const data = fixture();
  const t = data[mode].traces[0];
  const fee = toCodec('0.1', 18);
  const sale = {
    side: 'sell' as const,
    fee,
    input: toCodec('10', 18),
    minimum: toCodec('1.5', 18),
    originalTarget: toCodec('1.4', 18),
  };
  const at = 4 * HOUR,
    remainingMs = HOURS * HOUR - at;
  const decision = {
    mode,
    kind: 'whole',
    at,
    remainingMs,
    value: true,
    robust: mode !== 'feecoverValue',
    wait: true,
    held: sale.input,
    original: sale.input,
    credit: sale.minimum,
    target: sale.originalTarget,
    fee,
    failed: fee,
    proceeds: '0',
    basis: toCodec('1.1', 18),
    lagMs: HOUR,
  } as NonNullable<Order['feecover']>;
  const calibration = {
    mode: mode === 'feecoverScreen' ? 'replacementScreen' : 'replacement',
    wait: true,
    signal: true,
    previousWait: false,
    misses: 1,
    available: toCodec('1.8', 18),
    forecast: { remainingMs },
  } as NonNullable<Order['calibration']>;
  t.events = [
    { at: 0, side: 'buy', action: 'submit', fee, input: toCodec('1', 18), minimum: sale.input },
    { ...sale, at: 2 * HOUR, action: 'submit' },
    { ...sale, at, action: 'wait', calibration, feecover: decision },
    { ...sale, at: 12 * HOUR, action: 'submit' },
  ];
  t.fills = [
    { side: 'buy', timestamp: HOUR, quotedAt: 0, input: '1', output: '10', fee: '0.1', swapFeeXor: '0.01' },
    {
      side: 'sell',
      timestamp: 13 * HOUR,
      quotedAt: 12 * HOUR,
      input: '10',
      output: '1.5',
      fee: '0.1',
      swapFeeXor: '0.01',
      roundTripNetXor: '0.2',
    },
  ];
  t.failed = [{ side: 'sell', timestamp: 3 * HOUR, quotedAt: 2 * HOUR, fee: '0.1', reason: 'slippage' }];
  const [head, control] = data[mode].csv.split('\n');
  data[mode].csv = [
    head,
    control,
    '1970-01-01T00:00:00.000Z,older,0,delay,' + mode + ',accepted,0.2,0.2,0.32,100,2,0,false,1,false',
  ].join('\n');
  return data;
}

it.each(['feecoverScreen', 'feecoverValue', 'feecover'] as const)(
  'attributes a %s retry wait without charging it a fee',
  (mode) => {
    const data = waited(mode);
    const before = structuredClone(data);
    const row = attributeFeecover(data).find((r) => r.scenario === 'delay' && r.daily)!;
    const s = row.summary[mode];
    assert.deepEqual(data, before);
    assert.deepEqual([s.cashXor, s.feesXor, s.failedSales, s.saleSubmissions], ['0.2', '0.32', 1, 2]);
    assert.deepEqual(
      [s.saleFirstWaits, s.saleRetryWaits, s.afterWait.filled, s.afterWait.hoursToNextSaleOrExpiry],
      [0, 1, 1, 8]
    );
    assert.equal(row.recheckComparison.saleWaits, Number(mode === 'feecover'));
  }
);

it('rejects mismatched arm labels, control grants and altered signing decisions', () => {
  const d = fixture();
  assert.throws(() => attributeFeecover({ ...d, feecover: d.next }), /Unexpected grant arm/);
  assert.throws(
    () => attributeFeecover({ ...d, feecover: { ...d.feecover, traces: d.screen.traces } }),
    /Unexpected trace arm/
  );
  d.feecover.csv = d.feecover.csv.replace('control,accepted,0', 'control,accepted,1');
  assert.throws(() => attributeFeecover(d), /Different controls/);
  const changes: ((e: Order) => void)[] = [
    (e) => {
      e.feecover!.mode = 'feecoverScreen';
    },
    (e) => {
      e.feecover!.kind = 'balance';
    },
    (e) => {
      e.feecover!.robust = false;
    },
    (e) => {
      e.feecover!.remainingMs--;
    },
    (e) => {
      e.calibration!.forecast.remainingMs--;
    },
    (e) => {
      e.calibration!.mode = 'replacementScreen';
    },
    (e) => {
      e.calibration!.signal = false;
    },
    (e) => {
      e.action = 'submit';
    },
    (e) => {
      e.feecover = undefined;
    },
  ];
  for (const change of changes) {
    const data = waited();
    change(data.feecover.traces[0].events[2]);
    assert.throws(() => attributeFeecover(data));
  }
});

it('reads only the named treatments and references and retains all launch refusals', () => {
  const d = fixture();
  for (const name of Object.keys(d) as (keyof Data)[]) {
    const root = (name.startsWith('feecover') ? 'study/' : 'prior/') + name + '/';
    const lines = [title],
      traces: Trace[] = [];
    for (const scenario of ['direct', 'delay', 'delayHalf'] as const) {
      for (let i = 0; i < 177; i++) {
        const phase = i < 14 ? 0 : 1 + (i % 13);
        const startMs = i * 24 * HOUR;
        const review = (phase === 0 ? i < 10 : i < 121) ? 'accepted' : 'rejected';
        for (const arm of ['control', name]) {
          lines.push([new Date(startMs).toISOString(), 'older', phase, scenario, arm, review, flat].join());
        }
        if (review === 'accepted')
          traces.push({
            arm: name,
            scenario,
            phase,
            startMs,
            panel: 'older',
            events: [],
            fills: [],
            failed: [],
            heldDai: '0',
          });
      }
    }
    virtual.set(root + 'grants.csv', lines.join('\n'));
    virtual.set(root + 'fills.json', JSON.stringify(traces));
  }
  try {
    const rows = feecoverAttribution('study');
    assert.equal(rows.length, 6);
    for (const r of rows) {
      assert.equal(r.scheduled, r.daily ? 177 : 14);
      assert.equal(r.summary.feecover.idle, r.daily ? 117 : 10);
      assert.equal(r.accepted, r.summary.feecover.idle);
    }
  } finally {
    virtual.clear();
  }
});

it('counts a delayed final balance wait only after reconciling its partial sale and remaining inventory', () => {
  const data = waited();
  const t = data.feecover.traces[0];
  const [buy, miss, skip, last] = t.events;
  const partial = {
    ...miss,
    input: toCodec('4', 18),
    minimum: toCodec('0.6', 18),
    originalTarget: toCodec('0.5', 18),
    partial: true,
  };
  const tail = { input: toCodec('6', 18), minimum: toCodec('1', 18), originalTarget: toCodec('0.9', 18) };
  const at = 6 * HOUR;
  const balance = {
    ...skip.feecover!,
    kind: 'balance' as const,
    held: tail.input,
    credit: tail.minimum,
    target: tail.originalTarget,
    at,
    remainingMs: HOURS * HOUR - at,
    proceeds: toCodec('0.5', 18),
  };
  t.events = [
    buy,
    partial,
    { ...miss, ...tail, at: 4 * HOUR },
    { ...skip, ...tail, at, calibration: undefined, feecover: balance },
    { ...last, ...tail },
  ];
  t.fills.splice(1, 0, {
    side: 'sell',
    timestamp: 3 * HOUR,
    quotedAt: 2 * HOUR,
    input: '4',
    output: '0.6',
    partial: true,
    fee: '0.1',
    swapFeeXor: '0.01',
  });
  t.fills[2] = { ...t.fills[2], input: '6', output: '1' };
  t.failed[0] = { ...t.failed[0], timestamp: 5 * HOUR, quotedAt: 4 * HOUR };
  data.feecover.csv = data.feecover.csv.replace('0.32,100,2', '0.43,100,3');
  const row = attributeFeecover(data).find((r) => r.scenario === 'delay' && r.daily)!;
  const s = row.summary.feecover;
  assert.deepEqual(
    [s.saleWaits, s.saleRetryWaits, s.afterWait.filled, s.afterWait.hoursToNextSaleOrExpiry, s.cashXor, s.feesXor],
    [1, 1, 1, 6, '0.2', '0.43']
  );
  assert.equal(row.recheckComparison.saleWaits, 1);
  t.events[3].input = toCodec('10', 18);
  assert.throws(() => attributeFeecover(data), /inventory/);
});
