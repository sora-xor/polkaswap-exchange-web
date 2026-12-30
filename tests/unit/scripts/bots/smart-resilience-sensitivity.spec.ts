/** Ensure the secondary stress sweep never omits a haircut or changes the reference grants. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { settlementGrid } from '../../../../scripts/bots/smart-patience-sensitivity';
import { type settlementSensitivity } from '../../../../scripts/bots/smart-resilience-sensitivity';

it('keeps all 102 settlement stresses, reconciles shared endpoints and retains refusals', () => {
  const dir = 'docs/reports/smart-resilience/';
  const report: ReturnType<typeof settlementSensitivity> = JSON.parse(readFileSync(dir + 'sensitivity.json', 'utf8'));
  const prior = JSON.parse(readFileSync('docs/reports/smart-patience/summary.json', 'utf8'));
  const summary = JSON.parse(readFileSync(dir + 'summary.json', 'utf8'));
  assert.deepEqual(
    report.map(({ depth, haircut }) => ({ depth, haircut })),
    settlementGrid()
  );
  assert.equal(report.length, 102);
  for (const depth of [50, 100]) {
    const group = report.filter((x) => x.depth === depth);
    assert.deepEqual(
      group.map((r) => r.haircut),
      Array.from({ length: 51 }, (_, i) => i)
    );
    for (const r of group) {
      for (const s of [r.candidate, r.baseline]) {
        assert.equal(s.grants, 14);
        assert.equal(s.accepted, 10);
        assert.equal(s.refused, 4);
      }
      const name =
        r.haircut === 50
          ? depth === 50
            ? 'delayHalf'
            : 'delay'
          : depth === 100 && r.haircut === 25
            ? 'delayHeadroom'
            : undefined;
      if (name) {
        assert.deepEqual(r.candidate, summary.resilience.scenarios[name].primary.candidate);
        assert.deepEqual(r.baseline, prior.patience.scenarios[name].primary.candidate);
      }
    }
  }
});
