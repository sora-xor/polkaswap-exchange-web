// @vitest-environment node
/** Synthetic paired calendars with no dependency on archived market results. */
import { describe, expect, it } from 'vitest';
import { anchorParticipation } from '../../../../scripts/bots/smart-anchor-participation';
import type { InventoryRow } from '../../../../scripts/bots/smart-recovery-checks';
import { inventoryMetrics } from '../../../../scripts/bots/smart-recovery-inventory';

const empty = inventoryMetrics(
  {
    fills: [],
    equity: [],
    trades: 0,
    returnPercent: '0',
    drawdownPercent: '0',
    maxImpactPercent: '0',
  },
  1
);
const header =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';
const zero = '0,0,0,0,0,0,false,0,false';

/** Mirror all ten stress labels. The extra overlapping start buys but fails to exit. */
function example(): Parameters<typeof anchorParticipation> {
  const inventory: InventoryRow[] = [];
  const grants = { anchor: [] as string[], recovery: [] as string[] };
  const idle = { metrics: empty, outcome: zero };
  const paid = {
    metrics: { ...empty, idle: 0, failedBuys: 2, feeOnly: 1 },
    outcome: '-0.2,-0.2,0.2,200,0,0,false,2,false',
  };
  const pending = { metrics: { ...empty, idle: 0, pending: 1 }, outcome: '0,0,0,0,0,0,false,0,true' };
  const closed = {
    metrics: { ...empty, idle: 0, positions: 1, recovered: 1 },
    outcome: '0.100000000000000001,0.100000000000000001,0.2,89,2,0,false,0,false',
  };
  const held = {
    metrics: { ...empty, idle: 0, positions: 1, open: 1, failedSells: 1 },
    outcome: '-1.2,-0.1,0.2,290,1,0,true,1,false',
  };
  const pairs = [
    { recovery: idle, anchor: closed },
    { recovery: idle, anchor: paid },
    { recovery: idle, anchor: pending },
    { recovery: closed, anchor: closed },
    { recovery: closed, anchor: idle },
    { recovery: null, anchor: null },
    { recovery: idle, anchor: held },
  ];
  for (const scenario of [
    'direct',
    'delay',
    'delayHalf',
    'mixed',
    'half',
    'thin',
    'quarter',
    'failure',
    'delayHeadroom',
    'fees',
  ]) {
    for (const [i, pair] of pairs.entries()) {
      const startUtc = new Date((14 * i + Number(i === 6)) * 86400000).toISOString();
      const phase = Number(i === 6);
      for (const arm of ['anchor', 'recovery'] as const) {
        const session = pair[arm];
        if (session) inventory.push({ startUtc, phase, scenario, arm, metrics: session.metrics });
        grants[arm].push(
          [
            startUtc,
            'synthetic',
            phase,
            scenario,
            arm,
            session ? 'accepted' : 'impact-limit',
            session?.outcome ?? zero,
          ].join()
        );
      }
    }
  }
  return [[header, ...grants.anchor.reverse()].join('\n'), inventory, [header, ...grants.recovery].join('\n')];
}

describe('Smart participation compared with recovery', () => {
  it('distinguishes fees and pending orders from successful fills, matches by date and keeps refused grants separate', () => {
    const rows = anchorParticipation(...example());
    expect(rows).toHaveLength(20);
    for (const row of rows.filter((r) => !r.daily)) {
      expect(row).toMatchObject({
        scheduled: 6,
        accepted: 5,
        refused: 1,
        recovery: { idle: 3, filled: 2, fills: 4, cashCodec: '200000000000000002' },
        anchor: {
          idle: 1,
          filled: 2,
          fills: 4,
          failures: 2,
          feeOnly: 1,
          losingCash: 1,
          pending: 1,
          cashCodec: '2',
          feesCodec: '600000000000000000',
          worstBps: 200,
        },
        formerlyIdle: { count: 3, anchor: { cashCodec: '-99999999999999999', filled: 1, feeOnly: 1, pending: 1 } },
        regained: {
          count: 1,
          anchor: { cashCodec: '100000000000000001', recovered: 1, worstBps: 89 },
          starts: [new Date(0).toISOString()],
        },
        newlyIdle: { count: 1, recovery: { filled: 1 }, anchor: { filled: 0 } },
        sharedFills: { count: 1, recovery: { fills: 2 }, anchor: { fills: 2 } },
      });
    }
  });
  it('separates the daily calendar and accounts for a regained fill with trapped inventory', () => {
    const rows = anchorParticipation(...example());
    expect(rows.find((row) => row.daily && row.scenario === 'delayHalf')).toMatchObject({
      scheduled: 7,
      accepted: 6,
      refused: 1,
      regained: {
        count: 2,
        anchor: {
          filled: 2,
          fills: 3,
          open: 1,
          failedSells: 1,
          worstBps: 290,
          cashCodec: '-1099999999999999999',
          markedCodec: '1',
        },
      },
    });
  });
  it('rejects a duplicate, missing receipt, nonzero refusal or changed review', () => {
    const [csv, inventory, prior] = example();
    expect(() => anchorParticipation(csv + '\n' + csv.split('\n')[1], inventory, prior)).toThrow('Duplicate grant');
    expect(() => anchorParticipation(csv, inventory.slice(1), prior)).toThrow('Unmatched inventory');
    expect(() => anchorParticipation(csv.replace('impact-limit,0,', 'impact-limit,1,'), inventory, prior)).toThrow(
      'Nonzero refused grant'
    );
    expect(() => anchorParticipation(csv.replace('impact-limit', 'changed'), inventory, prior)).toThrow(
      'Review changed'
    );
  });
});
