// @vitest-environment node
/** Synthetic codec balances, reserve histories and execution times only. */
import { expect, it } from 'vitest';
import { HOUR } from '../../../../scripts/bots/smart-passage-model';
import type { RemainderPath } from '../../../../scripts/bots/smart-remainder-model';
import {
  resubmitBook,
  resubmitPath,
  resubmitPaths,
  type ResubmitTerms,
} from '../../../../scripts/bots/smart-resubmit-model';

const pool = { x: 26000n, t: 16000n };
const at = 600 * HOUR;
const q: ResubmitTerms = {
  ...pool,
  at,
  ageMs: 8 * HOUR,
  remainingMs: 220 * HOUR,
  lagMs: HOUR,
  held: 450n,
  original: 1000n,
  first: 550n,
  basis: 1100n,
  buyFee: 100n,
  maximum: 10000n,
  proceeds: 680n,
  failed: 100n,
  fee: 100n,
  available: 500n,
  sellRate: 0n,
  minimum: 661n,
  target: 620n,
  miss: { quotedAt: at - 2 * HOUR, at: at - HOUR, minimum: 661n },
};

/** Keep the trend neutral to isolate the fee and remaining lifetime effects. */
function path(book: RemainderPath['book'] = () => pool): RemainderPath {
  return { book, closes: () => Array<bigint>(168).fill(10000n) };
}

/** Each selected historical retry follows a down move from a flat pool. */
function history(origins: number[], gap = 2) {
  const xs = Array<bigint>(503).fill(52000n);
  const ts = Array<bigint>(503).fill(32000n);
  for (const i of origins) xs[i - gap + 1] = 48000n;
  return { xs, ts };
}

it('depletes the pool once by the cumulative sold amount, then applies the rate and haircut', () => {
  expect(resubmitBook(q, pool)).toEqual({ credit: 661n, legal: true });
  expect(resubmitBook({ ...q, first: 300n }, pool)).toEqual({ credit: 661n, legal: true });
  expect(resubmitBook({ ...q, sellRate: 10n ** 18n }, pool)).toEqual({ credit: 654n, legal: true });
  expect(resubmitBook(q, { ...pool, t: 8000n })).toEqual({ credit: 1209n, legal: true });
  expect(resubmitBook(q, { ...pool, t: 7999n })).toEqual({ credit: 1209n, legal: false });
  expect(resubmitBook(q, { ...pool, t: 0n })).toEqual({ credit: 0n, legal: false });
  expect(() => resubmitBook({ ...q, held: q.original }, pool)).toThrow();
});

it('leaves the full open lot out of follow-ups and separates tied origins by at least a day', () => {
  const { xs, ts } = history([225, 249, 270, 273, 300, 502]);
  xs[274] = 104000n;
  ts[274] = 64000n;
  // With eight hours elapsed, the last permitted follow-up is index 492 (273 + 219).
  const paths = resubmitPaths(q, xs, ts);
  expect(paths.map((p) => p.index)).toEqual([273, 249, 225]);
  const first = paths[0].path;
  expect(first.book(0)).toEqual(pool);
  expect(first.book(1)).toEqual({ x: 52000n, t: 32000n });
  expect(first.book(219)).toEqual(pool);
  expect(first.closes(219)).toHaveLength(168);
  expect(() => first.book(220)).toThrow();
  expect(() => first.closes(220)).toThrow();
  for (const extra of [{ ageMs: q.ageMs + 1 }, { remainingMs: q.remainingMs + 1 }]) {
    expect(resubmitPaths({ ...q, ...extra }, xs, ts).map((p) => p.index)).toEqual([270, 225]);
  }
});

it('prefers closer depth over a newer recovery regardless of the next receipt', () => {
  const { xs, ts } = history([259, 273, 502]);
  xs[273] *= 2n;
  ts[273] *= 2n;
  for (const next of [12000n, 110000n]) {
    xs[274] = next;
    const paths = resubmitPaths(q, xs, ts);
    expect(paths.map((p) => p.index)).toEqual([259]);
    expect(paths[0].path.book(15).x).toBe(next / 2n);
  }
});

it('matches on the adverse move after the missed signature, spacing longer gaps separately', () => {
  const { xs, ts } = history([187, 219, 250], 30);
  const miss = { ...q.miss, quotedAt: at - 30 * HOUR, at: at - 29 * HOUR };
  expect(resubmitPaths({ ...q, ageMs: 30 * HOUR, miss }, xs, ts).map((p) => p.index)).toEqual([250, 187]);
  expect(resubmitPaths(q, xs.fill(52000n), ts)).toEqual([]);
});

it('rejects history, balances and original quotes inconsistent with a legal retry', () => {
  const { xs, ts } = history([]);
  expect(() => resubmitPaths(q, xs.slice(1), ts)).toThrow();
  expect(() => resubmitPaths(q, xs, [...ts.slice(1), 0n])).toThrow();
  for (const edit of [
    { ageMs: HOUR },
    { remainingMs: 6 * HOUR },
    { remainingMs: 329 * HOUR },
    { miss: { ...q.miss, at } },
    { first: 551n },
    { failed: 0n },
    { available: 199n },
    { minimum: 660n },
    { target: 662n },
  ]) {
    expect(() => resubmitPaths({ ...q, ...edit }, xs, ts)).toThrow();
  }
});

it('skips exactly one signature when the next quote is executable and charges a single new fee', () => {
  const filled = {
    signed: 0,
    pending: false,
    misses: 0n,
    paid: 100n,
    closed: true,
    profit: true,
    cash: 41n,
    capped: 41n,
    time: 0,
  };
  expect(resubmitPath(q, path(), 0, false)).toEqual(filled);
  expect(resubmitPath(q, path(), 0, true)).toEqual({ ...filled, signed: 1, time: HOUR });
  expect(resubmitPath(q, path(), 1, true)).toEqual({ ...filled, signed: 1, time: 2 * HOUR });
  expect(() => resubmitPath({ ...q, target: 662n }, path(), 0, false)).toThrow();
});

it('raises the staged target after a paid miss and caps any upside at the original credit', () => {
  // 635 misses the original 661. At hour two, 699 clears the new 683 floor but misses the 720 target.
  const recovery = path((h) => ({ ...pool, x: [26000n, 25000n, 27500n][h] ?? 30000n }));
  expect(resubmitPath(q, recovery, 1, false)).toEqual({
    signed: 0,
    pending: false,
    misses: 1n,
    paid: 200n,
    closed: true,
    profit: true,
    cash: 43n,
    capped: -59n,
    time: 4 * HOUR,
  });
  expect(resubmitPath(q, recovery, 1, true)).toMatchObject({
    signed: 1,
    time: 2 * HOUR,
    misses: 0n,
    paid: 100n,
    cash: 79n,
    capped: 41n,
  });
});

it('distinguishes profitable, break-even and loss-making closures as the timed target relaxes', () => {
  for (const [proceeds, signed, cash] of [
    [640n, 1, 1n],
    [639n, 1, 0n],
    [638n, 214, -1n],
  ] as const) {
    expect(resubmitPath({ ...q, proceeds }, path(), 0, true)).toMatchObject({
      signed,
      time: signed * HOUR,
      closed: true,
      profit: cash > 0n,
      cash,
      capped: cash,
    });
  }
});

it('stops at fee exhaustion even if a later rebound could close the position', () => {
  const attempts = path((h) => ({ ...pool, x: [26000n, 25000n, 30000n, 29000n][h] ?? 52000n }));
  const result = resubmitPath({ ...q, available: 200n }, attempts, 1, false);
  expect(result).toEqual({
    signed: 0,
    pending: false,
    misses: 2n,
    paid: 200n,
    closed: false,
    profit: false,
    cash: -720n,
    capped: -720n,
    time: q.remainingMs,
  });
  expect(resubmitPath(q, attempts, 1, false)).toMatchObject({ closed: true, paid: 300n, time: 5 * HOUR });
});

it('blocks new signatures at excessive impact but checks an already signed receipt against its quote', () => {
  const thin = path((h) => (h ? { ...pool, t: 7999n } : pool));
  expect(resubmitPath(q, thin, 1, true)).toMatchObject({
    signed: null,
    pending: false,
    closed: false,
    misses: 0n,
    paid: 0n,
    time: q.remainingMs,
  });
  expect(resubmitPath(q, thin, 1, false)).toMatchObject({
    signed: 0,
    closed: true,
    paid: 100n,
    cash: 589n,
    capped: 41n,
    time: HOUR,
  });
});

it('never signs at expiry and leaves a receipt due exactly at expiry pending and uncharged', () => {
  const terms = { ...q, remainingMs: 7 * HOUR };
  const late = path((h) => (h < 6 ? { ...pool, x: 0n } : pool));
  expect(resubmitPath(terms, late, 1, true)).toEqual({
    signed: 6,
    pending: true,
    misses: 0n,
    paid: 0n,
    closed: false,
    profit: false,
    cash: -520n,
    capped: -520n,
    time: 7 * HOUR,
  });
  expect(resubmitPath({ ...terms, remainingMs: 7 * HOUR + 1 }, late, 1, true)).toMatchObject({
    signed: 6,
    pending: false,
    closed: true,
    paid: 100n,
    time: 7 * HOUR,
  });
  const expired = path((h) => (h < 7 ? { ...pool, x: 0n } : pool));
  expect(resubmitPath(terms, expired, 0, true)).toMatchObject({ signed: null, pending: false, paid: 0n });
});
