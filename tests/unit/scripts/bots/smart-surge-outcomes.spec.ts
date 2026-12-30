// @vitest-environment node
/** Generated order streams and ledger strings only. No pricing inputs or scored files. */
import { it, expect, vi } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import * as attribution from '../../../../scripts/bots/smart-surge-attribution';
import {
  surgeAccount,
  surgeChanges,
  surgeImpact,
  surgeOutcomes,
  firstOrders,
} from '../../../../scripts/bots/smart-surge-outcomes';

const hour = 3_600_000;
const unit = (s: string) => toCodec(s, 18);
type Trace = Parameters<typeof surgeAccount>[0];
type State = NonNullable<Trace['decisions'][number]['timing']>['state'];
function trace(arm = 'surge'): Trace {
  return {
    startMs: 0,
    phase: 0,
    arm,
    panel: 'older',
    scenario: 'delay',
    heldDai: '0',
    events: [],
    decisions: [],
    history: [],
    fills: [],
    failed: [],
  };
}

/** A retry after a paid failed opening is a second order without a new opening decision. */
function bid(
  t: Trace,
  h: number,
  state: State,
  action: 'submit' | 'pass' | 'add' | 'veto' = 'submit',
  result: 'filled' | 'failed' | 'pending' = 'filled'
) {
  const at = h * hour,
    terms = { at, fee: unit('0.1'), input: unit('1'), minimum: unit('10') };
  const admitted = action === 'submit' || action === 'add';
  if (!t.events.length)
    t.decisions.push({
      ...terms,
      action: 'opening',
      admitted,
      timing: { state },
      ...(t.arm !== 'screen' && { surge: { mode: t.arm, add: action === 'add', veto: action === 'veto' } }),
    });
  if (!admitted) return;
  t.events.push({ ...terms, action: 'submit', side: 'buy' });
  const r = { timestamp: at + hour, quotedAt: at, side: 'buy' as const, fee: '0.1' };
  if (result === 'pending') return;
  if (result === 'failed') t.failed.push({ ...r, reason: 'slippage' });
  else {
    t.heldDai = '10';
    t.fills.push({ ...r, input: '1', output: '10', swapFeeXor: '0.01' });
  }
}

function sale(t: Trace, h: number, output: string, status: string) {
  const at = hour * h,
    input = status === 'partial' ? '5' : t.heldDai;
  t.events.push({ at, fee: unit('0.1'), side: 'sell', action: 'submit', input: unit(input), minimum: unit(output) });
  const r = { timestamp: at + hour, quotedAt: at, side: 'sell' as const, fee: '0.1' };
  if (status === 'failed') t.failed.push({ ...r, reason: 'slippage' });
  else {
    t.fills.push({
      ...r,
      input,
      output,
      swapFeeXor: '0.01',
      ...(status === 'partial' ? { partial: true as const } : { roundTripNetXor: status }),
    });
    t.heldDai = status === 'partial' ? '5' : '0';
  }
}

it('separates the veto state from a replacement, even when it fails and needs a further paid retry', () => {
  const s = trace('screen'),
    t = trace();
  bid(s, 10, 'shock');
  sale(s, 12, '1.7', '0.5');
  bid(t, 10, 'shock', 'veto');
  bid(t, 11, 'continuation', 'veto');
  bid(t, 13, 'pause', 'submit', 'failed');
  bid(t, 15, 'quiet');
  sale(t, 20, '1.4', '0.1');
  const changes = surgeChanges(surgeAccount(s, '0.5'), surgeAccount(t, '0.1'));
  expect(changes).toMatchObject([
    {
      match: 'matched',
      state: 'shock',
      screenState: 'shock',
      signedState: 'pause',
      replacement: {
        hours: 3,
        side: 'candidate',
        state: 'pause',
        buys: [
          { outcome: 'failed', feesXor: '0.1' },
          { outcome: 'filled', feesXor: '0.11' },
        ],
      },
    },
    { match: 'prefix', state: 'continuation', replacement: null, cashDeltaXor: null },
  ]);
  expect(surgeImpact(changes)).toMatchObject({
    decisions: 2,
    matched: 1,
    replacement: 1,
    unmatched: { prefix: 1 },
    firstCashDeltaXor: '-0.4',
    firstLostProfitXor: '0.4',
    feesDeltaXor: '0.1',
    matchedLater: {
      starts: 1,
      failedThenBought: 1,
      retryAttempts: 1,
      buyFeesXor: '0.21',
      retryFeesXor: '0.11',
      feesXor: '0.32',
      unrecovered: 0,
    },
    observedLater: { starts: 1 },
  });
  t.history.push({ knownAt: 1 });
  const unmatched = surgeImpact(surgeChanges(surgeAccount(s, '0.5'), surgeAccount(t, '0.1')));
  expect(unmatched).toMatchObject({
    matched: 0,
    cashDeltaXor: '0',
    observedLater: { starts: 1 },
    matchedLater: { starts: 0 },
    unmatched: { history: 2 },
  });
});

it('measures an extra bid against the actual later Screen order and separates the first cycle from the grant', () => {
  const s = trace('screen'),
    t = trace('surgeEntry');
  bid(s, 60, 'shock', 'pass');
  bid(s, 80, 'quiet');
  sale(s, 82, '1.3', '0.1');
  bid(t, 60, 'shock', 'add');
  sale(t, 64, '1.6', '0.4');
  bid(t, 72, 'quiet');
  sale(t, 74, '1.1', '-0.1');
  const changes = surgeChanges(surgeAccount(s, '0.1'), surgeAccount(t, '0.3'));
  expect(changes[0].replacement).toMatchObject({ side: 'screen', state: 'quiet', hours: 20 });
  const impact = surgeImpact([...changes, { ...changes[0], startMs: 24 * hour }]);
  expect(impact).toMatchObject({
    matched: 2,
    quoteHours: 1,
    repeats: 1,
    firstCashDeltaXor: '0.6',
    cashDeltaXor: '0.4',
    candidate: { losses: 2 },
    concentration: [{ starts: 2, cashDeltaXor: '0.4', withoutHourXor: '0' }],
  });
  s.decisions[0].minimum = '1';
  const mismatch = surgeChanges(surgeAccount(s, '0.1'), surgeAccount(t, '0.3'));
  expect(mismatch[0]).toMatchObject({ match: 'proposal', replacement: null, screen: null });
});

it('keeps first-bid fees, partial inventory and unrecovered sale fees distinct from pending bids', () => {
  const t = trace(),
    u = trace(),
    v = trace();
  bid(t, 5, 'pause', 'submit', 'failed');
  bid(u, 5, 'pause');
  sale(u, 10, '1.4', 'failed');
  sale(u, 13, '0.6', 'partial');
  bid(v, 335, 'shock', 'submit', 'pending');
  const a = surgeAccount(u, '0');
  expect(a.risks[0]).toMatchObject({ status: 'unsold', partialSales: 1, cashXor: '-0.7', inventoryMarkXor: '0.7' });
  expect(firstOrders([surgeAccount(t, '-0.1').first, a.first, surgeAccount(v, '0').first])).toMatchObject({
    starts: 3,
    firstFailed: 1,
    failedNeverBought: 1,
    failedSaleUnrecovered: 1,
    unrecovered: 2,
    unrecoveredFailedFeesXor: '0.2',
    open: 1,
    pending: 1,
    feesXor: '0.42',
    cashXor: '-0.8',
    buyFeesXor: '0.21',
  });
});

it('rejects mixed treatments, missing timing states and a changed signed price', () => {
  const t = trace('surgeRisk');
  bid(t, 7, 'shock', 'add');
  expect(() => surgeAccount(t, '0')).toThrow(/Wrong action/);
  t.decisions[0].surge!.add = false;
  t.decisions[0].fee = '1';
  expect(() => surgeAccount(t, '0')).toThrow(/Changed opening/);
  delete t.decisions[0].timing;
  expect(() => surgeAccount(t, '0')).toThrow(/timing state/);
});

it('validates all four ledgers and counts signed and changed quotes by actual timing state', () => {
  const mock = vi.spyOn(attribution, 'surgeFiles').mockImplementation((_root, arm) => {
    const records: Trace[] = [],
      csv = ['header'];
    for (const scenario of ['direct', 'delay', 'delayHalf'])
      for (let i = 0; i < 177; i++) {
        const phase = i < 10 || (i >= 117 && i < 121) ? 0 : 1,
          startMs = i * 24 * hour,
          approved = i < 117;
        const t = { ...trace(arm), phase, startMs, scenario };
        let result = '0,0,0,0,0,0,false,0,false';
        if (!i && scenario === 'delay') {
          const added = arm === 'surge' || arm === 'surgeEntry';
          bid(t, 1, 'shock', added ? 'add' : 'pass');
          if (added) {
            sale(t, 4, '1.3', '0.1');
            result = '0.1,0.1,0.22,30,2,0,false,0,false';
          }
        }
        if (approved) records.push(t);
        for (const label of ['control', arm])
          csv.push(
            [
              new Date(startMs).toISOString(),
              t.panel,
              phase,
              scenario,
              label,
              approved ? 'accepted' : 'refused',
              label === 'control' ? '0,0,0,0,0,0,false,0,false' : result,
            ].join()
          );
      }
    return { csv: csv.join('\n'), fills: JSON.stringify(records.reverse()) };
  });
  try {
    const report = surgeOutcomes('unused');
    expect(report.summary).toHaveLength(24);
    const row = report.summary.find((r) => r.arm === 'surge' && !r.daily && r.scenario === 'delay');
    expect(row).toMatchObject({
      first: { starts: 10, idle: 9 },
      firstByState: { shock: { starts: 1, profitable: 1 } },
      add: { byState: { shock: { matched: 1, cashDeltaXor: '0.1' } } },
    });
    expect(report.changes).toHaveLength(2);
    const original = attribution.surgeFiles('unused', 'screen');
    mock.mockReturnValueOnce({
      ...original,
      csv: original.csv.replace('screen,accepted,0,0,0', 'screen,accepted,0,0,1'),
    });
    expect(() => surgeOutcomes('unused')).toThrow(/Grant fees mismatch/);
  } finally {
    mock.mockRestore();
  }
});
