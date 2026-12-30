// @vitest-environment node
/** Verify the archive, all three analyses and the generated evidence in a new process. */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import type { research } from '../../../../scripts/bots/smart-execution-research-report';

it('reproduces the protected opening bounds, paired forecasts and fixed-receipt diagnostics', () => {
  const text = execFileSync(process.execPath, ['--import', 'tsx', 'scripts/bots/smart-execution-research-report.ts'], {
    encoding: 'utf8',
  });
  expect(text === readFileSync('docs/reports/smart-execution-research/summary.json', 'utf8')).toBe(true);
  const report: Awaited<ReturnType<typeof research>> = JSON.parse(text);
  expect(report.opportunities).toHaveLength(10);
  expect(report.opportunities.reduce((sum, r) => sum + r.idleGroups, 0)).toBe(80);
  for (const run of [report.hourly, report.persistent]) {
    const { control, expand, first, paired, sizes } = run;
    expect(paired.total.dual).toBe(expand.dual - control.dual);
    expect(paired.withoutAdjacent).toHaveLength(12);
    expect(paired.withoutAdjacent.find((r) => r.omitted?.first === '2026-06-28')?.dual).toBe(0);
    for (const scores of [first.all, first.extra, ...first.byDate]) {
      expect(scores.level.events).toBe(scores.relative.events);
      expect(scores.level.count).toBe(scores.relative.count);
      expect(scores.level.events).toBeGreaterThanOrEqual(scores.robust);
      expect(scores.relative.brier).toBeGreaterThanOrEqual(0);
      expect(scores.level.brier).toBeLessThanOrEqual(1);
    }
    expect(first.extra.level.events).toBe(32);
    expect(first.all.robust).toBeGreaterThan(0);
    expect(sizes.reduce((sum, r) => sum + r.count, 0)).toBe(first.extra.level.count);
    expect(sizes.every((r) => r.exceedsCashLimit && !r.anyProtectedSizeCouldSurvive)).toBe(true);
    expect(sizes.filter((r) => r.laterRobust).reduce((sum, r) => sum + r.count, 0)).toBe(6);
    for (const s of [control, expand]) {
      expect(s.passiveUp + s.passiveFlatOrDown).toBe(s.dual);
      expect(s.requiresLaterRise).toBeLessThanOrEqual(s.dual);
      expect(s.halfFee).toBeGreaterThanOrEqual(s.dual);
      expect(s.free).toBeLessThanOrEqual(s.resolved);
    }
  }
}, 240000);
