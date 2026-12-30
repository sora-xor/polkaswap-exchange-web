// @vitest-environment node
/** Frozen controls and signed choices. Only the integration subprocess
 * invokes a market adapter, using the archived development snapshot. */
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { createCalibrationSnapshot } from '../../../../scripts/bots/smart-calibrate-snapshot';
import { checkChoices, checkSlot, priceProbe } from '../../../../scripts/bots/smart-displacement-audit';
import {
  reservedRegimes,
  runSlot,
  slotManifest,
  type slotTrial,
} from '../../../../scripts/bots/smart-displacement-slot';
import {
  displacementManifest,
  runDisplacement,
  type displacementTrial,
} from '../../../../scripts/bots/smart-displacement-study';
import { firstControls } from '../../../../scripts/bots/smart-first-group-study';
import type { Label } from '../../../../scripts/bots/smart-regime-odds-model';
import { entryCases, entryReferences } from '../../../../scripts/bots/smart-second-entry-study';
import { HOUR, HOURS } from '../../../../scripts/bots/smart-validation-replay';

const folder = 'docs/reports/smart-displacement/';

/** Read the same first calendar from either independent archive. */
function archived(name: string) {
  return JSON.parse(
    gunzipSync(readFileSync(folder + name + '.ndjson.gz'))
      .toString()
      .split('\n', 1)[0]
  ) as unknown;
}

it('seals the original and exploratory decisions separately', () => {
  const primary = displacementManifest(),
    slot = slotManifest();
  expect(primary).toBe(readFileSync(folder + 'protocol.sha256', 'utf8'));
  expect(slot).toBe(readFileSync(folder + 'slot.sha256', 'utf8'));
  expect(primary).toContain('scripts/bots/smart-displacement-model.ts');
  expect(primary).toContain('docs/reports/smart-idle-timing/replay.ndjson.gz');
  expect(primary).not.toContain('smart-displacement-slot.ts');
  expect(slot).toContain('scripts/bots/smart-displacement-slot.ts');
  expect(slot).toContain('docs/reports/smart-displacement/protocol.sha256');
});

it('reserves for any possible supported regime, using only labels that have fully matured at the grant start', () => {
  const startMs = Date.UTC(2026, 3, 1);
  const day = 24 * HOUR;
  const rows: Label[] = Array.from({ length: 14 }, (_, i) => ({
    startMs: startMs - HOURS * HOUR - (13 - i) * day,
    panel: 'older',
    phase: i,
    wallet: 0,
    regime: 'falling',
    signed: false,
    filled: false,
    positive: false,
  }));
  expect(reservedRegimes(rows, 'older', startMs)).toEqual(['falling']);
  expect(reservedRegimes(rows, 'older', startMs - 1)).toEqual([]);
  expect(reservedRegimes(rows, 'recent', startMs)).toEqual([]);
  const changed: Label[] = [...rows, { ...rows[0], startMs: startMs - day, regime: 'rising', signed: true }];
  expect(reservedRegimes(changed, 'older', startMs)).toEqual(['falling']);
  expect(
    reservedRegimes(
      rows.map((r) => ({ ...r, signed: true })),
      'older',
      startMs
    )
  ).toEqual([]);
});

it('refuses invalid partitions before reading market inputs', () => {
  for (const run of [runDisplacement, runSlot]) {
    for (const count of [0, 65, 1.5]) expect(() => run('unused', 0, count)).toThrow();
    for (const part of [-1, 0.5, 64]) expect(() => run('unused', part, 64)).toThrow();
  }
});

it('rebuilds a decision, ignores later reference balances and rejects altered proposals or forecasts', () => {
  const control = firstControls()[0];
  const { fee, model } = archived('replay') as ReturnType<typeof displacementTrial>;
  const accepted = checkChoices(control, fee, 'feeReason');
  const p = fee.probes.find((p) => p.added)!;
  expect(accepted(p)).toBe(true);
  const expected = priceProbe(control, p);
  const revised = structuredClone(control);
  for (const g of revised.replay.outcomes) {
    if (g.startMs + HOURS * HOUR <= p.startMs) continue;
    for (const w of g.rows) w.cashXor = '1000';
    g.traces = [];
  }
  expect(priceProbe(revised, p)).toEqual(expected);
  expect(() => priceProbe(control, { ...p, startMs: 0 })).toThrow();
  checkChoices(control, model, 'reason');
  p.added = false;
  expect(() => checkChoices(control, fee, 'feeReason')).toThrow();
  p.added = true;
  fee.choices[0].forecast.displaced = '-1';
  expect(() => checkChoices(control, fee, 'feeReason')).toThrow();
  model.choices.push(model.choices[0]);
  expect(() => checkChoices(control, model, 'reason')).toThrow();
}, 30000);

it('reconstructs reservation possibilities and rejects altered or missing entries', () => {
  const control = firstControls()[0];
  const { slot } = archived('slot') as ReturnType<typeof slotTrial>;
  const labels = entryReferences()[entryCases()[0].base].labels;
  checkSlot(control, slot, labels);
  expect(slot.reservations.length).toBeGreaterThan(0);
  slot.reservations[0].regimes.push('range');
  expect(() => checkSlot(control, slot, labels)).toThrow();
  slot.reservations.shift();
  expect(() => checkSlot(control, slot, labels)).toThrow();
}, 30000);

it('replays all three new policies in isolation and matches their saved calendars', () => {
  const cwd = createCalibrationSnapshot();
  try {
    execFileSync(
      process.execPath,
      ['--import', 'tsx', 'tests/unit/scripts/bots/fixtures/smart-displacement-replay.ts'],
      { cwd }
    );
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 240000);
