// @vitest-environment node
/** Synthetic, matched arrival studies exercising both reference slots and both launch calendars. */
import { describe, expect, it } from 'vitest';
import { arrivalComparison, openingArrivals } from '../../../../scripts/bots/smart-arrival-comparison';
import { toCodec } from '@/features/bot-trading/amounts';

const scenarios = ['direct', 'delay', 'delayHalf'];
const cash = '0,0,0,0,0,0,false,0,false';
const paid = '-0.1,-0.1,0.1,100,0,0,false,1,false';
const gain = '0.100000000000000001,0.100000000000000001,0.2,100,2,0,false,0,false';

/** Vary only the first accepted delayed observation in the two-panel sample. */
function ledger(arm: string, delayed: string) {
  const rows = [
    'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending',
  ];
  for (let i = 0; i < 177; i++) {
    const older = i < 169,
      utc = new Date((i + (older ? 0 : 60)) * 86400000).toISOString(),
      phase = ((older ? 168 : 176) - i) % 14,
      review = i === 14 ? 'impact-limit' : 'accepted';
    for (const name of scenarios) {
      const id = [utc, older ? 'old' : 'new', phase, name].join();
      const result = i === 14 ? cash : !i && name !== 'direct' ? delayed : gain;
      rows.push([id, 'control', review, cash].join(), [id, arm, review, result].join());
    }
  }
  return rows.join('\n') + '\n';
}
const csv = ledger('arrival', gain);
const archive = {
  resilience: ledger('resilience', paid),
  patience: ledger('patience', cash),
  anchorNow: ledger('anchorNow', gain),
};

/** One newly successful delayed opening for both comparisons, reached from different histories. */
function traces(arm: string): Parameters<typeof openingArrivals>[0] {
  const hour = 3600000;
  return scenarios.flatMap((scenario) =>
    Array.from({ length: 117 }, (_, i) => {
      const startMs = i * 24 * hour;
      const delayed = !i && scenario !== 'direct';
      const buy = { side: 'buy', quotedAt: startMs, timestamp: startMs + hour } as const;
      const order = {
        side: 'buy',
        action: 'submit',
        at: startMs,
        input: toCodec('1', 18),
        minimum: toCodec('4', 18),
      } as const;
      return {
        startMs,
        panel: 'old',
        phase: i < 10 ? 0 : 1 + (i % 13),
        scenario,
        arm,
        events: delayed && arm !== 'patience' ? [order] : [],
        failed: delayed && arm === 'resilience' ? [buy] : [],
        fills: delayed && arm === 'arrival' ? [{ ...buy, input: '1', output: '4.1' }] : [],
      };
    })
  );
}

describe('Smart arrival comparisons', () => {
  it('resamples resilience and patience separately and retains exact cash differences and the ten checks', () => {
    const result = arrivalComparison(csv, archive);
    expect(Object.keys(result.resilience.criteria)).toHaveLength(10);
    expect(result.resilience.passed).toBe(true);
    expect(result.patience.criteria.fewerFailures).toBe(false);
    expect(result.resilience.rows[2]).toMatchObject({
      scenario: 'delay',
      daily: false,
      scheduled: 14,
      accepted: 13,
      baseline: { failures: 1, feeOnly: 1 },
      candidate: { failures: 0, fills: 26 },
      cohorts: { gainedFills: { cashXor: '0.200000000000000001' } },
    });
    expect(result.patience.rows[2].baseline.idle).toBe(1);
    expect(result.anchorNow.rows[2].baseline.fills).toBe(26);
    expect(result.v22.rows[2].baseline.idle).toBe(13);
    for (const ref of [result.resilience, result.patience]) {
      expect(ref.rows).toHaveLength(6);
      for (const row of ref.rows) {
        if (row.daily) expect(row.phases).toHaveLength(14);
        else expect(row.bootstrap?.map((b) => b.draws)).toEqual([10000, 10000, 10000, 10000]);
      }
    }
  }, 30000);
  it('rejects mislabeled ledgers and control drift before scoring', () => {
    expect(() => arrivalComparison('')).toThrow('Expected paired grants');
    expect(() => arrivalComparison(archive.resilience, archive)).toThrow('Unexpected arm');
    expect(() => arrivalComparison(csv, { ...archive, patience: archive.resilience })).toThrow('Unexpected arm');
    expect(() =>
      arrivalComparison(csv.replace(',control,accepted,' + cash, ',control,accepted,' + paid), archive)
    ).toThrow('Different paired controls');
  });
  it('keeps the same arrival traces usable with both reference arms without changing the source', () => {
    const arrival = traces('arrival');
    const failed = openingArrivals(traces('resilience'), arrival);
    const idle = openingArrivals(traces('patience'), arrival);
    expect(failed[2]).toMatchObject({
      scenario: 'delay',
      daily: false,
      accepted: 10,
      transitions: { failed: { filled: 1 } },
      firstBid: { both: 1 },
      firstFill: { gained: 1 },
    });
    expect(idle[5]).toMatchObject({
      scenario: 'delayHalf',
      daily: true,
      accepted: 117,
      transitions: { idle: { filled: 1 } },
      firstBid: { gained: 1 },
      firstFill: { gained: 1 },
    });
    expect(arrival.every((r) => r.arm === 'arrival')).toBe(true);
  });
  it('rejects swapped or mixed trace arms and missing paired starts', () => {
    const prior = traces('resilience'),
      next = traces('arrival');
    expect(() => openingArrivals(next, prior)).toThrow('Expected resilience or patience traces');
    expect(() => openingArrivals([prior[0], ...next.slice(1)], next)).toThrow('Unexpected trace arm');
    expect(() => openingArrivals(prior, prior)).toThrow('Unexpected trace arm');
    expect(() => openingArrivals(prior, next.slice(1))).toThrow('Missing approved starts');
  });
});
