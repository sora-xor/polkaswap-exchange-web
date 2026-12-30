/**
 * Keep the Joint promotion gate and both Screen diagnostics intact.
 * node --import tsx scripts/bots/smart-rebound-verdict.ts STUDY > STUDY/verdict.json
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { attributeRebound } from './smart-rebound-attribution';
import { jointVerdict } from './smart-joint-verdict';

/** Only Rebound can occupy the candidate slot. The Joint reference and the two comparisons
 * cannot substitute for missing Rebound receipts, or change any of the inherited requirements.
 */
export function reboundVerdict(root: string, read: (file: string, encoding: 'utf8') => string = readFileSync) {
  const audit: ReturnType<typeof attributeRebound> = JSON.parse(read(join(root, 'attribution.json'), 'utf8'));
  const mapped = audit.map(({ scenario, daily, scheduled, accepted, summary }) => {
    const { rebound, screen, recheck } = summary;
    assert(rebound && screen && recheck, 'Expected Rebound, Screen and Recheck attribution');
    return { scenario, daily, scheduled, accepted, summary: { joint: rebound, screen, recheck } };
  });
  const verdict = jointVerdict(root, (path) => {
    if (path === join(root, 'attribution.json')) return JSON.stringify(mapped);
    if (path === join(root, 'joint/scorecard.json')) return read(join(root, 'rebound/scorecard.json'), 'utf8');
    assert.equal(path, join(root, 'joint/comparison.json'), 'Unexpected verdict input');
    return read(join(root, 'rebound/comparison.json'), 'utf8');
  });
  return { ...verdict, candidate: 'rebound' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored study directory');
  process.stdout.write(JSON.stringify(reboundVerdict(process.argv[2]), null, 2) + '\n');
}
