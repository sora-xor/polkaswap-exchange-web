// @vitest-environment node
/** Marker translation must not change signed offers or fee-only accounting. */
import { it, expect } from 'vitest';
import { nextAccount, nextOutcomeRows, nextOutcomes } from '../../../../scripts/bots/smart-next-outcomes';
type Trace = Parameters<typeof nextAccount>[1];

it('preserves the original next order and rejects incorrect comparison labels', () => {
  const h = 3600000,
    terms = { at: h, fee: '100000000000000000', input: '1000000000000000000', minimum: '10000000000000000000' };
  const t: Trace = {
    arm: 'nextEntry',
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
        next: { mode: 'nextEntry', add: true, veto: false, original: false, rapid: true, hourBps: 115 },
      },
    ],
    fills: [],
    failed: [{ timestamp: h * 2, quotedAt: h, side: 'buy', fee: '0.1', reason: 'slippage' }],
  };
  const original = structuredClone(t);
  expect(nextAccount('nextEntry', t, '-0.1')).toMatchObject({
    t: { arm: 'nextEntry' },
    grant: { cashXor: '-0.1', feesXor: '0.1' },
    first: { added: true, round: { firstBid: 'failed' } },
  });
  expect(t).toEqual(original);
  expect(() => nextAccount('screen', t, '-0.1')).toThrow();
  expect(() => nextAccount('next', { ...t, arm: 'next' }, '-0.1')).toThrow();
  t.decisions[0].next!.original = true;
  expect(() => nextAccount('nextEntry', t, '-0.1')).toThrow(/original admission/);
  t.decisions[0].next!.original = false;
  t.decisions[0].next!.mode = 'nextRisk';
  expect(() => nextAccount('nextRisk', { ...t, arm: 'nextRisk' }, '-0.1')).toThrow();
});

/** Each calendar includes the same single misplaced bid. It is charged once. */
function synthetic(arm: Parameters<typeof nextAccount>[0]) {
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
      const bid = changed && (arm === 'nextEntry' || arm === 'next');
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
                  next: { mode: arm, add: bid, veto: false, original: false, rapid: true, hourBps: 115 },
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
  const { summary, changes, risks } = nextOutcomeRows(synthetic);
  expect(summary).toHaveLength(24);
  expect(changes.map((c) => c.arm)).toEqual(['nextEntry', 'next']);
  expect(risks).toEqual([]);
  const both = summary.filter((r) => r.arm === 'next' && r.scenario === 'delayHalf');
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
    nextOutcomeRows((arm) => {
      const f = synthetic(arm);
      return { ...f, csv: f.csv.replace('accepted,-0.1', 'accepted,0') };
    })
  ).toThrow(/Grant cash mismatch/);
});

it('rejects stale markers and malformed speed before using the inherited ledger', () => {
  const t: Trace = JSON.parse(synthetic('next').fills).find((t: Trace) => t.decisions.length);
  const d = t.decisions[0];
  const old = { ...d.next!, mode: 'shock' };
  expect(() => nextAccount('next', { ...t, decisions: [Object.assign({}, d, { shock: old })] }, '-0.1')).toThrow(
    /Unexpected Shock marker/
  );
  d.next!.hourBps = Number.NaN;
  expect(() => nextAccount('next', t, '-0.1')).toThrow(/Invalid Next speed/);
});

it('checks the archive before using development ledgers', () => {
  expect(() => nextOutcomes('study', () => '')).toThrow(/Changed archived grants/);
});
