/**
 * Apply the prior full promotion, risk and activity criteria without changes.
 * node --import tsx scripts/bots/smart-feecover-verdict.ts STUDY > STUDY/verdict.json
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { nextVerdict } from './smart-next-verdict';
import type { attributeFeecover } from './smart-feecover-attribution';

/** Only the combined Fee Cover treatment can populate the inherited candidate slot.
 * Require its own receipts and both of its own paired score files.
 */
export function feecoverVerdict(root: string, read: (path: string, encoding: 'utf8') => string = readFileSync) {
  const audit: ReturnType<typeof attributeFeecover> = JSON.parse(read(join(root, 'attribution.json'), 'utf8'));
  const mapped = audit.map(({ scenario, daily, scheduled, accepted, summary }) => {
    const { feecover, screen, recheck } = summary;
    assert(feecover && screen && recheck, 'Expected Fee Cover, Screen and Recheck attribution');
    return { scenario, daily, scheduled, accepted, summary: { next: feecover, screen, recheck } };
  });
  const verdict = nextVerdict(root, (path) => {
    if (path === join(root, 'attribution.json')) return JSON.stringify(mapped);
    if (path === join(root, 'next/scorecard.json')) return read(join(root, 'feecover/scorecard.json'), 'utf8');
    assert.equal(path, join(root, 'next/comparison.json'), 'Unexpected verdict input');
    return read(join(root, 'feecover/comparison.json'), 'utf8');
  });
  return { ...verdict, candidate: 'feecover' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored folder');
  process.stdout.write(JSON.stringify(feecoverVerdict(process.argv[2]), null, 2) + '\n');
}
