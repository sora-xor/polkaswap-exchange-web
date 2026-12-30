/** Development-only sale forks. A feasible later full sale and a profitable
 * outcome of the actual retry policy are distinct events. */
import assert from 'node:assert/strict';
import {
  minimumExitOutput,
  salePortion,
  stagedSaleMinimum,
  stressedExitFloor,
  superSmartExitTrend,
} from '@/features/bot-trading/quote-target';
import { HOUR } from './smart-passage-model';
import type { SaleOffer } from './smart-patience-rule';
import { replacementOrigins } from './smart-replacement-model';
import { resubmitBook, resubmitPath, resubmitPaths, type ResubmitTerms } from './smart-resubmit-model';
import { futureSale, reserveProjection, salePath, type LotTerms, type Projection } from './smart-retarget-model';
import type { RemainderPath } from './smart-remainder-model';

export interface LastchanceTerms extends ResubmitTerms {
  lot: LotTerms;
}
type Path = { kind: 'whole'; market: Projection } | { kind: 'balance'; market: RemainderPath };
const policy = 'smart-v22';

/** Use the earlier matchers with a common pre-purchase cutoff, so neither
 * side gets to see any part of the current position in its follow-up. */
export function lastchancePaths(q: LastchanceTerms, xs: readonly bigint[], ts: readonly bigint[]) {
  const { at, ageMs, remainingMs, lot } = q;
  assert(
    [at, ageMs, remainingMs].every(Number.isSafeInteger) &&
      at % HOUR === 0 &&
      ageMs > 0 &&
      remainingMs > 6 * HOUR &&
      ageMs + remainingMs <= 336 * HOUR
  );
  assert(
    lot.openedAt === at - ageMs &&
      lot.history.at === q.miss.at &&
      q.miss.at < at &&
      q.miss.quotedAt <= q.miss.at &&
      q.miss.quotedAt >= lot.openedAt
  );
  assert(
    q.held > 0n &&
      q.original >= q.held &&
      q.basis === lot.principal + q.buyFee &&
      q.buyFee === lot.buyFee &&
      q.maximum === lot.maximum
  );
  assert(
    q.fee > 0n &&
      q.failed > 0n &&
      q.available >= 2n * q.fee &&
      q.minimum >= q.target &&
      q.minimum + q.proceeds > q.basis + q.failed + q.fee
  );
  const paths: { index: number; path: Path }[] = [];
  if (q.held < q.original) {
    for (const { index, path } of resubmitPaths(q, xs, ts))
      paths.push({ index, path: { kind: 'balance', market: path } });
  } else {
    assert(!q.proceeds && !q.first);
    const span = Math.ceil(remainingMs / HOUR);
    // replacementOrigins requires index + 25 < cutoff. Keep its full day
    // even for short lifetimes, and extend the embargo for longer ones.
    const cutoff = 501 - Math.ceil(ageMs / HOUR) - Math.max(0, span - 26);
    for (const index of replacementOrigins(q, xs, ts, cutoff)) {
      paths.push({ index, path: { kind: 'whole', market: reserveProjection(q, xs, ts, index, span - 1) } });
    }
  }
  return paths;
}

/** Check every later opportunity as if no additional fee had yet been paid.
 * A later credit is usable only with admissible impact, a fresh target,
 * the signed credit at inclusion and a strictly positive round trip. */
export function laterOpportunity(q: LastchanceTerms, path: Path, delay: 0 | 1) {
  const { lot, at, remainingMs } = q;
  const basis = q.basis + q.failed;
  const stress = salePortion(stressedExitFloor(lot.principal, q.buyFee), q.held, q.original) + q.fee + q.failed;
  let prior: SaleOffer | undefined = lot.purchaseDelay
    ? { at, held: q.held, cost: basis, fee: q.fee, minimum: q.minimum }
    : undefined;
  for (let h = 1; (h + delay) * HOUR < remainingMs; h++) {
    const left = remainingMs - h * HOUR;
    let minimum: bigint, receipt: bigint;
    if (path.kind === 'whole') {
      const book = path.market.book(h);
      if (!book.legal) {
        prior = undefined;
        continue;
      }
      const step = futureSale(
        { ...q, basis },
        lot,
        book,
        path.market.closes(h),
        at + h * HOUR,
        left,
        0n,
        lot.history,
        prior
      );
      prior = step.offer;
      if (!step.sign) continue;
      minimum = book.credit;
      receipt = path.market.book(h + delay).credit;
    } else {
      const book = resubmitBook(q, path.market.book(h));
      if (!book.legal || book.credit < stress) continue;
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
      const target =
        stagedSaleMinimum(timed - q.fee, q.held, q.held, q.original, q.proceeds, q.basis, policy, {
          first: q.first,
          buyFee: q.buyFee,
          ageMs,
        }) +
        q.fee +
        q.failed;
      if (book.credit < target) continue;
      minimum = book.credit;
      receipt = resubmitBook(q, path.market.book(h + delay)).credit;
    }
    if (receipt >= minimum && receipt + q.proceeds > basis + q.fee) return h;
  }
  return null;
}

/** Couple signing, skipping once and the fee-free opportunity scan on one
 * reserve path. Only a profitable immediate fill can be the final chance. */
export function lastchancePath(q: LastchanceTerms, path: Path, delay: 0 | 1) {
  assert((path.kind === 'balance') === q.held < q.original);
  const simulate = (start: 0 | 1) => {
    if (path.kind === 'whole')
      return salePath({ ...q, basis: q.basis + q.failed }, q.lot, path.market, q.at, q.remainingMs, start, delay);
    const result = resubmitPath(q, path.market, delay, !!start);
    return { ...result, failed: result.misses * q.fee };
  };
  const now = simulate(0),
    later = simulate(1);
  const immediate = now.profit && now.time === delay * HOUR;
  const next = laterOpportunity(q, path, delay);
  return {
    now,
    later,
    immediate,
    next,
    last: immediate && next === null,
    lost: immediate && !later.profit,
    rescued: !now.profit && later.profit,
  };
}
