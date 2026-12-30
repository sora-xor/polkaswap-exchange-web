// @vitest-environment node
/** Synthetic ledgers and traces isolate reference assignment, control integrity and opening transitions. */
import { describe, expect, it, vi } from 'vitest';
import { regimeComparison, openingRegime } from '../../../../scripts/bots/smart-regime-comparison';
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
const csv = ledger('regime', gain);
const archive = {
  wait: ledger('wait', fee),
  margin: ledger('margin', flat),
  expiry: ledger('expiry', gain),
};

/** First delayed bid failed for wait, stayed idle for margin and filled for regime. */
function traces(arm: string): Parameters<typeof openingRegime>[0] {
  const hour = 3600000;
  return scenarios.flatMap((scenario) =>
    Array.from({ length: 117 }, (_, i) => {
      const startMs = i * 24 * hour;
      const placed = !i && scenario !== 'direct' && arm !== 'margin';
      const input = arm === 'regime' ? '1' : '1.000000000000000001';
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
        failed: placed && arm === 'wait' ? [receipt] : [],
        fills: placed && arm === 'regime' ? [{ ...receipt, input, output: '4.1' }] : [],
      };
    })
  );
}

describe('Smart regime comparisons', () => {
  it('resamples wait and margin, retaining refusals, exact net changes and each reference separately', () => {
    const result = regimeComparison(csv, archive);
    expect(Object.keys(result)).toEqual(['wait', 'margin', 'expiry', 'v22']);
    expect(result.wait.passed).toBe(true);
    expect(Object.keys(result.wait.criteria)).toHaveLength(10);
    expect(result.margin.criteria.fewerFailures).toBe(false);
    expect(result.wait.rows[2]).toMatchObject({
      scenario: 'delay',
      daily: false,
      scheduled: 14,
      accepted: 13,
      baseline: { feeOnly: 1, failures: 1 },
      candidate: { fills: 26, failures: 0 },
      cohorts: { gainedFills: { cashXor: '0.200000000000000001' } },
      delta: { leaveOneOut: { failures: { min: -1, max: 0 } } },
    });
    expect(result.margin.rows[2].baseline.idle).toBe(1);
    expect(result.expiry.rows[2].baseline.fills).toBe(26);
    expect(result.v22.rows[2].baseline.idle).toBe(13);
    for (const ref of [result.wait, result.margin]) {
      expect(ref.rows).toHaveLength(6);
      for (const row of ref.rows) {
        if (row.daily) expect(row.phases).toHaveLength(14);
        else expect(row.bootstrap?.map((b) => b.draws)).toEqual([10000, 10000, 10000, 10000]);
      }
    }
  }, 30000);

  it('refuses corrupted archives, swapped policies, altered controls and mismatched grant decisions', () => {
    expect(() => regimeComparison(csv)).toThrow('Changed comparator wait');
    expect(() => regimeComparison(archive.expiry, archive)).toThrow('Unexpected arm');
    expect(() => regimeComparison(csv, { ...archive, wait: archive.margin })).toThrow('Unexpected arm');
    expect(() => regimeComparison('', archive)).toThrow('Expected paired grants');
    expect(() => regimeComparison(archive.wait, archive)).toThrow('Unexpected arm');
    expect(() => regimeComparison(csv, { ...archive, expiry: archive.wait })).toThrow('Unexpected arm');
    expect(() =>
      regimeComparison(csv.replace(',control,accepted,' + flat, ',control,accepted,' + fee), archive)
    ).toThrow('Different paired controls');
    expect(() => regimeComparison(csv.replace(',direct,regime,', ',delay,regime,'), archive)).toThrow(
      'Mismatched start'
    );
    expect(() => regimeComparison(csv.replace(',regime,accepted,', ',regime,impact-limit,'), archive)).toThrow(
      'Mismatched admission'
    );
  });

  it('refuses missing starts, dropped controls and changes to a single paired outcome', () => {
    const lines = csv.trimEnd().split('\n');
    expect(() => regimeComparison(lines.slice(0, -1).join('\n'), archive)).toThrow('Expected paired grants');
    expect(() => regimeComparison(lines.slice(0, -2).join('\n'), archive)).toThrow('Different paired controls');
    const changed = archive.expiry.replace(',control,accepted,' + flat, ',control,accepted,' + gain);
    expect(() => regimeComparison(csv, { ...archive, expiry: changed })).toThrow('Different paired controls');
  });

  it('retains every scenario and rejects a missing pair from any single comparator', () => {
    for (const ref of ['wait', 'margin', 'expiry'] as const) {
      const truncated = archive[ref].trimEnd().split('\n').slice(0, -2).join('\n');
      expect(() => regimeComparison(csv, { ...archive, [ref]: truncated })).toThrow('Different paired controls');
    }
  });

  it('pairs reordered openings from either reference and preserves changes of one base unit', () => {
    const regime = [...traces('regime')].reverse();
    const prior = traces('wait');
    const before = structuredClone([prior, regime]);
    const fromFailed = openingRegime(prior, regime);
    expect([prior, regime]).toEqual(before);
    const fromIdle = openingRegime(traces('margin'), regime);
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
    expect(regime.every((t) => t.arm === 'regime')).toBe(true);
  });

  it('retains the first paid failure when a later bid succeeds', () => {
    const hour = 3_600_000;
    const prior = traces('wait');
    const retried = prior.map((t) => {
      if (t.scenario !== 'delay' || t.startMs !== 0) return { ...t, arm: 'regime' };
      const opening = t.events![0];
      return {
        ...t,
        arm: 'regime',
        events: [opening, { ...opening, at: 2 * hour, input: toCodec('0.9', 18) }],
        fills: [{ side: 'buy' as const, quotedAt: 2 * hour, timestamp: 3 * hour, input: '0.9', output: '4.1' }],
      };
    });
    const paired = openingRegime(prior, retried)[2];
    expect(paired.transitions.failed).toMatchObject({ failed: 1, filled: 0 });
    expect(paired.firstBid).toMatchObject({ both: 1, sameTime: 1, sameSize: 1 });
    expect(paired.firstFill.gained).toBe(1);
    expect(paired.starts[0].candidate).toEqual({
      outcome: 'failed',
      bid: { at: 0, xor: '1.000000000000000001', minimumDai: '4' },
      purchase: { at: 3 * hour, xor: '0.9', receivedDai: '4.1' },
    });
  });

  it('rejects reversed, mixed and incomplete trace sets', () => {
    const prior = traces('wait'),
      next = traces('regime');
    expect(() => openingRegime(next, prior)).toThrow('Expected wait or margin traces');
    expect(() => openingRegime([prior[0], ...next.slice(1)], next)).toThrow('Unexpected trace arm');
    expect(() => openingRegime(traces('expiry'), next)).toThrow('Expected wait or margin traces');
    expect(() => openingRegime(prior, traces('expiry'))).toThrow('Unexpected trace arm');
    expect(() => openingRegime(prior, prior)).toThrow('Unexpected trace arm');
    expect(() => openingRegime(prior, next.slice(1))).toThrow('Missing approved starts');
  });
});
