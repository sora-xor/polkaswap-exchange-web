// @vitest-environment node
/** Synthetic development ledgers with controlled changes in participation and fees. */
import { describe, expect, it } from 'vitest';
import { patienceComparison } from '../../../../scripts/bots/smart-patience-comparison';

const header =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';
const cash = '0,0,0,0,0,0,false,0,false';
const closed = '0.1,0.1,0.2,200,2,0,false,0,false';
const stale = '-0.1,-0.1,0.1,100,0,0,false,1,false';
const trapped = '-1,-0.2,0.2,600,1,0,true,1,true';
const later = '0.100000000000000001,0.100000000000000001,0.2,200,2,0,false,0,false';

/** Repeat the original panel lengths with a disjoint final start and a rejected second start. */
function ledger(arm: string, choice: (i: number, scenario: string) => string) {
  const lines = [header];
  for (let i = 0; i < 177; i++) {
    const older = i < 169;
    const utc = new Date((i + (older ? 0 : 60)) * 86400000).toISOString();
    const phase = ((older ? 168 : 176) - i) % 14,
      review = i === 14 ? 'impact-limit' : 'accepted';
    for (const scenario of ['direct', 'delay', 'delayHalf']) {
      const prefix = [utc, older ? 'first' : 'second', phase, scenario].join();
      lines.push([prefix, 'control', review, cash].join());
      lines.push([prefix, arm, review, review === 'accepted' ? choice(i, scenario) : cash].join());
    }
  }
  return lines.join('\n') + '\n';
}

const candidate = ledger('patience', (i, scenario) => {
  if (scenario === 'direct') return closed;
  if (i === 42) return cash;
  if (i === 56) return stale;
  return i === 176 ? later : closed;
});
const archive = {
  nativeNow: ledger('nativeNow', (i, scenario) =>
    scenario === 'direct' ? closed : i === 0 ? stale : i === 28 ? trapped : i === 56 ? cash : closed
  ),
  anchorNow: ledger('anchorNow', (i, scenario) =>
    scenario === 'direct' ? closed : i === 42 ? cash : i === 56 ? stale : closed
  ),
  timing: ledger('timing', (i, scenario) => (scenario === 'delayHalf' && i === 1 ? trapped : closed)),
};

describe('Smart patience participation and economic checks', () => {
  it('pairs starts, preserves failed attempts and verifies exact fees and independent shifts', () => {
    const { nativeNow, anchorNow, timing, v22 } = patienceComparison(candidate, archive);
    expect(nativeNow.passed).toBe(true);
    expect(nativeNow.rows).toHaveLength(6);
    const delayed = nativeNow.rows.find((r) => r.scenario === 'delay' && !r.daily)!;
    expect(delayed).toMatchObject({
      scheduled: 14,
      accepted: 13,
      baseline: {
        idle: 1,
        feeOnly: 1,
        filledStarts: 11,
        fills: 21,
        attempts: 23,
        failures: 2,
        failureRate: 2 / 23,
        pending: 1,
        open: 1,
        cashLosses: 2,
        markedLosses: 2,
      },
      candidate: {
        idle: 1,
        feeOnly: 1,
        filledStarts: 11,
        fills: 22,
        attempts: 23,
        failures: 1,
        failureRate: 1 / 23,
        pending: 0,
        open: 0,
      },
      cohorts: {
        gainedFills: { starts: 1, cashXor: '0.2', baselineFailures: 1 },
        lostFills: { starts: 1, cashXor: '-0.1', feesXor: '-0.2' },
        sharedFills: {
          starts: 10,
          cashXor: '1.100000000000000001',
          markedXor: '0.300000000000000001',
          baselineFailures: 1,
          candidateFailures: 0,
        },
        neitherFilled: { starts: 1, cashXor: '-0.1', candidateFailures: 1 },
      },
      delta: {
        cash: { wins: 3, losses: 2, ties: 9, leaveOneOutMinXor: '0' },
        leaveOneOut: { worstBps: { min: -400, max: 0 }, failures: { min: -2, max: 0 } },
      },
    });
    for (const result of [nativeNow, anchorNow])
      for (const row of result.rows) {
        if (row.daily) {
          expect(row.scheduled).toBe(177);
          expect(row.phases).toHaveLength(14);
          expect(row.phases![0].starts).toBe(14);
          expect(row.bootstrap).toBeUndefined();
        } else {
          expect(row.bootstrap!.map((x) => x.blockLength)).toEqual([1, 2, 3, 4]);
          expect(row.bootstrap!.every((x) => x.draws === 10000 && x.fixedGrants === 1)).toBe(true);
          expect(row.phases).toBeUndefined();
        }
      }
    expect(anchorNow.rows[2].delta.cash.meanXor).toBe('0');
    expect(anchorNow.criteria).toMatchObject({
      moreFills: false,
      moreCash: true,
      moreMarked: true,
      fewerFailures: false,
    });
    expect(timing.passed).toBe(false);
    expect(v22.rows[0].baseline).toMatchObject({ idle: 13, attempts: 0, failureRate: null });
    expect(v22.rows.every((r) => !r.bootstrap)).toBe(true);
  }, 30000);
  it('fails closed on duplicate or missing starts and changed controls', () => {
    const lines = candidate.split('\n');
    expect(() => patienceComparison([lines[0], ...lines.slice(1, 3), ...lines.slice(1)].join('\n'), archive)).toThrow(
      'duplicate'
    );
    expect(() => patienceComparison([lines[0], ...lines.slice(3)].join('\n'), archive)).toThrow();
    expect(() =>
      patienceComparison(candidate.replace(',control,accepted,' + cash, ',control,accepted,' + closed), archive)
    ).toThrow('Different paired controls');
  });
  it('rejects invalid amounts, a nonzero refusal, a changed arm, or a fee-only gain', () => {
    for (const changed of [
      candidate.replace(closed, '0.0000000000000000001,0.1,0,0,2,0,false,0,false'),
      candidate.replace(',patience,impact-limit,' + cash, ',patience,impact-limit,' + stale),
      candidate.replace(',patience,', ',timing,'),
      candidate.replace(stale, '0.1,0.1,0.1,100,0,0,false,1,false'),
    ])
      expect(() => patienceComparison(changed, archive)).toThrow();
  });
  it('checks the pinned comparator paths on the application entry point', () => {
    expect(() => patienceComparison('')).toThrow(header);
  });
});
