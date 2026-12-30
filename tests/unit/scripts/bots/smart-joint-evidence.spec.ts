// @vitest-environment node
/** Cross-check independent after-score files against each other and the actual paid ledger. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { jointAttribution } from '../../../../scripts/bots/smart-joint-attribution';
import { jointImpact } from '../../../../scripts/bots/smart-joint-impact';
import type { auditJoint } from '../../../../scripts/bots/smart-joint-forecast';
import { jointOutcomes } from '../../../../scripts/bots/smart-joint-outcomes';
import { jointVerdict } from '../../../../scripts/bots/smart-joint-verdict';
import { units } from '../../../../scripts/bots/smart-validation-replay';

const root = 'docs/reports/smart-joint';
const read = (name: string) => readFileSync(root + '/' + name + '.json', 'utf8');
it('reproduces activation, displacement and promotion results and keeps refusal counts fixed', () => {
  const audit = jointAttribution(root);
  assert.equal(JSON.stringify(audit, null, 2) + '\n', read('attribution'));
  const impact = jointImpact(root);
  assert.equal(JSON.stringify(impact, null, 2) + '\n', read('impact'));
  assert.equal(impact.length, 18);
  for (const r of impact) {
    assert.equal(
      r.activated.starts + r.displaced.starts + r.bothIdle + r.newlyIdle.starts + r.sameOpening.starts,
      r.accepted
    );
    assert.equal(r.total.idle, r.newlyIdle.starts - r.activated.starts);
    assert.equal(
      r.byHour.reduce((n, b) => n + units(b.delta.cashDeltaXor), 0n),
      units(r.total.cashDeltaXor)
    );
  }
  assert.equal(JSON.stringify(jointVerdict(root), null, 2) + '\n', read('verdict'));
});
it('matches all actual interventions including repeated vetoes to their audited decisions', () => {
  const outcomes = jointOutcomes(root);
  assert.equal(JSON.stringify(outcomes, null, 2) + '\n', read('outcomes'));
  assert.equal(outcomes.summary.length, 18);
  const audit: ReturnType<typeof auditJoint> = JSON.parse(read('forecast'));
  for (const check of audit.checked) {
    const delayed = outcomes.summary.filter((r) => r.daily && r.scenario !== 'direct' && r.arm === check.arm);
    assert.equal(delayed.length, 2);
    assert.equal(
      delayed.reduce((sum, r) => sum + r.add.decisions, 0),
      check.adds
    );
    assert.equal(
      delayed.reduce((sum, r) => sum + r.veto.decisions, 0),
      check.vetoes
    );
  }
});
