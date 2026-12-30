/** Compare completed confirm trials against predeclared ledgers. No market or wallet access. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { openingTempo, tempoComparison } from './smart-tempo-comparison';

const digests = {
  margin: '9c4393a6ee4ee2c39407a320259c33f72cba348fcb8a817ac8e5145bf7a40691',
  latency: '91c13baffdc9d909dfb7edfc253302a74bfa358064723eb9a6e5c9d769e5993d',
  arrival: '02c6a86825b93b120e3e33faba43f628a502319de85b25c29bf4c3f307c345da',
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
function mapped(csv: string, expected: Reference | 'confirm', slot: string) {
  const lines = csv.trimEnd().split('\n');
  for (let i = 2; i < lines.length; i += 2) {
    const fields = lines[i].split(',');
    assert.equal(fields[4], expected, 'Unexpected arm');
    fields[4] = slot;
    lines[i] = fields.join(',');
  }
  return lines.join('\n') + '\n';
}

/** Bootstrap margin and latency in that order. Synthetic tests can supply all three references. */
export function confirmComparison(csv: string, archive?: Record<Reference, string>) {
  const reference = (arm: Reference, slot: string) => mapped(archive ? archive[arm] : archived(arm), arm, slot);
  const paired = tempoComparison(mapped(csv, 'confirm', 'tempo'), {
    arrival: reference('margin', 'arrival'),
    resilience: reference('latency', 'resilience'),
    patience: reference('arrival', 'patience'),
  });
  return { margin: paired.arrival, latency: paired.resilience, arrival: paired.patience, v22: paired.v22 };
}

/** Match each first bid and first successful purchase, preserving the original trace objects. */
export function openingConfirm(prior: readonly Trace[], traces: readonly Trace[]) {
  const reference = prior[0]?.arm;
  assert(reference === 'margin' || reference === 'latency', 'Expected margin or latency traces');
  assert(prior.every((t) => t.arm === reference) && traces.every((t) => t.arm === 'confirm'), 'Unexpected trace arm');
  return openingTempo(
    prior.map((t) => ({ ...t, arm: reference === 'margin' ? 'arrival' : 'resilience' })),
    traces.map((t) => ({ ...t, arm: 'tempo' }))
  );
}
