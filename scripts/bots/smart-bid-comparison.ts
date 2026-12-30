/** Compare completed bid trials against predeclared ledgers. No market or wallet access. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { openingTempo, tempoComparison } from './smart-tempo-comparison';

const digests = {
  wait: '4665273feff1d6252970957cbc7a5c4dabbef76c57c1c289c666e6d4916bb40e',
  margin: '9c4393a6ee4ee2c39407a320259c33f72cba348fcb8a817ac8e5145bf7a40691',
  regime: '8553e4c4be81f689812079e5f179b1c77900d9f560e523c4489e0028179a60b6',
};
type Reference = keyof typeof digests;
type Trace = Parameters<typeof openingTempo>[0][number];

/** Pin every archived reference before translating any policy names. */
function archived(arm: Reference) {
  const csv = readFileSync('docs/reports/smart-' + arm + '/grants.csv', 'utf8');
  assert.equal(createHash('sha256').update(csv).digest('hex'), digests[arm], 'Changed comparator ' + arm);
  return csv;
}

/** Remap only each treatment's policy field. The frozen paired scorer verifies every control and admission. */
function mapped(csv: string, expected: Reference | 'bid', slot: string) {
  const lines = csv.trimEnd().split('\n');
  for (let i = 2; i < lines.length; i += 2) {
    const fields = lines[i].split(',');
    assert.equal(fields[4], expected, 'Unexpected arm');
    fields[4] = slot;
    lines[i] = fields.join(',');
  }
  return lines.join('\n') + '\n';
}

/** Bootstrap wait and margin in that order. Synthetic tests can supply all three references. */
export function bidComparison(csv: string, archive?: Record<Reference, string>) {
  const reference = (arm: Reference, slot: string) => mapped(archive ? archive[arm] : archived(arm), arm, slot);
  const paired = tempoComparison(mapped(csv, 'bid', 'tempo'), {
    arrival: reference('wait', 'arrival'),
    resilience: reference('margin', 'resilience'),
    patience: reference('regime', 'patience'),
  });
  return { wait: paired.arrival, margin: paired.resilience, regime: paired.patience, v22: paired.v22 };
}

/** Match each first bid and first successful purchase, preserving the original trace objects. */
export function openingBid(prior: readonly Trace[], traces: readonly Trace[]) {
  const reference = prior[0]?.arm;
  assert(
    reference === 'wait' || reference === 'margin' || reference === 'regime',
    'Expected wait, margin or regime traces'
  );
  assert(prior.every((t) => t.arm === reference) && traces.every((t) => t.arm === 'bid'), 'Unexpected trace arm');
  return openingTempo(
    prior.map((t) => ({ ...t, arm: reference === 'wait' ? 'arrival' : 'resilience' })),
    traces.map((t) => ({ ...t, arm: 'tempo' }))
  );
}
