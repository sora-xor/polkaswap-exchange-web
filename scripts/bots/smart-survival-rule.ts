/** Development-only whole-sale survival at the signed minimum. All amounts are integer base units. */
import assert from 'node:assert/strict';
import type { ExitQuote } from './smart-opportunity-rule';
import type { SurvivalMode } from './smart-survival-validation';

const HOUR = 3600000n;
const RATE = 10n ** 20n;
const BPS = 10000n;
const END = 502;
const DAY = 24;
const NEIGHBORS = 22; // ceiling of the square root of 476 complete two-step examples
type Book = { x: bigint; t: bigint };
type Path = { index: number; next: bigint; legal: boolean; last: bigint };

/** Exact XOR credit for an unchanged DAI lot at the 50 bp signed haircut. */
function credit(q: ExitQuote, { x, t }: Book) {
  const net = (((q.held * x) / (q.held + t)) * (RATE - q.sellRate)) / RATE;
  return (net * 9950n) / BPS;
}

/** Use relative moves from the origin of each example on the current visible reserves.
 * The impact check governs a new signature. An outstanding order must meet its signed floor.
 */
export function salePaths(q: ExitQuote, xs: readonly bigint[], ts: readonly bigint[]) {
  assert(xs.length === END + 1 && ts.length === END + 1 && xs.every((x) => x > 0n) && ts.every((t) => t > 0n));
  assert(q.x > 0n && q.t >= 19n * q.held && q.held > 0n && q.sellRate >= 0n && q.sellRate < RATE);
  assert(credit(q, q) === q.minimum && q.minimum > 0n, 'Wrong signed sale');
  const value = xs.map((x, i) => credit(q, { x: (x * q.x) / xs[END], t: (ts[i] * q.t) / ts[END] }));
  if (value.some((v) => !v)) return [];
  const move = (i: number, n: number) => ((value[i] - value[i - n]) * BPS) / value[i - n];
  const abs = (v: bigint) => (v < 0n ? -v : v);
  const hour = move(END, 1),
    day = move(END, DAY);
  const candidates: { i: number; distance: bigint }[] = [];
  for (let i = DAY; i + 2 < END; i++) {
    const distance = abs(move(i, 1) - hour) + abs(move(i, DAY) - day);
    candidates.push({ i, distance });
  }
  candidates.sort((a, b) => (a.distance === b.distance ? b.i - a.i : a.distance < b.distance ? -1 : 1));
  const paths: Path[] = [];
  for (const { i } of candidates) {
    if (paths.some((p) => Math.abs(p.index - i) <= 2)) continue;
    const book = (j: number) => ({ x: (q.x * xs[j]) / xs[i], t: (q.t * ts[j]) / ts[i] });
    const next = book(i + 1);
    paths.push({ index: i, next: credit(q, next), legal: next.t >= 19n * q.held, last: credit(q, book(i + 2)) });
    if (paths.length === NEIGHBORS) break;
  }
  assert.equal(paths.length, NEIGHBORS);
  return paths;
}

/** Price the cost of giving up a successful sale and the fees saved by avoiding stale ones.
 * No credit for speculative price improvement from a wait. Unfilled inventory earns zero.
 */
export function survivalDecision(mode: SurvivalMode, q: ExitQuote, paths: readonly Path[], previousWait: boolean) {
  assert(['survival', 'survivalRate', 'survivalCost'].includes(mode));
  assert(Number.isSafeInteger(q.lagMs) && q.lagMs > 0 && q.lagMs <= Number(HOUR));
  const slow = BigInt(q.lagMs),
    fast = HOUR - slow;
  const basis = q.basis + q.fee;
  assert(
    q.basis > 0n &&
      q.fee > 0n &&
      q.available >= 2n * q.fee &&
      q.minimum > basis &&
      q.minimum >= q.target &&
      q.target > 0n
  );
  const min = (a: bigint, b: bigint) => (a < b ? a : b);
  let stale = 0,
    laterStale = 0,
    expires = 0,
    saving = 0n,
    best = 0n;
  for (const p of paths) {
    assert(p.next >= 0n && p.last >= 0n);
    const survives = p.next >= q.minimum;
    const fresh = p.legal && p.next >= q.target && p.next > basis;
    const laterFails = fresh && p.last < p.next;
    if (!survives) stale++;
    if (laterFails) laterStale++;
    if (!fresh) expires++;
    const now = survives ? p.next - basis : -q.fee;
    const later = !fresh ? 0n : laterFails ? -q.fee : p.last - basis;
    const prompt = q.minimum - basis;
    const promptWait = fresh ? p.next - basis : 0n;
    const gain = slow * (min(later, survives ? now : 0n) - now) + fast * (min(promptWait, prompt) - prompt);
    saving += gain;
    if (gain > best) best = gain;
  }
  const mass = HOUR * BigInt(paths.length);
  const failures = BigInt(stale) * slow;
  const rate = failures * 2n > mass;
  const cost = saving > 0n;
  const combined = rate && saving > best;
  const signal = mode === 'survivalRate' ? rate : mode === 'survivalCost' ? cost : combined;
  return {
    mode,
    paths: paths.length,
    stale,
    laterStale,
    expires,
    lagMs: q.lagMs,
    feeBasis: String(q.basis),
    available: String(q.available),
    surviveBps: mass ? Number(((mass - failures) * BPS) / mass) : null,
    expectedSaving: String(mass ? saving / mass : 0n),
    trimmedSaving: String(paths.length > 1 ? (saving - best) / (mass - HOUR) : 0n),
    rate,
    cost,
    combined,
    previousWait,
    wait: signal && !previousWait,
  };
}

/** Only an eligible and profitable whole-lot quote can reach this policy. */
export function survivalQuote(
  mode: SurvivalMode,
  q: ExitQuote,
  xs: readonly bigint[],
  ts: readonly bigint[],
  previousWait: boolean
) {
  const paths = salePaths(q, xs, ts);
  return { ...survivalDecision(mode, q, paths, previousWait), indices: paths.map((p) => p.index) };
}
