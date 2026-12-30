/**
 * Apply the prior full promotion, risk and activity criteria without changes.
 * node --import tsx scripts/bots/smart-replacement-verdict.ts STUDY > STUDY/verdict.json
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { nextVerdict } from './smart-next-verdict';
import type { attributeReplacement } from './smart-replacement-attribution';

/** Only the combined Replacement treatment can populate the inherited candidate slot.
 * Require its own receipts and both of its own paired score files.
 */
export function replacementVerdict(root: string, read: (path: string, encoding: 'utf8') => string = readFileSync) {
  const audit: ReturnType<typeof attributeReplacement> = JSON.parse(read(join(root, 'attribution.json'), 'utf8'));
  const mapped = audit.map(({ scenario, daily, scheduled, accepted, summary }) => {
    const { replacement, screen, recheck } = summary;
    assert(replacement && screen && recheck, 'Expected Replacement, Screen and Recheck attribution');
    return { scenario, daily, scheduled, accepted, summary: { next: replacement, screen, recheck } };
  });
  const verdict = nextVerdict(root, (path) => {
    if (path === join(root, 'attribution.json')) return JSON.stringify(mapped);
    if (path === join(root, 'next/scorecard.json')) return read(join(root, 'replacement/scorecard.json'), 'utf8');
    assert.equal(path, join(root, 'next/comparison.json'), 'Unexpected verdict input');
    return read(join(root, 'replacement/comparison.json'), 'utf8');
  });
  return { ...verdict, candidate: 'replacement' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored folder');
  process.stdout.write(JSON.stringify(replacementVerdict(process.argv[2]), null, 2) + '\n');
}
