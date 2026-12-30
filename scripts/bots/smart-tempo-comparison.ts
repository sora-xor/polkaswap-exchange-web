/** Compare completed tempo ledgers on the archived development starts. No market or order execution code. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { patienceComparison } from './smart-patience-comparison';
import { openingComparison } from './smart-resilience-comparison';

const digests = {
  arrival: '02c6a86825b93b120e3e33faba43f628a502319de85b25c29bf4c3f307c345da',
  resilience: 'e9f0e4c9cc3f4ff23c193def2f03641942a0846f0c4c2f766ab522e56624d625',
  patience: '8d104fef5c45cfd610f0a1d3f87c08b678f15ef310063ce1264307ac2a9febfd',
};
type Reference = keyof typeof digests;
type Archive = Record<Reference, string>;
type Trace = Parameters<typeof openingComparison>[0][number];

/** Verify each archived reference before mapping it to a slot in the frozen scorer. */
function archived(arm: Reference) {
  const csv = readFileSync('docs/reports/smart-' + arm + '/grants.csv', 'utf8');
  assert.equal(createHash('sha256').update(csv).digest('hex'), digests[arm], 'Changed comparator ' + arm);
  return csv;
}

/** Keep controls, refusals and start alignment intact, translating only the policy column. */
function ledger(csv: string, arm: Reference | 'tempo', slot: string) {
  const lines = csv.trimEnd().split('\n');
  assert(lines.length > 1 && lines.length % 2 === 1, 'Expected paired grants');
  const controls: string[] = [];
  for (let i = 1; i < lines.length; i += 2) {
    const control = lines[i].split(',');
    const policy = lines[i + 1].split(',');
    assert.equal(control[4], 'control', 'Expected control');
    assert.equal(policy[4], arm, 'Unexpected arm');
    assert.deepEqual(policy.slice(0, 4), control.slice(0, 4), 'Mismatched start');
    assert.equal(policy[5], control[5], 'Mismatched admission');
    controls.push(lines[i]);
    policy[4] = slot;
    lines[i + 1] = policy.join(',');
  }
  return { controls, csv: lines.join('\n') + '\n' };
}

/** The first two reference slots receive paired 10,000-draw block resampling. Tests may inject synthetic ledgers. */
export function tempoComparison(csv: string, archive?: Archive) {
  const candidate = ledger(csv, 'tempo', 'patience');
  const reference = (arm: Reference, slot: string) => {
    const prior = ledger(archive ? archive[arm] : archived(arm), arm, slot);
    assert.deepEqual(prior.controls, candidate.controls, 'Different paired controls');
    return prior.csv;
  };
  const scored = patienceComparison(candidate.csv, {
    nativeNow: reference('arrival', 'nativeNow'),
    anchorNow: reference('resilience', 'anchorNow'),
    timing: reference('patience', 'timing'),
  });
  return { arrival: scored.nativeNow, resilience: scored.anchorNow, patience: scored.timing, v22: scored.v22 };
}

/** Pair first submissions and successful purchases against arrival or resilience without mutating either trace. */
export function openingTempo(prior: readonly Trace[], tempo: readonly Trace[]) {
  const reference = prior[0]?.arm;
  assert(reference === 'arrival' || reference === 'resilience', 'Expected arrival or resilience traces');
  const translate = (traces: readonly Trace[], expected: string, arm: string) =>
    traces.map((trace) => {
      assert.equal(trace.arm, expected, 'Unexpected trace arm');
      return { ...trace, arm };
    });
  return openingComparison(translate(prior, reference, 'patience'), translate(tempo, 'tempo', 'resilience'));
}
