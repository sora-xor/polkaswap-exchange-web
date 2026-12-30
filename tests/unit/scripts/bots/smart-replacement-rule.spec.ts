// @vitest-environment node
/** Test conditional versus unconditional incentives on paired first sales. */
import { expect, it } from 'vitest';
import { HOUR } from '../../../../scripts/bots/smart-passage-model';
import type { Pair } from '../../../../scripts/bots/smart-replacement-model';
import { replacementForecast, replacementSale } from '../../../../scripts/bots/smart-replacement-rule';
import { at, left, lot, q } from './fixtures/smart-retarget-book';

const slow = { ...q, lagMs: HOUR };
const ok = { hour: 0, minimum: 985n, late: 985n, impactBps: 99 };
const miss = { ...ok, late: 984n };
const saved: Pair = { index: 24, now: miss, later: { ...ok, hour: 2 } };
const second = { ...saved, index: 50 };
it('admits a repeatable paired gain and vetoes a single favorable episode or low eventual recovery odds', () => {
  const both = replacementForecast(slow, [saved, second], true);
  expect(both).toMatchObject({
    safer: true,
    saved: true,
    protectedProfit: true,
    worthwhile: true,
    trimmedGain: '985',
    now: { failedFees: '10', cappedCash: '-984' },
    later: { failedFees: '0', cappedCash: '1' },
  });
  expect(replacementForecast(slow, [saved], true).worthwhile).toBe(false);
  expect(replacementForecast(slow, [saved, second], false).worthwhile).toBe(false);
  const single = replacementForecast(slow, [saved, { ...second, now: ok }], true);
  expect(single).toMatchObject({ safer: true, saved: false, worthwhile: false, trimmedGain: '0' });
});
it('charges lost opportunities where every observed replacement would fill but few appear', () => {
  const absent = { index: 76, now: ok, later: null };
  const r = replacementForecast(slow, [saved, absent, { ...absent, index: 102 }], true);
  expect(r).toMatchObject({
    safer: true,
    protectedProfit: false,
    worthwhile: false,
    later: { signBps: 3333, fillBps: 3333, fillGivenSignatureBps: 10000 },
  });
  expect(replacementForecast(slow, [absent], true).later.fillGivenSignatureBps).toBeNull();
  expect(replacementForecast(slow, [], true)).toMatchObject({
    safer: false,
    worthwhile: false,
    trimmedGain: null,
    later: { signBps: null },
  });
});
it('distinguishes fee savings from profitable fills and blocks overlapping paths or corrupt quotes', () => {
  const loss = { ...ok, hour: 3, minimum: 900n, late: 900n };
  const r = replacementForecast(
    slow,
    [
      { ...saved, later: loss },
      { ...second, later: loss },
      { index: 76, now: ok, later: loss },
    ],
    true
  );
  expect(r).toMatchObject({
    safer: true,
    protectedProfit: false,
    worthwhile: false,
    saved: true,
    later: { fillBps: 10000, profitBps: 0 },
  });
  expect(() => replacementForecast(slow, [saved, { ...second, index: 49 }], true)).toThrow();
  expect(() => replacementForecast(slow, [{ ...saved, now: { ...miss, minimum: 980n } }], true)).toThrow();
});
it('keeps eligibility and the one-wait limit even on a series of recurring rebound fills', () => {
  const ts = Array<bigint>(503).fill(q.t),
    xs = ts.slice();
  for (let i = 474; i >= 24; i -= 26) xs[i + 1] = 90000n;
  const previous = { at: at - HOUR, quotedAt: at - 2 * HOUR, minimum: q.minimum };
  for (const mode of ['replacement', 'replacementScreen', 'replacementRisk'] as const) {
    expect(replacementSale(mode, q, xs, ts, false, [previous], at, at + left, lot)).toMatchObject({
      value: false,
      wait: false,
      replacement: { worthwhile: true },
    });
    // Keep one codec unit of surplus while increasing the fee at risk.
    const run = (x: bigint[], used = false) =>
      replacementSale(mode, { ...q, fee: 100n, basis: 884n, available: 200n }, x, ts, used, [previous], at, at + left, {
        ...lot,
        principal: 684n,
        buyFee: 100n,
      });
    const r = run(xs);
    expect(r).toMatchObject({ value: true, signal: true, wait: true });
    expect(run(xs, true)).toEqual({ ...r, previousWait: true, wait: false });
    expect(run(ts)).toMatchObject({ value: false, signal: false, wait: false });
  }
});
