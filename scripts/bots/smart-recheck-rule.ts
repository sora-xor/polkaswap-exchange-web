/** Offline Smart entry timing. A watch is an unsigned comparison price, never an order. */
import assert from 'node:assert/strict';
import type { bidRisk } from './smart-latency-rule';
import { confirmsQuote } from './smart-patience-rule';
import type { RecoveryTerms } from './smart-recovery-model';
import { exitSupport } from './smart-resilience-rule';
import { waitTiming, type WaitOpening } from './smart-wait-rule';

const HOUR = 3_600_000;
type Clock = ReturnType<typeof bidRisk>;
export type EntryMode = 'now' | 'hour' | 'recheck';
export type Watch = Pick<WaitOpening, 'at' | 'minimum' | 'input' | 'fee'>;

/** Compare guaranteed DAI per XOR including both network fees. A new quote may reduce
 * principal only if the remaining economics also fit within the signing band.
 */
export function confirmsEntry(previous: Watch, current: Watch, terms: RecoveryTerms) {
  const { sellFee, slip, buyFee } = terms.costs;
  const q = BigInt(current.input),
    original = BigInt(previous.input);
  assert(q > 0n && original > 0n && buyFee > 0n && sellFee > 0n && buyFee === BigInt(current.fee));
  return (
    current.at === previous.at + HOUR &&
    q <= original &&
    current.fee === previous.fee &&
    confirmsQuote(
      BigInt(current.minimum) * (original + buyFee + sellFee),
      BigInt(previous.minimum) * (q + buyFee + sellFee),
      HOUR,
      slip
    )
  );
}

/** Use two changes in the signed DAI quote for this exact principal. Scale the
 * unfinished interval to an hour before comparing it with the slippage budget.
 */
export function entryState(offer: WaitOpening, slip: bigint) {
  const earlier = BigInt(offer.earlier),
    prior = BigInt(offer.prior),
    current = BigInt(offer.minimum);
  const elapsed = offer.elapsedMs;
  assert(earlier > 0n && prior > 0n && current > 0n && Number.isSafeInteger(elapsed) && elapsed > 0 && elapsed <= HOUR);
  const rising = prior > earlier && !confirmsQuote(earlier, prior, HOUR, slip);
  const low = prior < current ? prior : current;
  if ((prior + current - 2n * low) * BigInt(HOUR) * 10n ** 20n <= low * BigInt(elapsed) * slip)
    return rising ? 'pause' : 'quiet';
  if (current < prior) return 'reversal';
  return rising ? 'continuation' : 'shock';
}

/** Compare three predeclared policies on the same eligible quote. An unsuccessful
 * confirmation can only start a new watch. No fee, receipt or retry is synthesized.
 */
export function recheckEntry(
  mode: EntryMode,
  previous: Watch | undefined,
  offer: WaitOpening,
  xs: readonly bigint[],
  ts: readonly bigint[],
  terms: RecoveryTerms,
  clock: Clock
) {
  const q = BigInt(offer.input),
    held = BigInt(offer.minimum);
  const { buyFee, slip } = terms.costs;
  assert(mode === 'now' || mode === 'hour' || mode === 'recheck');
  assert(terms.opening && terms.remainingMs > 24 * HOUR && xs.length === 503 && ts.length === 503);
  assert(
    q > 0n && q <= BigInt(offer.limit!) && q <= terms.ceiling && held >= BigInt(offer.floor) && held <= terms.lotCap
  );
  assert(buyFee === BigInt(offer.fee) && clock.estimateMs === offer.estimateMs);
  const prior = offer.admitted ? waitTiming(offer, xs, ts, terms) : offer;
  const incumbent = prior.admitted;
  // Two positive historical half-depth sales a day apart, each settling one hour later.
  const supported = incumbent || !!exitSupport(q, held, terms.costs, xs, ts, 0n, false, 500n);
  const state = entryState(offer, slip);
  const measured = clock.denominator - 336n * BigInt(HOUR) ** 2n;
  const fast = clock.samples > 0 && !clock.failed && measured > 0n && 12n * clock.risk <= measured;
  const active = previous && offer.at === previous.at + HOUR ? previous : undefined;
  const prompt = fast || (incumbent && (state === 'quiet' || state === 'continuation'));
  const action = !supported
    ? 'pass'
    : active
      ? confirmsEntry(active, offer, terms)
        ? 'confirmed'
        : 'watch'
      : mode === 'now' || (mode === 'recheck' && prompt)
        ? 'now'
        : 'watch';
  const { at, input, minimum, fee } = offer;
  const timing = { state, fast, incumbent, action, ...(active && { from: active.at }) } as const;
  return {
    opening: { ...prior, admitted: action === 'now' || action === 'confirmed', timing },
    watch: action === 'watch' ? { at, input, minimum, fee } : undefined,
  };
}
