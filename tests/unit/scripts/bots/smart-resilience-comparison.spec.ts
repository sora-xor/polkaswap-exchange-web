// @vitest-environment node
/** Synthetic ledgers isolate the policy mapping, opening status changes and paid retries. */
import { describe, expect, it } from 'vitest';
import { openingComparison, resilienceComparison } from '../../../../scripts/bots/smart-resilience-comparison';
import { toCodec } from '@/features/bot-trading/amounts';

const names = ['direct', 'delay', 'delayHalf'];
const header =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';
const cash = '0,0,0,0,0,0,false,0,false';
const paid = '-0.1,-0.1,0.1,100,0,0,false,1,false';
const gain = '0.100000000000000001,0.100000000000000001,0.2,100,2,0,false,0,false';

/** A launch refused in both policies stays in cash. */
function ledger(arm: string, delay: string) {
  const rows = [header];
  for (let i = 0; i < 177; i++) {
    const old = i < 169,
      at = new Date((i + (old ? 0 : 60)) * 86400000).toISOString();
    const phase = ((old ? 168 : 176) - i) % 14,
      review = i === 14 ? 'impact-limit' : 'accepted';
    for (const name of names) {
      const id = [at, old ? 'old' : 'new', phase, name].join();
      rows.push(
        [id, 'control', review, cash].join(),
        [id, arm, review, review !== 'accepted' ? cash : name === 'direct' || i !== 0 ? gain : delay].join()
      );
    }
  }
  return rows.join('\n') + '\n';
}
const csv = ledger('resilience', gain);
const archive = {
  patience: ledger('patience', paid),
  nativeNow: ledger('nativeNow', cash),
  anchorNow: ledger('anchorNow', gain),
};

type Trace = Parameters<typeof openingComparison>[0][number];
const hour = 3600000;
/** Generate ten disjoint accepted starts, plus 107 further accepted daily starts. */
function traces(arm: string) {
  const rows: Trace[] = [];
  for (const scenario of names) {
    for (let i = 0; i < 117; i++) {
      const startMs = i * 24 * hour;
      const t = { arm, panel: 'first', phase: i < 10 ? 0 : 1 + (i % 13), startMs, scenario };
      const newRule = arm === 'resilience';
      const delayed = scenario !== 'direct';
      const failed = delayed && (i === 0 || (!newRule && i === 1));
      const idle = (i === 2 && !newRule) || (i === 3 && newRule) || i > 5;
      const pending = i === 4 && newRule && delayed;
      const input = newRule && i === 5 ? '1.000000000000000001' : '1';
      const at = startMs + (pending ? 335 : newRule && i === 5 ? 2 : 1) * hour;
      const order = {
        side: 'buy',
        action: 'submit',
        at,
        input: toCodec(input, 18),
        minimum: toCodec('4', 18),
      } as const;
      const retry = failed && i === 0 && newRule;
      const quotedAt = retry ? at + 2 * hour : at;
      rows.push({
        ...t,
        events: idle ? [{ ...order, action: 'wait' }] : retry ? [order, { ...order, at: quotedAt }] : [order],
        failed: failed ? [{ side: 'buy', quotedAt: at, timestamp: at + hour }] : [],
        fills:
          pending || idle || (failed && !retry)
            ? []
            : [{ side: 'buy', quotedAt, timestamp: quotedAt + (delayed ? hour : 0), input, output: '4.1' }],
      });
    }
  }
  return rows;
}

describe('Smart resilience comparisons', () => {
  it('keeps the primary and secondary controls distinct, with rejections, resampling, shifts and exact costs', () => {
    const report = resilienceComparison(csv, archive);
    expect(report.patience.passed).toBe(true);
    expect(Object.keys(report.patience.criteria)).toHaveLength(10);
    expect(report.patience.rows[2]).toMatchObject({
      scenario: 'delay',
      daily: false,
      scheduled: 14,
      accepted: 13,
      baseline: { feeOnly: 1, failures: 1 },
      candidate: { feeOnly: 0, failures: 0 },
      cohorts: { gainedFills: { cashXor: '0.200000000000000001' } },
      delta: { leaveOneOut: { failures: { min: -1, max: 0 } } },
    });
    expect(report.nativeNow.rows[2].baseline.idle).toBe(1);
    expect(report.anchorNow.rows[2].baseline.fills).toBe(26);
    expect(report.v22.rows[2].baseline.idle).toBe(13);
    expect(report.nativeNow.criteria.fewerFailures).toBe(false);
    for (const comparator of [report.patience, report.nativeNow]) {
      for (const r of comparator.rows) {
        if (r.daily) expect(r.phases).toHaveLength(14);
        else {
          expect(r.bootstrap?.map((b) => b.blockLength)).toEqual([1, 2, 3, 4]);
          expect(r.bootstrap?.every((b) => b.draws === 10000)).toBe(true);
        }
      }
    }
  }, 30000);
  it('rejects changed controls and mislabeled arms before translating for the frozen scorer', () => {
    expect(() => resilienceComparison(csv.replace(',resilience,', ',patience,'), archive)).toThrow('Unexpected arm');
    expect(() =>
      resilienceComparison(csv.replace(',control,accepted,' + cash, ',control,accepted,' + paid), archive)
    ).toThrow('Different paired controls');
    expect(() => resilienceComparison(csv, { ...archive, anchorNow: archive.nativeNow })).toThrow('Unexpected arm');
    expect(() => resilienceComparison('')).toThrow('Expected paired grants');
  });
  it('distinguishes a failed first purchase from its successful replacement and measures one-unit changes', () => {
    const rows = openingComparison(traces('patience'), traces('resilience').reverse());
    expect(rows).toHaveLength(6);
    const row = rows[2];
    expect(row).toMatchObject({
      scenario: 'delay',
      daily: false,
      accepted: 10,
      transitions: {
        failed: { failed: 1, filled: 1 },
        filled: { idle: 1, pending: 1, filled: 1 },
        idle: { filled: 1, idle: 4 },
      },
      firstBid: { both: 4, smaller: 0, larger: 1, sameSize: 3, gained: 1, lost: 1, later: 2 },
      firstFill: { gained: 3, lost: 2, both: 1, larger: 1, later: 1 },
    });
    expect(row.starts[0].candidate).toMatchObject({ outcome: 'failed', bid: { at: hour }, purchase: { at: 4 * hour } });
    expect(row.starts[4].candidate.purchase).toBeNull();
    expect(rows[3].accepted).toBe(117);
  });
  it('rejects missing, duplicate and mismatched traces and discrepancies with the submitted order', () => {
    const old = traces('patience'),
      next = traces('resilience');
    expect(() => openingComparison(old, next.slice(1))).toThrow('Missing approved starts');
    expect(() => openingComparison(old, [...next, next[0]])).toThrow('Duplicate start');
    expect(() => openingComparison(old, [{ ...next[0], phase: 1 }, ...next.slice(1)])).toThrow('Different start');
    expect(() =>
      openingComparison(old, [{ ...next[0], fills: [{ ...next[0].fills[0], output: '3' }] }, ...next.slice(1)])
    ).toThrow();
  });
});
