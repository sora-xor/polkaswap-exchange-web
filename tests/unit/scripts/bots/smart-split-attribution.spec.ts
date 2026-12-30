// @vitest-environment node
/** Synthetic ledgers only. The archive reader is always stubbed. */
import assert from 'node:assert/strict';
import { it } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import { attributeSplit, splitAttribution, splitFiles } from '../../../../scripts/bots/smart-split-attribution';

type Data = Parameters<typeof attributeSplit>[0];
const flat = '0,0,0,0,0,0,false,0,false';
const title =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';

/** A stale archived bid, pending risk bid and newly idle candidate exercise the overlapping names. */
function fixture(): Data {
  const names = ['next', 'screen', 'splitEntry', 'splitRisk', 'splitBoth', 'recheck'] as const;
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
      const pending = arm === 'splitRisk';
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
  const rows = attributeSplit(d),
    names = Object.keys(d).slice(0, 5);
  assert.deepEqual(d, before);
  assert.equal(rows.length, 6);
  for (const r of rows) {
    assert.deepEqual(Object.keys(r.summary), Object.keys(d));
    assert.deepEqual(
      r.comparisons.map((p) => [p.baseline, p.candidate]),
      names.flatMap((b, i) => names.slice(0, i).map((a) => [a, b]))
    );
    assert.deepEqual([r.recheckComparison.baseline, r.recheckComparison.candidate], ['recheck', 'splitBoth']);
  }
  const r = rows.find((r) => r.scenario === 'delay' && r.daily)!;
  assert.equal(r.summary.next.failedFirst, 1);
  assert.equal(r.summary.splitRisk.pending, 1);
  assert.equal(r.summary.splitBoth.idle, 1);
  assert.equal(r.recheckComparison.cashDeltaXor, '0.1');
  assert.equal(r.comparisons.find((p) => p.baseline === 'next' && p.candidate === 'splitBoth')?.cashDeltaXor, '0.1');
  assert.equal(r.summary.next.failedBuyFeesXor, '0.1');
});

it('rejects relabeled ledgers, waits, different controls and changed archived grants', () => {
  const d = fixture();
  assert.throws(() => attributeSplit({ ...d, splitBoth: d.next }), /Unexpected grant arm/);
  assert.throws(
    () => attributeSplit({ ...d, splitBoth: { ...d.splitBoth, traces: d.screen.traces } }),
    /Unexpected trace arm/
  );
  d.splitBoth.traces[0].events.push({ at: 3600000, action: 'wait', side: 'sell', input: '1', minimum: '1', fee: '1' });
  assert.throws(() => attributeSplit(d), /Unexpected deferred submission/);
  d.splitBoth.traces[0].events = [];
  d.splitBoth.csv = d.splitBoth.csv.replace('control,accepted,0', 'control,accepted,1');
  assert.throws(() => attributeSplit(d), /Different controls/);
  assert.throws(() => splitAttribution('study', () => ''), /Changed Next grants/);
  assert.deepEqual(
    splitFiles('study', 'splitBoth', (path) => path),
    { csv: 'study/splitBoth/grants.csv', fills: 'study/splitBoth/fills.json' }
  );
});
