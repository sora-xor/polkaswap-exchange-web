/** Check receipt isolation on invented grants, then reconcile the frozen renewal evidence. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import { renewalChains, renewalCoverage, type tempoRenewals } from '../../../../scripts/bots/smart-tempo-renewals';

const hour = 3_600_000;
const fortnight = 336 * hour;
const first = { panel: 'older', phase: 0, scenario: 'delay' as const, startMs: hour };
const next = { ...first, startMs: first.startMs + fortnight };
const purchase = { side: 'buy' as const, quotedAt: hour, timestamp: 2 * hour };

describe('synthetic renewal grants', () => {
  it('merges paid failures and fills in receipt order, ignoring sales and isolating all three chain keys', () => {
    const starts = [
      first,
      { ...first, scenario: 'direct' as const },
      { ...first, scenario: 'delayHalf' as const },
      { ...first, phase: 1, startMs: first.startMs + 24 * hour },
      { ...next, panel: 'recent' },
      next,
      { ...next, startMs: next.startMs + fortnight },
    ];
    const seen = renewalChains(starts, (g, history) => ({
      row: history,
      fills:
        g === first
          ? [
              { ...purchase, quotedAt: 3 * hour, timestamp: 4 * hour },
              { side: 'sell', quotedAt: 5 * hour, timestamp: 6 * hour },
            ]
          : [],
      failedFills: g === first ? [purchase, { side: 'sell', quotedAt: 7 * hour, timestamp: 8 * hour }] : [],
    }));
    const expected = [
      { quotedAt: hour, includedAt: 2 * hour, knownAt: 3 * hour },
      { quotedAt: 3 * hour, includedAt: 4 * hour, knownAt: 5 * hour },
    ];
    assert.deepEqual(seen, [[], [], [], [], [], expected, expected]);
    assert(Object.isFrozen(seen[5]) && seen[5].every(Object.isFrozen));
  });

  it('excludes an as-yet unreported purchase at renewal and never invents a pending receipt', () => {
    const seen = renewalChains([first, next, { ...next, startMs: next.startMs + fortnight }], (g, row) => ({
      row,
      fills: g === first ? [{ ...purchase, timestamp: next.startMs - 1 }] : [],
      pendingSwap: g === next,
    }));
    assert.deepEqual(seen.slice(0, 2), [[], []]);
    assert.deepEqual(seen[2], [{ quotedAt: hour, includedAt: next.startMs - 1, knownAt: next.startMs + hour - 1 }]);
  });

  it('rejects overlapping launches and impossible or incomplete purchase times', () => {
    assert.throws(() => renewalChains([first, { ...next, startMs: next.startMs - 1 }], () => ({ row: 0, fills: [] })));
    for (const fills of [
      [purchase, purchase],
      [{ ...purchase, quotedAt: undefined }],
      [{ ...purchase, quotedAt: 0 }],
      [{ ...purchase, quotedAt: purchase.timestamp + 1 }],
      [{ ...purchase, timestamp: next.startMs }],
    ])
      assert.throws(() => renewalChains([first], () => ({ row: 0, fills })));
  });

  it('separates usable timing samples from old receipts and from eventual admission', () => {
    const latest = { quotedAt: hour, includedAt: 2 * hour, knownAt: 3 * hour };
    const early = { at: 4 * hour, samples: 1, estimateMs: 0 };
    const stale = { at: 32 * hour, samples: 0, estimateMs: hour / 2 };
    assert.deepEqual(renewalCoverage([{ first: early, admitted: stale, latest }, { first: stale, latest }, {}]), {
      decisions: 2,
      decisionsWithPriorReceipts: 2,
      youngestReceiptAgeMs: 2 * hour,
      decisionsWithSamples: 1,
      admitted: 1,
      admittedWithSamples: 0,
      minEstimateMs: 0,
      maxEstimateMs: 0,
    });
    assert.equal(renewalCoverage([{ first: stale }]).minEstimateMs, null);
    assert.equal(renewalCoverage([]).youngestReceiptAgeMs, null);
  });
});

it('matches independently funded cold starts to the archived Tempo evidence on both calendars', () => {
  const folder = 'docs/reports/smart-tempo/';
  const data: Awaited<ReturnType<typeof tempoRenewals>> = JSON.parse(readFileSync(folder + 'renewals.json', 'utf8'));
  const prior = JSON.parse(readFileSync(folder + 'summary.json', 'utf8')).tempo.scenarios;
  assert.equal(data.grantHours, 336);
  assert.equal(data.reportingLagMs, hour);
  assert.equal(data.capitalXor, '10');
  assert.deepEqual(Object.keys(data.scenarios), ['direct', 'delay', 'delayHalf']);
  for (const [name, { primary, daily, alignments }] of Object.entries(data.scenarios)) {
    assert.equal(alignments.length, 14);
    assert.deepEqual(primary, alignments[0]);
    assert.deepEqual(primary.baseline, prior[name].primary.candidate);
    assert.deepEqual(daily.baseline, prior[name].daily.candidate);
    assert.equal(primary.baseline.grants, 14);
    assert.equal(daily.baseline.grants, 177);
    for (const key of ['grants', 'accepted', 'refused', 'fills', 'failed', 'pending', 'open'] as const) {
      for (const side of ['baseline', 'candidate'] as const) {
        assert.equal(
          alignments.reduce((n, r) => n + r[side][key], 0),
          daily[side][key]
        );
      }
    }
    for (const key of [
      'decisions',
      'decisionsWithPriorReceipts',
      'decisionsWithSamples',
      'admitted',
      'admittedWithSamples',
    ] as const) {
      assert.equal(
        alignments.reduce((n, r) => n + r.coverage[key], 0),
        daily.coverage[key]
      );
    }
    for (const { baseline, candidate, coverage } of alignments) {
      assert.equal(candidate.refused, baseline.refused);
      assert.equal(candidate.accepted, baseline.accepted);
      assert(coverage.decisions <= candidate.accepted && coverage.admitted <= coverage.decisions);
      assert(coverage.decisionsWithSamples <= coverage.decisionsWithPriorReceipts);
      assert(coverage.admittedWithSamples <= coverage.admitted);
      assert.equal(coverage.minEstimateMs === null, !coverage.decisionsWithSamples);
    }
  }
});
