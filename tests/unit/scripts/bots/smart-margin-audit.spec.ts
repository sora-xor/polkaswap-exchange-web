// @vitest-environment node
/** Synthetic signed terms and arbitrary calendar dates, with no replay or market inputs. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { compareInventory, marginAudit } from '../../../../scripts/bots/smart-margin-audit';
import { toCodec } from '@/features/bot-trading/amounts';

const hour = 3_600_000;
const header =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';
const empty = '0,0,0,0,0,0,false,0,false';
const rows = {
  idle: empty,
  refused: empty,
  failed: '-0.1,-0.1,0.1,0,0,0,false,1,false',
  pending: '0,0,0,0,0,0,false,0,true',
  unsold: '-1.1,0,0.15,0,1,0,true,0,false',
  failedSale: '-1.2,-0.1,0.25,0,1,0,true,1,false',
  closed: '0.3,0.3,0.3,0,2,0,false,0,false',
  partial: '-0.7,0,0.3,0,2,0,true,0,false',
};
type Status = keyof typeof rows;
type Evidence = Parameters<typeof compareInventory>[0];

/** The buy gives 10 DAI for 1 XOR. The sale gives 1.5 XOR, with a 0.1 XOR network fee each way. */
function fixture(arm: 'latency' | 'margin', states: Status[], scenario = 'delay'): Evidence {
  const lines = [header],
    traces: Evidence['traces'] = [];
  const lag = scenario === 'direct' ? 0 : hour;
  for (const [phase, state] of states.entries()) {
    const startMs = phase * 24 * hour;
    const coordinates = [new Date(startMs).toISOString(), 'older', phase, scenario];
    const review = state === 'refused' ? 'impact-limit' : 'accepted';
    lines.push([...coordinates, 'control', review, empty].join(), [...coordinates, arm, review, rows[state]].join());
    if (state === 'refused') continue;
    const trace: Evidence['traces'][number] = {
      arm,
      phase,
      startMs,
      scenario,
      panel: 'older',
      fills: [],
      failed: [],
      events: [],
      heldDai: '0',
    };
    traces.push(trace);
    if (state === 'idle') continue;
    const purchase = state === 'pending' ? startMs + 335 * hour : startMs;
    for (const side of ['buy', 'sell'] as const) {
      const buy = side === 'buy',
        partial = state === 'partial' && !buy;
      const quotedAt = buy ? purchase : purchase + 2 * hour;
      const input = buy ? '1' : partial ? '5' : '10';
      const output = buy ? '10' : partial ? '0.5' : '1.5';
      const receipt = { side, quotedAt, timestamp: quotedAt + lag, fee: '0.1' };
      trace.events.push({
        side,
        at: quotedAt,
        action: 'submit',
        minimum: toCodec(output, 18),
        input: toCodec(input, 18),
        fee: toCodec('0.1', 18),
      });
      if (state === 'pending') break;
      if (state === 'failed' || (!buy && state === 'failedSale')) {
        trace.failed.push({ ...receipt, reason: 'slippage' });
        break;
      }
      trace.fills.push({
        ...receipt,
        input,
        output,
        swapFeeXor: '0.05',
        ...(partial ? { partial: true as const } : {}),
      });
      trace.heldDai = buy ? '10' : partial ? '5' : '0';
      if (state === 'unsold') break;
    }
  }
  return { csv: lines.join('\n') + '\n', traces };
}

it('separates actual recovered sales from idles, failed bids, pending orders and refusals', () => {
  const b = fixture('latency', ['unsold', 'unsold', 'failedSale', 'unsold', 'unsold', 'closed', 'refused']);
  const c = fixture('margin', ['closed', 'idle', 'partial', 'failed', 'pending', 'unsold', 'refused']);
  c.traces.reverse();
  const [primary, daily] = compareInventory(b, c).filter((r) => r.scenario === 'delay');
  assert.equal(primary.scheduled, 1);
  assert.equal(primary.recovered.length, 1);
  assert.equal(daily.scheduled, 7);
  assert.equal(daily.accepted, 6);
  assert.deepEqual(daily.baseline, { closed: 1, idle: 0, failed: 0, pending: 0, unsold: 5 });
  assert.deepEqual(daily.candidate, { closed: 1, idle: 1, failed: 1, pending: 1, unsold: 2 });
  assert.equal(daily.transitions.unsold.closed, 1);
  assert.equal(daily.recovered.length, 1);
  assert.equal(daily.recovered[0].cashDeltaXor, '1.4');
  assert.equal(daily.recovered[0].candidate.lastSaleUtc, new Date(3 * hour).toISOString());
  assert.deepEqual(
    daily.avoided.map((r) => r.candidate.status),
    ['idle', 'failed', 'pending']
  );
  assert.equal(daily.avoided[1].candidate.failedBuys, 1);
  assert.equal(daily.avoided[1].candidate.failedFeesXor, '0.1');
  assert.equal(daily.persistent.length, 1);
  assert.equal(daily.persistent[0].baseline.failedSales, 1);
  assert.equal(daily.persistent[0].candidate.heldDai, '5');
  assert.equal(daily.newlyUnsold.length, 1);
  assert.equal(daily.newlyUnsold[0].cashDeltaXor, '-1.4');
});

it('checks both settlement clocks and enforces the signed sale minimum to one base unit', () => {
  for (const scenario of ['direct', 'delay', 'delayHalf']) {
    const b = fixture('latency', ['unsold'], scenario);
    const c = fixture('margin', ['closed'], scenario);
    assert.equal(compareInventory(b, c).filter((r) => r.recovered.length).length, 2);
    c.traces[0].events[1].minimum = toCodec('1.500000000000000001', 18);
    assert.throws(() => compareInventory(b, c), /Below signed minimum/);
  }
});

it('rejects missing or repeated receipts, unpaired controls, and imprecise cash or inventory', () => {
  const b = fixture('latency', ['closed']);
  const c = fixture('margin', ['unsold']);
  assert.throws(() => compareInventory(b, { ...c, traces: [] }), /Trace and review/);
  assert.throws(() => compareInventory(b, { ...c, traces: [...c.traces, ...c.traces] }), /Duplicate/);
  assert.throws(
    () => compareInventory(b, { ...c, csv: c.csv.replace('control,accepted,0', 'control,accepted,1') }),
    /Mismatched control/
  );
  assert.throws(
    () => compareInventory(b, { ...c, csv: c.csv.replace('-1.1', '-1.100000000000000001') }),
    /Cash mismatch/
  );
  c.traces[0].heldDai = '9.999999999999999999';
  assert.throws(() => compareInventory(b, c), /Held DAI/);
});

it('matches the archived inventory audit for each scenario and calendar', () => {
  const rows = marginAudit();
  assert.equal(rows.length, 6);
  assert.deepEqual(rows, JSON.parse(readFileSync('docs/reports/smart-margin/exit-audit.json', 'utf8')));
});
