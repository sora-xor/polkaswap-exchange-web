/** Rebuild the research engine's private replay tree after the app's sources have moved on.
 *
 * The Screen study pinned every bot source it ran on (`docs/reports/smart-unwind/screen/summary.json`). The
 * calibration snapshot restores the six that had changed by then and stops at the first other difference. More
 * have changed since, through order recovery and the pair policy, so that snapshot can no longer be built. This
 * one repeats its steps and restores every changed source from an archived copy: the calibration study's folder
 * first, then `docs/reports/smart-viability/sources`. A copy is used only if its digest is the pinned one, and all
 * pins are checked at the end. The tree is the one the earlier studies ran on, or none is made.
 *
 * It cannot wrap `createCalibrationSnapshot`, which checks the pins before a wrapper could restore anything.
 * When another pinned source changes, save its pinned content as `<name>.txt` in the second folder; the last
 * commit that still holds it is the place to take it from.
 *
 * Run from the repo root with node --import tsx scripts/bots/smart-viability-snapshot.ts.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createUnwindSnapshot } from './smart-unwind-snapshot';

const SOURCE = 'src/features/bot-trading';
const PINS = 'docs/reports/smart-unwind/screen/summary.json';
const PINS_SHA256 = 'd27b6af006c69fc41d476e73e44fb059dace070b1e86834ce60a064e000d6ab3';

/** Folders of archived sources, each saved as `<file name>.txt`, in the order in which they are tried. */
export const SOURCE_ARCHIVES: readonly string[] = [
  'docs/reports/smart-calibrate',
  'docs/reports/smart-viability/sources',
];

const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

/** The Screen study's pinned SHA-256 of every bot source, by its path below `src/features/bot-trading`. */
export function pinnedSources(): Map<string, string> {
  const saved = readFileSync(PINS);
  assert.equal(digest(saved), PINS_SHA256, 'Changed pins ' + PINS);
  const files: Record<string, string> = JSON.parse(saved.toString()).files;
  const prefix = SOURCE + '/';
  return new Map(
    Object.entries(files)
      .filter(([name]) => name.startsWith(prefix))
      .map(([name, hash]) => [name.slice(prefix.length), hash])
  );
}

/**
 * Bring the bot sources of a private replay tree back to their pinned content.
 *
 * Removes the tree's own sources that the study did not know, restores every pinned source that differs from the
 * first archive folder that has a copy of it, and then checks every pin. Only a regular `.ts` file directly in the
 * tree's bot folder is ever written: the tree links everything else to the checkout, and a write through a link
 * would change the app.
 *
 * @param root the tree, as `createUnwindSnapshot` makes it
 * @param archives folders with `<file name>.txt` copies, tried in this order
 * @returns the names that were restored, sorted
 * @throws when a changed source has no archived copy, an archived copy is not the pinned one, or a pin still fails
 */
export function restorePinnedSources(root: string, archives: readonly string[] = SOURCE_ARCHIVES): string[] {
  const dir = join(root, SOURCE);
  assert(lstatSync(dir).isDirectory(), 'No private copy of ' + SOURCE);
  const pins = pinnedSources();
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.ts')) continue;
    const file = join(dir, name);
    assert(lstatSync(file).isFile(), 'Not a private copy: ' + join(SOURCE, name));
    if (!pins.has(name)) unlinkSync(file);
  }
  const restored: string[] = [];
  for (const [name, hash] of pins) {
    const file = join(dir, name);
    const present = lstatSync(file, { throwIfNoEntry: false });
    if (present && digest(readFileSync(file)) === hash) continue;
    const changed = 'Changed study source ' + join(SOURCE, name);
    assert(/^[\w.-]+\.ts$/.test(name) && (!present || present.isFile()), changed);
    const copy = archives.map((folder) => join(folder, name + '.txt')).find((path) => existsSync(path));
    assert(copy, changed + ': no archived copy');
    const bytes = readFileSync(copy);
    assert.equal(digest(bytes), hash, 'Changed archived source ' + copy);
    writeFileSync(file, bytes);
    restored.push(name);
  }
  for (const [name, hash] of pins)
    assert.equal(digest(readFileSync(join(dir, name))), hash, 'Changed study source ' + join(SOURCE, name));
  return restored.sort();
}

/**
 * Create a private replay tree with the pinned practice engine, history adapters and order code.
 *
 * @param archives folders with archived sources; see `restorePinnedSources`
 * @returns the tree's path. The caller removes it.
 */
export function createViabilitySnapshot(archives: readonly string[] = SOURCE_ARCHIVES): string {
  const root = createUnwindSnapshot();
  try {
    restorePinnedSources(root, archives);
    return root;
  } catch (e) {
    rmSync(root, { recursive: true, force: true });
    throw e;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.stdout.write(createViabilitySnapshot() + '\n');
