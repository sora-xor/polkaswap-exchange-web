// @vitest-environment node
/** Check the frozen API and the real private ledger with wallet competition. */
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { expect, it } from 'vitest';
import { createCalibrationSnapshot } from '../../../../scripts/bots/smart-calibrate-snapshot';
import { allowBid, dualManifest, runDual } from '../../../../scripts/bots/smart-dual-margin-study';

it('preserves incumbent decisions in expansion and screens every intended buy in the strict arm', () => {
  for (const source of ['incumbent', 'ordinary', 'extra'] as const) {
    for (const enter of [true, false]) {
      expect(allowBid('screen', source, enter)).toBe(enter);
      expect(allowBid('expand', source, enter)).toBe(source !== 'extra' || enter);
      expect(allowBid('shadow', source, enter)).toBe(source !== 'extra');
    }
  }
});
it('seals both entry rules, the prior outcomes and the pricing model before replay', () => {
  const seal = dualManifest();
  expect(seal).toBe(readFileSync('docs/reports/smart-dual-margin/protocol.sha256', 'utf8'));
  for (const name of [
    'dual-margin-model.ts',
    'dual-margin-study.ts',
    'expiry-model.ts',
    'wallet-earnings/replay.ndjson.gz',
    'second-entry/replay.ndjson.gz',
  ])
    expect(seal).toContain(name);
  expect(() => runDual('unused', 1, 1)).toThrow();
  expect(() => runDual('unused', 0, -1)).toThrow();
});
it('reproduces both policies with real historical quotes and independent receipts', () => {
  const cwd = createCalibrationSnapshot();
  try {
    execFileSync(
      process.execPath,
      ['--import', 'tsx', 'tests/unit/scripts/bots/fixtures/smart-dual-margin-replay.ts'],
      { cwd }
    );
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 600000);
