// @vitest-environment node
/** Independent signed and skipped paths with shared order-hour observations. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { forkOutcome, scoreForks, type revisitForks } from '../../../../scripts/bots/smart-revisit-forks';
import { HOUR, units } from '../../../../scripts/bots/smart-validation-replay';

const at = 5 * HOUR;
const fill = { side: 'sell' as const, input: '10', output: '1.2', fee: '0.1', quotedAt: at, timestamp: at + HOUR };
const miss = { side: 'sell' as const, fee: '0.1', quotedAt: at, timestamp: at + HOUR, reason: 'slippage' as const };
const empty = { startMs: 0, fills: [], failed: [] };
const cash = units('1'),
  held = units('10');
const sign = forkOutcome({ ...empty, fills: [fill] }, at, cash, held, false);
const open = forkOutcome(empty, at, cash, held, true);

it('distinguishes initial failure fees, one unsigned skip, and a later partial sale before expiry', () => {
  expect(sign).toMatchObject({ outcome: 'profit', hoursToCloseOrExpiry: 1, cashXor: '0.1' });
  expect(open).toMatchObject({ outcome: 'open', hoursToCloseOrExpiry: 331, cashXor: '-1', heldDai: '10' });
  const partial = {
    ...fill,
    quotedAt: at + 2 * HOUR,
    timestamp: at + 3 * HOUR,
    input: '4',
    output: '0.5',
    partial: true,
  };
  const last = { ...fill, quotedAt: at + 4 * HOUR, timestamp: at + 5 * HOUR, input: '6', output: '0.7' };
  const t = { startMs: 0, fills: [partial, last], failed: [miss] };
  expect(forkOutcome(t, at, cash, held, false)).toMatchObject({
    outcome: 'loss',
    failures: 1,
    cashXor: '-0.1',
    heldDai: '0',
    hoursToCloseOrExpiry: 5,
  });
  expect(forkOutcome({ ...t, failed: [] }, at, cash, held, true)).toMatchObject({
    outcome: 'flat',
    failures: 0,
    cashXor: '0',
  });
  expect(() => forkOutcome(t, at, cash, held, true)).toThrow();
  expect(() => forkOutcome(empty, at, cash, held, false)).toThrow();
});
it('weights recurring quote hours once, drops whole hours and keeps missing forecasts out of the denominators', () => {
  const r = { at, sign, skip: open, allow: false, proposal: true, filled: true, nowBps: 10000, laterBps: 7500 };
  const v = scoreForks([r, r, { ...r, at: at + HOUR, skip: sign }]);
  expect(v.perOrder?.skip).toBeCloseTo(1 / 3);
  expect(v.perHour).toMatchObject({ skip: 0.5, skipBrier: 0.3125, lost: 0.5 });
  expect(v.byHour.map((item) => item.withoutHourXor)).toEqual(['0', '-2.2']);
  expect(scoreForks([{ ...r, laterBps: null, nowBps: null }])).toMatchObject({
    unsupported: 1,
    perHour: null,
    perOrder: null,
  });
  expect(() => scoreForks([{ ...r, laterBps: 10001 }])).toThrow();
  expect(() => scoreForks([{ ...r, proposal: false, allow: true }])).toThrow();
});
it('covers every previously eligible Next retry and reconciles each conditional forecast and payment', () => {
  const data: ReturnType<typeof revisitForks> = JSON.parse(
    readFileSync('docs/reports/smart-revisit/forks.json', 'utf8')
  );
  const refs: {
    arm: string;
    scenario: string;
    rows: { startMs: number; at: number; survived: boolean; value: boolean }[];
  }[] = JSON.parse(readFileSync('docs/reports/smart-relapse/reference.json', 'utf8'));
  expect(data.map((r) => r.scenario)).toEqual(['delay', 'delayHalf']);
  for (const { scenario, primary, daily, rows } of data) {
    const ref = refs.find((t) => t.arm === 'next' && t.scenario === scenario)!;
    expect(rows.map((r) => [r.startMs, r.at, r.filled, r.proposal])).toEqual(
      ref.rows.map((r) => [r.startMs, r.at, r.survived, r.value])
    );
    expect(scoreForks(rows)).toEqual(daily.all);
    expect(scoreForks(rows.filter((r) => !r.phase))).toEqual(primary.all);
    expect(daily.proposals.quotes).toBe(daily.vetoes.quotes + daily.retained.quotes);
    for (const r of rows) {
      expect(units(r.skip.cashXor) - units(r.sign.cashXor)).toBe(units(r.deltaXor));
      expect(r.forecast.remainingMs).toBe(r.remainingHours * HOUR);
      expect(r.allow).toBe(r.proposal && r.forecast.robust);
      if (r.filled) expect(r.sign).toMatchObject({ outcome: 'profit', hoursToCloseOrExpiry: 1 });
      expect(r.skip.hoursToCloseOrExpiry).toBeGreaterThanOrEqual(2);
      for (const x of [r.sign, r.skip]) {
        expect(x.hoursToCloseOrExpiry).toBeLessThanOrEqual(r.remainingHours);
        expect(x.close === null).toBe(units(x.heldDai) > 0n);
      }
    }
  }
});
