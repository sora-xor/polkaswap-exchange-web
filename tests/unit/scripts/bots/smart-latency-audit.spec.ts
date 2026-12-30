// @vitest-environment node
/** Recompute the post-score fixed-cost check for every newly open single purchase. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { inventoryAudit } from '../../../../scripts/bots/smart-latency-audit';
import { units } from '../../../../scripts/bots/smart-validation-replay';

it('keeps the purchase and inclusion times fixed when testing fee coverage', () => {
  const rows = inventoryAudit();
  assert.deepEqual(rows, JSON.parse(readFileSync('docs/reports/smart-latency/exit-audit.json', 'utf8')));
  assert.equal(rows.length, 3);
  assert.equal(new Set(rows.map((r) => r.startUtc)).size, 3);
  assert.equal(new Set(rows.map((r) => r.boughtUtc)).size, 1);
  for (const { baseline, candidate } of rows) {
    assert(candidate.insideImpact && candidate.clearsMinimum);
    assert(units(candidate.principal) < units(baseline.principal));
    assert.equal(baseline.netIfSettled, '0.001309694499228417');
    assert.equal(candidate.netIfSettled, '-0.000371499566345958');
    assert.equal(baseline.settledPositiveQuotes, 1);
    assert.equal(candidate.profitableSettlements, 0);
    assert.equal(candidate.positiveQuotes, 0);
  }
});
