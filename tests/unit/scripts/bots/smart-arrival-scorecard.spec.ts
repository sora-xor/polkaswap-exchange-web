/** Primary result requires improvement on disjoint as well as overlapping starts. */
import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { timingScorecard } from '../../../../scripts/bots/smart-arrival-scorecard';

const root = 'docs/reports/smart-arrival/';
const paired = JSON.parse(readFileSync(root + 'comparison.json', 'utf8'));
const opening = JSON.parse(readFileSync(root + 'openings.json', 'utf8'));
const recorded = JSON.parse(readFileSync(root + 'scorecard.json', 'utf8'));

it('checks both prior opening cohorts, detects misalignment and distinguishes inactivity from paid failure', () => {
  for (const key of ['resilience', 'patience']) {
    const report = timingScorecard(paired[key], opening[key]);
    expect(report).toEqual(recorded[key]);
    for (const row of report.rows)
      for (const s of [row.baseline, row.candidate]) {
        expect(s.failedHours).toBeLessThanOrEqual(s.failedFirst);
        expect(s.failedFirst).toBeLessThanOrEqual(s.allFailures);
        expect(s.filledFirst).toBeLessThanOrEqual(s.allFills);
        expect(s.settledFirst + s.idle).toBe(row.accepted);
      }
    expect(() => timingScorecard(paired[key], opening[key].slice(1))).toThrow();
    const corrupted = structuredClone(opening[key]);
    corrupted[0].starts.pop();
    expect(() => timingScorecard(paired[key], corrupted)).toThrow();
  }
});
