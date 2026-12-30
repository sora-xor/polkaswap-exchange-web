/** Historical cost of taking the first profitable sale versus requiring one more sale fee of margin. */
import assert from 'node:assert/strict';
import { bidOrigins } from './smart-bid-model';
import { expiryBook, type Liquidation } from './smart-expiry-model';
import { trailingBid } from './smart-patience-rule';
import type { RecoveryTerms } from './smart-recovery-model';

export const HOUR = 3_600_000;
const DAY = 24;
const END = 502;
type Series = readonly bigint[];
type Book = ReturnType<typeof expiryBook>;

/** Transfer matched one-hour reserve moves to the current bid, charging one extra miss for limited evidence. */
export function bidAccess(
  input: bigint,
  minimum: bigint,
  terms: RecoveryTerms,
  xs: Series,
  ts: Series,
  elapsedMs: number,
  estimateMs: number
) {
  assert(Number.isSafeInteger(estimateMs) && estimateMs > 0 && estimateMs <= HOUR);
  assert(input > 0n && input <= terms.ceiling && minimum > 0n && minimum <= terms.lotCap);
  assert.equal(trailingBid(input, terms.x, terms.t, terms.costs), minimum);
  const { offsets, signal } = bidOrigins(xs, ts, terms, elapsedMs);
  let landed = 0;
  for (const offset of offsets) {
    const i = END - offset;
    const x = (terms.x * xs[i + 1]) / xs[i],
      t = (terms.t * ts[i + 1]) / ts[i];
    if (!x || !t) continue;
    const held = trailingBid(input, x, t, terms.costs);
    if (held >= minimum && held <= terms.lotCap) landed++;
  }
  const mass = BigInt(offsets.length + 1) * BigInt(HOUR);
  const missed = BigInt(offsets.length + 1 - landed) * BigInt(estimateMs);
  return { state: signal.state, examples: offsets.length, landed, fill: mass - missed, missed };
}

/** A buy occupies the first two closes. Require a fresh signature strictly after each paid receipt. */
export function sellWindow(book: Book, position: Liquidation, origin: number, end: number, premium: bigint) {
  const { cost, fee, available } = position;
  assert(Number.isInteger(origin) && Number.isInteger(end) && origin >= 0 && end <= book.length && end > origin + 3);
  assert(cost > 0n && fee > 0n && available >= fee && premium >= 0n);
  let paid = 0n;
  for (let j = origin + 2; j + 1 < end && paid + fee <= available; j++) {
    if (!book[j].legal || book[j].out <= cost + paid + fee + premium) continue;
    paid += fee;
    const credit = book[j + 1].out;
    if (credit >= book[j].out) return { cash: credit - cost - paid, paid, sign: j, hours: j + 1 - origin };
    j++;
  }
  return { cash: -cost - paid, paid, sign: null, hours: end - origin };
}

/** Sample one full remaining horizon per day. Remove the largest contribution of any continuous profitable spell.
 * Never use an unfilled order as proceeds or a hypothetical better sale to increase the entry score.
 */
export function exitCost(book: Book, position: Liquidation) {
  const hours = Math.floor(position.remainingMs / HOUR);
  assert(Number.isSafeInteger(position.remainingMs) && hours >= DAY && hours <= 336 && book.length >= hours);
  const episodes: number[] = [];
  let current = 0;
  for (const tick of book) {
    const valid = tick.legal && tick.out > position.cost + position.fee;
    if (valid && !episodes.at(-1)) current++;
    episodes.push(valid ? current : 0);
  }
  const sums = new Map<number, bigint>();
  let paths = 0,
    sold = 0,
    patientSold = 0,
    earlier = 0,
    earlyHours = 0,
    patientHours = 0;
  let cash = 0n,
    patientCash = 0n,
    paid = 0n,
    upside = 0n,
    best = 0n;
  for (let end = book.length; end >= hours; end -= DAY) {
    const early = sellWindow(book, position, end - hours, end, 0n);
    const patient = sellWindow(book, position, end - hours, end, position.fee);
    const cost = patient.cash > early.cash ? patient.cash - early.cash : 0n;
    cash += early.cash;
    patientCash += patient.cash;
    paid += early.paid;
    upside += cost;
    earlyHours += early.hours;
    patientHours += patient.hours;
    paths++;
    if (patient.sign !== null) patientSold++;
    if (early.sign === null) continue;
    sold++;
    if (cost > 0n) earlier++;
    const id = episodes[early.sign];
    assert(id);
    const contribution = early.cash - cost;
    const total = (sums.get(id) ?? 0n) + (contribution > 0n ? contribution : 0n);
    sums.set(id, total);
    if (total > best) best = total;
  }
  return {
    paths,
    sold,
    patientSold,
    earlier,
    earlyHours,
    patientHours,
    episodes: sums.size,
    cash,
    patientCash,
    paid,
    upside,
    best,
  };
}

/** Stress both sale depths at the signed DAI floor. Access misses pay only the opening network fee. */
export function windowDepth(
  position: Liquidation,
  xs: Series,
  ts: Series,
  depth: 1n | 2n,
  access: ReturnType<typeof bidAccess>,
  buyFee: bigint
) {
  const v = exitCost(expiryBook(position, xs, ts, depth), position);
  assert(buyFee > 0n && access.fill >= 0n && access.missed >= 0n && access.fill + access.missed > 0n);
  const n = BigInt(v.paths);
  const denominator = (access.fill + access.missed) * n;
  const raw = v.cash * access.fill - buyFee * access.missed * n;
  const adjusted = raw - v.upside * access.fill;
  const robust = adjusted - v.best * access.fill;
  const mean = (total: bigint) => String(total / denominator);
  return {
    paths: v.paths,
    sold: v.sold,
    patientSold: v.patientSold,
    earlier: v.earlier,
    episodes: v.episodes,
    earlyHours: v.earlyHours,
    patientHours: v.patientHours,
    fees: String(v.paid / n),
    patientCash: String(v.patientCash / n),
    foregone: mean(v.upside * access.fill),
    cash: mean(raw),
    adjusted: mean(adjusted),
    trimmed: mean(robust),
    entry: raw > 0n,
    exit: adjusted > 0n,
    robust: robust > 0n,
  };
}
