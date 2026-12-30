/** Offline liquidation estimates. No unresolved order, future price or stress setting is an input. */
import assert from 'node:assert/strict';
import { recoveryEvidence } from './smart-bid-model';
import { expiryBook, passage, type Liquidation } from './smart-expiry-model';
import type { RecoveryTerms } from './smart-recovery-model';

const HOUR = 3_600_000;
const WEEK = 168;
const RATE = 10n ** 20n;
type Series = readonly bigint[];

/** Price the same guaranteed DAI under native and halved sale depth. Replay a full hour
 * to inclusion even on the replacement after a paid sale failure. Absolute prices make
 * old high-price periods optimistic, so require separate support from the latest week.
 */
export function unwindForecast(q: bigint, held: bigint, xs: Series, ts: Series, terms: RecoveryTerms) {
  const { costs: c, lotCap, remainingMs, available } = terms;
  assert(q > 0n && q <= terms.ceiling && held > 0n && held <= lotCap && terms.opening && remainingMs > 24 * HOUR);
  assert(c.buyFee > 0n && c.sellFee > 0n && c.slip === RATE / 200n && available >= c.buyFee + c.sellFee);
  const position: Liquidation = {
    held,
    cost: q + c.buyFee,
    fee: c.sellFee,
    available: available - c.buyFee,
    sellRate: c.sellRate,
    remainingMs,
  };
  const estimate = (depth: 1n | 2n) => {
    const book = expiryBook(position, xs, ts, depth);
    const bases = passage(book, position, true);
    const evidence = (key: 'wait' | 'failed') =>
      recoveryEvidence(
        book,
        position.cost + c.sellFee,
        bases.map((path) => path[key])
      );
    const ordinary = evidence('wait'),
      retry = evidence('failed');
    // The last feasible origin ends at the last historical observation. Limit this
    // separate check to one week, or less when the approval expires sooner.
    const hours = Math.min(WEEK, Math.floor(remainingMs / HOUR));
    const [latest] = passage(book.slice(-hours), { ...position, remainingMs: hours * HOUR }, true);
    return { ordinary, retry, recent: latest.wait.sold, recentRetry: latest.failed.sold };
  };
  return { full: estimate(1n), half: estimate(2n) };
}

/** Sequential XYK sale. Carry the DAI already sold into the pool before pricing
 * the remainder, with separate integer fee and haircut rounding on both legs.
 */
export function splitBook(held: bigint, x: bigint, t: bigint, sellRate: bigint) {
  assert(held >= 3n && x > 0n && t > 0n && sellRate >= 0n && sellRate < RATE);
  const first = (held * 55n) / 100n,
    last = held - first;
  const remainingX = (x * t) / (t + first);
  const credit = (gross: bigint) => (((gross * (RATE - sellRate)) / RATE) * 199n) / 200n;
  return {
    first,
    last,
    firstOut: credit((first * x) / (t + first)),
    lastOut: credit((last * remainingX) / (t + held)),
    legal: first * 19n <= t && last * 19n <= t + first,
  };
}
