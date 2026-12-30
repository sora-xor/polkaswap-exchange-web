// @vitest-environment node
/** Marker translation must not change signed offers or fee-only accounting. */
import { it, expect } from 'vitest';
import { splitAccount, splitOutcomeRows, splitOutcomes } from '../../../../scripts/bots/smart-split-outcomes';
type Trace = Parameters<typeof splitAccount>[1];

it('preserves the original signed order and rejects incorrect comparison labels', () => {
  const h = 3600000,
    terms = { at: h, fee: '100000000000000000', input: '1000000000000000000', minimum: '10000000000000000000' };
  const t: Trace = {
    arm: 'splitEntry',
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
        split: { mode: 'splitEntry', add: true, veto: false, original: false, rapid: true, hourBps: 115 },
      },
    ],
    fills: [],
    failed: [{ timestamp: h * 2, quotedAt: h, side: 'buy', fee: '0.1', reason: 'slippage' }],
  };
  const original = structuredClone(t);
  expect(splitAccount('splitEntry', t, '-0.1')).toMatchObject({
    t: { arm: 'splitEntry' },
    grant: { cashXor: '-0.1', feesXor: '0.1' },
    first: { added: true, round: { firstBid: 'failed' } },
  });
  expect(t).toEqual(original);
  expect(() => splitAccount('screen', t, '-0.1')).toThrow();
  expect(() => splitAccount('splitBoth', { ...t, arm: 'splitBoth' }, '-0.1')).toThrow();
  t.decisions[0].split!.original = true;
  expect(() => splitAccount('splitEntry', t, '-0.1')).toThrow(/original admission/);
  t.decisions[0].split!.original = false;
  t.decisions[0].split!.mode = 'splitRisk';
  expect(() => splitAccount('splitRisk', { ...t, arm: 'splitRisk' }, '-0.1')).toThrow();
});

/** Each calendar includes the same single misplaced bid. It is charged once. */
function synthetic(arm: Parameters<typeof splitAccount>[0]) {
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
      const bid = changed && (arm === 'splitEntry' || arm === 'splitBoth');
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
                  split: { mode: arm, add: bid, veto: false, original: false, rapid: true, hourBps: 115 },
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
  const { summary, changes, risks } = splitOutcomeRows(synthetic);
  expect(summary).toHaveLength(24);
  expect(changes.map((c) => c.arm)).toEqual(['splitEntry', 'splitBoth']);
  expect(risks).toEqual([]);
  const both = summary.filter((r) => r.arm === 'splitBoth' && r.scenario === 'delayHalf');
  expect(both).toHaveLength(2);
  for (const row of both) {
    expect(row).toMatchObject({
      cashXor: '-0.1',
      feesXor: '0.1',
      firstByState: { shock: { firstFailed: 1 } },
      add: { matched: 1, failed: 1, cashDeltaXor: '-0.1', firstFeesDeltaXor: '0.1' },
    });
  }
  expect(() =>
    splitOutcomeRows((arm) => {
      const f = synthetic(arm);
      return { ...f, csv: f.csv.replace('accepted,-0.1', 'accepted,0') };
    })
  ).toThrow(/Grant cash mismatch/);
});

it('rejects stale markers and malformed speed before using the inherited ledger', () => {
  const t: Trace = JSON.parse(synthetic('splitBoth').fills).find((t: Trace) => t.decisions.length);
  const d = t.decisions[0];
  const old = { ...d.split!, mode: 'shock' };
  expect(() => splitAccount('splitBoth', { ...t, decisions: [Object.assign({}, d, { shock: old })] }, '-0.1')).toThrow(
    /Unexpected Shock marker/
  );
  d.split!.hourBps = Number.NaN;
  expect(() => splitAccount('splitBoth', t, '-0.1')).toThrow(/Invalid Split speed/);
});

it('checks the archive before using development ledgers', () => {
  expect(() => splitOutcomes('study', () => '')).toThrow(/Changed archived grants/);
});
