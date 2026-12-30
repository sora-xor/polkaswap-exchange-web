// @vitest-environment node
/** Verify all conditional timing histories against the primary paper ledger. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { syntheticReceipts, type speedStress } from '../../../../scripts/bots/smart-tempo-speed';
import { openingDelay } from '../../../../scripts/bots/smart-tempo-rule';
const hour = 3_600_000;

it('withholds the newest hours, keeps all histories in the past and never supplies a future settlement', () => {
  const start = 400 * hour;
  const delays = [0, 15, 30, 45, 60].map((minutes) => {
    const history = syntheticReceipts(start, minutes);
    assert.equal(history.length, 24);
    for (const [i, r] of history.entries()) {
      assert.equal(r.quotedAt, start - (26 - i) * hour);
      assert.equal(r.includedAt - r.quotedAt, minutes * 60000);
      assert.equal(r.knownAt - r.includedAt, hour);
      assert(r.knownAt < start);
    }
    const { estimateMs, samples } = openingDelay(start, history);
    assert.equal(samples, 24);
    assert.deepEqual(openingDelay(start + 336 * hour, history), { estimateMs: hour / 2, samples: 0 });
    return estimateMs;
  });
  assert(delays.every((d, i) => d > 0 && d < hour && (!i || d > delays[i - 1])));
  assert.equal(delays[2], hour / 2);
  for (const bad of [-1, 61, NaN, 0.1]) assert.throws(() => syntheticReceipts(start, bad));
  assert.throws(() => syntheticReceipts(26 * hour - 1, 0));
});

it('keeps the same first bids across hidden clocks and matches cold starts on every calendar', () => {
  const dir = 'docs/reports/smart-tempo/';
  const rows: ReturnType<typeof speedStress> = JSON.parse(readFileSync(dir + 'speed.json', 'utf8'));
  const summary = JSON.parse(readFileSync(dir + 'summary.json', 'utf8')).tempo.scenarios;
  assert.equal(rows.length, 18);
  for (const minutes of [null, 0, 15, 30, 45, 60]) {
    const same = rows.filter((r) => r.minutes === minutes);
    assert.deepEqual(
      same.map((r) => r.scenario),
      ['direct', 'delay', 'delayHalf']
    );
    for (const key of ['primary', 'daily'] as const) {
      for (const r of same) {
        const cell = r[key];
        assert.deepEqual(cell.baseline, summary[r.scenario][key].candidate);
        assert.equal(cell.candidate.refused, cell.baseline.refused);
        assert.equal(cell.submitted, same[0][key].submitted);
        assert.equal(cell.changed, same[0][key].changed);
        assert.equal(cell.failedFirst + cell.filledFirst, cell.submitted);
        assert.equal(cell.candidate.accepted - cell.candidate.idle, cell.submitted);
        assert(cell.failedFirst <= cell.candidate.failed && cell.filledFirst <= cell.candidate.fills);
        if (minutes === null || minutes === 30) {
          assert.deepEqual(cell.candidate, cell.baseline);
          assert.equal(cell.changed, 0);
        }
      }
    }
  }
});
