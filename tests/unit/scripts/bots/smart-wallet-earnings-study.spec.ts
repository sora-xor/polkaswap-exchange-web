// @vitest-environment node
/** Protect the predeclared timing, profitability and reservation boundaries. */
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { expect, it } from 'vitest';
import { createCalibrationSnapshot } from '../../../../scripts/bots/smart-calibrate-snapshot';
import { CAPITAL, HOUR, HOURS } from '../../../../scripts/bots/smart-validation-replay';
import { profitableClose, earningsManifest, runEarnings } from '../../../../scripts/bots/smart-wallet-earnings-study';

const start = 1_700_000_000_000;
const expiry = start + HOURS * HOUR;
const quote = { cash: CAPITAL - 100n, fee: 10n, out: 111n, hurdle: 120n, lot: 10n, at: expiry - 6 * HOUR };

it('keeps both sides of the execution window and the one-signature budget', () => {
  const at = (t: number) => profitableClose(start, { ...quote, at: t }, false);
  expect(at(quote.at - 1)).toBe(false);
  expect(at(quote.at)).toBe(true);
  expect(at(expiry - 2 * HOUR)).toBe(true);
  expect(at(expiry - 2 * HOUR + 1)).toBe(false);
  expect(profitableClose(start, quote, true)).toBe(false);
});

it('requires strictly positive whole-session cash after the next fee at base-unit precision', () => {
  expect(profitableClose(start, { ...quote, out: 110n }, false)).toBe(false);
  expect(profitableClose(start, { ...quote, out: 109n }, false)).toBe(false);
  expect(profitableClose(start, quote, false)).toBe(true);
  for (const bad of [{ lot: 0n }, { fee: -1n }, { cash: -1n }, { hurdle: 111n }, { at: NaN }])
    expect(() => profitableClose(start, { ...quote, ...bad }, false)).toThrow();
});

it('pins both prior ledgers and refuses malformed partitions before reading markets', () => {
  const manifest = earningsManifest();
  expect(manifest).toBe(readFileSync('docs/reports/smart-wallet-earnings/protocol.sha256', 'utf8'));
  expect(manifest).toContain('smart-slot-value/replay.ndjson.gz');
  expect(manifest).toContain('smart-second-entry/replay.ndjson.gz');
  expect(() => runEarnings('unused', 1, 1)).toThrow();
  expect(() => runEarnings('unused', 0, 0)).toThrow();
});

it('replays a complete shared schedule including the extra signature byte for byte', () => {
  const cwd = createCalibrationSnapshot();
  try {
    execFileSync(
      process.execPath,
      ['--import', 'tsx', 'tests/unit/scripts/bots/fixtures/smart-wallet-earnings-replay.ts'],
      { cwd }
    );
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 300000);
