// @vitest-environment node
/** Verify the isolated source inventory against the archive instead of the changing application directory. */
import assert from 'node:assert/strict';
import { lstatSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { it } from 'vitest';
import { createSizingSnapshot } from '../../../../scripts/bots/smart-sizing-snapshot';

it('copies the precise previously checked engine sources and leaves the working file set intact', () => {
  const root = 'src/features/bot-trading';
  const existing = readdirSync(root);
  const folder = createSizingSnapshot();
  try {
    const manifest = JSON.parse(readFileSync('docs/reports/smart-unwind/screen/summary.json', 'utf8')).files;
    const files = readdirSync(join(folder, root))
      .filter((n) => n.endsWith('.ts'))
      .map((n) => join(root, n));
    assert.deepEqual(
      files.sort(),
      Object.keys(manifest)
        .filter((n) => dirname(n) === root)
        .sort()
    );
    assert(files.every((n) => lstatSync(join(folder, n)).isFile()));
    assert.deepEqual(
      readFileSync(join(folder, root, 'quant-practice.ts')),
      readFileSync('docs/reports/smart-unwind/quant-practice.ts.txt')
    );
    assert.deepEqual(readdirSync(root), existing);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
