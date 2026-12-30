/** Development only. Track recovery after a paid sale miss. Money is in integer base units. */
import assert from 'node:assert/strict';
import type { expiryBook, Liquidation } from './smart-expiry-model';
import type { ExitQuote } from './smart-opportunity-rule';
import { firstReceipt, HOUR, type Track } from './smart-passage-model';
import type { bidAccess } from './smart-window-model';

type Books = ReturnType<typeof expiryBook>;
type Access = Pick<ReturnType<typeof bidAccess>, 'fill' | 'missed'>;

/** Reprice every subsequent sale after settlement and increase the hurdle by every fee.
 * A forced miss applies to the first executable sale only. Never award a synthetic receipt.
 */
export function recoverLot(book: Books, position: Liquidation, start: number, end: number, stress: boolean) {
  const { cost, fee, available } = position;
  assert(cost > 0n && fee > 0n && available >= fee);
  assert(Number.isInteger(start) && Number.isInteger(end) && start >= 0 && start + 3 < end && end <= book.length);
  let first: number | null = null,
    failed = 0,
    paid = 0n;
  for (let i = start + 2; i + 1 < end && paid + fee <= available; i++) {
    const signed = book[i];
    if (!signed.legal || signed.out <= cost + paid + fee) continue;
    paid += fee;
    const receipt = book[++i].out;
    if ((!stress || failed > 0) && receipt >= signed.out) {
      return { cash: receipt - cost - paid, failed, first, receipt: i, exposed: first === null ? 0 : i - first };
    }
    first ??= i;
    failed++;
  }
  return { cash: -cost - paid, failed, first, receipt: null, exposed: first === null ? 0 : end - first };
}

/** Compare the ordinary sale to a forced first failure even when the original would settle.
 * Include paths that never reach a legal sale, unclosed inventory and missed purchases.
 */
export function recoveryDepth(book: Books, position: Liquidation, access: Access, buyFee: bigint) {
  const hours = Math.min(168, Math.floor(position.remainingMs / HOUR));
  assert(
    hours >= 24 &&
      book.length === 502 &&
      buyFee > 0n &&
      access.fill >= 0n &&
      access.missed >= 0n &&
      access.fill + access.missed > 0n
  );
  let paths = 0,
    sold = 0,
    failed = 0,
    recovered = 0,
    stressSold = 0,
    exposed = 0,
    attempts = 0;
  let cash = 0n,
    stressed = 0n,
    afterMiss = 0n;
  const days = new Set<number>();
  for (let end = book.length; end >= hours; end -= 24) {
    const a = recoverLot(book, position, end - hours, end, false);
    const b = a.failed || a.receipt === null ? a : recoverLot(book, position, end - hours, end, true);
    paths++;
    cash += a.cash;
    stressed += b.cash;
    attempts += a.failed;
    if (a.receipt !== null) sold++;
    if (a.failed) {
      failed++;
      afterMiss += a.cash;
      exposed += a.exposed;
      if (a.receipt !== null) recovered++;
    }
    if (b.receipt !== null) {
      stressSold++;
      days.add(Math.floor((book.length - 1 - b.receipt) / 24));
    }
  }
  const mass = BigInt(paths) * (access.fill + access.missed);
  const net = (value: bigint) => value * access.fill - BigInt(paths) * buyFee * access.missed;
  return {
    paths,
    hours,
    sold,
    failed,
    recovered,
    attempts,
    exposed,
    stressSold,
    days: days.size,
    cash: String(net(cash) / mass),
    stressCash: String(net(stressed) / mass),
    afterMiss: failed ? String(afterMiss / BigInt(failed)) : null,
    supported: net(cash) > 0n && 2 * stressSold > paths && days.size >= 2,
  };
}

/** Compare paying for this retry with waiting for the next legal, profitable quote.
 * Classify a stale first retry separately from letting the whole position expire.
 */
export function retryEvidence(q: ExitQuote, tracks: readonly Track[], remainingMs: number) {
  assert(
    Number.isSafeInteger(q.lagMs) &&
      q.lagMs > 0 &&
      q.lagMs <= HOUR &&
      Number.isSafeInteger(remainingMs) &&
      remainingMs > 6 * HOUR
  );
  assert(
    q.basis > 0n &&
      q.fee > 0n &&
      q.available >= 2n * q.fee &&
      q.minimum > q.basis + q.fee &&
      q.minimum >= q.target &&
      q.target > 0n
  );
  const mass = BigInt(tracks.length) * BigInt(HOUR);
  const empty = () => ({ sold: 0n, cash: 0n, failed: 0n, time: 0n });
  const now = empty(),
    later = empty();
  let missed = 0n,
    recovered = 0n,
    best = 0n;
  for (const { offer } of tracks) {
    assert(offer(0).legal && offer(0).credit === q.minimum);
    const before = later.cash - now.cash;
    for (const lag of [0, 1] as const) {
      const weight = BigInt(lag ? q.lagMs : HOUR - q.lagMs);
      if (!weight) continue;
      for (const start of [0, 1] as const) {
        const r = firstReceipt(q, offer, remainingMs, start, lag);
        const s = start ? later : now;
        s.cash += (r.cash - q.basis) * weight;
        s.failed += r.failed * weight;
        s.time += BigInt(r.time) * weight;
        if (r.sold) s.sold += weight;
        if (!start && r.failed > 0n) {
          missed += weight;
          if (r.sold) recovered += weight;
        }
      }
    }
    const gain = later.cash - now.cash - before;
    if (gain > best) best = gain;
  }
  const summary = (s: typeof now) =>
    !mass
      ? null
      : {
          soldBps: Number((10000n * s.sold) / mass),
          cash: String(s.cash / mass),
          failedFees: String(s.failed / mass),
          restrictedMs: Number(s.time / mass),
        };
  return {
    paths: tracks.length,
    now: summary(now),
    later: summary(later),
    staleBps: mass ? Number((10000n * missed) / mass) : null,
    recoveredBps: missed ? Number((10000n * recovered) / missed) : null,
    defer: 2n * missed > mass && later.cash - now.cash > best && later.failed < now.failed && later.sold >= now.sold,
  };
}
