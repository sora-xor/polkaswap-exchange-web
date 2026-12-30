/** Keep unrelated tests out of the private trees copied again by the historical replay drivers. */
import assert from 'node:assert/strict';
import { hash } from 'node:crypto';
import { readFileSync, readdirSync, realpathSync, rmSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { createViabilitySnapshot } from '../../../../../scripts/bots/smart-viability-snapshot';

const TESTS = 'tests/unit/scripts/bots';
// Each study's three modes have the same input map. Pin the summary named in its evidence.sha256.
const causalitySummaries = new Map([
  ['balance', 'bd4a5441ba1b4636ecbeb28ff622dbe1838b6df6e96722f6fc381d49e847e86b'],
  ['defer', '7be4fdf911265fefcbb864c269072e1426854528c39d1906c47e1cd621a77ac9'],
  ['feecover', '7c612ba1ca3771ab92cde143255a5bf1abb58636f978acf43d6cda9486eb783a'],
  ['horizon', '233e9137e75a0019d84dfd0efd3615c938ad30607e29c13106ade1c9fc448bbf'],
  ['joint', 'f5234f63f140918e8ee329b41e84b9f88a83755a5401f6451552965c49d69e85'],
  ['lastchance', '2b374c4e48448948db33ba893fa319da3298a33dabc18ca9dbaab30f51e20cd5'],
  ['next', '3b329d9a476fa85a3877980aee537878cafe74063e16a6cca6c06e4cfd962e91'],
  ['passage', '872e780fc0b4a3dac63e72696afee727ae214fa94e2be17b4f08922af5633121'],
  ['qualified', 'a0dd7cf71b3bd0350cf8f0b6ba54e5ab58a62337db030c992ada7a4233f63eba'],
  ['rebound', '27bbc5d9d256f84a3177e5b5d9b13aceeda192ab47b72438c418694b5505b6a1'],
  ['refresh', 'ff4a951e985784b3c79562c1cfd046f6e79ecb75a99ffef2eb1793067d417013'],
  ['remainder', '8c215bb24c45e5119f50d96418ffccfdb398b9756ca6ce8387f8d7c29ec5dc44'],
  ['replacement', '6de2f3c0ea1ee5a2da57fce71093ab17fd5075eac212b89549047ffa9de0f904'],
  ['resubmit', '1dd907ca022ff746cb4634d3396178a55b6c47e98450163b3524866ed6bb1c55'],
  ['retarget', 'b5a30bd2fb4e70df1d4dc5ad6d02d16d0d7ecb4d3c695d1c32d6999d8eda4f51'],
  ['revisit', 'b644102369f81c0c1df41095bb99cd9d317c34a124fe19c347e7b82efed9c770'],
  ['shock', '48ab6532363412715873cc222da8852287e0d30b2afd2591b36596e18bfcf54b'],
  ['sizing', '1813affb630271aa58d8e0c9e315efbe2849494cc8bc3cc45ad237c9dbbf2475'],
  ['split', '77e8fd094203f588aec46234b4d8153483b22eba3b2b08f7ea582002204a0c45'],
  ['surge', '72f051a7c12fc3630ef77d3d7a413440f465423b3d7cffc8a257068b0477f3a3'],
  ['survival', 'a92fe6d83e85aa9dfe4f97892d00e018a483de0bb3bf38544ce91e36d6bcce1c'],
  ['window', 'd90a22126f4a6e4057e7bcbbe22151b0dac49031fcf378a7e1e4f61366e7092a'],
]);
// These specs create a second calibration tree and launch only their own family's replay.
const nestedReplays = new Set([
  'backlog-replay',
  'displacement-study',
  'dual-margin-study',
  'first-group-study',
  'idle-timing-study',
  'second-entry-study',
  'slot-value-study',
  'wallet-earnings-study',
]);

/** Only prune regular files in a directory owned by the disposable snapshot. */
function retain(root: string, folder: string, keep: (name: string) => boolean) {
  const dir = join(root, folder);
  assert.equal(realpathSync(dir), dir, 'Expected a private snapshot directory');
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isFile() && !keep(entry.name)) unlinkSync(join(dir, entry.name));
  }
}

/** Keep complete script families for patched ledgers and their sibling imports. Unpinned studies keep all scripts. */
export function causalityScriptFilter(root: string, name: string) {
  const expected = causalitySummaries.get(name);
  if (!expected) return;
  const mode = name === 'sizing' ? 'sized' : name === 'split' ? 'splitBoth' : name;
  const summary = readFileSync(join(root, 'docs/reports', `smart-${name}`, mode, 'summary.json'));
  assert.equal(hash('sha256', summary), expected, `Changed ${name} summary`);
  const { files } = JSON.parse(summary.toString('utf8'));
  const families = new Set(
    Object.keys(files)
      .filter((path) => path.startsWith('scripts/bots/smart-'))
      .map((path) => path.split(/[-.]/, 2)[1])
  );
  return (file: string) => file.startsWith('super-smart-') || families.has(file.split(/[-.]/, 2)[1]);
}

/** Keep the spec and its drivers. Each child still creates a private tree and verifies every ledger input. */
function createDriverRoot(study: string, name: string): string {
  const root = createViabilitySnapshot();
  try {
    retain(root, TESTS, (file) => file === `smart-${study}.spec.ts`);
    // Some studies also launch a second fixture, such as the arrival size check.
    retain(root, TESTS + '/fixtures', (file) => file.startsWith(`smart-${name}-`));
    const keep = study === `${name}-causality` && causalityScriptFilter(root, name);
    if (keep) retain(root, 'scripts/bots', keep);
    return root;
  } catch (error) {
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
}

/** Each causality mode copies the same study's drivers. */
export function createCausalityRoot(study: string): string {
  const name = /^([a-z]+)-causality$/.exec(study)?.[1];
  assert(name, 'Expected a causality study');
  return createDriverRoot(study, name);
}

/** Only studies whose disposable root already excludes unrelated specs can stage one spec. */
export function usesDriverRoot(study: string): boolean {
  return /^[a-z]+-causality$/.test(study) || nestedReplays.has(study);
}

/** Limit test copies only for known nested replays. Other studies keep the complete tree. */
export function createStudyRoot(study: string): string {
  if (!usesDriverRoot(study)) return createViabilitySnapshot();
  return study.endsWith('-causality')
    ? createCausalityRoot(study)
    : createDriverRoot(study, study.replace(/-(study|replay)$/, ''));
}

/** Make a disposable Screen tree for the three hash checks and the family comparison. */
export function createUnwindLedgerRoot(): string {
  const root = createViabilitySnapshot();
  try {
    // The snapshot builder authenticated the Screen manifest and restored every pinned app source.
    const { files } = JSON.parse(readFileSync(join(root, 'docs/reports/smart-unwind/screen/summary.json'), 'utf8'));
    const inputs = new Set([
      ...Object.keys(files),
      // Additional modules imported by the independent comparison and hash drivers.
      'scripts/bots/smart-anchor-slippage.ts',
      'scripts/bots/smart-cadence-audit.ts',
      'scripts/bots/smart-timing-family.ts',
    ]);
    for (const folder of ['scripts/bots', TESTS, TESTS + '/fixtures']) {
      retain(root, folder, (file) => /^(super-smart-|smart-unwind-)/.test(file) || inputs.has(folder + '/' + file));
    }
    return root;
  } catch (error) {
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
}
