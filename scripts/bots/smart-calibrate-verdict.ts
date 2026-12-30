/**
 * Apply the prior full promotion, risk and activity criteria without changes.
 * node --import tsx scripts/bots/smart-calibrate-verdict.ts STUDY > STUDY/verdict.json
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { splitVerdict } from './smart-split-verdict';
import type { attributeCalibrate } from './smart-calibrate-attribution';

/** Only the combined Calibrate treatment can populate the inherited candidate slot.
 * Require its own receipts and both of its own paired score files.
 */
export function calibrateVerdict(root: string, read: (path: string, encoding: 'utf8') => string = readFileSync) {
  const audit: ReturnType<typeof attributeCalibrate> = JSON.parse(read(join(root, 'attribution.json'), 'utf8'));
  const mapped = audit.map(({ scenario, daily, scheduled, accepted, summary }) => {
    const { calibrate, screen, recheck } = summary;
    assert(calibrate && screen && recheck, 'Expected Calibrate, Screen and Recheck attribution');
    return { scenario, daily, scheduled, accepted, summary: { splitBoth: calibrate, screen, recheck } };
  });
  const verdict = splitVerdict(root, (path) => {
    if (path === join(root, 'attribution.json')) return JSON.stringify(mapped);
    if (path === join(root, 'splitBoth/scorecard.json')) return read(join(root, 'calibrate/scorecard.json'), 'utf8');
    assert.equal(path, join(root, 'splitBoth/comparison.json'), 'Unexpected verdict input');
    return read(join(root, 'calibrate/comparison.json'), 'utf8');
  });
  return { ...verdict, candidate: 'calibrate' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored folder');
  process.stdout.write(JSON.stringify(calibrateVerdict(process.argv[2]), null, 2) + '\n');
}
