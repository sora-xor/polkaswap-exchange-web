/** Paper-only opening and post-failure decisions. The original quote and balance guards remain binding. */
import assert from 'node:assert/strict';
import { expiryBook } from './smart-expiry-model';
import type { ExitQuote } from './smart-opportunity-rule';
import { HOUR, passageTracks } from './smart-passage-model';
import { recoveryDepth, retryEvidence } from './smart-rebound-model';
import type { ReboundMode } from './smart-rebound-validation';
import type { RecoveryTerms } from './smart-recovery-model';
import type { screenOpening } from './smart-unwind-rule';
import { bidAccess } from './smart-window-model';

type Series = readonly bigint[];
type Offer = ReturnType<typeof screenOpening>;

/** Only stable or paused discounts with a non-decreasing signed quote can use the extra entry route. */
export function reboundOpening(mode: ReboundMode, offer: Offer, xs: Series, ts: Series, terms: RecoveryTerms) {
  assert(['rebound', 'reboundEntry', 'reboundRetry'].includes(mode) && terms.opening);
  if (mode === 'reboundRetry' || offer.admitted || terms.remainingMs <= 24 * HOUR) return offer;
  const held = BigInt(offer.minimum),
    input = BigInt(offer.input);
  if (!['quiet', 'pause'].includes(offer.timing.state) || held < BigInt(offer.prior)) return offer;
  const { buyFee, sellFee, sellRate, slip } = terms.costs;
  assert(
    slip === 5n * 10n ** 17n &&
      buyFee === BigInt(offer.fee) &&
      input <= BigInt(offer.limit!) &&
      held >= BigInt(offer.floor)
  );
  const access = bidAccess(input, held, terms, xs, ts, offer.elapsedMs, offer.estimateMs);
  const position = {
    held,
    cost: input + buyFee,
    fee: sellFee,
    available: terms.available - buyFee,
    sellRate,
    remainingMs: terms.remainingMs,
  };
  const depth = (d: 1n | 2n) => recoveryDepth(expiryBook(position, xs, ts, d), position, access, buyFee);
  const full = depth(1n),
    half = depth(2n);
  const add = access.examples > 0 && access.fill > access.missed && full.supported && half.supported;
  return {
    ...offer,
    admitted: add,
    rebound: {
      mode,
      add,
      full,
      half,
      examples: access.examples,
      fillBps: Number((10000n * access.fill) / (access.fill + access.missed)),
    },
  };
}

/** At most one skipped signature per purchased lot. Model only a funded, whole, profitable retry
 * following an actual paid sale failure. A failed buy alone never unlocks this choice.
 */
export function reboundRetry(
  mode: ReboundMode,
  q: ExitQuote,
  xs: Series,
  ts: Series,
  remainingMs: number,
  misses: number,
  waited: boolean
) {
  assert(Number.isSafeInteger(misses) && misses > 0);
  const tracks = passageTracks(q, xs, ts, remainingMs);
  const evidence = retryEvidence(q, tracks, remainingMs);
  return {
    mode,
    misses,
    waited,
    remainingMs,
    basis: String(q.basis),
    available: String(q.available),
    lagMs: q.lagMs,
    ...evidence,
    wait: mode !== 'reboundEntry' && !waited && evidence.defer,
  };
}
