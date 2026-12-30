// @vitest-environment node
/** Exercise the public driver, the wallet observer and the independent
 * audit. Only the integration subprocess loads development market data. */
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { expect, it, vi } from 'vitest';
import { createCalibrationSnapshot } from '../../../../scripts/bots/smart-calibrate-snapshot';
import type { WalletLedger } from '../../../../scripts/bots/smart-cohort-ledger';
import { firstControls } from '../../../../scripts/bots/smart-first-group-study';
import { entryCases, entryReferences } from '../../../../scripts/bots/smart-second-entry-study';
import { valueProbe, verifyValueChoices } from '../../../../scripts/bots/smart-slot-value-audit';
import {
  adjacentQuotes,
  runSlotValue,
  valueManifest,
  watchBudget,
  type slotValueTrial,
} from '../../../../scripts/bots/smart-slot-value-study';
import { HOUR, HOURS } from '../../../../scripts/bots/smart-validation-replay';

const dir = 'docs/reports/smart-slot-value/';

it('seals the new rule, matched engine, protocol and prior evidence', () => {
  const files = valueManifest();
  expect(files).toBe(readFileSync(dir + 'protocol.sha256', 'utf8'));
  for (const f of ['slot-value-study', 'slot-value-model', 'slot-value-pairs', 'displacement-model'])
    expect(files).toContain('scripts/bots/smart-' + f + '.ts');
  expect(files).toContain('docs/reports/smart-displacement/replay.ndjson.gz');
});

it('refuses invalid partition counts and indices before market access', () => {
  for (const n of [0, 1.5, 65]) expect(() => runSlotValue('unused', 0, n)).toThrow();
  for (const n of [-1, 0.5, 64]) expect(() => runSlotValue('unused', n, 64)).toThrow();
});

it('checks adjacent signal hours independently per grant and permits a fresh pair after a gap only for the diagnostic', () => {
  for (const repeat of [false, true]) {
    const test = adjacentQuotes(repeat);
    const at = (h: number, startMs = HOUR) => test({ startMs, at: startMs + h * HOUR + (h % 2 ? 0 : 800000) });
    expect(at(0)).toBe(false);
    expect(at(1)).toBe(true);
    expect(at(2)).toBe(repeat);
    expect(at(5, 4 * HOUR)).toBe(false);
    expect(at(5)).toBe(false);
    expect(at(6)).toBe(repeat);
    expect(at(6, 4 * HOUR)).toBe(true);
    expect(() => at(311)).toThrow();
  }
  const test = adjacentQuotes(false);
  expect([1, 4, 5].map((i) => test({ startMs: HOUR, at: (i + 1) * HOUR }))).toEqual([false, false, false]);
});

it('counts a wallet once, preserves ties and forwards the original decision', () => {
  type Action = (offer: { at: number; timing: { action: string } }) => boolean;
  const actions: Action[] = [];
  const run = ((...args: Parameters<WalletLedger>) => {
    actions.push((args[7] as (typeof args)[7] & { advanceWatch: Action }).advanceWatch);
  }) as unknown as WalletLedger;
  const { ledger, remaining } = watchBudget(run, 5);
  const advanceWatch = vi.fn(() => false);
  const args = [
    { timestamps: [HOUR] },
    null,
    0,
    1,
    null,
    undefined,
    undefined,
    { advanceWatch },
  ] as unknown as Parameters<WalletLedger>;
  ledger(...args);
  ledger(...args);
  const watch = { at: HOUR + 2, timing: { action: 'watch' } };
  actions[0]({ ...watch, timing: { action: 'pass' } });
  expect(remaining(HOUR, HOUR + 10)).toBe(5);
  expect(actions[0](watch)).toBe(false);
  actions[0]({ ...watch, at: HOUR + 4 });
  actions[1]({ ...watch, at: HOUR + 4 });
  expect(remaining(HOUR, HOUR + 2)).toBe(5);
  expect(remaining(HOUR, HOUR + 4)).toBe(4);
  expect(remaining(HOUR, HOUR + 5)).toBe(3);
  expect(advanceWatch).toHaveBeenCalledTimes(4);
});

it('ignores current and future results, and detects a changed cost, missing forecast or altered signing decision', () => {
  const record: ReturnType<typeof slotValueTrial> = JSON.parse(
    gunzipSync(readFileSync(dir + 'replay.ndjson.gz'))
      .toString()
      .split('\n', 1)[0]
  );
  const control = firstControls()[0],
    labels = entryReferences()[entryCases()[0].base].labels;
  const { model, blocked } = record;
  const p = model.probes.find((p) => p.at === model.choices[0].at)!;
  const price = () => valueProbe(control, blocked, labels, model.trial, p);
  const check = () => verifyValueChoices(control, blocked, labels, model, false);
  expect(check()(p)).toBe(p.added);
  const expected = price();
  for (const t of [control, blocked]) {
    for (const g of t.replay.outcomes) {
      if (g.startMs + HOURS * HOUR <= p.startMs) continue;
      g.traces = [];
      for (const row of g.rows) row.cashXor = '1000';
    }
  }
  expect(price()).toEqual(expected);
  // Alter the archived choice on a fresh control so the exception must
  // come from the decision and cannot come from the changed advance labels.
  const pristine = firstControls()[0];
  const original: typeof record = JSON.parse(
    gunzipSync(readFileSync(dir + 'replay.ndjson.gz'))
      .toString()
      .split('\n', 1)[0]
  );
  const audit = () => verifyValueChoices(pristine, original.blocked, labels, model, false);
  audit();
  p.added = !p.added;
  expect(audit).toThrow();
  p.added = !p.added;
  const first = model.choices.shift()!;
  expect(audit).toThrow();
  first.forecast.value = '-1';
  model.choices.unshift(first);
  expect(audit).toThrow();
}, 60000);

it('matches one archived calendar including both policies and the paired ordinary grants', () => {
  const cwd = createCalibrationSnapshot();
  try {
    execFileSync(process.execPath, ['--import', 'tsx', 'tests/unit/scripts/bots/fixtures/smart-slot-value-replay.ts'], {
      cwd,
    });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 300000);
