// @vitest-environment node
/** Synthetic account pairs plus a regression against completed Wait and Regime development ledgers. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import { attributeBid, bidAttribution } from '../../../../scripts/bots/smart-bid-attribution';

const hour = 3_600_000;
const flat = '0,0,0,0,0,0,false,0,false';
const header =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';
type Evidence = Parameters<typeof attributeBid>[0];
type Trace = Evidence['traces'][number];

/** A 1 XOR purchase yields 10 DAI. Each settled order pays 0.1 XOR and each fill includes a 0.05 XOR pool fee. */
function fixture(arm: 'wait' | 'bid') {
  const csv = [header],
    traces: Trace[] = [];
  const bid = arm === 'bid';
  for (let phase = 0; phase <= 5; phase++) {
    const t: Trace = {
      arm,
      phase,
      panel: 'older',
      scenario: 'delay',
      startMs: phase * 24 * hour,
      events: [],
      fills: [],
      failed: [],
      heldDai: '0',
    };
    const prefix = [new Date(t.startMs).toISOString(), t.panel, phase, t.scenario];
    const review = phase === 5 ? 'impact-limit' : 'accepted';
    csv.push([...prefix, 'control', review, flat].join());
    if (review === 'accepted') traces.push(t);
    const submit = (h: number, side: 'buy' | 'sell', state: 'filled' | 'failed' | 'pending' = 'filled') => {
      const at = h * hour,
        input = side === 'buy' ? '1' : '10',
        output = side === 'buy' ? '10' : '1.5';
      t.events.push({
        at,
        side,
        action: 'submit',
        fee: toCodec('0.1', 18),
        input: toCodec(input, 18),
        minimum: toCodec(output, 18),
      });
      const receipt = { side, quotedAt: at, timestamp: at + hour, fee: '0.1' };
      if (state === 'failed') t.failed.push({ ...receipt, reason: 'slippage' });
      if (state === 'filled') {
        t.fills.push({ ...receipt, input, output, swapFeeXor: '0.05' });
        t.heldDai = side === 'buy' ? '10' : '0';
      }
    };
    let result = flat;
    if ((!phase && bid) || phase === 1) {
      const retry = phase === 1 && !bid;
      if (retry) submit(96, 'buy', 'failed');
      submit(100, 'buy');
      if (retry) submit(106, 'sell', 'failed');
      submit(110, 'sell');
      result = retry ? '0.1,0.1,0.5,800,2,0,false,2,false' : '0.3,0.3,0.3,300,2,0,false,0,false';
    } else if (phase === 2 && !bid) {
      submit(120, 'buy');
      submit(130, 'sell');
      result = '0.3,0.3,0.3,500,2,0,false,0,false';
    } else if (phase === 2 || phase === 3) {
      submit(96, 'buy', 'failed');
      result = '-0.1,-0.1,0.1,100,0,0,false,1,false';
    } else if (phase === 4 && bid) {
      submit(phase * 24 + 335, 'buy', 'pending');
      result = '0,0,0,0,0,0,false,0,true';
    }
    csv.push([...prefix, arm, review, result].join());
  }
  return { csv: csv.join('\n'), traces };
}

/** Use overlapping starts for the test of purchases and sales shared by several accounts. */
function daily(a = fixture('wait'), b = fixture('bid')) {
  return attributeBid(a, b).find((r) => r.daily && r.scenario === 'delay')!;
}

it('keeps initial failures separate from replacement purchases, unsent bids, pending bids and refusals', () => {
  const bid = fixture('bid');
  bid.traces.reverse();
  const r = daily(fixture('wait'), bid);
  assert.equal(r.scheduled, 6);
  assert.equal(r.refused, 1);
  assert.deepEqual(r.total, {
    accounts: 5,
    better: 2,
    worse: 1,
    cashDeltaXor: '0.1',
    closedCashDeltaXor: '0.2',
    unfinishedCashDeltaXor: '-0.1',
    feeOnlyDelta: 1,
    fillDelta: 0,
    failureDelta: -1,
    idleDelta: -2,
    unsoldDelta: 0,
    waitDrawdownBps: 800,
    bidDrawdownBps: 300,
  });
  assert.equal(r.firstOutcome['idle->pending'].fillDelta, 0);
  assert.equal(r.firstOutcome['idle->filled'].cashDeltaXor, '0.3');
  assert.equal(r.firstOutcome['failed->filled'].failureDelta, -2);
  assert.equal(r.firstAttempt.gained.accounts, 2);
  assert.equal(r.firstAttempt.later.accounts, 1);
  assert.equal(r.firstAttempt.earlier.accounts, 1);
  assert.equal(r.firstPurchase.same.cashDeltaXor, '0.2');
  assert.equal(r.firstPurchase.gained.accounts, 1);
  assert.equal(r.firstExit.lost.cashDeltaXor, '-0.4');
  assert.equal(r.firstExit.neither.accounts, 2);
  assert.deepEqual(r.paidBuys, {
    common: 1,
    removed: { count: 1, feesXor: '0.1', distinctHours: 1 },
    introduced: { count: 1, feesXor: '0.1', distinctHours: 1 },
  });
  assert.equal(r.paidSales.removed.count, 1);
  assert.equal(r.paidSales.introduced.count, 0);
  const primary = attributeBid(fixture('wait'), bid).find((r) => !r.daily && r.scenario === 'delay')!;
  assert.equal(primary.scheduled, 1);
  assert.equal(primary.total.fillDelta, 2);
  assert.equal(primary.total.cashDeltaXor, '0.3');
});

it('drops every pair exposed on either side of the event, preserving refusals and counting shared hours once', () => {
  const r = daily();
  assert.deepEqual(
    r.omitSale.rows.map((s) => [Date.parse(s.hourUtc) / hour, s.removed, s.scheduled, s.cashDeltaXor, s.fillDelta]),
    [
      [111, 2, 4, '-0.4', -2],
      [131, 1, 5, '0.5', 2],
    ]
  );
  assert.equal(r.omitSale.positive, 1);
  assert.equal(r.omitSale.negative, 1);
  assert.equal(r.omitSale.tied, 0);
  assert.deepEqual(
    r.omitPurchase.rows.map((s) => s.removed),
    [2, 1]
  );
  assert.deepEqual(
    r.omitFirstQuote.rows.map((s) => s.removed),
    [3, 2, 1, 1]
  );
  assert.deepEqual(
    r.omitFailedReceipt.rows.map((s) => s.removed),
    [3, 1]
  );
});

it('charges the whole principal and every paid fee on a stranded position without fabricating a completed exit', () => {
  const a = fixture('wait'),
    b = fixture('bid'),
    t = b.traces[0];
  const close = t.fills.pop()!;
  assert(close.quotedAt !== undefined);
  t.failed.push({ side: 'sell', timestamp: close.timestamp, quotedAt: close.quotedAt, fee: '0.1', reason: 'failed' });
  t.heldDai = '10';
  b.csv = b.csv.replace('0.3,0.3,0.3,300,2,0,false,0,false', '-1.2,-0.3,0.25,600,1,0,true,1,false');
  const r = daily(a, b);
  assert.equal(r.firstPurchase.gained.unsoldDelta, 1);
  assert.equal(r.firstPurchase.gained.unfinishedCashDeltaXor, '-1.2');
  assert.equal(r.firstPurchase.gained.closedCashDeltaXor, '0');
  assert.equal(r.firstExit.gained, undefined);
  assert.equal(r.paidSales.introduced.count, 1);
});

it('attributes same-time resizing and repricing separately from time changes', () => {
  const a = fixture('wait'),
    b = fixture('bid');
  const event = b.traces[3].events[0];
  event.input = toCodec('1.000000000000000001', 18);
  assert.equal(daily(a, b).firstAttempt.resized.accounts, 1);
  event.input = toCodec('1', 18);
  event.minimum = toCodec('9.9', 18);
  assert.equal(daily(a, b).firstAttempt.repriced.accounts, 1);
});

it('refuses to compare missing, duplicated, mismatched or unreconciled evidence', () => {
  const a = fixture('wait'),
    b = fixture('bid');
  assert.throws(() => daily(a, { ...b, traces: b.traces.slice(1) }), /Missing/);
  assert.throws(() => daily(a, { ...b, traces: [...b.traces, b.traces[0]] }), /duplicate/);
  assert.throws(
    () => daily(a, { ...b, csv: b.csv.replace('control,accepted,0', 'control,accepted,1') }),
    /Different controls/
  );
  assert.throws(() => daily(a, { ...b, csv: b.csv.replace('accepted,0.3', 'accepted,0.2') }), /Cash mismatch/);
  assert.throws(() => daily(a, { ...b, csv: b.csv.replace('0.3,0.3,0.3', '0.3,0.3,0.2') }), /Fee mismatch/);
  b.traces[0].fills[0].timestamp++;
  assert.throws(() => daily(a, b), /Unmatched receipt/);
});

it('reproduces the prior Regime study’s delayed cash and activity attribution using only four development files', () => {
  const paths: string[] = [];
  const rows = bidAttribution('grants.csv', 'fills.json', (path, encoding) => {
    paths.push(path);
    return path.includes('/')
      ? readFileSync(path, encoding)
      : readFileSync('docs/reports/smart-regime/' + path, encoding)
          .replaceAll(',regime,', ',bid,')
          .replaceAll('"arm": "regime"', '"arm": "bid"');
  });
  assert.deepEqual(paths, [
    'docs/reports/smart-wait/grants.csv',
    'docs/reports/smart-wait/fills.json',
    'grants.csv',
    'fills.json',
  ]);
  assert.equal(rows.length, 6);
  assert.deepEqual(JSON.parse(JSON.stringify(rows)), rows);
  const r = rows.find((r) => r.daily && r.scenario === 'delay')!;
  assert.equal(r.total.cashDeltaXor, '-5.265022188530799861');
  assert.equal(r.total.fillDelta, -36);
  assert.equal(r.total.failureDelta, 21);
  assert.equal(r.total.idleDelta, 7);
  assert.equal(r.firstAttempt.resized.accounts, 19);
  assert.equal(r.firstAttempt.lost.accounts, 7);
  assert.equal(r.firstAttempt.later.accounts, 12);
  assert.throws(() => bidAttribution('grants.csv', 'fills.json', () => ''), /Changed Wait/);
});
