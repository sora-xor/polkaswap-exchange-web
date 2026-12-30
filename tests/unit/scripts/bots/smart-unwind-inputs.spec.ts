// @vitest-environment node
/** A narrower child snapshot must retain every study input and leave the working tree alone. */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { beforeAll, expect, it } from 'vitest';
import { enterViabilityCheckout } from './fixtures/smart-viability-checkout';
import {
  causalityScriptFilter,
  createCausalityRoot,
  createStudyRoot,
  createUnwindLedgerRoot,
} from './fixtures/smart-unwind-inputs';

// Exercise the real script and driver inventory without copying hundreds of unrelated specs five times.
beforeAll(() => enterViabilityCheckout('inputs'));

it.each([
  ['backlog-replay', 'backlog'],
  ['first-group-study', 'first-group'],
])('keeps the exact %s driver and dependencies for the nested calibration tree', (study, family) => {
  const root = createStudyRoot(study);
  const tests = 'tests/unit/scripts/bots';
  try {
    expect(readdirSync(join(root, tests)).sort()).toEqual(['fixtures', `smart-${study}.spec.ts`]);
    for (const file of [
      join(tests, `smart-${study}.spec.ts`),
      join(tests, 'fixtures', `smart-${family}-replay.ts`),
      'scripts/bots/smart-calibrate-snapshot.ts',
      'scripts/bots/smart-second-entry-study.ts',
    ]) {
      expect(readFileSync(join(root, file)).equals(readFileSync(file)), file).toBe(true);
    }
    const unrelated = join(tests, 'fixtures/smart-feecover-causality.ts');
    expect(existsSync(join(root, unrelated))).toBe(false);
    expect(existsSync(unrelated)).toBe(true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('keeps secondary causality drivers and the full replay engine in the disposable tree', () => {
  expect(() => createCausalityRoot('../arrival-causality')).toThrow('Expected a causality study');
  const root = createCausalityRoot('arrival-causality');
  const tests = 'tests/unit/scripts/bots';
  try {
    for (const driver of ['smart-arrival-causality.ts', 'smart-arrival-size.ts']) {
      const path = join(tests, 'fixtures', driver);
      expect(readFileSync(join(root, path))).toEqual(readFileSync(path));
    }
    expect(readdirSync(join(root, tests)).sort()).toEqual(['fixtures', 'smart-arrival-causality.spec.ts']);
    expect(existsSync(join(root, tests, 'fixtures/smart-feecover-causality.ts'))).toBe(false);
    expect(existsSync(join(tests, 'fixtures/smart-feecover-causality.ts'))).toBe(true);
    const scripts = readdirSync('scripts/bots').filter(
      (name) => /^(super-)?smart-.*\.(ts|patch)$/.test(name) && !name.includes('holdout')
    );
    expect(readdirSync(join(root, 'scripts/bots')).sort()).toEqual(scripts.sort());
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// Check the same filter as the private tree without creating another 14 full snapshots.
it.each([
  ['sizing', 'sized', 'depthCap', 'reliable'],
  ['qualified', 'qualified', 'qualifiedDepth', 'qualifiedReliability'],
  ['survival', 'survival', 'survivalRate', 'survivalCost'],
  ['passage', 'passage', 'passageTime', 'passageCost'],
  ['window', 'window', 'windowEntry', 'windowExit'],
  ['joint', 'joint', 'jointCash', 'jointRisk'],
  ['rebound', 'rebound', 'reboundEntry', 'reboundRetry'],
  ['horizon', 'horizon', 'horizonEntry', 'horizonExit'],
  ['surge', 'surge', 'surgeEntry', 'surgeRisk'],
  ['refresh', 'refresh', 'refreshEntry', 'refreshRisk'],
  ['shock', 'shock', 'shockEntry', 'shockRisk'],
  ['defer', 'defer', 'deferEntry', 'deferRisk'],
  ['next', 'next', 'nextEntry', 'nextRisk'],
  ['split', 'splitBoth', 'splitEntry', 'splitRisk'],
])('retains the pinned scripts for every %s sizing replay', (name, ...modes) => {
  const keep = causalityScriptFilter('.', name);
  const folder = `docs/reports/smart-${name}`;
  const evidence = readFileSync(join(folder, 'evidence.sha256'), 'utf8').split('\n');
  const [inputs, ...others] = modes.map((mode) => {
    const path = `${folder}/${mode}/summary.json`;
    const bytes = readFileSync(path);
    expect(evidence).toContain(createHash('sha256').update(bytes).digest('hex') + '  ' + path);
    return JSON.parse(bytes.toString('utf8')).files;
  });
  for (const other of others) expect(other).toEqual(inputs);
  const scripts = Object.keys(inputs).filter((path) => path.startsWith('scripts/bots/'));
  expect(scripts.length).toBeGreaterThan(0);
  expect(scripts.filter((path) => !keep?.(basename(path)))).toEqual([]);
  expect(keep?.('smart-sizing-snapshot.ts')).toBe(true);
  expect(keep?.('smart-lifetime-causality.ts')).toBe(false);
});

it('keeps every Fee Cover script and patch for all three modes without copying later studies', () => {
  const root = createStudyRoot('feecover-causality');
  try {
    const summary = JSON.parse(readFileSync('docs/reports/smart-feecover/feecover/summary.json', 'utf8'));
    for (const mode of ['feecoverScreen', 'feecoverValue']) {
      const other = JSON.parse(readFileSync(`docs/reports/smart-feecover/${mode}/summary.json`, 'utf8'));
      expect(other.files).toEqual(summary.files);
    }
    const scripts = Object.entries(summary.files).filter(([path]) => path.startsWith('scripts/bots/'));
    expect(scripts).toHaveLength(383);
    for (const [path, digest] of scripts) {
      expect(
        createHash('sha256')
          .update(readFileSync(join(root, path)))
          .digest('hex'),
        path
      ).toBe(digest);
    }
    for (const path of [
      'tests/unit/scripts/bots/fixtures/smart-feecover-causality.ts',
      'scripts/bots/smart-calibrate-snapshot.ts',
      'scripts/bots/smart-next-history.ts',
      'scripts/bots/smart-anchor-slippage.ts',
      'scripts/bots/smart-cadence-audit.ts',
      'scripts/bots/smart-timing-family.ts',
    ]) {
      expect(readFileSync(join(root, path)).equals(readFileSync(path)), path).toBe(true);
    }
    const unrelated = 'scripts/bots/smart-lifetime-causality.ts';
    expect(existsSync(join(root, unrelated))).toBe(false);
    expect(existsSync(unrelated)).toBe(true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('keeps all 460 Screen digests and the comparison drivers without copying unrelated tests', () => {
  const root = createUnwindLedgerRoot();
  try {
    const pins = JSON.parse(readFileSync('docs/reports/smart-unwind/screen/summary.json', 'utf8')).files;
    expect(Object.keys(pins)).toHaveLength(460);
    for (const [path, digest] of Object.entries(pins)) {
      expect(
        createHash('sha256')
          .update(readFileSync(join(root, path)))
          .digest('hex'),
        path
      ).toBe(digest);
    }
    for (const driver of ['hashes', 'family']) {
      const path = `tests/unit/scripts/bots/fixtures/smart-unwind-${driver}.ts`;
      expect(readFileSync(join(root, path))).toEqual(readFileSync(path));
    }
    const other = 'tests/unit/scripts/bots/smart-prospect-report.spec.ts';
    expect(existsSync(join(root, other))).toBe(false);
    expect(existsSync(other)).toBe(true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
