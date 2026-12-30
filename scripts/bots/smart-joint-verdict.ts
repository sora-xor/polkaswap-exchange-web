/**
 * Keep the Window promotion gate and both Screen diagnostics intact.
 * node --import tsx scripts/bots/smart-joint-verdict.ts STUDY > STUDY/verdict.json
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { attributeJoint } from './smart-joint-attribution';
import { windowVerdict } from './smart-window-verdict';

/** Only Joint can occupy the candidate slot. The Window reference and the two comparisons
 * cannot substitute for missing Joint receipts, or change any of the inherited requirements.
 */
export function jointVerdict(root: string, read: (file: string, encoding: 'utf8') => string = readFileSync) {
  const audit: ReturnType<typeof attributeJoint> = JSON.parse(read(join(root, 'attribution.json'), 'utf8'));
  const mapped = audit.map(({ scenario, daily, scheduled, accepted, summary }) => {
    const { joint, screen, recheck } = summary;
    assert(joint && screen && recheck, 'Expected Joint, Screen and Recheck attribution');
    return { scenario, daily, scheduled, accepted, summary: { window: joint, screen, recheck } };
  });
  const verdict = windowVerdict(root, (path) => {
    if (path === join(root, 'attribution.json')) return JSON.stringify(mapped);
    if (path === join(root, 'window/scorecard.json')) return read(join(root, 'joint/scorecard.json'), 'utf8');
    assert.equal(path, join(root, 'window/comparison.json'), 'Unexpected verdict input');
    return read(join(root, 'joint/comparison.json'), 'utf8');
  });
  return { ...verdict, candidate: 'joint' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored study directory');
  process.stdout.write(JSON.stringify(jointVerdict(process.argv[2]), null, 2) + '\n');
}
