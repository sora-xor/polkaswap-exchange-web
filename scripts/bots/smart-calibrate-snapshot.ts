/** Create a private replay tree with the original practice engine and history adapters.
 * Run from the repo root with node --import tsx scripts/bots/smart-calibrate-snapshot.ts.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createUnwindSnapshot } from './smart-unwind-snapshot';

/** Restore only named archived sources. Recheck all bot files against the original Screen pins. */
export function createCalibrationSnapshot() {
  const root = createUnwindSnapshot();
  try {
    const source = 'src/features/bot-trading',
      dir = join(root, source);
    const saved = readFileSync('docs/reports/smart-unwind/screen/summary.json');
    const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
    assert.equal(digest(saved), 'd27b6af006c69fc41d476e73e44fb059dace070b1e86834ce60a064e000d6ab3');
    const pins: Record<string, string> = JSON.parse(saved.toString()).files;
    assert(lstatSync(dir).isDirectory());
    for (const name of readdirSync(dir)) {
      if (!name.endsWith('.ts')) continue;
      const file = join(dir, name);
      assert(lstatSync(file).isFile());
      if (!Object.hasOwn(pins, join(source, name))) unlinkSync(file);
    }
    for (const name of [
      'eligible-assets.ts',
      'playground-history.ts',
      'quant-history.ts',
      'quant-loop.ts',
      'research-fees.ts',
      'useQuantLoop.ts',
    ]) {
      const bytes = readFileSync(join('docs/reports/smart-calibrate', name + '.txt'));
      assert.equal(digest(bytes), pins[join(source, name)]);
      assert(lstatSync(join(dir, name)).isFile());
      writeFileSync(join(dir, name), bytes);
    }
    for (const [name, hash] of Object.entries(pins)) {
      if (name.startsWith(source + '/'))
        assert.equal(digest(readFileSync(join(root, name))), hash, 'Changed study source ' + name);
    }
    return root;
  } catch (e) {
    rmSync(root, { recursive: true, force: true });
    throw e;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.stdout.write(createCalibrationSnapshot() + '\n');
