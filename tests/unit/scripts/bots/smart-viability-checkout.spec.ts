// @vitest-environment node
/** Check the guarded snapshot fixture against the live checkout and the real snapshot builder. */
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { SOURCE_ARCHIVES, createViabilitySnapshot } from '../../../../scripts/bots/smart-viability-snapshot';
import { createStudyRoot, usesDriverRoot } from './fixtures/smart-unwind-inputs';
import { enterViabilityCheckout } from './fixtures/smart-viability-checkout';

it('keeps the full driver and script directories for the input filters, including their negative controls', () => {
  const checkout = process.cwd();
  const leave = enterViabilityCheckout('inputs');
  const fixture = process.cwd();
  try {
    const tests = 'tests/unit/scripts/bots';
    for (const path of ['scripts/bots', join(tests, 'fixtures'), join(tests, 'smart-prospect-report.spec.ts')]) {
      expect(realpathSync(path)).toBe(realpathSync(join(checkout, path)));
    }
    expect(existsSync(join(tests, 'smart-viability-snapshot.spec.ts'))).toBe(false);
    expect(existsSync(join(checkout, tests, 'smart-viability-snapshot.spec.ts'))).toBe(true);
  } finally {
    leave();
  }
  expect(process.cwd()).toBe(checkout);
  expect(existsSync(fixture)).toBe(false);
});

it('uses the complete checkout sources and archives but copies only the snapshot drivers', () => {
  const checkout = process.cwd();
  const leave = enterViabilityCheckout();
  const fixture = process.cwd();
  try {
    expect(fixture).not.toBe(checkout);
    for (const path of ['src', 'docs/reports/smart-unwind/screen/summary.json', ...SOURCE_ARCHIVES]) {
      expect(realpathSync(path)).toBe(realpathSync(join(checkout, path)));
    }
    const root = createViabilitySnapshot();
    try {
      expect(lstatSync(join(root, 'src/features/bot-trading/controller.ts')).isFile()).toBe(true);
      expect(readdirSync(join(root, 'scripts/bots')).sort()).toEqual([
        'smart-unwind-snapshot.ts',
        'smart-viability-snapshot.ts',
      ]);
      const tests = join(root, 'tests/unit/scripts/bots');
      expect(readdirSync(tests).sort()).toEqual(['fixtures', 'smart-viability-snapshot.spec.ts']);
      expect(readdirSync(join(tests, 'fixtures'))).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  } finally {
    leave();
  }
  expect(process.cwd()).toBe(checkout);
  expect(existsSync(fixture)).toBe(false);
});

it('copies every patched validation driver and its patch inputs into the real pinned snapshot', () => {
  const checkout = process.cwd();
  const leave = enterViabilityCheckout('validation');
  const view = process.cwd();
  try {
    const root = createViabilitySnapshot();
    try {
      const scripts = 'scripts/bots';
      const tests = 'tests/unit/scripts/bots';
      const patches = readdirSync(join(checkout, scripts)).filter(
        (name) => name.startsWith('smart-') && name.endsWith('.patch') && !name.includes('holdout')
      );
      expect(patches).toContain('smart-timing-family.patch');
      for (const file of [
        ...patches,
        'smart-recovery-validation.ts',
        'smart-bid-validation.ts',
        'smart-anchor-validation.ts',
      ]) {
        const path = join(scripts, file);
        expect(lstatSync(join(root, path)).isFile(), file).toBe(true);
        expect(readFileSync(join(root, path)).equals(readFileSync(join(checkout, path))), file).toBe(true);
      }
      const specs = readdirSync(join(root, tests)).filter((n) => n.endsWith('.spec.ts'));
      expect(specs).toHaveLength(14);
      expect(specs).toContain('smart-timing-validation.spec.ts');
      expect(specs).toContain('smart-patience-validation.spec.ts');
      expect(existsSync(join(root, scripts, 'smart-unwind-ledger.ts'))).toBe(false);
      expect(existsSync(join(checkout, scripts, 'smart-unwind-ledger.ts'))).toBe(true);
      expect(lstatSync(join(root, 'src/features/bot-trading/amounts.ts')).isFile()).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  } finally {
    leave();
  }
  expect(process.cwd()).toBe(checkout);
  expect(existsSync(view)).toBe(false);
});

it('copies ordinary studies with their sibling specs and cross-family scripts, patches and drivers', () => {
  const checkout = process.cwd();
  const tests = 'tests/unit/scripts/bots';
  const siblings = readdirSync(tests).filter((name) => /^smart-arrival-.*\.spec\.ts$/.test(name));
  expect(siblings).toContain('smart-arrival-ledger.spec.ts');
  expect(siblings).toContain('smart-arrival-validation.spec.ts');
  const leave = enterViabilityCheckout({ study: 'arrival-ledger', siblings: true });
  const stage = process.cwd();
  try {
    const root = createStudyRoot('arrival-ledger');
    try {
      expect(readdirSync(join(root, tests)).sort()).toEqual(['fixtures', ...siblings].sort());
      for (const path of [
        ...siblings.map((name) => join(tests, name)),
        join(tests, 'fixtures/smart-arrival-family.ts'),
        join(tests, 'fixtures/smart-regime-causality.ts'),
        'scripts/bots/smart-arrival-ledger.ts',
        'scripts/bots/smart-timing-family.patch',
      ]) {
        expect(lstatSync(join(root, path)).isFile(), path).toBe(true);
        expect(readFileSync(join(root, path)).equals(readFileSync(join(checkout, path))), path).toBe(true);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  } finally {
    leave();
  }
  expect(process.cwd()).toBe(checkout);
  expect(existsSync(stage)).toBe(false);
});

it('stages one nested study while keeping the full script and driver inventory for the real copy', () => {
  const checkout = process.cwd();
  const tests = 'tests/unit/scripts/bots';
  expect(usesDriverRoot('first-group-study')).toBe(true);
  expect(usesDriverRoot('arrival-causality')).toBe(true);
  expect(usesDriverRoot('unwind-snapshot')).toBe(false);
  expect(usesDriverRoot('viability-verify-causality')).toBe(false);
  expect(() => enterViabilityCheckout({ study: '../arrival-causality' })).toThrow('Invalid study name');
  expect(process.cwd()).toBe(checkout);
  const leave = enterViabilityCheckout({ study: 'arrival-causality' });
  const stage = process.cwd();
  try {
    expect(readdirSync(tests).sort()).toEqual(['fixtures', 'smart-arrival-causality.spec.ts']);
    for (const dir of ['scripts/bots', join(tests, 'fixtures')]) {
      expect(realpathSync(dir)).toBe(realpathSync(join(checkout, dir)));
    }
    const root = createStudyRoot('arrival-causality');
    try {
      for (const file of [
        'smart-arrival-causality.spec.ts',
        'fixtures/smart-arrival-causality.ts',
        'fixtures/smart-arrival-size.ts',
      ]) {
        const path = join(tests, file);
        expect(lstatSync(join(root, path)).isFile()).toBe(true);
        expect(readFileSync(join(root, path)).equals(readFileSync(join(checkout, path)))).toBe(true);
      }
      expect(realpathSync(join(root, 'docs'))).toBe(realpathSync(join(checkout, 'docs')));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  } finally {
    leave();
  }
  expect(process.cwd()).toBe(checkout);
  expect(existsSync(stage)).toBe(false);
});
