// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { replacementRoom, traceOpportunities } from '../../../../scripts/bots/smart-resilience-opportunities';
const hour = 3600000;
describe('hindsight opening and profitable exit bound', () => {
  it('distinguishes offers, possible fills and the earliest viable purchase at each depth', () => {
    const bids = [
      { at: hour, fills: false, full: false, half: false },
      { at: 2 * hour, fills: true, full: false, half: false },
      { at: 4 * hour, fills: true, full: true, half: false },
      { at: 6 * hour, fills: true, full: false, half: true },
    ];
    const result = traceOpportunities(0, (skipped) => {
      expect(skipped).toEqual(bids.slice(0, skipped.length).map((r) => r.at));
      expect(skipped.length).toBeLessThan(bids.length);
      return bids[skipped.length];
    });
    expect(result).toEqual({
      first: bids[0],
      firstPossibleBuy: hour * 2,
      firstPossibleFull: hour * 4,
      firstPossibleHalf: hour * 6,
      examined: 4,
    });
  });
  it('requires actual purchases for exit bounds and strictly later in-session quotes', () => {
    const offer = { at: hour, fills: false, full: false, half: false };
    expect(traceOpportunities(0, () => undefined)).toEqual({
      first: null,
      firstPossibleBuy: null,
      firstPossibleFull: null,
      firstPossibleHalf: null,
      examined: 0,
    });
    expect(() => traceOpportunities(0, () => offer)).toThrow();
    expect(() => traceOpportunities(0, () => ({ ...offer, full: true }))).toThrow();
    for (const at of [-hour, hour + 1, 336 * hour])
      expect(() => traceOpportunities(0, () => ({ ...offer, at }))).toThrow();
  });
});

it('charges both new fees in the economic minimum, with the extra buy fee in the exposure limit', () => {
  expect(replacementRoom(23n, 3n, 1n)).toBe(0n);
  expect(replacementRoom(22n, 3n, 1n)).toBe(-1n);
  expect(replacementRoom(23n, 1n, 3n)).toBe(2n);
  expect(() => replacementRoom(0n, 3n, 1n)).toThrow();
});
it('reproduces the independent upper bound and the archived first bids', () => {
  const output = execFileSync(process.execPath, ['--import', 'tsx', 'scripts/bots/smart-resilience-opportunities.ts'], {
    encoding: 'utf8',
  });
  expect(output).toBe(readFileSync('docs/reports/smart-resilience/opportunities.json', 'utf8'));
}, 180000);
