/** Offline paired sale paths, beginning at the first retry after a failed final leg. */
import assert from 'node:assert/strict';
import {
  minimumExitOutput,
  salePortion,
  stagedSaleMinimum,
  stressedExitFloor,
  superSmartExitTrend,
} from '@/features/bot-trading/quote-target';
import type { ExitQuote } from './smart-opportunity-rule';
import { HOUR } from './smart-passage-model';
import { retryBook, type SaleMiss } from './smart-relapse-model';
import type { RemainderPath } from './smart-remainder-model';
import { reserveProjection } from './smart-retarget-model';

const policy = 'smart-v22';
export interface ResubmitTerms extends ExitQuote {
  at: number;
  ageMs: number;
  remainingMs: number;
  original: bigint;
  first: bigint;
  buyFee: bigint;
  maximum: bigint;
  proceeds: bigint;
  failed: bigint;
  miss: SaleMiss;
}

/** Sale reserves exclude our earlier partial fills. Apply the total sold exactly once. */
export function resubmitBook(q: ResubmitTerms, pool: { x: bigint; t: bigint }) {
  assert(q.original > q.held && q.held > 0n && pool.x >= 0n && pool.t >= 0n);
  const t = pool.t + q.original - q.held;
  return retryBook(q, (pool.x * pool.t) / t, t);
}

/** Find similar historical recoveries following an adverse one-hour move.
 * Only rank using data through the historical retry. Leave the whole lot out
 * of every follow-up, even when a trade has nearly its full life left. */
export function resubmitPaths(q: ResubmitTerms, xs: readonly bigint[], ts: readonly bigint[]) {
  assert(
    Number.isSafeInteger(q.ageMs) &&
      q.ageMs > 0 &&
      Number.isSafeInteger(q.remainingMs) &&
      q.remainingMs > 6 * HOUR &&
      q.ageMs + q.remainingMs <= 336 * HOUR
  );
  assert(xs.length === 503 && ts.length === 503 && xs.every((x) => x > 0n) && ts.every((t) => t > 0n));
  const m = q.miss;
  assert(
    [q.at, m.quotedAt, m.at].every(Number.isSafeInteger) &&
      q.at - q.ageMs <= m.quotedAt &&
      m.quotedAt <= m.at &&
      m.at < q.at &&
      m.minimum > 0n
  );
  assert(
    q.first > 0n &&
      q.first <= q.original - q.held &&
      q.basis > q.buyFee &&
      q.fee > 0n &&
      q.failed > 0n &&
      q.available >= 2n * q.fee
  );
  const span = Math.ceil(q.remainingMs / HOUR),
    cutoff = 501 - Math.ceil(q.ageMs / HOUR);
  const gap = Math.max(2, Math.ceil((q.at - m.quotedAt) / HOUR));
  const history = xs.map((x, i) => resubmitBook(q, { x: (q.x * x) / xs[502], t: (q.t * ts[i]) / ts[502] }));
  assert(history[502].legal && history[502].credit === q.minimum && q.minimum >= q.target);
  const move = (a: bigint, b: bigint) => ((b - a) * 10000n) / a;
  const abs = (n: bigint) => (n < 0n ? -n : n);
  const recovery = move(m.minimum, q.minimum),
    recent = move(history[501].credit || q.minimum, q.minimum);
  const candidates: { index: number; distance: bigint }[] = [];
  for (let i = Math.max(gap, 24); i + span <= cutoff; i++) {
    const start = history[i - gap],
      retry = history[i],
      last = history[i - 1];
    if (!start.legal || !retry.legal || !last.credit || history[i - gap + 1].credit >= start.credit) continue;
    const distance =
      abs(move(start.credit, retry.credit) - recovery) +
      abs(move(last.credit, retry.credit) - recent) +
      abs(move(ts[502], ts[i]));
    candidates.push({ index: i, distance });
  }
  candidates.sort((a, b) => (a.distance === b.distance ? b.index - a.index : a.distance < b.distance ? -1 : 1));
  const paths: { index: number; path: RemainderPath }[] = [];
  for (const { index } of candidates) {
    if (paths.some((p) => Math.abs(p.index - index) < Math.max(24, gap + 2))) continue;
    const { closes } = reserveProjection(q, xs, ts, index, span - 1);
    const book = (h: number) => {
      assert(Number.isSafeInteger(h) && h >= 0 && h < span);
      return { x: (q.x * xs[index + h]) / xs[index], t: (q.t * ts[index + h]) / ts[index] };
    };
    paths.push({ index, path: { book, closes } });
  }
  return paths;
}

/** Skip only the current signature when waiting. A later offer can be
 * blocked, unfilled, too late or below the newly computed hurdle. */
export function resubmitPath(q: ResubmitTerms, path: RemainderPath, delay: 0 | 1, wait: boolean) {
  const order = q.basis - q.buyFee;
  const floor = salePortion(stressedExitFloor(order, q.buyFee), q.held, q.original);
  let paid = 0n,
    misses = 0n,
    receipt = 0n,
    time = q.remainingMs;
  let signed: number | null = null,
    pending = false;
  for (let h = wait ? 1 : 0; h * HOUR < q.remainingMs && paid + q.fee <= q.available; h++) {
    const quote = resubmitBook(q, path.book(h));
    if (!h) assert(quote.legal && quote.credit === q.minimum);
    const fees = q.failed + paid + q.fee;
    if (!quote.legal || quote.credit < floor + fees) continue;
    let target = q.target;
    if (h) {
      const ageMs = q.ageMs + h * HOUR;
      const timed = minimumExitOutput(
        order,
        q.buyFee,
        q.fee,
        policy,
        q.remainingMs - h * HOUR,
        ageMs,
        true,
        0n,
        superSmartExitTrend(path.closes(h), true, policy),
        q.maximum
      );
      target =
        stagedSaleMinimum(timed - q.fee, q.held, q.held, q.original, q.proceeds, q.basis, policy, {
          first: q.first,
          buyFee: q.buyFee,
          ageMs,
        }) + fees;
    }
    if (quote.credit < target) continue;
    signed ??= h;
    h += delay;
    if (h * HOUR >= q.remainingMs) {
      pending = true;
      break;
    }
    paid += q.fee;
    const result = resubmitBook(q, path.book(h));
    if (result.credit < quote.credit) {
      misses++;
      continue;
    }
    receipt = result.credit;
    time = h * HOUR;
    break;
  }
  if (!wait) assert.equal(signed, 0, 'Original quote must be executable');
  const net = q.proceeds - q.basis - q.failed - paid;
  const cash = net + receipt;
  return {
    signed,
    pending,
    misses,
    paid,
    closed: receipt > 0n,
    profit: receipt > 0n && cash > 0n,
    cash,
    capped: net + (receipt > q.minimum ? q.minimum : receipt),
    time,
  };
}
