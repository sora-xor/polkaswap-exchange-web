/** Offline estimates for signing, conditional settlement, and spendable XOR.
 * Keep the path that produced the signal for both branches of the exit calculation.
 */
import assert from 'node:assert/strict';
import { compareBids, settleBid } from './smart-defer-model';
import { jointOrigins } from './smart-joint-model';
import { nextTiming } from './smart-next-model';
import { trailingBid } from './smart-patience-rule';
import type { RecoveryTerms } from './smart-recovery-model';
import { receiptModel, signingModel, type SplitBid } from './smart-split-access';
import { HOUR } from './smart-window-model';

type Series = readonly bigint[];
type Evidence = ReturnType<ReturnType<typeof receiptModel>>;
type Leg = ReturnType<typeof settleBid>;
type Cost = ReturnType<typeof compareBids>;
const hour = BigInt(HOUR);

/** Partition delayed probability mass without counting a no-signature as
 * either a fill or a failed buy. Integer weights sum exactly to the measured lag.
 */
export function receiptWeights(sample: Evidence | null, lag: bigint) {
  assert(lag > 0n && lag <= hour);
  if (!sample) return { stale: 0n, excess: 0n };
  const { days, stale, excess } = sample;
  assert([days, stale, excess].every((x) => Number.isSafeInteger(x) && x >= 0) && stale + excess <= days && days <= 21);
  const total = BigInt(days + 2);
  const miss = (lag * BigInt(stale + 1) + total - 1n) / total;
  return { stale: miss, excess: (lag * BigInt(excess)) / total };
}

/** Conditional fill uses only signed probability mass, before any reporting truncation. */
export function splitTiming(rows: Parameters<typeof nextTiming>[0], horizon: number) {
  const timing = nextTiming(rows, horizon);
  const signed = rows.reduce((n, r) => n + (r.sign === null ? 0n : r.weight), 0n);
  return {
    ...timing,
    summary: { ...timing.summary, conditionalBps: signed ? Number((10000n * timing.filled) / signed) : null },
  };
}

/** The fee budget for opening risk includes stranded principal, paid buy misses
 * and failed sales. Bound their combined expectation by one sale fee. Require
 * robust cash under both the separate fill model and the actual analogue receipts.
 */
export function splitDecision(value: Cost, paired: Cost, fee: bigint, sooner: boolean, replacement: boolean) {
  assert(fee > 0n);
  const safe = (v: Cost) =>
    BigInt(v.now.trimmed) > 0n &&
    BigInt(v.robustNow) > 0n &&
    v.now.winBps > 5000 &&
    v.now.winBps >= v.later.winBps &&
    BigInt(v.now.debit) <= fee;
  return {
    enter: sooner && safe(value) && safe(paired),
    wait: replacement && value.wait && paired.wait,
  };
}

/** Price the full delayed book as a sensitivity alongside the independent
 * transition estimate. A modeled success uses only the guaranteed DAI. A miss
 * burns one buy fee. The immediate clock is shared and carries no fill risk.
 */
export function splitForecast(q: SplitBid, xs: Series, ts: Series, terms: RecoveryTerms) {
  assert(Number.isSafeInteger(q.estimateMs) && q.estimateMs > 0 && q.estimateMs <= HOUR);
  const horizon = terms.remainingMs,
    late = BigInt(q.estimateMs);
  const origins = jointOrigins(q, xs, ts, { ...terms, remainingMs: Math.ceil(horizon / HOUR) * HOUR });
  const signing = signingModel(q, xs, ts, terms);
  const receipt = receiptModel(q, xs, ts, terms);
  const { buyFee, sellFee } = terms.costs;
  const paths = origins.map((origin) => {
    const cache: { x: bigint; t: bigint }[] = [];
    const book = (h: number) => {
      assert(h >= 0 && origin + h < 502 && h * HOUR < horizon);
      return (cache[h] ??= { x: (terms.x * xs[origin + h]) / xs[origin], t: (terms.t * ts[origin + h]) / ts[origin] });
    };
    const order = (sign: number | null) => {
      const sample = sign === null ? null : receipt(book, origin, sign);
      const { stale, excess } = receiptWeights(sample, late);
      const loss = (open: boolean): Leg => ({
        sign,
        stale: !open,
        open,
        cash: -buyFee - (open ? q.input : 0n),
        retries: 0,
      });
      const price = (depth: 1n | 2n, lag: 0 | 1, protectedFill: boolean) => {
        if (sign !== null && lag && !protectedFill) {
          const { x, t } = book(sign + 1);
          if (trailingBid(q.input, x, t, terms.costs) > terms.lotCap) return loss(true);
        }
        return settleBid(
          q,
          terms,
          (h) => book(protectedFill && sign !== null && h === sign + 1 ? sign : h),
          sign,
          lag,
          depth
        );
      };
      const pair = (lag: 0 | 1, protect: boolean) => ({ full: price(1n, lag, protect), half: price(2n, lag, protect) });
      const guaranteed = pair(1, true);
      const immediate = late < hour ? pair(0, false) : undefined;
      const delayed = pair(1, false);
      const at = (w: bigint) => {
        if (w < stale + excess) {
          const leg = loss(w >= stale);
          return { full: leg, half: leg };
        }
        return guaranteed;
      };
      return { immediate, delayed, at, stale, edge: stale + excess, days: sample?.days ?? null };
    };
    const sign = signing(book);
    const now = order(0),
      later = order(sign);
    // Common quantiles preserve both marginal probabilities. Each origin still
    // receives one vote when discarding the most profitable path.
    const cuts = [0n, now.stale, now.edge, later.stale, later.edge, late].sort((a, b) => Number(a - b));
    const first =
      now.immediate && later.immediate
        ? [{ weight: hour - late, lag: 0 as const, now: now.immediate, later: later.immediate }]
        : [];
    const conditioned = [
      ...first,
      ...cuts.slice(1).flatMap((end, i) => {
        const at = cuts[i];
        return end > at ? [{ weight: end - at, lag: 1 as const, now: now.at(at), later: later.at(at) }] : [];
      }),
    ];
    const paired = [...first, { weight: late, lag: 1 as const, now: now.delayed, later: later.delayed }];
    return { conditioned, paired, days: later.days };
  });
  const timing = (key: 'now' | 'later') =>
    splitTiming(
      paths.flatMap(({ conditioned }) =>
        conditioned.map((row) => {
          const { sign, stale } = row[key].full;
          return { sign, stale, lag: row.lag, weight: row.weight };
        })
      ),
      horizon
    );
  const now = timing('now'),
    later = timing('later');
  const depth = (key: 'full' | 'half') => {
    const evaluate = (which: 'conditioned' | 'paired') => {
      const branches = paths.map((p) =>
        p[which].map(({ weight, now, later }) => ({ weight, pair: { now: now[key], later: later[key] } }))
      );
      const value = compareBids(branches, sellFee);
      const risk = branches
        .flat()
        .reduce(
          (sum, { weight, pair: { now: v } }) =>
            sum + weight * (v.open ? -v.cash : (v.stale ? buyFee : 0n) + BigInt(v.retries) * sellFee),
          0n
        );
      return { value, risk };
    };
    const { value, risk } = evaluate('conditioned'),
      raw = evaluate('paired');
    const choice = splitDecision(
      value,
      raw.value,
      sellFee,
      now.restricted < later.restricted,
      2n * later.filled > later.mass && later.filled >= now.filled
    );
    return {
      ...value,
      ...choice,
      enter: choice.enter && risk <= now.mass * sellFee && raw.risk <= now.mass * sellFee,
      risk: String(risk / now.mass),
      pairedRisk: String(raw.risk / now.mass),
      pairedDelta: raw.value.delta,
    };
  };
  const days = paths.flatMap((p) => (p.days === null ? [] : [p.days]));
  return {
    paths: paths.length,
    signedPaths: days.length,
    unsupported: days.filter((d) => !d).length,
    now: now.summary,
    later: later.summary,
    full: depth('full'),
    half: depth('half'),
  };
}
