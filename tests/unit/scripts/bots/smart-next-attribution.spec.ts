// @vitest-environment node
/** Synthetic ledgers only. The archive reader is always stubbed. */
import assert from 'node:assert/strict';
import { it } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import { attributeNext, nextAttribution, nextFiles } from '../../../../scripts/bots/smart-next-attribution';

type Data = Parameters<typeof attributeNext>[0];
const flat = '0,0,0,0,0,0,false,0,false';
const title =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';

/** A stale archived bid, pending risk bid and newly idle candidate exercise the overlapping names. */
function fixture(): Data {
  const names = ['defer', 'screen', 'nextEntry', 'nextRisk', 'next', 'recheck'] as const;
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
      const pending = arm === 'nextRisk';
      if (arm === 'defer' || arm === 'recheck' || pending) {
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
  const rows = attributeNext(d),
    names = Object.keys(d).slice(0, 5);
  assert.deepEqual(d, before);
  assert.equal(rows.length, 6);
  for (const r of rows) {
    assert.deepEqual(Object.keys(r.summary), Object.keys(d));
    assert.deepEqual(
      r.comparisons.map((p) => [p.baseline, p.candidate]),
      names.flatMap((b, i) => names.slice(0, i).map((a) => [a, b]))
    );
    assert.deepEqual([r.recheckComparison.baseline, r.recheckComparison.candidate], ['recheck', 'next']);
  }
  const r = rows.find((r) => r.scenario === 'delay' && r.daily)!;
  assert.equal(r.summary.defer.failedFirst, 1);
  assert.equal(r.summary.nextRisk.pending, 1);
  assert.equal(r.summary.next.idle, 1);
  assert.equal(r.recheckComparison.cashDeltaXor, '0.1');
  assert.equal(r.comparisons.find((p) => p.baseline === 'defer' && p.candidate === 'next')?.cashDeltaXor, '0.1');
  assert.equal(r.summary.defer.failedBuyFeesXor, '0.1');
});

it('rejects relabeled ledgers, waits, different controls and changed archived grants', () => {
  const d = fixture();
  assert.throws(() => attributeNext({ ...d, next: d.defer }), /Unexpected grant arm/);
  assert.throws(() => attributeNext({ ...d, next: { ...d.next, traces: d.screen.traces } }), /Unexpected trace arm/);
  d.next.traces[0].events.push({ at: 3600000, action: 'wait', side: 'sell', input: '1', minimum: '1', fee: '1' });
  assert.throws(() => attributeNext(d), /Unexpected deferred submission/);
  d.next.traces[0].events = [];
  d.next.csv = d.next.csv.replace('control,accepted,0', 'control,accepted,1');
  assert.throws(() => attributeNext(d), /Different controls/);
  assert.throws(() => nextAttribution('study', () => ''), /Changed Defer grants/);
  assert.deepEqual(
    nextFiles('study', 'next', (path) => path),
    { csv: 'study/next/grants.csv', fills: 'study/next/fills.json' }
  );
});
