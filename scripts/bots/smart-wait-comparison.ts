/** Compare completed wait trials against predeclared ledgers. No market or wallet access. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { openingTempo, tempoComparison } from './smart-tempo-comparison';

const digests = {
  margin: '9c4393a6ee4ee2c39407a320259c33f72cba348fcb8a817ac8e5145bf7a40691',
  confirm: 'e81342860a78859ca7a98e18a365d0dfd34c7bf68c2a37425fe97d9a2f8a8bb2',
  latency: '91c13baffdc9d909dfb7edfc253302a74bfa358064723eb9a6e5c9d769e5993d',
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
function mapped(csv: string, expected: Reference | 'wait', slot: string) {
  const lines = csv.trimEnd().split('\n');
  for (let i = 2; i < lines.length; i += 2) {
    const fields = lines[i].split(',');
    assert.equal(fields[4], expected, 'Unexpected arm');
    fields[4] = slot;
    lines[i] = fields.join(',');
  }
  return lines.join('\n') + '\n';
}

/** Bootstrap margin and confirm in that order. Synthetic tests can supply all three references. */
export function waitComparison(csv: string, archive?: Record<Reference, string>) {
  const reference = (arm: Reference, slot: string) => mapped(archive ? archive[arm] : archived(arm), arm, slot);
  const paired = tempoComparison(mapped(csv, 'wait', 'tempo'), {
    arrival: reference('margin', 'arrival'),
    resilience: reference('confirm', 'resilience'),
    patience: reference('latency', 'patience'),
  });
  return { margin: paired.arrival, confirm: paired.resilience, latency: paired.patience, v22: paired.v22 };
}

/** Match each first bid and first successful purchase, preserving the original trace objects. */
export function openingWait(prior: readonly Trace[], traces: readonly Trace[]) {
  const reference = prior[0]?.arm;
  assert(reference === 'margin' || reference === 'confirm', 'Expected margin or confirm traces');
  assert(prior.every((t) => t.arm === reference) && traces.every((t) => t.arm === 'wait'), 'Unexpected trace arm');
  return openingTempo(
    prior.map((t) => ({ ...t, arm: reference === 'margin' ? 'arrival' : 'resilience' })),
    traces.map((t) => ({ ...t, arm: 'tempo' }))
  );
}
