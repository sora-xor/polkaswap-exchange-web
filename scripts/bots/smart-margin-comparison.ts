/** Compare completed margin trials against predeclared ledgers. No market or wallet access. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { openingTempo, tempoComparison } from './smart-tempo-comparison';

const digests = {
  latency: '91c13baffdc9d909dfb7edfc253302a74bfa358064723eb9a6e5c9d769e5993d',
  arrival: '02c6a86825b93b120e3e33faba43f628a502319de85b25c29bf4c3f307c345da',
  tempo: 'bb163fba784ffdf6b357857ce4969ad2cac56f5c9b535dda5c9481ed86fb7030',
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
function mapped(csv: string, expected: Reference | 'margin', slot: string) {
  const lines = csv.trimEnd().split('\n');
  for (let i = 2; i < lines.length; i += 2) {
    const fields = lines[i].split(',');
    assert.equal(fields[4], expected, 'Unexpected arm');
    fields[4] = slot;
    lines[i] = fields.join(',');
  }
  return lines.join('\n') + '\n';
}

/** Bootstrap latency and arrival in that order. Synthetic tests can supply all three references. */
export function marginComparison(csv: string, archive?: Record<Reference, string>) {
  const reference = (arm: Reference, slot: string) => mapped(archive ? archive[arm] : archived(arm), arm, slot);
  const paired = tempoComparison(mapped(csv, 'margin', 'tempo'), {
    arrival: reference('latency', 'arrival'),
    resilience: reference('arrival', 'resilience'),
    patience: reference('tempo', 'patience'),
  });
  return { latency: paired.arrival, arrival: paired.resilience, tempo: paired.patience, v22: paired.v22 };
}

/** Match each first bid and first successful purchase, preserving the original trace objects. */
export function openingMargin(prior: readonly Trace[], traces: readonly Trace[]) {
  const reference = prior[0]?.arm;
  assert(reference === 'latency' || reference === 'arrival', 'Expected latency or arrival traces');
  assert(prior.every((t) => t.arm === reference) && traces.every((t) => t.arm === 'margin'), 'Unexpected trace arm');
  return openingTempo(
    prior.map((t) => ({ ...t, arm: reference === 'latency' ? 'arrival' : 'resilience' })),
    traces.map((t) => ({ ...t, arm: 'tempo' }))
  );
}
