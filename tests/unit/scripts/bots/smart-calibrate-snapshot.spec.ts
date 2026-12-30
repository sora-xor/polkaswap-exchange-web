// @vitest-environment node
/** Verify the private study files and cleanup without replaying any market data. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { it, vi } from 'vitest';
import { createCalibrationSnapshot } from '../../../../scripts/bots/smart-calibrate-snapshot';
import * as unwind from '../../../../scripts/bots/smart-unwind-snapshot';

const source = 'src/features/bot-trading';
const adapters = [
  'eligible-assets.ts',
  'playground-history.ts',
  'quant-history.ts',
  'research-fees.ts',
  'useQuantLoop.ts',
];

/** Inject a real private tree so a failed restore can be inspected without modifying the checkout. */
function withCopy(test: (root: string) => void) {
  const root = unwind.createUnwindSnapshot();
  const factory = vi.spyOn(unwind, 'createUnwindSnapshot').mockReturnValueOnce(root);
  try {
    test(root);
  } finally {
    factory.mockRestore();
    rmSync(root, { recursive: true, force: true });
  }
}

it('restores all five archived adapters and verifies the full Screen source inventory', () => {
  withCopy((root) => {
    const folder = join(root, source);
    const fresh = join(folder, 'unreviewed-adapter.ts');
    writeFileSync(fresh, 'unexpected', { flag: 'wx' });
    for (const name of adapters) {
      const path = join(folder, name);
      assert(lstatSync(path).isFile());
      writeFileSync(path, 'changed in private copy');
    }
    assert.equal(createCalibrationSnapshot(), root);
    assert(!existsSync(fresh));
    const saved = readFileSync('docs/reports/smart-unwind/screen/summary.json');
    const pins: Record<string, string> = JSON.parse(saved.toString()).files;
    const paths = Object.keys(pins).filter((name) => name.startsWith(source + '/'));
    const actual = readdirSync(folder)
      .filter((n) => n.endsWith('.ts'))
      .map((name) => join(source, name));
    assert.deepEqual(actual.sort(), paths.filter((name) => dirname(name) === source).sort());
    for (const path of paths) {
      const bytes = readFileSync(join(root, path));
      assert.equal(createHash('sha256').update(bytes).digest('hex'), pins[path], path);
    }
    for (const name of adapters) {
      assert.deepEqual(
        readFileSync(join(folder, name)),
        readFileSync(join('docs/reports/smart-calibrate', name + '.txt'))
      );
    }
  });
});

it('rejects drift outside the restored adapters and removes the failed copy', () => {
  withCopy((root) => {
    const privateFile = join(root, source, 'quant-practice.ts');
    assert(lstatSync(privateFile).isFile());
    writeFileSync(privateFile, 'unexpected practice engine');
    assert.throws(createCalibrationSnapshot, /Changed study source .*quant-practice\.ts/);
    assert(!existsSync(root));
  });
});
