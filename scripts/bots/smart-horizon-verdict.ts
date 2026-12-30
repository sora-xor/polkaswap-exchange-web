/**
 * Preserve all promotion and diagnostic criteria.
 * node --import tsx scripts/bots/smart-horizon-verdict.ts STUDY > STUDY/verdict.json
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { attributeHorizon } from './smart-horizon-attribution';
import { reboundVerdict } from './smart-rebound-verdict';

/** Require the complete Horizon treatment. Its components and the archived Rebound benchmark
 * cannot stand in for the candidate in either the scorecards or the independent accounting.
 */
export function horizonVerdict(root: string, read: (file: string, encoding: 'utf8') => string = readFileSync) {
  const audit: ReturnType<typeof attributeHorizon> = JSON.parse(read(join(root, 'attribution.json'), 'utf8'));
  const mapped = audit.map(({ scenario, daily, scheduled, accepted, summary }) => {
    const { horizon, screen, recheck } = summary;
    assert(horizon && screen && recheck, 'Expected Horizon, Screen and Recheck attribution');
    return { scenario, daily, scheduled, accepted, summary: { rebound: horizon, screen, recheck } };
  });
  const verdict = reboundVerdict(root, (path) => {
    if (path === join(root, 'attribution.json')) return JSON.stringify(mapped);
    if (path === join(root, 'rebound/scorecard.json')) return read(join(root, 'horizon/scorecard.json'), 'utf8');
    assert.equal(path, join(root, 'rebound/comparison.json'), 'Unexpected verdict input');
    return read(join(root, 'horizon/comparison.json'), 'utf8');
  });
  return { ...verdict, candidate: 'horizon' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored folder');
  process.stdout.write(JSON.stringify(horizonVerdict(process.argv[2]), null, 2) + '\n');
}
