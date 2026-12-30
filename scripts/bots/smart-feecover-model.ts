/** Offline survival of profitable exits after a further paid, delayed sale failure. */
import assert from 'node:assert/strict';
import {
  minimumExitOutput,
  salePortion,
  stagedSaleMinimum,
  stressedExitFloor,
  superSmartExitTrend,
} from '@/features/bot-trading/quote-target';
import { settledClock } from './smart-continuation-rule';
import type { LastchanceTerms, lastchancePaths } from './smart-lastchance-model';
import { HOUR } from './smart-passage-model';
import type { SaleOffer } from './smart-patience-rule';
import { resubmitBook } from './smart-resubmit-model';
import { futureSale } from './smart-retarget-model';

type Path = ReturnType<typeof lastchancePaths>[number]['path'];
const policy = 'smart-v22';
type Treatment = 'ordinary' | 'miss' | 'observe';

/** Each hypothetical book excludes previous sales. Add prior depletion once,
 * and include all paid fees in the next signing target, even after a skip. */
export function coverOffer(
  q: LastchanceTerms,
  path: Path,
  h: number,
  paid: bigint,
  clock: LastchanceTerms['lot']['history'],
  prior?: SaleOffer
) {
  const { lot } = q;
  const at = q.at + h * HOUR,
    left = q.remainingMs - h * HOUR;
  assert(Number.isSafeInteger(h) && h > 0 && left > 0 && clock.at < at && paid >= 0n && paid + q.fee <= q.available);
  if (path.kind === 'whole') {
    const book = path.market.book(h);
    if (!book.legal) return;
    const s = futureSale(
      { ...q, basis: q.basis + q.failed },
      lot,
      book,
      path.market.closes(h),
      at,
      left,
      paid,
      clock,
      prior
    );
    return { offer: s.offer, credit: book.credit, sign: s.sign, target: s.hurdle };
  }
  const book = resubmitBook(q, path.market.book(h));
  if (!book.legal) return;
  const fees = q.fee + q.failed + paid;
  const floor = salePortion(stressedExitFloor(lot.principal, q.buyFee), q.held, q.original) + fees;
  const ageMs = q.ageMs + h * HOUR;
  const timed = minimumExitOutput(
    lot.principal,
    q.buyFee,
    q.fee,
    policy,
    left,
    ageMs,
    true,
    0n,
    superSmartExitTrend(path.market.closes(h), true, policy),
    q.maximum
  );
  const scheduled =
    stagedSaleMinimum(timed - q.fee, q.held, q.held, q.original, q.proceeds, q.basis, policy, {
      first: q.first,
      buyFee: q.buyFee,
      ageMs,
    }) + fees;
  const target = scheduled > floor ? scheduled : floor;
  return { offer: undefined, credit: book.credit, sign: book.credit >= target, target };
}

/** Reprice the first settled sale failure and every post-receipt attempt.
 * In the observer branch only the first miss is charged. Subsequent approved
 * offers are tested individually without submitting or spending the inventory. */
export function coverPath(q: LastchanceTerms, path: Path, delay: 0 | 1, wait: boolean, action: Treatment) {
  assert((path.kind === 'whole') === (q.held === q.original) && q.fee > 0n && q.available >= 2n * q.fee);
  const receipt = (h: number) => (path.kind === 'whole' ? path.market.book(h) : resubmitBook(q, path.market.book(h)));
  const current = receipt(0);
  assert(current.legal && current.credit === q.minimum && q.minimum >= q.target);
  const cost = q.basis + q.failed;
  let prior: SaleOffer | undefined = q.lot.purchaseDelay
    ? { at: q.at, held: q.held, cost, fee: q.fee, minimum: q.minimum }
    : undefined;
  let clock = q.lot.history,
    paid = 0n,
    failed = 0n,
    received = 0n;
  let first: number | null = null,
    missAt: number | null = null,
    retry: number | null = null,
    time = q.remainingMs,
    pending = false;
  let opportunity: number | null = null;
  for (let h = wait ? 1 : 0; h * HOUR < q.remainingMs && paid + q.fee <= q.available; h++) {
    let minimum = q.minimum;
    if (h) {
      const next = coverOffer(q, path, h, paid, clock, prior);
      prior = next?.offer;
      if (!next?.sign) continue;
      minimum = next.credit;
    }
    first ??= h;
    if (missAt !== null) retry ??= h;
    if ((h + delay) * HOUR >= q.remainingMs) {
      pending = true;
      break;
    }
    const result = receipt(h + delay);
    if (action === 'observe' && missAt !== null) {
      if (result.credit >= minimum && q.proceeds + result.credit > cost + paid + q.fee) {
        opportunity = h;
        break;
      }
      continue;
    }
    const signed = h;
    h += delay;
    paid += q.fee;
    if ((action !== 'ordinary' && signed === first) || result.credit < minimum) {
      failed += q.fee;
      missAt ??= h;
      clock = settledClock(clock, q.at + signed * HOUR, q.at + h * HOUR);
      prior = undefined;
      continue;
    }
    received = result.credit;
    time = h * HOUR;
    break;
  }
  const cash = q.proceeds + received - cost - paid;
  return {
    first,
    missAt,
    retry,
    opportunity,
    pending,
    closed: received > 0n,
    profit: received > 0n && cash > 0n,
    cash,
    paid,
    failed,
    time,
  };
}

/** Stress each choice at its own first settled signature, including natural
 * misses only once. A later recovered profit and a surviving original
 * profit are different labels when the ordinary path lost money. */
export function coverChoice(q: LastchanceTerms, path: Path, delay: 0 | 1, wait: boolean) {
  const ordinary = coverPath(q, path, delay, wait, 'ordinary');
  const stress = coverPath(q, path, delay, wait, 'miss');
  const scan = coverPath(q, path, delay, wait, 'observe');
  assert(ordinary.first === stress.first && stress.first === scan.first && scan.missAt === stress.missAt);
  assert(scan.retry === stress.retry);
  return {
    ordinary,
    stress,
    available: scan.opportunity !== null,
    survived: ordinary.profit && stress.profit,
    lost: ordinary.profit && !stress.profit,
    forced: stress.missAt !== null,
  };
}
