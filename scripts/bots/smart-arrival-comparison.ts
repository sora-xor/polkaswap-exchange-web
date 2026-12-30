/** Compare completed arrival ledgers using the frozen development calendars, controls and scorecard. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { openingComparison, resilienceComparison } from './smart-resilience-comparison';

type Archive = Record<'resilience' | 'patience' | 'anchorNow', string>;
type Trace = Parameters<typeof openingComparison>[0][number];

/** Verify the three archived comparators before any arm labels change. */
function archives(): Archive {
  const read = (file: string, digest: string) => {
    const csv = readFileSync('docs/reports/smart-' + file + '.csv', 'utf8');
    assert.equal(createHash('sha256').update(csv).digest('hex'), digest, 'Changed comparator ' + file);
    return csv;
  };
  return {
    resilience: read('resilience/grants', 'e9f0e4c9cc3f4ff23c193def2f03641942a0846f0c4c2f766ab522e56624d625'),
    patience: read('patience/grants', '8d104fef5c45cfd610f0a1d3f87c08b678f15ef310063ce1264307ac2a9febfd'),
    anchorNow: read('timing/components/anchorNow', '0adaa38741e4b1e5595b37ebf45a3f1a6f470a8e0f0a9f6a301e88112610a1fb'),
  };
}

/** Translate only the policy column. Keep every control row and refusal for the existing pairing checks. */
function asArm(csv: string, expected: string, arm: string) {
  const lines = csv.trimEnd().split('\n');
  assert(lines.length > 1 && lines.length % 2 === 1, 'Expected paired grants');
  for (let i = 2; i < lines.length; i += 2) {
    const fields = lines[i].split(',');
    assert.equal(fields[4], expected, 'Unexpected arm');
    fields[4] = arm;
    lines[i] = fields.join(',');
  }
  return lines.join('\n') + '\n';
}

/** The first two reference slots retain block resampling. Supplied archives support synthetic tests. */
export function arrivalComparison(csv: string, archive: Archive = archives()) {
  const scored = resilienceComparison(asArm(csv, 'arrival', 'resilience'), {
    patience: asArm(archive.resilience, 'resilience', 'patience'),
    nativeNow: asArm(archive.patience, 'patience', 'nativeNow'),
    anchorNow: archive.anchorNow,
  });
  return {
    resilience: scored.patience,
    patience: scored.nativeNow,
    anchorNow: scored.anchorNow,
    v22: scored.v22,
  };
}

/** Pair either comparator's first bids and successful purchases with the corresponding arrival starts. */
export function openingArrivals(prior: readonly Trace[], arrival: readonly Trace[]) {
  const reference = prior[0]?.arm;
  assert(reference === 'resilience' || reference === 'patience', 'Expected resilience or patience traces');
  const translate = (traces: readonly Trace[], expected: string, arm: string) =>
    traces.map((trace) => {
      assert.equal(trace.arm, expected, 'Unexpected trace arm');
      return { ...trace, arm };
    });
  return openingComparison(translate(prior, reference, 'patience'), translate(arrival, 'arrival', 'resilience'));
}
