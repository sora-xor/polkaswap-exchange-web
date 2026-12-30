// @vitest-environment node
/** Synthetic ledgers and traces isolate reference assignment, control integrity and opening transitions. */
import { describe, expect, it, vi } from 'vitest';
import { tempoComparison, openingTempo } from '../../../../scripts/bots/smart-tempo-comparison';
import { toCodec } from '@/features/bot-trading/amounts';

vi.mock('node:fs', () => ({ readFileSync: () => 'unexpected archive' }));

const scenarios = ['direct', 'delay', 'delayHalf'];
const flat = '0,0,0,0,0,0,false,0,false';
const fee = '-0.1,-0.1,0.1,100,0,0,false,1,false';
const gain = '0.100000000000000001,0.100000000000000001,0.2,100,2,0,false,0,false';

/** Two synthetic panels with one rejected primary start and one policy-specific delayed outcome. */
function ledger(arm: string, delayed: string) {
  const rows = [
    'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending',
  ];
  for (let i = 0; i < 177; i++) {
    const old = i < 169,
      utc = new Date((i + (old ? 0 : 60)) * 86400000).toISOString(),
      phase = ((old ? 168 : 176) - i) % 14,
      review = i === 14 ? 'impact-limit' : 'accepted';
    for (const scenario of scenarios) {
      const id = [utc, old ? 'old' : 'new', phase, scenario].join();
      const result = i === 14 ? flat : !i && scenario !== 'direct' ? delayed : gain;
      rows.push([id, 'control', review, flat].join(), [id, arm, review, result].join());
    }
  }
  return rows.join('\n') + '\n';
}
const csv = ledger('tempo', gain);
const archive = {
  arrival: ledger('arrival', fee),
  resilience: ledger('resilience', flat),
  patience: ledger('patience', gain),
};

/** First delayed bid failed for arrival, stayed idle for resilience and filled for tempo. */
function traces(arm: string): Parameters<typeof openingTempo>[0] {
  const hour = 3600000;
  return scenarios.flatMap((scenario) =>
    Array.from({ length: 117 }, (_, i) => {
      const startMs = i * 24 * hour;
      const placed = !i && scenario !== 'direct' && arm !== 'resilience';
      const input = arm === 'tempo' ? '1' : '1.000000000000000001';
      const receipt = { side: 'buy', quotedAt: startMs, timestamp: startMs + hour } as const;
      const order = {
        side: 'buy',
        action: 'submit',
        at: startMs,
        input: toCodec(input, 18),
        minimum: toCodec('4', 18),
      } as const;
      return {
        startMs,
        arm,
        scenario,
        panel: 'old',
        phase: i < 10 ? 0 : 1 + (i % 13),
        events: placed ? [order] : [],
        failed: placed && arm === 'arrival' ? [receipt] : [],
        fills: placed && arm === 'tempo' ? [{ ...receipt, input, output: '4.1' }] : [],
      };
    })
  );
}

describe('Smart tempo comparisons', () => {
  it('resamples arrival and resilience, retaining refusals, exact net changes and each reference separately', () => {
    const result = tempoComparison(csv, archive);
    expect(result.arrival.passed).toBe(true);
    expect(Object.keys(result.arrival.criteria)).toHaveLength(10);
    expect(result.resilience.criteria.fewerFailures).toBe(false);
    expect(result.arrival.rows[2]).toMatchObject({
      scenario: 'delay',
      daily: false,
      scheduled: 14,
      accepted: 13,
      baseline: { feeOnly: 1, failures: 1 },
      candidate: { fills: 26, failures: 0 },
      cohorts: { gainedFills: { cashXor: '0.200000000000000001' } },
      delta: { leaveOneOut: { failures: { min: -1, max: 0 } } },
    });
    expect(result.resilience.rows[2].baseline.idle).toBe(1);
    expect(result.patience.rows[2].baseline.fills).toBe(26);
    expect(result.v22.rows[2].baseline.idle).toBe(13);
    for (const ref of [result.arrival, result.resilience]) {
      expect(ref.rows).toHaveLength(6);
      for (const row of ref.rows) {
        if (row.daily) expect(row.phases).toHaveLength(14);
        else expect(row.bootstrap?.map((b) => b.draws)).toEqual([10000, 10000, 10000, 10000]);
      }
    }
  }, 30000);

  it('refuses corrupted archives, swapped policies, altered controls and mismatched grant decisions', () => {
    expect(() => tempoComparison(csv)).toThrow('Changed comparator arrival');
    expect(() => tempoComparison('', archive)).toThrow('Expected paired grants');
    expect(() => tempoComparison(archive.arrival, archive)).toThrow('Unexpected arm');
    expect(() => tempoComparison(csv, { ...archive, patience: archive.arrival })).toThrow('Unexpected arm');
    expect(() =>
      tempoComparison(csv.replace(',control,accepted,' + flat, ',control,accepted,' + fee), archive)
    ).toThrow('Different paired controls');
    expect(() => tempoComparison(csv.replace(',direct,tempo,', ',delay,tempo,'), archive)).toThrow('Mismatched start');
    expect(() => tempoComparison(csv.replace(',tempo,accepted,', ',tempo,impact-limit,'), archive)).toThrow(
      'Mismatched admission'
    );
  });

  it('pairs reordered openings from either reference and preserves changes of one base unit', () => {
    const tempo = [...traces('tempo')].reverse();
    const fromFailed = openingTempo(traces('arrival'), tempo);
    const fromIdle = openingTempo(traces('resilience'), tempo);
    expect(fromFailed).toHaveLength(6);
    expect(fromFailed[2]).toMatchObject({
      scenario: 'delay',
      daily: false,
      accepted: 10,
      transitions: { failed: { filled: 1 } },
      firstBid: { both: 1, smaller: 1 },
      firstFill: { gained: 1 },
    });
    expect(fromIdle[5]).toMatchObject({
      scenario: 'delayHalf',
      daily: true,
      accepted: 117,
      transitions: { idle: { filled: 1 } },
      firstBid: { gained: 1 },
      firstFill: { gained: 1 },
    });
    expect(tempo.every((t) => t.arm === 'tempo')).toBe(true);
  });

  it('rejects reversed, mixed and incomplete trace sets', () => {
    const prior = traces('arrival'),
      next = traces('tempo');
    expect(() => openingTempo(next, prior)).toThrow('Expected arrival or resilience traces');
    expect(() => openingTempo([prior[0], ...next.slice(1)], next)).toThrow('Unexpected trace arm');
    expect(() => openingTempo(prior, prior)).toThrow('Unexpected trace arm');
    expect(() => openingTempo(prior, next.slice(1))).toThrow('Missing approved starts');
  });
});
