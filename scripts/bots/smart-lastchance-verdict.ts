/**
 * Apply the prior full promotion, risk and activity criteria without changes.
 * node --import tsx scripts/bots/smart-lastchance-verdict.ts STUDY > STUDY/verdict.json
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { nextVerdict } from './smart-next-verdict';
import type { attributeLastchance } from './smart-lastchance-attribution';

/** Only the combined Last Chance treatment can populate the inherited candidate slot.
 * Require its own receipts and both of its own paired score files.
 */
export function lastchanceVerdict(root: string, read: (path: string, encoding: 'utf8') => string = readFileSync) {
  const audit: ReturnType<typeof attributeLastchance> = JSON.parse(read(join(root, 'attribution.json'), 'utf8'));
  const mapped = audit.map(({ scenario, daily, scheduled, accepted, summary }) => {
    const { lastchance, screen, recheck } = summary;
    assert(lastchance && screen && recheck, 'Expected Last Chance, Screen and Recheck attribution');
    return { scenario, daily, scheduled, accepted, summary: { next: lastchance, screen, recheck } };
  });
  const verdict = nextVerdict(root, (path) => {
    if (path === join(root, 'attribution.json')) return JSON.stringify(mapped);
    if (path === join(root, 'next/scorecard.json')) return read(join(root, 'lastchance/scorecard.json'), 'utf8');
    assert.equal(path, join(root, 'next/comparison.json'), 'Unexpected verdict input');
    return read(join(root, 'lastchance/comparison.json'), 'utf8');
  });
  return { ...verdict, candidate: 'lastchance' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored folder');
  process.stdout.write(JSON.stringify(lastchanceVerdict(process.argv[2]), null, 2) + '\n');
}
