/**
 * Apply the prior full promotion, risk and activity criteria without changes.
 * node --import tsx scripts/bots/smart-refresh-verdict.ts STUDY > STUDY/verdict.json
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { surgeVerdict } from './smart-surge-verdict';
import type { attributeRefresh } from './smart-refresh-attribution';

/** Only the combined Refresh treatment can populate the inherited candidate slot.
 * Require its own receipts and both of its own paired score files.
 */
export function refreshVerdict(root: string, read: (path: string, encoding: 'utf8') => string = readFileSync) {
  const audit: ReturnType<typeof attributeRefresh> = JSON.parse(read(join(root, 'attribution.json'), 'utf8'));
  const mapped = audit.map(({ scenario, daily, scheduled, accepted, summary }) => {
    const { refresh, screen, recheck } = summary;
    assert(refresh && screen && recheck, 'Expected Refresh, Screen and Recheck attribution');
    return { scenario, daily, scheduled, accepted, summary: { surge: refresh, screen, recheck } };
  });
  const verdict = surgeVerdict(root, (path) => {
    if (path === join(root, 'attribution.json')) return JSON.stringify(mapped);
    if (path === join(root, 'surge/scorecard.json')) return read(join(root, 'refresh/scorecard.json'), 'utf8');
    assert.equal(path, join(root, 'surge/comparison.json'), 'Unexpected verdict input');
    return read(join(root, 'refresh/comparison.json'), 'utf8');
  });
  return { ...verdict, candidate: 'refresh' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored folder');
  process.stdout.write(JSON.stringify(refreshVerdict(process.argv[2]), null, 2) + '\n');
}
