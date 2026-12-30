// @vitest-environment node
/** Synthetic ledgers and traces isolate reference assignment, control integrity and opening transitions. */
import { describe, expect, it, vi } from 'vitest';
import { confirmComparison, openingConfirm } from '../../../../scripts/bots/smart-confirm-comparison';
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
const csv = ledger('confirm', gain);
const archive = {
  margin: ledger('margin', fee),
  latency: ledger('latency', flat),
  arrival: ledger('arrival', gain),
};

/** First delayed bid failed for margin, stayed idle for latency and filled for confirm. */
function traces(arm: string): Parameters<typeof openingConfirm>[0] {
  const hour = 3600000;
  return scenarios.flatMap((scenario) =>
    Array.from({ length: 117 }, (_, i) => {
      const startMs = i * 24 * hour;
      const placed = !i && scenario !== 'direct' && arm !== 'latency';
      const input = arm === 'confirm' ? '1' : '1.000000000000000001';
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
        failed: placed && arm === 'margin' ? [receipt] : [],
        fills: placed && arm === 'confirm' ? [{ ...receipt, input, output: '4.1' }] : [],
      };
    })
  );
}

describe('Smart confirm comparisons', () => {
  it('resamples margin and latency, retaining refusals, exact net changes and each reference separately', () => {
    const result = confirmComparison(csv, archive);
    expect(Object.keys(result)).toEqual(['margin', 'latency', 'arrival', 'v22']);
    expect(result.margin.passed).toBe(true);
    expect(Object.keys(result.margin.criteria)).toHaveLength(10);
    expect(result.latency.criteria.fewerFailures).toBe(false);
    expect(result.margin.rows[2]).toMatchObject({
      scenario: 'delay',
      daily: false,
      scheduled: 14,
      accepted: 13,
      baseline: { feeOnly: 1, failures: 1 },
      candidate: { fills: 26, failures: 0 },
      cohorts: { gainedFills: { cashXor: '0.200000000000000001' } },
      delta: { leaveOneOut: { failures: { min: -1, max: 0 } } },
    });
    expect(result.latency.rows[2].baseline.idle).toBe(1);
    expect(result.arrival.rows[2].baseline.fills).toBe(26);
    expect(result.v22.rows[2].baseline.idle).toBe(13);
    for (const ref of [result.margin, result.latency]) {
      expect(ref.rows).toHaveLength(6);
      for (const row of ref.rows) {
        if (row.daily) expect(row.phases).toHaveLength(14);
        else expect(row.bootstrap?.map((b) => b.draws)).toEqual([10000, 10000, 10000, 10000]);
      }
    }
  }, 30000);

  it('refuses corrupted archives, swapped policies, altered controls and mismatched grant decisions', () => {
    expect(() => confirmComparison(csv)).toThrow('Changed comparator margin');
    expect(() => confirmComparison(archive.arrival, archive)).toThrow('Unexpected arm');
    expect(() => confirmComparison(csv, { ...archive, margin: archive.latency })).toThrow('Unexpected arm');
    expect(() => confirmComparison('', archive)).toThrow('Expected paired grants');
    expect(() => confirmComparison(archive.margin, archive)).toThrow('Unexpected arm');
    expect(() => confirmComparison(csv, { ...archive, arrival: archive.margin })).toThrow('Unexpected arm');
    expect(() =>
      confirmComparison(csv.replace(',control,accepted,' + flat, ',control,accepted,' + fee), archive)
    ).toThrow('Different paired controls');
    expect(() => confirmComparison(csv.replace(',direct,confirm,', ',delay,confirm,'), archive)).toThrow(
      'Mismatched start'
    );
    expect(() => confirmComparison(csv.replace(',confirm,accepted,', ',confirm,impact-limit,'), archive)).toThrow(
      'Mismatched admission'
    );
  });

  it('refuses missing starts, dropped controls and changes to a single paired outcome', () => {
    const lines = csv.trimEnd().split('\n');
    expect(() => confirmComparison(lines.slice(0, -1).join('\n'), archive)).toThrow('Expected paired grants');
    expect(() => confirmComparison(lines.slice(0, -2).join('\n'), archive)).toThrow('Different paired controls');
    const changed = archive.arrival.replace(',control,accepted,' + flat, ',control,accepted,' + gain);
    expect(() => confirmComparison(csv, { ...archive, arrival: changed })).toThrow('Different paired controls');
  });

  it('pairs reordered openings from either reference and preserves changes of one base unit', () => {
    const confirm = [...traces('confirm')].reverse();
    const prior = traces('margin');
    const before = structuredClone([prior, confirm]);
    const fromFailed = openingConfirm(prior, confirm);
    expect([prior, confirm]).toEqual(before);
    const fromIdle = openingConfirm(traces('latency'), confirm);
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
    expect(confirm.every((t) => t.arm === 'confirm')).toBe(true);
  });

  it('rejects reversed, mixed and incomplete trace sets', () => {
    const prior = traces('margin'),
      next = traces('confirm');
    expect(() => openingConfirm(next, prior)).toThrow('Expected margin or latency traces');
    expect(() => openingConfirm([prior[0], ...next.slice(1)], next)).toThrow('Unexpected trace arm');
    expect(() => openingConfirm(traces('arrival'), next)).toThrow('Expected margin or latency traces');
    expect(() => openingConfirm(prior, traces('arrival'))).toThrow('Unexpected trace arm');
    expect(() => openingConfirm(prior, prior)).toThrow('Unexpected trace arm');
    expect(() => openingConfirm(prior, next.slice(1))).toThrow('Missing approved starts');
  });
});
