// @vitest-environment node
/** Synthetic ledgers and traces isolate reference assignment, control integrity and opening transitions. */
import { describe, expect, it, vi } from 'vitest';
import { waitComparison, openingWait } from '../../../../scripts/bots/smart-wait-comparison';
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
const csv = ledger('wait', gain);
const archive = {
  margin: ledger('margin', fee),
  confirm: ledger('confirm', flat),
  latency: ledger('latency', gain),
};

/** First delayed bid failed for margin, stayed idle for confirm and filled for wait. */
function traces(arm: string): Parameters<typeof openingWait>[0] {
  const hour = 3600000;
  return scenarios.flatMap((scenario) =>
    Array.from({ length: 117 }, (_, i) => {
      const startMs = i * 24 * hour;
      const placed = !i && scenario !== 'direct' && arm !== 'confirm';
      const input = arm === 'wait' ? '1' : '1.000000000000000001';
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
        fills: placed && arm === 'wait' ? [{ ...receipt, input, output: '4.1' }] : [],
      };
    })
  );
}

describe('Smart wait comparisons', () => {
  it('resamples margin and confirm, retaining refusals, exact net changes and each reference separately', () => {
    const result = waitComparison(csv, archive);
    expect(Object.keys(result)).toEqual(['margin', 'confirm', 'latency', 'v22']);
    expect(result.margin.passed).toBe(true);
    expect(Object.keys(result.margin.criteria)).toHaveLength(10);
    expect(result.confirm.criteria.fewerFailures).toBe(false);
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
    expect(result.confirm.rows[2].baseline.idle).toBe(1);
    expect(result.latency.rows[2].baseline.fills).toBe(26);
    expect(result.v22.rows[2].baseline.idle).toBe(13);
    for (const ref of [result.margin, result.confirm]) {
      expect(ref.rows).toHaveLength(6);
      for (const row of ref.rows) {
        if (row.daily) expect(row.phases).toHaveLength(14);
        else expect(row.bootstrap?.map((b) => b.draws)).toEqual([10000, 10000, 10000, 10000]);
      }
    }
  }, 30000);

  it('refuses corrupted archives, swapped policies, altered controls and mismatched grant decisions', () => {
    expect(() => waitComparison(csv)).toThrow('Changed comparator margin');
    expect(() => waitComparison(archive.latency, archive)).toThrow('Unexpected arm');
    expect(() => waitComparison(csv, { ...archive, margin: archive.confirm })).toThrow('Unexpected arm');
    expect(() => waitComparison('', archive)).toThrow('Expected paired grants');
    expect(() => waitComparison(archive.margin, archive)).toThrow('Unexpected arm');
    expect(() => waitComparison(csv, { ...archive, latency: archive.margin })).toThrow('Unexpected arm');
    expect(() => waitComparison(csv.replace(',control,accepted,' + flat, ',control,accepted,' + fee), archive)).toThrow(
      'Different paired controls'
    );
    expect(() => waitComparison(csv.replace(',direct,wait,', ',delay,wait,'), archive)).toThrow('Mismatched start');
    expect(() => waitComparison(csv.replace(',wait,accepted,', ',wait,impact-limit,'), archive)).toThrow(
      'Mismatched admission'
    );
  });

  it('refuses missing starts, dropped controls and changes to a single paired outcome', () => {
    const lines = csv.trimEnd().split('\n');
    expect(() => waitComparison(lines.slice(0, -1).join('\n'), archive)).toThrow('Expected paired grants');
    expect(() => waitComparison(lines.slice(0, -2).join('\n'), archive)).toThrow('Different paired controls');
    const changed = archive.latency.replace(',control,accepted,' + flat, ',control,accepted,' + gain);
    expect(() => waitComparison(csv, { ...archive, latency: changed })).toThrow('Different paired controls');
  });

  it('retains every scenario and rejects a missing pair from any single comparator', () => {
    for (const ref of ['margin', 'confirm', 'latency'] as const) {
      const truncated = archive[ref].trimEnd().split('\n').slice(0, -2).join('\n');
      expect(() => waitComparison(csv, { ...archive, [ref]: truncated })).toThrow('Different paired controls');
    }
  });

  it('pairs reordered openings from either reference and preserves changes of one base unit', () => {
    const wait = [...traces('wait')].reverse();
    const prior = traces('margin');
    const before = structuredClone([prior, wait]);
    const fromFailed = openingWait(prior, wait);
    expect([prior, wait]).toEqual(before);
    const fromIdle = openingWait(traces('confirm'), wait);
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
    expect(wait.every((t) => t.arm === 'wait')).toBe(true);
  });

  it('rejects reversed, mixed and incomplete trace sets', () => {
    const prior = traces('margin'),
      next = traces('wait');
    expect(() => openingWait(next, prior)).toThrow('Expected margin or confirm traces');
    expect(() => openingWait([prior[0], ...next.slice(1)], next)).toThrow('Unexpected trace arm');
    expect(() => openingWait(traces('latency'), next)).toThrow('Expected margin or confirm traces');
    expect(() => openingWait(prior, traces('latency'))).toThrow('Unexpected trace arm');
    expect(() => openingWait(prior, prior)).toThrow('Unexpected trace arm');
    expect(() => openingWait(prior, next.slice(1))).toThrow('Missing approved starts');
  });
});
