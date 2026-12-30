// @vitest-environment node
/** Preserve every frozen promotion requirement even if the partial-fill count increases. */
import { readFileSync } from 'node:fs';
import { it, expect } from 'vitest';
import { exposureChecks, unwindVerdict } from '../../../../scripts/bots/smart-unwind-verdict';
const root = 'docs/reports/smart-recheck/recheck/';
const previous = JSON.parse(readFileSync(root + 'scorecard.json', 'utf8')).wait.criteria;
const score = { passed: true, criteria: Object.fromEntries(Object.keys(previous).map((k) => [k, true])) };
const scores = { margin: score, wait: score, recheck: score };
const rows = ['delay', 'delayHalf'].flatMap((scenario) =>
  [false, true].map((daily) => ({ scenario, daily, recheck: 2, unwind: 3 }))
);
it('requires a strict increase in fully closed rounds in all four delayed cohorts', () => {
  expect(unwindVerdict(scores, rows).passed).toBe(true);
  for (let i = 0; i < 4; i++)
    expect(
      unwindVerdict(
        scores,
        rows.map((r, j) => (i === j ? { ...r, unwind: 2 } : r))
      ).passed
    ).toBe(false);
  const missed = { passed: false, criteria: { ...score.criteria, lowerDrawdown: false } };
  expect(unwindVerdict({ ...scores, wait: missed }, rows)).toMatchObject({
    passed: false,
    benchmarks: { wait: ['lowerDrawdown'] },
  });
});
it('rejects missing cohorts and inconsistent rollout conclusions', () => {
  expect(() => unwindVerdict({ ...scores, wait: { passed: true, criteria: { lowerDrawdown: true } } }, rows)).toThrow(
    /Incomplete scorecard/
  );
  expect(() => unwindVerdict(scores, rows.slice(1))).toThrow();
  expect(() => unwindVerdict(scores, [...rows.slice(1), rows[1]])).toThrow();
  expect(() => unwindVerdict({ wait: score }, rows)).toThrow();
  expect(() => unwindVerdict({ ...scores, margin: { ...score, passed: false } }, rows)).toThrow();
});

it('checks inventory keys, losses and paid-sale exposure independently of the older scorecards', () => {
  const prior = readFileSync(root + 'inventory.csv', 'utf8');
  const copy = prior.replaceAll(',recheck,', ',unwind,');
  const checks = exposureChecks('recheck', prior, copy);
  expect(checks).toHaveLength(6);
  expect(checks.every((c) => c.passed)).toBe(true);
  const lines = copy.trimEnd().split('\n');
  const i = lines.findIndex((line) => line.includes(',0,delay,unwind,'));
  for (const key of ['soldAtLoss', 'exposedMs']) {
    const rest = lines.slice();
    const fields = rest[i].split(',');
    const index = lines[0].split(',').indexOf(key);
    fields[index] = String(Number(fields[index]) + 1);
    rest[i] = fields.join(',');
    expect(exposureChecks('recheck', prior, rest.join('\n')).filter((c) => !c.passed)).toHaveLength(2);
  }
  expect(() => exposureChecks('recheck', prior, copy + lines[i])).toThrow(/Duplicate/);
  expect(() => exposureChecks('recheck', prior, copy.replace(lines[i], ''))).toThrow(/Unpaired/);
});
