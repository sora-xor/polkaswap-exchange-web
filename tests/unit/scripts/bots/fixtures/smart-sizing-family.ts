/** Recompute the full comparison from recorded grants in a private directory. */
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compareReplays } from '../../../../../scripts/bots/smart-sizing-comparison';
import { SIZING_INPUTS, sizingManifest, sizingSources } from '../../../../../scripts/bots/smart-sizing-ledger';
import { MODES } from '../../../../../scripts/bots/smart-sizing-validation';

const root = 'docs/reports/smart-sizing';
assert.equal(sizingManifest(), readFileSync(join(root, 'protocol.sha256'), 'utf8'));
const source = sizingSources();
assert.equal(new Set(SIZING_INPUTS).size, 19);
assert.equal(Object.keys(source).length, 479);
for (const mode of MODES) {
  const summary = JSON.parse(readFileSync(join(root, mode, 'summary.json'), 'utf8'));
  assert(summary[mode]);
  assert.deepEqual(summary.files, source);
}
const temp = mkdtempSync(join(tmpdir(), 'sizing-tests-'));
try {
  for (const mode of MODES) {
    mkdirSync(join(temp, mode));
    for (const name of ['grants.csv', 'fills.json', 'summary.json'])
      copyFileSync(join(root, mode, name), join(temp, mode, name));
  }
  compareReplays(temp);
  const same = (name: string) =>
    assert.equal(readFileSync(join(temp, name), 'utf8'), readFileSync(join(root, name), 'utf8'), name);
  same('validation.json');
  for (const mode of MODES)
    for (const name of ['comparison.json', 'openings.json', 'scorecard.json']) same(join(mode, name));
} finally {
  rmSync(temp, { recursive: true, force: true });
}
