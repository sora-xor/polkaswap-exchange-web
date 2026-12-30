/** Recreate the same signed-inventory replay root even after unrelated app files have been added. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync, rmSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createUnwindSnapshot } from './smart-unwind-snapshot';

/** Limit the private app copy to the original TypeScript file set. Changed or missing
 * pinned files remain errors. Never prune the shared checkout or any linked folder.
 */
export function createSizingSnapshot() {
  const dir = createUnwindSnapshot();
  try {
    const source = 'src/features/bot-trading';
    const folder = join(dir, source);
    assert(lstatSync(folder).isDirectory());
    const summary = readFileSync('docs/reports/smart-unwind/screen/summary.json');
    assert.equal(
      createHash('sha256').update(summary).digest('hex'),
      'd27b6af006c69fc41d476e73e44fb059dace070b1e86834ce60a064e000d6ab3'
    );
    const inputs: Record<string, string> = JSON.parse(summary.toString('utf8')).files;
    for (const name of readdirSync(folder)) {
      if (!name.endsWith('.ts')) continue;
      const file = join(folder, name);
      assert(lstatSync(file).isFile());
      if (!Object.hasOwn(inputs, join(source, name))) unlinkSync(file);
    }
    for (const [file, expected] of Object.entries(inputs)) {
      if (!file.startsWith(source + '/')) continue;
      assert.equal(
        createHash('sha256')
          .update(readFileSync(join(dir, file)))
          .digest('hex'),
        expected,
        'Changed study source ' + file
      );
    }
    return dir;
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.stdout.write(createSizingSnapshot() + '\n');
