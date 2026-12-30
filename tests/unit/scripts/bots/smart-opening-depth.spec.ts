/** Validate the supplementary visible-liquidity shock and all four unshocked endpoints. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { visibleDepth } from '../../../../scripts/bots/smart-opening-depth';
import { boundedMarket, HOURS, PRIOR, units } from '../../../../scripts/bots/smart-validation-replay';
import { comparisonPanels } from '../../../../scripts/bots/super-smart-compare';

const names = ['direct', 'half', 'delay', 'delayHalf'];
const arms = ['control', 'speed', 'opening'];

/** Split a generated CSV with a fixed schema of unquoted fields. */
function rows(path: string) {
  return readFileSync('docs/reports/smart-' + path, 'utf8')
    .trimEnd()
    .split('\n')
    .slice(1)
    .map((r) => r.split(','));
}

describe('Visible depth test', () => {
  it('scales both reserves with independent floors, preserves the prefix and never mutates a source book', () => {
    const { recent } = comparisonPanels('smart-ten-forward');
    const book = boundedMarket(recent, 0, PRIOR + HOURS);
    const original = structuredClone(book);
    assert.deepEqual(visibleDepth(book, 100), book);
    for (const percent of [10, 33, 50, 99]) {
      const result = visibleDepth(book, percent);
      for (const [i, t] of book.timestamps.entries()) {
        const d = i < PRIOR ? 100n : BigInt(percent);
        assert.equal(result.timestamps[i], t);
        const x = (book.xorReserves[i] * d) / 100n;
        const y = (book.tokenReserves[i] * d) / 100n;
        assert.equal(result.xorReserves[i], x);
        assert.equal(result.tokenReserves[i], y);
        assert.equal(result.closeUnits[i], (x * 10n ** 36n) / y);
      }
    }
    for (const value of [9, 10.1, 101, NaN]) expect(() => visibleDepth(book, value)).toThrow();
    expect(() => visibleDepth({ ...book, timestamps: book.timestamps.slice(1) }, 100)).toThrow();
    expect(() => visibleDepth({ ...book, tokenReserves: book.tokenReserves.slice(1) }, 100)).toThrow();
    const dust = book.xorReserves.slice();
    dust[PRIOR] = 1n;
    expect(() => visibleDepth({ ...book, xorReserves: dust }, 10)).toThrow();
    assert.deepEqual(book, original);
  });

  it('reconciles the 15,288 outcomes by review and scenario, with identical full-depth controls', () => {
    const main = [...rows('opening/grants.csv'), ...rows('speed/grants.csv').filter((r) => r[4] === 'speed')].filter(
      (r) => r[2] === '0' && names.includes(r[3])
    );
    assert.equal(main.length, 14 * 4 * 3);
    const lookup = new Map(main.map((r) => [[r[0], r[3], r[4]].join(','), r]));
    const archive = rows('opening/visible.csv');
    assert.equal(archive.length, 14 * 91 * 4 * 3);
    const seen = new Set<string>();
    const starts = new Map<string, string>();
    for (const r of archive) {
      const [start, depth, name, arm, review, at, size] = r;
      assert.equal(r.length, 16);
      assert(Number.isInteger(Number(depth)) && Number(depth) >= 10 && Number(depth) <= 100 && arms.includes(arm));
      const key = [start, name, arm].join(',');
      const id = key + ',' + depth;
      assert(!seen.has(id));
      seen.add(id);
      const expected = lookup.get(key);
      assert(expected && expected[5] === review);
      if (depth === '100') assert.deepEqual(r.slice(7), expected.slice(6));
      if (review !== 'accepted') assert.deepEqual(r.slice(7), ['0', '0', '0', '0', '0', '0', 'false', '0', 'false']);
      if (arm === 'control') {
        assert(!at && !size);
        continue;
      }
      const active = !!(Number(r[11]) + Number(r[14])) || r[15] === 'true';
      assert.equal(!!at, active);
      assert.equal(!!size, active);
      if (active)
        assert(Number(at) >= Date.parse(start) && Number(at) < Date.parse(start) + HOURS * 3600000 && units(size) > 0n);
      // The first submission cannot depend on the subsequent delay or sale shock.
      const pair = [start, depth, arm].join(',');
      const first = at + ',' + size;
      if (starts.has(pair)) assert.equal(first, starts.get(pair));
      else starts.set(pair, first);
    }
    assert.equal(starts.size, 14 * 91 * 2);
  });
});
