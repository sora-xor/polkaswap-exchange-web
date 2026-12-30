// @vitest-environment node
/** Synthetic fee-only, pending and idle grants exercise every label without reading scored files. */
import assert from 'node:assert/strict';
import { it } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import { attributeJoint, jointAttribution, jointFiles } from '../../../../scripts/bots/smart-joint-attribution';

type Data = Parameters<typeof attributeJoint>[0];
const hour = 3600000;
const flat = '0,0,0,0,0,0,false,0,false';
const title =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';

/** Deliberately make the archived Window and Joint outcomes different. */
function ledger(arm: keyof Data) {
  const id = ['1970-01-01T00:00:00.000Z', 'older', 0, 'delay'];
  const t: Data['window']['traces'][number] = {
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
  if (arm === 'window' || arm === 'jointRisk' || arm === 'recheck') {
    const at = (arm === 'jointRisk' ? 335 : 24) * hour;
    t.events.push({
      at,
      side: 'buy',
      action: 'submit',
      input: toCodec('1', 18),
      minimum: toCodec('10', 18),
      fee: toCodec('0.1', 18),
    });
    if (arm !== 'jointRisk')
      t.failed.push({ side: 'buy', timestamp: at + hour, quotedAt: at, fee: '0.1', reason: 'slippage' });
    result = arm === 'jointRisk' ? '0,0,0,0,0,0,false,0,true' : '-0.1,-0.1,0.1,100,0,0,false,1,false';
  }
  return {
    csv: [title, [...id, 'control', 'accepted', flat].join(), [...id, arm, 'accepted', result].join()].join('\n'),
    traces: [t],
  };
}
const fixture = (): Data => ({
  window: ledger('window'),
  screen: ledger('screen'),
  jointCash: ledger('jointCash'),
  jointRisk: ledger('jointRisk'),
  joint: ledger('joint'),
  recheck: ledger('recheck'),
});

it('preserves Window and Joint identities for all ten pairs and the additional Recheck comparison', () => {
  const data = fixture(),
    before = structuredClone(data);
  const rows = attributeJoint(data);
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
    assert.equal(row.recheckComparison.candidate, 'joint');
  }
  const row = rows.find((r) => r.scenario === 'delay' && r.daily)!;
  assert.equal(row.recheckComparison.cashDeltaXor, '0.1');
  assert.equal(
    row.comparisons.find((p) => p.baseline === 'window' && p.candidate === 'joint')?.sizing.newlyIdle.starts,
    1
  );
  assert.equal(row.summary.window.networkFeesXor, '0.1');
  assert.equal(row.summary.joint.networkFeesXor, '0');
  assert.equal(row.summary.jointRisk.pending, 1);
  assert.equal(row.summary.jointCash.idle, 1);
});

it('rejects mislabeled or altered evidence and reads only the requested scored ledgers', () => {
  const d = fixture();
  assert.throws(() => attributeJoint({ ...d, joint: d.window }), /Unexpected grant arm/);
  assert.throws(() => attributeJoint({ ...d, joint: { ...d.joint, traces: d.screen.traces } }), /Unexpected trace arm/);
  d.recheck.csv = d.recheck.csv.replace('control,accepted,0', 'control,accepted,1');
  assert.throws(() => attributeJoint(d), /Different controls/);
  assert.throws(() => jointAttribution('synthetic', () => ''), /Changed Window grants/);
  assert.deepEqual(
    jointFiles('synthetic', 'joint', (path) => path),
    { csv: 'synthetic/joint/grants.csv', fills: 'synthetic/joint/fills.json' }
  );
});
