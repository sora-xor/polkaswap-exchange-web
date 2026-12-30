// @vitest-environment node
import { createHash } from 'node:crypto';
import {
  lstatSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createUnwindSnapshot } from '../../../../scripts/bots/smart-unwind-snapshot';
import {
  SOURCE_ARCHIVES,
  createViabilitySnapshot,
  pinnedSources,
  restorePinnedSources,
} from '../../../../scripts/bots/smart-viability-snapshot';

const SOURCE = 'src/features/bot-trading';
const sha = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');
/** The pinned sources of a tree that do not have their pinned content. */
const differing = (root: string) =>
  [...pinnedSources()]
    .filter(
      ([name, hash]) =>
        !lstatSync(join(root, SOURCE, name), { throwIfNoEntry: false }) || sha(join(root, SOURCE, name)) !== hash
    )
    .map(([name]) => name)
    .sort();

describe('the research engine rebuilt from a changed checkout', () => {
  const made: string[] = [];
  const keep = (path: string) => (made.push(path), path);
  const scratch = () => keep(realpathSync(mkdtempSync(join(tmpdir(), 'smart-viability-snapshot-'))));
  afterEach(() => {
    for (const path of made.splice(0)) rmSync(path, { recursive: true, force: true });
  });

  it('reads the pins of all bot sources of the Screen study', () => {
    const pins = pinnedSources();
    expect(pins.size).toBe(156);
    for (const name of ['controller.ts', 'engine.ts', 'quant-practice.ts'])
      expect(pins.get(name)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('makes a tree in which every bot source has its pinned content, and leaves the checkout alone', () => {
    const pins = pinnedSources();
    const before = new Map([...pins.keys()].map((name) => [name, sha(join(SOURCE, name))]));
    const root = keep(createViabilitySnapshot());
    for (const [name, hash] of pins) expect([name, sha(join(root, SOURCE, name))]).toEqual([name, hash]);
    // The tree's own sources are the pinned ones and no other.
    for (const name of readdirSync(join(root, SOURCE))) if (name.endsWith('.ts')) expect(pins.has(name)).toBe(true);
    for (const [name, hash] of before) expect([name, sha(join(SOURCE, name))]).toEqual([name, hash]);
  });

  it('restores exactly the sources that changed, and nothing the second time', () => {
    const root = keep(createUnwindSnapshot());
    const changed = differing(root);
    // Order recovery and the pair policy changed the order code after the studies.
    expect(changed).toEqual(expect.arrayContaining(['controller.ts', 'engine.ts', 'quant-loop.ts']));
    expect(restorePinnedSources(root)).toEqual(changed);
    expect(differing(root)).toEqual([]);
    expect(restorePinnedSources(root)).toEqual([]);
  });

  it('takes a copy from the first folder that has one', () => {
    const root = keep(createUnwindSnapshot());
    const [first, second] = SOURCE_ARCHIVES;
    // The calibration study's folder holds only its six; every other copy comes from this program's folder.
    expect(() => restorePinnedSources(root, [first])).toThrow(/Changed study source .*: no archived copy/);
    expect(restorePinnedSources(root, [second, first]).length).toBeGreaterThan(0);
    expect(differing(root)).toEqual([]);
  });

  it('refuses an archived copy that is not the pinned one', () => {
    const root = keep(createUnwindSnapshot());
    const [name] = differing(root);
    const file = join(root, SOURCE, name);
    const stale = sha(file);
    const folder = scratch();
    writeFileSync(join(folder, name + '.txt'), '// not the pinned source\n');
    expect(() => restorePinnedSources(root, [folder, ...SOURCE_ARCHIVES])).toThrow(/Changed archived source/);
    expect(sha(file)).toBe(stale);
  });

  it('names a changed source that nobody archived', () => {
    const root = keep(createUnwindSnapshot());
    const [name] = differing(root);
    expect(() => restorePinnedSources(root, [])).toThrow(
      new RegExp('Changed study source ' + join(SOURCE, name).replace(/[.]/g, '\\.') + ': no archived copy')
    );
    expect(() => createViabilitySnapshot([])).toThrow(/no archived copy/);
  });

  it('restores a pinned source that the app no longer has', () => {
    const root = keep(createUnwindSnapshot());
    unlinkSync(join(root, SOURCE, 'controller.ts'));
    expect(restorePinnedSources(root)).toContain('controller.ts');
    expect(sha(join(root, SOURCE, 'controller.ts'))).toBe(pinnedSources().get('controller.ts'));
  });

  it('never writes through a link', () => {
    const root = keep(createUnwindSnapshot());
    const outside = join(scratch(), 'controller.ts');
    writeFileSync(outside, '// stands for the checkout\n');
    const file = join(root, SOURCE, 'controller.ts');
    unlinkSync(file);
    symlinkSync(outside, file);
    expect(() => restorePinnedSources(root)).toThrow(/Not a private copy/);
    expect(readFileSync(outside, 'utf8')).toBe('// stands for the checkout\n');
  });
});
