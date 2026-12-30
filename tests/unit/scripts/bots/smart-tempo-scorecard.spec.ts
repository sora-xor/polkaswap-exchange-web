/** Score drawdown and failures separately on the two calendars. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { timingScorecard } from '../../../../scripts/bots/smart-arrival-scorecard';
import { tempoCriteria, tempoScorecard } from '../../../../scripts/bots/smart-tempo-scorecard';

describe('synthetic Tempo cohorts', () => {
  const cohorts = (['direct', 'delay', 'delayHalf'] as const).flatMap((scenario) =>
    [false, true].map((daily) => ({
      scenario,
      daily,
      baseline: { worstBps: 500, allFailures: 1 },
      candidate: { worstBps: scenario === 'direct' ? 500 : 499, allFailures: 1 },
    }))
  );

  it('allows direct ties and requires a strictly lower worst drawdown in each delayed cohort', () => {
    expect(tempoCriteria(cohorts)).toEqual({ lowerDrawdown: true, directFailures: true });
    for (const [i, row] of cohorts.entries()) {
      const copy = structuredClone(cohorts);
      if (row.scenario === 'direct') {
        copy[i].candidate.allFailures++;
        expect(tempoCriteria(copy)).toEqual({ lowerDrawdown: true, directFailures: false });
      } else {
        copy[i].candidate.worstBps++;
        expect(tempoCriteria(copy)).toEqual({ lowerDrawdown: false, directFailures: true });
      }
    }
  });

  it('rejects missing or duplicate cohorts and invalid failure or drawdown values', () => {
    expect(() => tempoCriteria(cohorts.slice(1))).toThrow();
    expect(() => tempoCriteria([cohorts[1], ...cohorts.slice(1)])).toThrow();
    const malformed = structuredClone(cohorts);
    malformed[0].candidate.allFailures = -1;
    expect(() => tempoCriteria(malformed)).toThrow();
    malformed[0].candidate = { worstBps: 10001, allFailures: 1 };
    expect(() => tempoCriteria(malformed)).toThrow();
  });
});

it('reconciles both archived opening cohorts, all previous criteria and the stricter Tempo checks', () => {
  const root = 'docs/reports/smart-tempo/';
  const paired = JSON.parse(readFileSync(root + 'comparison.json', 'utf8'));
  const openings = JSON.parse(readFileSync(root + 'openings.json', 'utf8'));
  const recorded = JSON.parse(readFileSync(root + 'scorecard.json', 'utf8'));
  expect(Object.keys(recorded)).toEqual(['arrival', 'resilience']);
  for (const key of ['arrival', 'resilience']) {
    const report = tempoScorecard(paired[key], openings[key]);
    const prior = timingScorecard(paired[key], openings[key]);
    expect(report).toEqual(recorded[key]);
    expect(report.rows).toEqual(prior.rows);
    expect(report.criteria).toEqual({ ...prior.criteria, ...tempoCriteria(prior.rows) });
    expect(report.passed).toBe(prior.passed && report.criteria.lowerDrawdown && report.criteria.directFailures);
    for (const row of report.rows) {
      for (const side of [row.baseline, row.candidate]) {
        expect(side.failedHours).toBeLessThanOrEqual(side.failedFirst);
        expect(side.failedFirst).toBeLessThanOrEqual(side.allFailures);
        expect(side.filledFirst).toBeLessThanOrEqual(side.allFills);
        expect(side.settledFirst + side.idle).toBe(row.accepted);
      }
    }
    expect(() => tempoScorecard(paired[key], openings[key].slice(1))).toThrow();
    const corrupted = structuredClone(openings[key]);
    corrupted[0].starts.pop();
    expect(() => tempoScorecard(paired[key], corrupted)).toThrow();
  }
});
