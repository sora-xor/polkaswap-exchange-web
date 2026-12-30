// @vitest-environment node
/** Synthetic receipt reconstruction and independent grading of the two thin books. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import {
  remainderAttempts,
  remainderLabel,
  gradeRemainders,
  type remainderForks,
} from '../../../../scripts/bots/smart-remainder-forks';
import { HOUR, units } from '../../../../scripts/bots/smart-validation-replay';

const at = 100 * HOUR,
  e = {
    at,
    held: String(units('4')),
    remainingMs: 30 * HOUR,
    basis: String(units('3')),
    fee: String(units('0.1')),
    failed: String(units('0.1')),
  };
const sell = (h: number) => ({
  side: 'sell' as const,
  quotedAt: at + h * HOUR,
  timestamp: at + (h + 1) * HOUR,
  fee: '0.1',
});
const fill = (h: number, partial: boolean) => ({ ...sell(h), partial, input: '2', output: '2' });
const miss = (h: number) => ({ ...sell(h), reason: 'slippage' });
const label = (rs: Parameters<typeof remainderLabel>[3], day = true) =>
  remainderLabel(e, units('2'), units('2'), rs, day);
it('keeps a missed initial signature separate from the full account and charges each failure once', () => {
  const receipts = [miss(0), fill(2, true), miss(4), fill(6, false)];
  expect(label(receipts)).toMatchObject({
    firstFill: false,
    parts: 0,
    misses: 1,
    heldDai: '4',
    cashXor: '-3.2',
    failedFeesXor: '0.1',
    msToCloseOrLimit: 25 * HOUR,
  });
  expect(label(receipts, false)).toMatchObject({
    firstFill: false,
    parts: 2,
    closed: true,
    profit: true,
    misses: 2,
    heldDai: '0',
    cashXor: '0.5',
    msToCloseOrLimit: 7 * HOUR,
  });
});
it('allows the last first-day receipt but excludes orders at hour 25, invalid clocks and duplicate sales', () => {
  const f = fill(0, true);
  expect(label([f, fill(24, false)])).toMatchObject({ closed: true, cashXor: '0.7', profit: true });
  expect(label([f, fill(25, false)])).toMatchObject({ closed: false, profit: false, heldDai: '2', cashXor: '-1.2' });
  expect(() => label([f, fill(29, false)], false)).toThrow();
  expect(() => label([f, f])).toThrow();
  expect(() => label([{ ...f, output: '1.9' }])).toThrow();
  expect(() => label([fill(0, false)])).toThrow();
  expect(() => label([])).toThrow();
});
it('grades by order and signing hour without crediting a second signature for a missed first one', () => {
  const s = {
    firstFillBps: 7500,
    closedBps: 5000,
    profitBps: 5000,
    meanOpenDai: '0',
    failedFees: '0',
    cash: '0',
    capped: '0',
    msToCloseOrLimit: HOUR,
  };
  const forecast = {
    indices: [24, 50],
    base: s,
    alternative: s,
    proposed: '2',
    changed: true,
    robust: false,
    trimmedGain: '0',
  };
  const sample = (first: boolean) => {
    const receipts = first ? [fill(0, true), fill(2, false)] : [miss(0)];
    const a = { day: label(receipts), expiry: label(receipts, false) };
    return { at: first ? at : at + HOUR, forecast, base: a, alternative: a, selected: a };
  };
  const r = gradeRemainders([sample(true), sample(true), sample(false)]);
  expect(r.byHour.base?.firstFill).toEqual({ expectedBps: 7500, observedBps: 5000, brier: 0.3125 });
  expect(r.byOrder.base?.firstFill.observedBps).toBe(6666);
  expect(r.byHour.base?.day.cashXor).toBe('-1.25');
  expect(r.omitHour.map((g) => g.selected?.profit.observedBps)).toEqual([0, 10000]);
  expect(gradeRemainders([]).byOrder.base).toBeNull();
});
it('reproduces all forecast grades and distinguishes later resizing from the initial choice', () => {
  const archive: ReturnType<typeof remainderForks> = JSON.parse(
    readFileSync('docs/reports/smart-remainder/forks.json', 'utf8')
  );
  expect(archive.map((d) => d.depth)).toEqual([25, 33]);
  for (const { rows, all, changed, robust } of archive) {
    expect(rows.length).toBeGreaterThan(0);
    expect(new Set(rows.map((r) => r.startMs)).size).toBe(rows.length);
    expect(all).toEqual(gradeRemainders(rows));
    expect(changed).toEqual(gradeRemainders(rows.filter((r) => r.forecast.changed)));
    expect(robust).toEqual(gradeRemainders(rows.filter((r) => r.forecast.robust)));
    for (const r of rows) {
      expect(r.selected.day).toEqual(r.forecast.robust ? r.alternative.day : r.base.day);
      for (const arm of [r.base, r.alternative, r.selected]) {
        if (arm.day.firstFill && arm.day.closed) expect(arm.expiry).toEqual(arm.day);
        expect(arm.expiry.misses).toBeGreaterThanOrEqual(arm.day.misses);
        expect(units(arm.expiry.heldDai)).toBeLessThanOrEqual(units(arm.day.heldDai));
      }
    }
  }
});

it('reconstructs signed credits from depleted reserves and checks the fee hurdle on the next sale', () => {
  const orders = [0, 2, 29].map((h) => ({
    at: at + h * HOUR,
    side: 'sell' as const,
    action: 'submit' as const,
    input: String(units('2')),
    minimum: String(units('2')),
  }));
  const targets = [0, 2, 4, 29].map((h) => ({
    at: at + h * HOUR,
    credit: units(h === 4 ? '1' : '2'),
    hurdle: units('1.2'),
    partial: !h,
    blocked: h === 4,
  }));
  const audit = remainderAttempts(
    e,
    units('0.1'),
    targets,
    orders,
    [fill(0, true), miss(2)],
    (time, sold, input) => {
      expect(input).toBe(units('2'));
      expect(sold).toBe(time < at + 2 * HOUR ? 0n : units('2'));
      return units(time === at + 3 * HOUR || time === at + 4 * HOUR ? '1' : '2');
    },
    new Set([at + 4 * HOUR])
  );
  expect(audit.skippedWhenPeerSigned).toEqual([audit.closest]);
  expect(audit.attempts.map((a) => a.status)).toEqual(['fill', 'miss', 'pending']);
  expect(audit.attempts.map((a) => a.floorXor)).toEqual(['1.3375', '1.2375', '1.3375']);
  expect(audit.closest).toMatchObject({ hour: 4, gapXor: '0.3375', blocked: true });
  expect(audit.heldDai).toBe('2');
});
