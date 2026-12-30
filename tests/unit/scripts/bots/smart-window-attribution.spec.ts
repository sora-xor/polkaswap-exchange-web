// @vitest-environment node
/** Synthetic development ledgers only. */
import assert from 'node:assert/strict';
import { it } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import { attributeWindow, windowAttribution } from '../../../../scripts/bots/smart-window-attribution';

type Data = Parameters<typeof attributeWindow>[0];
type Trace = Data['screen']['traces'][number];
const hour = 3600000;
const flat = '0,0,0,0,0,0,false,0,false';
const title =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';

/** Include a failed Passage sale, a pending Window sale and a refused daily start. */
function ledger(arm: keyof Data) {
  const rows = [title],
    id = ['1970-01-01T00:00:00.000Z', 'older', 0, 'delay'];
  rows.push([...id, 'control', 'accepted', flat].join());
  const t: Trace = {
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
  if (arm !== 'screen' && arm !== 'recheck') {
    const fee = toCodec('0.1', 18);
    t.events.push({
      at: 24 * hour,
      side: 'buy',
      action: 'submit',
      input: toCodec('1', 18),
      minimum: toCodec('10', 18),
      fee,
    });
    t.fills.push({
      side: 'buy',
      timestamp: 25 * hour,
      quotedAt: 24 * hour,
      input: '1',
      output: '10',
      fee: '0.1',
      swapFeeXor: '0.01',
    });
    const at = (arm === 'windowExit' ? 335 : 26) * hour;
    t.events.push({ at, side: 'sell', action: 'submit', input: toCodec('10', 18), minimum: toCodec('1.3', 18), fee });
    if (arm === 'windowExit' || arm === 'passage') {
      t.heldDai = '10';
      if (arm === 'passage')
        t.failed.push({ side: 'sell', timestamp: at + hour, quotedAt: at, fee: '0.1', reason: 'slippage' });
      result = arm === 'passage' ? '-1.2,-0.1,0.21,810,1,0,true,1,false' : '-1.1,-0.1,0.11,710,1,0,true,0,true';
    } else {
      const net = arm === 'window' ? '0.100000000000000001' : '0.1';
      t.fills.push({
        side: 'sell',
        timestamp: at + hour,
        quotedAt: at,
        input: '10',
        output: arm === 'window' ? '1.300000000000000001' : '1.3',
        fee: '0.1',
        swapFeeXor: '0.01',
        roundTripNetXor: net,
      });
      result = [net, net, '0.22', 300, 2, 0, false, 0, false].join();
    }
  }
  rows.push([...id, arm, 'accepted', result].join());
  for (const label of ['control', arm])
    rows.push(['1970-01-02T00:00:00.000Z', 'older', 1, 'delay', label, 'rejected', flat].join());
  return { csv: rows.join('\n'), traces: [t] };
}
const fixture = (): Data => ({
  passage: ledger('passage'),
  screen: ledger('screen'),
  windowEntry: ledger('windowEntry'),
  windowExit: ledger('windowExit'),
  window: ledger('window'),
  recheck: ledger('recheck'),
});

it('keeps six cohorts, the original labels, all ten study pairs and Recheck separately', () => {
  const data = fixture(),
    before = structuredClone(data);
  const rows = attributeWindow(data);
  assert.deepEqual(data, before);
  assert.equal(rows.length, 6);
  assert.deepEqual(JSON.parse(JSON.stringify(rows)), rows);
  const names = Object.keys(data).filter((k) => k !== 'recheck');
  for (const row of rows) {
    assert.deepEqual(Object.keys(row.summary), Object.keys(data));
    assert.deepEqual(
      row.comparisons.map((r) => [r.baseline, r.candidate]),
      names.flatMap((b, i) => names.slice(0, i).map((a) => [a, b]))
    );
    assert.equal(row.recheckComparison.baseline, 'recheck');
    assert.equal(row.recheckComparison.candidate, 'window');
  }
  const [first, row] = rows.filter((r) => r.scenario === 'delay');
  assert.equal(first.scheduled, 1);
  assert.equal(row.scheduled, 2);
  assert.equal(row.accepted, 1);
  assert.equal(row.recheckComparison.sizing.activated.starts, 1);
  assert.equal(
    row.comparisons.find((p) => p.baseline === 'windowEntry' && p.candidate === 'window')?.cashDeltaXor,
    '0.000000000000000001'
  );
  assert.equal(row.summary.window.completedCycles, 1);
  assert.equal(row.summary.window.networkFeesXor, '0.2');
  assert.equal(row.summary.window.poolFeesXor, '0.02');
  assert.equal(row.summary.screen.idle, 1);
  assert.equal(row.summary.passage.postFailureHours, 309);
  assert.equal(row.summary.windowExit.pendingSales, 1);
  assert.equal(row.summary.windowExit.settledSaleAttempts, 0);
  assert.equal(row.summary.windowExit.saleSubmissions, 1);
});

it('rejects incorrect treatment labels, changed controls and unpinned Passage data', () => {
  const d = fixture();
  assert.throws(() => attributeWindow({ ...d, window: d.passage }), /Unexpected grant arm/);
  assert.throws(
    () => attributeWindow({ ...d, window: { ...d.window, traces: d.screen.traces } }),
    /Unexpected trace arm/
  );
  d.recheck.csv = d.recheck.csv.replace('control,accepted,0', 'control,accepted,1');
  assert.throws(() => attributeWindow(d), /Different controls/);
  const paths: string[] = [];
  assert.throws(
    () =>
      windowAttribution('synthetic', (path) => {
        paths.push(path);
        return 'changed';
      }),
    /Changed Passage grants/
  );
  assert.deepEqual(paths, [
    'docs/reports/smart-passage/passage/grants.csv',
    'docs/reports/smart-passage/passage/fills.json',
  ]);
});
