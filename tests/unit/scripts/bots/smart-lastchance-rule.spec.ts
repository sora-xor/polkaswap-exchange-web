// @vitest-environment node
/** Deterministic integer examples of tail losses, missed fills and forecast support. */
import { expect, it } from 'vitest';
import type { LastchanceTerms } from '../../../../scripts/bots/smart-lastchance-model';
import { lastchanceForecast, lastchanceSale } from '../../../../scripts/bots/smart-lastchance-rule';
import type { LastchanceMode } from '../../../../scripts/bots/smart-lastchance-validation';
import { HOUR } from '../../../../scripts/bots/smart-passage-model';
import { at, branch, left, lot, q } from './fixtures/smart-retarget-book';

const whole: LastchanceTerms = {
  ...q,
  at,
  ageMs: at - lot.openedAt,
  remainingMs: left,
  basis: lot.principal + lot.buyFee,
  buyFee: lot.buyFee,
  maximum: lot.maximum,
  first: 0n,
  original: q.held,
  proceeds: 0n,
  failed: 10n,
  lot,
  miss: { quotedAt: at - 2 * HOUR, at: lot.history.at, minimum: q.minimum },
  lagMs: HOUR,
};
const recovery = [985n, 980n, 990n, 990n];
/** Equal origins, each with its own signing and delayed inclusion book. */
function origin(index: number, prices: bigint[] = recovery) {
  return { index, path: { kind: 'whole' as const, market: branch(prices) } };
}

it('retains a profitable opportunity when the next attempt could lose the lot', () => {
  const f = lastchanceForecast(whole, [origin(100, [985n, 985n]), origin(130)]);
  expect(f).toMatchObject({
    immediateBps: 5000,
    nextBps: 5000,
    lastBps: 5000,
    lastGivenFillBps: 10000,
    lostBps: 5000,
    rescuedBps: 5000,
    exposure: '492',
    robust: false,
    value: false,
  });
  expect(f.now.profitBps).toBe(f.later.profitBps);
});
it('requires failure savings beyond the strongest origin', () => {
  const f = lastchanceForecast(whole, [origin(100), origin(130, [985n, 985n, 985n])]);
  expect(f).toMatchObject({ saving: '5', remainingSaving: '0', value: true, robust: false });
  expect(lastchanceForecast(whole, [origin(100), origin(130)])).toMatchObject({
    immediateBps: 0,
    lastGivenFillBps: null,
    rescuedBps: 10000,
    remainingSaving: '5',
    value: true,
    robust: true,
  });
});
it('charges a missed policy exit even if a later profitable quote existed', () => {
  const f = lastchanceForecast(whole, [
    origin(80),
    origin(110),
    origin(140),
    origin(170, [985n, 1000n, 989n, 989n, 989n]),
  ]);
  expect(f).toMatchObject({
    saving: '5',
    remainingSaving: '2',
    lastBps: 0,
    lostBps: 2500,
    exposure: '5',
    robust: false,
    value: true,
  });
});
it('uses matched prompt and delayed outcomes and only counts the current fill', () => {
  const f = lastchanceForecast({ ...whole, lagMs: HOUR / 2 }, [origin(100, [985n, 985n]), origin(130)]);
  expect(f).toMatchObject({ immediateBps: 7500, lastBps: 2500, lastGivenFillBps: 3333, rescuedBps: 2500 });
});
it('keeps empty support unknown and rejects duplicated, future or invalid inputs', () => {
  expect(lastchanceForecast(whole, [])).toMatchObject({
    lastBps: null,
    lostBps: null,
    immediateBps: null,
    robust: false,
    value: false,
  });
  for (const i of [20, 105, 460]) expect(() => lastchanceForecast(whole, [origin(100), origin(i)])).toThrow();
  for (const lagMs of [0, NaN, HOUR + 1]) expect(() => lastchanceForecast({ ...whole, lagMs }, [])).toThrow();
});
it('keeps observations serializable and the signature unchanged in all arms', () => {
  const xs = Array<bigint>(503).fill(q.x);
  for (const mode of ['lastchance', 'lastchanceScreen', 'lastchanceValue'] as const) {
    const e = lastchanceSale(mode, whole, xs, xs);
    expect(e).toMatchObject({
      mode,
      at,
      kind: 'whole',
      target: '984',
      credit: '985',
      basis: '964',
      failed: '10',
      wait: false,
    });
    expect(JSON.parse(JSON.stringify(e))).toEqual(e);
  }
  expect(() => lastchanceSale('replacement' as LastchanceMode, whole, xs, xs)).toThrow();
});
