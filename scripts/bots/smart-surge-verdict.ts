/**
 * Apply the prior full promotion, risk and activity criteria without changes.
 * node --import tsx scripts/bots/smart-surge-verdict.ts STUDY > STUDY/verdict.json
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { horizonVerdict } from './smart-horizon-verdict';
import type { attributeSurge } from './smart-surge-attribution';

/** Only the combined Surge treatment can populate the inherited candidate slot.
 * Require its own receipts and both of its own paired score files.
 */
export function surgeVerdict(root: string, read: (path: string, encoding: 'utf8') => string = readFileSync) {
  const audit: ReturnType<typeof attributeSurge> = JSON.parse(read(join(root, 'attribution.json'), 'utf8'));
  const mapped = audit.map(({ scenario, daily, scheduled, accepted, summary }) => {
    const { surge, screen, recheck } = summary;
    assert(surge && screen && recheck, 'Expected Surge, Screen and Recheck attribution');
    return { scenario, daily, scheduled, accepted, summary: { horizon: surge, screen, recheck } };
  });
  const verdict = horizonVerdict(root, (path) => {
    if (path === join(root, 'attribution.json')) return JSON.stringify(mapped);
    if (path === join(root, 'horizon/scorecard.json')) return read(join(root, 'surge/scorecard.json'), 'utf8');
    assert.equal(path, join(root, 'horizon/comparison.json'), 'Unexpected verdict input');
    return read(join(root, 'surge/comparison.json'), 'utf8');
  });
  return { ...verdict, candidate: 'surge' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored folder');
  process.stdout.write(JSON.stringify(surgeVerdict(process.argv[2]), null, 2) + '\n');
}
