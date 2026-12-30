// @vitest-environment node
/** Synthetic fee stress and observation paths using integer codec amounts and no historical market inputs. */
import { expect, it } from 'vitest';
import { forecastMs } from '../../../../scripts/bots/smart-continuation-rule';
import { coverChoice, coverOffer, coverPath } from '../../../../scripts/bots/smart-feecover-model';
import type { LastchanceTerms } from '../../../../scripts/bots/smart-lastchance-model';
import { HOUR } from '../../../../scripts/bots/smart-passage-model';
import { at, branch, flat, left, lot, q } from './fixtures/smart-retarget-book';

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
};
const history = { ...lot.history, count: 3, totalMs: 3 * HOUR };
const balance: LastchanceTerms = {
  ...whole,
  x: 26000n,
  t: 16000n,
  held: 450n,
  first: 550n,
  basis: 1100n,
  buyFee: 100n,
  maximum: 10000n,
  proceeds: 680n,
  failed: 100n,
  fee: 100n,
  available: 200n,
  minimum: 661n,
  target: 620n,
  lagMs: forecastMs(history, at),
  lot: { ...lot, first: false, history, principal: 1000n, buyFee: 100n, maximum: 10000n, scheduled: 620n },
  miss: { ...whole.miss, minimum: 661n },
};

/** A whole-lot projection supplies credits directly, with independent signing restrictions. */
function full(...args: Parameters<typeof branch>) {
  return { kind: 'whole' as const, market: branch(...args) };
}

/** The staged path supplies pool reserves before the earlier partial sale. */
function remainder(xs: bigint[], ts: bigint[] = []) {
  return {
    kind: 'balance' as const,
    market: { book: (h: number) => ({ x: xs[h] ?? 0n, t: ts[h] ?? balance.t }), closes: () => flat },
  };
}

it('raises the whole-lot hurdle and offer cost once for each newly paid fee', () => {
  const terms = { ...whole, remainingMs: 10 * HOUR };
  const path = full([985n, 985n, 985n]);
  expect(coverOffer(terms, path, 2, 0n, lot.history)).toMatchObject({
    offer: { cost: 974n, at: at + 2 * HOUR },
    credit: 985n,
    sign: true,
    target: 984n,
  });
  expect(coverOffer(terms, path, 2, 10n, lot.history)).toMatchObject({
    offer: { cost: 984n },
    credit: 985n,
    sign: false,
    target: 994n,
  });
  expect(coverOffer(whole, path, 2, 10n, lot.history)).toEqual({
    offer: undefined,
    credit: 985n,
    sign: true,
    target: 756n,
  });
});

it('depletes the balance once and keeps the higher of its staged target and stressed floor', () => {
  const terms = { ...balance, remainingMs: 10 * HOUR };
  const path = remainder([26000n, 26000n, 27500n, 27500n, 30000n, 30000n]);
  expect(coverOffer(terms, path, 2, 0n, history)).toMatchObject({ target: 620n, credit: 699n, sign: true });
  expect(coverOffer(terms, path, 2, 100n, history)).toMatchObject({ target: 720n, credit: 699n, sign: false });
  expect(coverOffer(balance, path, 2, 100n, history)).toEqual({
    offer: undefined,
    target: 683n,
    credit: 699n,
    sign: true,
  });
  expect(coverChoice(terms, path, 1, false)).toMatchObject({
    ordinary: { profit: true, cash: 41n, paid: 100n },
    stress: { missAt: 1, retry: 4, time: 5 * HOUR, cash: 43n, paid: 200n, failed: 100n },
    survived: true,
    available: true,
    lost: false,
    forced: true,
  });
});

it('rejects invalid quote hours, unresolved clocks, unfunded attempts and mismatched inventory', () => {
  const path = full([985n, 985n]);
  for (const h of [0, -1, 1.5, 8]) expect(() => coverOffer(whole, path, h, 0n, lot.history)).toThrow();
  for (const paid of [-1n, 11n]) expect(() => coverOffer(whole, path, 1, paid, lot.history)).toThrow();
  for (const now of [at + HOUR, at + 2 * HOUR]) {
    expect(() => coverOffer(whole, path, 1, 0n, { ...lot.history, at: now })).toThrow();
    expect(() => coverOffer(balance, remainder([26000n, 26000n]), 1, 0n, { ...history, at: now })).toThrow();
  }
  for (const edit of [{ available: 19n }, { fee: 0n }, { target: 986n }, { minimum: 984n }])
    expect(() => coverPath({ ...whole, ...edit }, path, 1, false, 'miss')).toThrow();
  expect(() => coverChoice(balance, path, 1, false)).toThrow();
  expect(() => coverChoice(whole, remainder([26000n]), 1, false)).toThrow();
});

it('charges a natural first miss only once, then waits until after settlement to retry', () => {
  for (const [terms, path, cash] of [
    [whole, full([985n, 975n, 1000n, 1000n]), 6n],
    [balance, remainder([26000n, 25000n, 30000n, 30000n]), 43n],
  ] as const) {
    const result = coverChoice(terms, path, 1, false);
    expect(result.stress).toEqual(result.ordinary);
    expect(result.ordinary).toEqual({
      first: 0,
      missAt: 1,
      retry: 2,
      opportunity: null,
      pending: false,
      closed: true,
      profit: true,
      cash,
      paid: 2n * terms.fee,
      failed: terms.fee,
      time: 3 * HOUR,
    });
    expect(result).toMatchObject({ survived: true, lost: false, available: true, forced: true });
  }
});

it('stresses the first actual signature after waiting, even when the receipt is prompt', () => {
  const result = coverChoice(whole, full([985n, 985n, 995n]), 0, true);
  expect(result.ordinary).toMatchObject({ first: 1, missAt: null, time: HOUR, cash: 1n, paid: 10n });
  expect(result.stress).toMatchObject({ first: 1, missAt: 1, retry: 2, time: 2 * HOUR, cash: 1n, paid: 20n });
  expect(result.survived).toBe(true);
});

it('does not count a recovery of an otherwise losing sale as a surviving profit', () => {
  expect(coverChoice(whole, full([985n, 980n, 970n, 970n, 1020n, 1020n]), 1, true)).toMatchObject({
    ordinary: { first: 2, closed: true, profit: false, cash: -14n },
    stress: { first: 2, missAt: 3, retry: 4, profit: true, cash: 26n },
    survived: false,
    lost: false,
    available: true,
    forced: true,
  });
});

it('observes each later credit without signing a failing retry or charging another fee', () => {
  const path = full([985n, 985n, 1010n, 1000n, 1100n]);
  // The 1000 receipt would be profitable, yet misses the signed 1010 and exhausts the real fee budget.
  expect(coverChoice(whole, path, 1, false)).toMatchObject({
    ordinary: { profit: true, cash: 1n },
    stress: { first: 0, missAt: 1, retry: 2, closed: false, failed: 20n, paid: 20n, cash: -994n },
    available: true,
    survived: false,
    lost: true,
    forced: true,
  });
  expect(coverPath(whole, path, 1, false, 'observe')).toEqual({
    first: 0,
    missAt: 1,
    retry: 2,
    opportunity: 3,
    pending: false,
    closed: false,
    profit: false,
    cash: -984n,
    paid: 10n,
    failed: 10n,
    time: left,
  });
});

it('keeps scanning past a break-even whole sale and a loss-making final balance', () => {
  const even = full([985n, 985n, 994n, 994n]);
  expect(coverChoice(whole, even, 1, false)).toMatchObject({
    stress: { closed: true, profit: false, cash: 0n },
    available: false,
    lost: true,
  });
  const path = remainder([26000n, 26000n, 27500n, 27500n, 30000n]);
  expect(coverChoice(balance, path, 1, false)).toMatchObject({
    stress: { retry: 2, closed: true, profit: false, cash: -21n },
    available: true,
    lost: true,
  });
  expect(coverPath(balance, path, 1, false, 'observe')).toMatchObject({
    retry: 2,
    opportunity: 3,
    paid: 100n,
    failed: 100n,
    closed: false,
    cash: -620n,
  });
});

it('leaves a blocked replacement unsigned and a receipt at expiry pending without fees', () => {
  const blocked = remainder([26000n, 26000n], [16000n, 7999n]);
  expect(coverOffer(balance, blocked, 1, 0n, history)).toBeUndefined();
  expect(coverChoice(balance, blocked, 1, true)).toMatchObject({
    stress: { first: null, missAt: null, pending: false, paid: 0n, cash: -520n },
    forced: false,
    available: false,
    lost: false,
    survived: false,
  });
  const late = full([985n, 985n, 0n, 0n, 0n, 0n, 0n, 990n, 1000n], [1, 2, 3, 4, 5, 6]);
  expect(coverOffer(whole, late, 1, 0n, lot.history)).toBeUndefined();
  const choice = coverChoice(whole, late, 1, true);
  expect(choice.ordinary).toEqual(choice.stress);
  expect(choice).toMatchObject({
    stress: { first: 7, missAt: null, pending: true, paid: 0n, cash: -974n, time: left },
    forced: false,
    available: false,
    lost: false,
  });
  expect(coverChoice(whole, late, 1, false)).toMatchObject({
    stress: { first: 0, missAt: 1, retry: 7, pending: true, paid: 10n, failed: 10n },
    forced: true,
    lost: true,
    available: false,
  });
  expect(coverChoice({ ...whole, remainingMs: left + 1 }, late, 1, false)).toMatchObject({
    stress: { pending: false, retry: 7, time: left, cash: 6n, paid: 20n },
    available: true,
    survived: true,
  });
});
