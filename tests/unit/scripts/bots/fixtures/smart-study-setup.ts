/** Keep historical source reads and guarded research processes local to their own Vitest fork. */
import { constants, copyFileSync, rmSync, unlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join, resolve } from 'node:path';
import { afterAll, expect } from 'vitest';

const file = expect.getState().testPath!;
if (file.includes('/tests/unit/scripts/bots/smart-')) {
  const study = basename(file, '.spec.ts').slice('smart-'.length);
  if (/^(architecture|breakeven|control|fillprice|hazard|lifetime|prospect|viability)-/.test(study)) {
    // Install the real guard before importing the study. It propagates to child processes.
    createRequire(import.meta.url)(resolve('scripts/bots/smart-viability-guard.mjs'));
    if (study === 'viability-snapshot') {
      const { enterViabilityCheckout } = await import('./smart-viability-checkout');
      afterAll(enterViabilityCheckout());
    }
  } else if (
    /-(causality|ledger|switch|validation|replay|study|snapshot)$/.test(study) ||
    [
      'execution',
      'first-group-report',
      'horizon-legs',
      'passage-forecast',
      'patience-openings',
      'qualified-depth',
      'qualified-headroom',
      'resilience-opportunities',
      'survival-forks',
      'trapped-attribution',
      'unwind-settlement',
      'validation',
      'validation-stability',
    ].includes(study)
  ) {
    const { createStudyRoot, createUnwindLedgerRoot, usesDriverRoot } = await import('./smart-unwind-inputs');
    const { isChronologicalValidator } = await import('../../../../../scripts/testing/suite-order.mjs');
    const validation = isChronologicalValidator(`smart-${study}`);
    const screenOnly = ['unwind-ledger', 'unwind-snapshot', 'calibrate-snapshot', 'sizing-snapshot'].includes(study);
    const driver = usesDriverRoot(study);
    // Family validators run their own drivers. The two v22 manifest checks still need the entire tree.
    const siblings = !driver && !screenOnly && !study.startsWith('validation') && !study.endsWith('-snapshot');
    if (validation || driver || siblings) {
      const { enterViabilityCheckout } = await import('./smart-viability-checkout');
      // Nested copies link through this directory. Register its cleanup first so it runs last.
      afterAll(enterViabilityCheckout(validation ? 'validation' : { study, siblings }));
    }
    const checkout = process.cwd();
    // These tests build another private tree. Keep all Screen inputs in the parent, so the
    // real snapshot builders don't copy unrelated research scripts and tests on every call.
    const root = screenOnly ? createUnwindLedgerRoot() : createStudyRoot(study);
    afterAll(() => {
      process.chdir(checkout);
      rmSync(root, { recursive: true, force: true });
    });
    if (study === 'validation') {
      // The v22 manifest checks these two files as data. Keep the installed dependencies untouched.
      for (const name of ['package.json', 'yarn.lock']) {
        const target = join(root, name);
        unlinkSync(target);
        copyFileSync(`docs/reports/smart-validation-v22/${name}.txt`, target, constants.COPYFILE_EXCL);
      }
    }
    process.chdir(root);
  }
}
