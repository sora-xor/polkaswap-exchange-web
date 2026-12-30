/** Offline Smart opening rule. Receipt evidence and scenario settlement are separate inputs. */
import assert from 'node:assert/strict';
import { openingArrival, type FirstOffer } from './smart-arrival-rule';
import type { PatienceEvent } from './smart-patience-rule';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** The caller supplies same-route, independently reconciled purchases, including paid failures. */
export interface TempoReceipt {
  quotedAt: number;
  includedAt: number;
  knownAt: number;
}
export type TempoOffer = FirstOffer & { estimateMs: number; samples: number; credit: string };
export type TempoEvent = PatienceEvent | TempoOffer;

/**
 * Use at most one observation per quote hour. Keep its slowest receipt and expire it
 * one grant after inclusion. Halve its weight at one day of age and add one neutral unit
 * of prior mass split evenly between the two endpoints of the delay interval.
 */
export function openingDelay(at: number, receipts: readonly TempoReceipt[] = []) {
  assert(Number.isSafeInteger(at) && at >= 0);
  const buckets = new Map<number, { lag: number; age: number }>();
  for (const receipt of receipts) {
    const known = receipt.knownAt;
    if (!Number.isSafeInteger(known) || known < 0 || known >= at) continue;
    const { quotedAt, includedAt } = receipt;
    if (
      !Number.isSafeInteger(quotedAt) ||
      !Number.isSafeInteger(includedAt) ||
      quotedAt < 0 ||
      includedAt < quotedAt ||
      includedAt > known ||
      at - includedAt >= 14 * DAY
    )
      continue;
    const key = Math.floor(quotedAt / HOUR);
    const lag = Math.min(includedAt - quotedAt, HOUR),
      age = at - includedAt;
    const prior = buckets.get(key);
    if (!prior || lag > prior.lag || (lag === prior.lag && age < prior.age)) buckets.set(key, { lag, age });
  }
  let weight = BigInt(DAY);
  let total = weight * BigInt(HOUR / 2);
  for (const { lag, age } of buckets.values()) {
    const w = BigInt(DAY) ** 2n / BigInt(DAY + age);
    weight += w;
    total += w * BigInt(lag);
  }
  return { estimateMs: Number((total + weight - 1n) / weight), samples: buckets.size };
}

/**
 * Compare reversal exposure during the estimated wait with the fee and the
 * price improvement at risk if a fast fill is missed. Credit is capped by the
 * unexpected move. It is never booked as income, collateral or spendable XOR.
 */
export function priceTiming(offer: FirstOffer, clock: ReturnType<typeof openingDelay>): TempoOffer {
  const { estimateMs, samples } = clock;
  assert(
    Number.isSafeInteger(estimateMs) &&
      estimateMs >= 0 &&
      estimateMs <= HOUR &&
      Number.isSafeInteger(samples) &&
      samples >= 0
  );
  const q = BigInt(offer.input),
    minimum = BigInt(offer.minimum),
    target = BigInt(offer.target!);
  const fee = BigInt(offer.fee),
    surprise = BigInt(offer.surprise);
  assert(q > 0n && minimum > 0n && target > 0n && fee > 0n && surprise >= 0n);
  const slack = minimum > target ? (q * (minimum - target)) / minimum : 0n;
  const credit = slack < surprise ? slack : surprise;
  const admitted = surprise * BigInt(estimateMs) <= fee * BigInt(HOUR) + credit * BigInt(HOUR - estimateMs);
  return { ...offer, estimateMs, samples, credit: String(credit), admitted };
}

/** Recompute the admission for each eligible size. A rejection does not create a receipt. */
export function tempoOpening(
  bid: Parameters<typeof openingArrival>[0],
  xs: readonly bigint[],
  ts: readonly bigint[],
  receipts?: readonly TempoReceipt[]
) {
  if (bid.held < bid.floor) return;
  const offer = openingArrival(bid, xs, ts);
  if (!offer) return;
  return priceTiming(offer, openingDelay(bid.at, receipts));
}
