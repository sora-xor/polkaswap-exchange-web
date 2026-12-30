// @vitest-environment node
/** Marker translation must not change signed offers or fee-only accounting. */
import { it, expect } from 'vitest';
import { deferAccount, deferOutcomeRows, deferOutcomes } from '../../../../scripts/bots/smart-defer-outcomes';
type Trace = Parameters<typeof deferAccount>[1];

it('preserves the original defer order and rejects incorrect comparison labels', () => {
  const h = 3600000,
    terms = { at: h, fee: '100000000000000000', input: '1000000000000000000', minimum: '10000000000000000000' };
  const t: Trace = {
    arm: 'deferEntry',
    startMs: 0,
    panel: 'older',
    phase: 0,
    scenario: 'delay',
    heldDai: '0',
    history: [],
    events: [{ ...terms, action: 'submit', side: 'buy' }],
    decisions: [
      {
        ...terms,
        action: 'opening',
        admitted: true,
        timing: { state: 'shock' },
        defer: { mode: 'deferEntry', add: true, veto: false, original: false, rapid: true, hourBps: 115 },
      },
    ],
    fills: [],
    failed: [{ timestamp: h * 2, quotedAt: h, side: 'buy', fee: '0.1', reason: 'slippage' }],
  };
  const original = structuredClone(t);
  expect(deferAccount('deferEntry', t, '-0.1')).toMatchObject({
    t: { arm: 'deferEntry' },
    grant: { cashXor: '-0.1', feesXor: '0.1' },
    first: { added: true, round: { firstBid: 'failed' } },
  });
  expect(t).toEqual(original);
  expect(() => deferAccount('screen', t, '-0.1')).toThrow();
  expect(() => deferAccount('defer', { ...t, arm: 'defer' }, '-0.1')).toThrow();
  t.decisions[0].defer!.original = true;
  expect(() => deferAccount('deferEntry', t, '-0.1')).toThrow(/original admission/);
  t.decisions[0].defer!.original = false;
  t.decisions[0].defer!.mode = 'deferRisk';
  expect(() => deferAccount('deferRisk', { ...t, arm: 'deferRisk' }, '-0.1')).toThrow();
});

/** Each calendar includes the same single misplaced bid. It is charged once. */
function synthetic(arm: Parameters<typeof deferAccount>[0]) {
  const rows = ['header'],
    traces: Trace[] = [];
  const flat = '0,0,0,0,0,0,false,0,false';
  const h = 3600000;
  for (const scenario of ['direct', 'delay', 'delayHalf']) {
    for (let i = 0; i < 177; i++) {
      const phase = i < 14 ? 0 : 1,
        startMs = i * 24 * h;
      const accepted = i < 10 || (i >= 14 && i < 121);
      const review = accepted ? 'accepted' : 'refused';
      const id = [new Date(startMs).toISOString(), 'older', phase, scenario];
      const changed = i === 0 && scenario === 'delayHalf';
      const bid = changed && (arm === 'deferEntry' || arm === 'defer');
      rows.push(
        [...id, 'control', review, flat].join(),
        [...id, arm, review, bid ? '-0.1,-0.1,0.1,100,0,0,false,1,false' : flat].join()
      );
      if (!accepted) continue;
      const terms = { at: h, fee: '100000000000000000', input: '1000000000000000000', minimum: '10000000000000000000' };
      traces.push({
        arm,
        scenario,
        startMs,
        phase,
        panel: 'older',
        events: bid ? [{ ...terms, action: 'submit', side: 'buy' }] : [],
        fills: [],
        failed: bid ? [{ timestamp: h * 2, quotedAt: h, side: 'buy', fee: '0.1', reason: 'slippage' }] : [],
        heldDai: '0',
        history: [],
        decisions: changed
          ? [
              {
                ...terms,
                action: 'opening',
                timing: { state: 'shock' },
                admitted: bid,
                ...(arm !== 'screen' && {
                  defer: { mode: arm, add: bid, veto: false, original: false, rapid: true, hourBps: 115 },
                }),
              },
            ]
          : [],
      });
    }
  }
  return { csv: rows.join('\n'), fills: JSON.stringify(traces) };
}

it('uses one distinct matched receipt in both overlapping calendars and rejects changed cash', () => {
  const { summary, changes, risks } = deferOutcomeRows(synthetic);
  expect(summary).toHaveLength(24);
  expect(changes).toHaveLength(2);
  expect(risks).toEqual([]);
  for (const row of summary.filter((r) => r.arm === 'defer' && r.scenario === 'delayHalf')) {
    expect(row).toMatchObject({
      cashXor: '-0.1',
      feesXor: '0.1',
      firstByState: { shock: { firstFailed: 1 } },
      add: { matched: 1, failed: 1, cashDeltaXor: '-0.1', firstFeesDeltaXor: '0.1' },
    });
  }
  expect(() =>
    deferOutcomeRows((arm) => {
      const f = synthetic(arm);
      return { ...f, csv: f.csv.replace('accepted,-0.1', 'accepted,0') };
    })
  ).toThrow(/Grant cash mismatch/);
});

it('checks the archive before using development ledgers', () => {
  expect(() => deferOutcomes('study', () => '')).toThrow(/Changed archived grants/);
});
