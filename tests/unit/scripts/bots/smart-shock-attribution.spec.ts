// @vitest-environment node
/** Synthetic ledgers only. The archive reader is always stubbed. */
import assert from 'node:assert/strict';
import { it } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import { attributeShock, shockAttribution, shockFiles } from '../../../../scripts/bots/smart-shock-attribution';

type Data = Parameters<typeof attributeShock>[0];
const flat = '0,0,0,0,0,0,false,0,false';
const title =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';

/** A stale archived bid, pending risk bid and newly idle candidate exercise the overlapping names. */
function fixture(): Data {
  const names = ['refresh', 'screen', 'shockEntry', 'shockRisk', 'shock', 'recheck'] as const;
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
      const pending = arm === 'shockRisk';
      if (arm === 'refresh' || arm === 'recheck' || pending) {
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
  const rows = attributeShock(d),
    names = Object.keys(d).slice(0, 5);
  assert.deepEqual(d, before);
  assert.equal(rows.length, 6);
  for (const r of rows) {
    assert.deepEqual(Object.keys(r.summary), Object.keys(d));
    assert.deepEqual(
      r.comparisons.map((p) => [p.baseline, p.candidate]),
      names.flatMap((b, i) => names.slice(0, i).map((a) => [a, b]))
    );
    assert.deepEqual([r.recheckComparison.baseline, r.recheckComparison.candidate], ['recheck', 'shock']);
  }
  const r = rows.find((r) => r.scenario === 'delay' && r.daily)!;
  assert.equal(r.summary.refresh.failedFirst, 1);
  assert.equal(r.summary.shockRisk.pending, 1);
  assert.equal(r.summary.shock.idle, 1);
  assert.equal(r.recheckComparison.cashDeltaXor, '0.1');
  assert.equal(r.comparisons.find((p) => p.baseline === 'refresh' && p.candidate === 'shock')?.cashDeltaXor, '0.1');
  assert.equal(r.summary.refresh.failedBuyFeesXor, '0.1');
});

it('rejects relabeled ledgers, waits, different controls and changed archived grants', () => {
  const d = fixture();
  assert.throws(() => attributeShock({ ...d, shock: d.refresh }), /Unexpected grant arm/);
  assert.throws(() => attributeShock({ ...d, shock: { ...d.shock, traces: d.screen.traces } }), /Unexpected trace arm/);
  d.shock.traces[0].events.push({ at: 3600000, action: 'wait', side: 'sell', input: '1', minimum: '1', fee: '1' });
  assert.throws(() => attributeShock(d), /Unexpected deferred submission/);
  d.shock.traces[0].events = [];
  d.shock.csv = d.shock.csv.replace('control,accepted,0', 'control,accepted,1');
  assert.throws(() => attributeShock(d), /Different controls/);
  assert.throws(() => shockAttribution('study', () => ''), /Changed Refresh grants/);
  assert.deepEqual(
    shockFiles('study', 'shock', (path) => path),
    { csv: 'study/shock/grants.csv', fills: 'study/shock/fills.json' }
  );
});
