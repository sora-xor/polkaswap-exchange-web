/**
 * Apply the prior full promotion, risk and activity criteria without changes.
 * node --import tsx scripts/bots/smart-defer-verdict.ts STUDY > STUDY/verdict.json
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { shockVerdict } from './smart-shock-verdict';
import type { attributeDefer } from './smart-defer-attribution';

/** Only the combined Defer treatment can populate the inherited candidate slot.
 * Require its own receipts and both of its own paired score files.
 */
export function deferVerdict(root: string, read: (path: string, encoding: 'utf8') => string = readFileSync) {
  const audit: ReturnType<typeof attributeDefer> = JSON.parse(read(join(root, 'attribution.json'), 'utf8'));
  const mapped = audit.map(({ scenario, daily, scheduled, accepted, summary }) => {
    const { defer, screen, recheck } = summary;
    assert(defer && screen && recheck, 'Expected Defer, Screen and Recheck attribution');
    return { scenario, daily, scheduled, accepted, summary: { shock: defer, screen, recheck } };
  });
  const verdict = shockVerdict(root, (path) => {
    if (path === join(root, 'attribution.json')) return JSON.stringify(mapped);
    if (path === join(root, 'shock/scorecard.json')) return read(join(root, 'defer/scorecard.json'), 'utf8');
    assert.equal(path, join(root, 'shock/comparison.json'), 'Unexpected verdict input');
    return read(join(root, 'defer/comparison.json'), 'utf8');
  });
  return { ...verdict, candidate: 'defer' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored folder');
  process.stdout.write(JSON.stringify(deferVerdict(process.argv[2]), null, 2) + '\n');
}
