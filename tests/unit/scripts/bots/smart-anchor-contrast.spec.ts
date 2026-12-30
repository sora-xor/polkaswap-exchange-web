// @vitest-environment node
/** Descriptive paired sensitivity uses completed grants only. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { anchorContrast } from '../../../../scripts/bots/smart-anchor-contrast';

const folder = 'docs/reports/smart-anchor/';
const now = readFileSync(folder + 'grants.csv', 'utf8');
const old = readFileSync('docs/reports/smart-recovery/grants.csv', 'utf8');

it('retains the same disjoint starts, refusal weights and previous policy in the extra resampling', () => {
  const results = anchorContrast(now, old);
  const summary = JSON.parse(readFileSync(folder + 'summary.json', 'utf8')).scenarios;
  const baseline = JSON.parse(readFileSync('docs/reports/smart-recovery/summary.json', 'utf8')).scenarios;
  expect(results).toEqual(JSON.parse(readFileSync(folder + 'contrast.json', 'utf8')));
  expect(results).toHaveLength(10);
  for (const r of results) {
    expect(r.primary.baseline).toEqual(baseline[r.scenario].primary.candidate);
    expect(r.primary.candidate).toEqual(summary[r.scenario].primary.candidate);
    expect(r.lastFour.baseline).toEqual(baseline[r.scenario].outer.candidate);
    expect(r.lastFour.candidate).toEqual(summary[r.scenario].outer.candidate);
    expect(r.phases.reduce((n, p) => n + p.grants, 0)).toBe(177);
    expect(r.phases[0].meanCashXor).toBe(r.primary.delta.meanCashXor);
    expect(r.phases[0].meanMarkedXor).toBe(r.primary.delta.meanMarkedXor);
    expect(r.cash.map((r) => r.worstDrawdown)).toEqual(r.marked.map((r) => r.worstDrawdown));
    expect(r.cash.map((r) => r.blockLength)).toEqual([1, 2, 3, 4]);
    expect(r.cash.every((r) => r.draws === 10000)).toBe(true);
  }
}, 60000);

it('rejects unmatched policies, changed controls, incomplete schedules and invalid counts', () => {
  expect(() => anchorContrast(now, old.replace(',control,', ',other,'))).toThrow('Different control');
  expect(() => anchorContrast(now, old.replace(',recovery,', ',anchor,'))).toThrow();
  const pair = now.split('\n').slice(0, 3);
  expect(() => anchorContrast(pair.join('\n'), old.split('\n').slice(0, 3).join('\n'))).toThrow();
  const cells = pair[2].split(',');
  cells[10] = '1e3';
  expect(() => anchorContrast(now.replace(pair[2], cells.join(',')), old)).toThrow();
});
