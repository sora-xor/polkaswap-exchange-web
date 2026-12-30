/**
 * Apply the prior full promotion, risk and activity criteria without changes.
 * node --import tsx scripts/bots/smart-revisit-verdict.ts STUDY > STUDY/verdict.json
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { nextVerdict } from './smart-next-verdict';
import type { attributeRevisit } from './smart-revisit-attribution';

/** Only the combined Revisit treatment can populate the inherited candidate slot.
 * Require its own receipts and both of its own paired score files.
 */
export function revisitVerdict(root: string, read: (path: string, encoding: 'utf8') => string = readFileSync) {
  const audit: ReturnType<typeof attributeRevisit> = JSON.parse(read(join(root, 'attribution.json'), 'utf8'));
  const mapped = audit.map(({ scenario, daily, scheduled, accepted, summary }) => {
    const { revisit, screen, recheck } = summary;
    assert(revisit && screen && recheck, 'Expected Revisit, Screen and Recheck attribution');
    return { scenario, daily, scheduled, accepted, summary: { next: revisit, screen, recheck } };
  });
  const verdict = nextVerdict(root, (path) => {
    if (path === join(root, 'attribution.json')) return JSON.stringify(mapped);
    if (path === join(root, 'next/scorecard.json')) return read(join(root, 'revisit/scorecard.json'), 'utf8');
    assert.equal(path, join(root, 'next/comparison.json'), 'Unexpected verdict input');
    return read(join(root, 'revisit/comparison.json'), 'utf8');
  });
  return { ...verdict, candidate: 'revisit' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored folder');
  process.stdout.write(JSON.stringify(revisitVerdict(process.argv[2]), null, 2) + '\n');
}
