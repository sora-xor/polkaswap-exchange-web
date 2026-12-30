// @vitest-environment node
/** Synthetic pools only. Verify the expiry sizing comparison and first sale gate. */
import { expect, it } from 'vitest';
import { expiryBid, firstExit, reserveBid, sizeForExpiry } from '../../../../scripts/bots/smart-expiry-rule';
import { bidRisk } from '../../../../scripts/bots/smart-latency-rule';
import { waitOpening, type WaitOpening } from '../../../../scripts/bots/smart-wait-rule';
import { trailingBid } from '../../../../scripts/bots/smart-patience-rule';
import type { RecoveryTerms } from '../../../../scripts/bots/smart-recovery-model';

const hour = 3_600_000;
const book = (v = 100_000n) => Array<bigint>(503).fill(v);
const terms: RecoveryTerms = {
  remainingMs: 168 * hour,
  opening: true,
  maximum: 2000n,
  ceiling: 1200n,
  lotCap: 2000n,
  x: 100_000n,
  t: 100_000n,
  gain: 0n,
  available: 2000n,
  limitBps: 400n,
  costs: { buyFee: 100n, sellFee: 100n, slip: 5n * 10n ** 17n, buyRate: 0n, sellRate: 0n },
};
const proposed = (q: bigint): WaitOpening => ({
  input: String(q),
  fee: '100',
  at: 3 * hour,
  action: 'opening',
  admitted: true,
  route: 'standard',
  minimum: String(trailingBid(q, terms.x, terms.t, terms.costs)),
  alternative: false,
  prior: '985',
  earlier: '985',
  floor: '970',
  target: '980',
  credit: '0',
  failedSamples: 0,
  lagMs: 0,
  estimateMs: hour,
  samples: 0,
  confirmed: 0,
  span: 26,
  elapsedMs: hour,
  surprise: '0',
});
const offer = proposed(1200n);

it('sizes to the uncovered share, respects the grid and never forces a replacement', () => {
  const changed = sizeForExpiry(offer, terms, book(), book(), 2000n, 1000n, false, proposed);
  const { original, proposed: q } = changed.audit;
  expect(changed.audit.reduced).toBe(true);
  expect(changed.choice.input).toBe(q);
  expect(BigInt(q)).toBeLessThanOrEqual(1100n);
  expect(BigInt(q)).toBeGreaterThanOrEqual(1000n);
  expect(reserveBid(1200n, terms, 2000n, 1000n, false, 0, original)).toBe(1200n);
  expect(reserveBid(1000n, terms, 2000n, 1000n, false, hour, original)).toBe(1000n);
  expect(sizeForExpiry(offer, terms, book(), book(), 2000n, 1000n, false, () => undefined).choice).toEqual(offer);
  expect(() => sizeForExpiry(offer, terms, book(), book(), 2000n, 1000n, false, () => offer)).toThrow();
});
it('keeps the full position when recovery is universal or the reduced lot would lower cash', () => {
  const high = sizeForExpiry(offer, terms, book(170000n), book(), 2000n, 1000n, false, proposed);
  expect(high.audit.original.half.failed.recovered).toBe(high.audit.original.half.failed.paths);
  expect(high.audit.proposed).toBe(offer.input);
  const tight = sizeForExpiry(offer, terms, book(126000n), book(), 2000n, 1000n, false, proposed);
  expect(tight.audit.smaller).toBeDefined();
  expect(tight.audit.reduced).toBe(false);
  expect(tight.choice).toEqual(offer);
});
it('qualifies a stable recovery-floor bid only with enough time for actual, funded retries', () => {
  const bid = {
    q: 1000n,
    held: 985n,
    cap: 1000n,
    ordinary: true,
    at: 3 * hour,
    close: 3 * hour,
    target: 998n,
    floor: 980n,
    costs: terms.costs,
    limitBps: 500n,
    delayBps: 2000n,
  };
  const history = book();
  for (let i = 2; i < 490; i += 24) history.fill(150000n, i, i + 3);
  const risk = bidRisk(bid.at);
  expect(waitOpening(bid, history, book(), risk)).toBeUndefined();
  expect(expiryBid(bid, history, book(), risk, terms)).toMatchObject({
    admitted: true,
    supportedToExpiry: true,
    alternative: true,
  });
  expect(expiryBid(bid, history, book(), risk, { ...terms, remainingMs: 10 * hour })).toBeUndefined();
  expect(expiryBid(bid, history, book(), risk, { ...terms, available: 200n })).toBeUndefined();
  expect(expiryBid({ ...bid, floor: 986n }, history, book(), risk, terms)).toBeUndefined();
  expect(expiryBid({ ...bid, ordinary: false }, history, book(), risk, terms)).toBeUndefined();
});
const first = {
  held: 1000n,
  at: 3 * hour,
  minimum: 1140n,
  hurdle: 1120n,
  cost: 1000n,
  fee: 100n,
  remainingMs: 72 * hour,
  available: 1000n,
  lagMs: hour,
  lastReceipt: hour,
  sellRate: 0n,
  deferred: false,
};
it('avoids one costly spike only when waiting offers ample recovery evidence', () => {
  const xs = book(150000n).map((x, i) => (i % 24 ? x : 160000n));
  const prior = { ...first, minimum: 1100n, at: 2 * hour };
  const quote = firstExit(first, prior, xs, book());
  expect(quote.action).toBe('defer');
  expect(quote.full.stale).toBe(quote.full.samples);
  expect(firstExit({ ...first, deferred: true }, prior, xs, book()).action).toBe('submit');
  expect(firstExit({ ...first, available: 100n }, prior, xs, book()).action).toBe('submit');
  expect(firstExit({ ...first, lagMs: 1 }, prior, xs, book()).action).toBe('submit');
  expect(firstExit(first, prior, book(), book()).action).toBe('submit');
});
it('advances only if both readings are profitable and the signed margin covers the risk', () => {
  const q = { ...first, hurdle: 1200n };
  const prior = { ...first, at: 2 * hour };
  expect(firstExit(q, prior, book(), book()).action).toBe('advance');
  expect(firstExit(q, undefined, book(), book()).action).toBe('skip');
  expect(firstExit(q, { ...prior, cost: 900n }, book(), book()).action).toBe('skip');
  expect(firstExit(q, { ...prior, at: hour }, book(), book()).action).toBe('skip');
  expect(() => firstExit({ ...q, remainingMs: 6 * hour }, prior, book(), book())).toThrow();
  expect(() => firstExit({ ...q, minimum: 1100n }, prior, book(), book())).toThrow();
});
