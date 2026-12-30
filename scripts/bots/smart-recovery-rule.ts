/** A conservative, paired sizing decision for offline Smart. No settlement schedule enters this module. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { searchSteps } from '@/features/bot-trading/drawdown-budget';
import { projectPosition, recoveryPaths, type RecoveryTerms } from './smart-recovery-model';

const HOUR = 3_600_000;
const TERM = 336n;

/** Include the cash limit after one more failed exit as well as the smallest economic size and approved ceiling. */
export function recoverySizes(
  terms: RecoveryTerms,
  base: bigint,
  tail: bigint,
  thin: boolean,
  cash: bigint,
  peak: bigint
) {
  const {
    ceiling,
    opening,
    costs: { buyFee, sellFee },
  } = terms;
  assert(ceiling > 0n && base > 0n && peak >= cash && cash > 0n);
  const steps = searchSteps('smart-v22', opening, tail, thin);
  const minimum = 5n * (buyFee + sellFee);
  const low = (minimum * steps + base - 1n) / base;
  const smallest = (base * (low < steps / 2n ? steps / 2n : low)) / steps;
  const room = cash - (peak * 8720n + 9999n) / 10000n - buyFee - sellFee;
  const afterRetry = room > 0n ? (base * (((room + 1n) * steps - 1n) / base)) / steps : 0n;
  assert(ceiling >= minimum);
  return [ceiling, ...new Set([afterRetry, smallest].filter((q) => q >= smallest && q < ceiling && q <= base))];
}

type Projection = ReturnType<typeof projectPosition>;
type Scores = { q: bigint; paths: Projection[][] };
const cache = new Map<string, Scores[]>();

/** Reject weak alternatives if deleting a single path reverses the estimated improvement. */
export function recoveryDecision(scores: Scores[], lagMass: bigint, totalMass: bigint, fee: bigint, capital: bigint) {
  assert(scores.length > 0 && totalMass > 0n && lagMass >= 0n && lagMass <= totalMass && fee > 0n && capital > 0n);
  const count = scores[0].paths.length;
  assert(count >= 2);
  const reports = scores.map(({ q, paths }) => {
    assert(q > 0n && paths.length === count && paths.every((row) => row.length === 4));
    // Every depth and clock gets a separate optimistic mean, dropping its worst historical start.
    const branches = [0, 1, 2, 3].map((k) => {
      const values = paths.map((row) => row[k]);
      const net = values.reduce((n, v) => n + v.net, 0n);
      const low = values.reduce((n, v) => (n < v.net ? n : v.net), values[0].net);
      const sum = (field: 'recovered' | 'open' | 'failedBuys' | 'failedSells' | 'hours') =>
        values.reduce((n, v) => n + v[field], 0);
      return {
        net: String(net),
        bestOmission: String(net - low),
        recovered: sum('recovered'),
        open: sum('open'),
        failedBuys: sum('failedBuys'),
        failedSells: sum('failedSells'),
        hours: sum('hours'),
      };
    });
    // Retain the full product through comparison. Area is a sum of positive deficits in XOR-hours.
    const utilities = paths.map((row) =>
      row.reduce((u, v, k) => {
        const weight = k < 2 ? totalMass - lagMass : lagMass;
        const timeCharge = v.area + BigInt(v.hours) * fee;
        return u + weight * ((TERM * v.net - timeCharge) * capital - TERM * v.shortfall * v.shortfall);
      }, 0n)
    );
    return { q, utilities, report: { input: String(q), branches } };
  });
  // Hold cash only if every feasible size loses even under the best of the four execution assumptions.
  const veto = reports.every((r) => r.report.branches.every((b) => BigInt(b.bestOmission) <= 0n));
  let selected = reports[0],
    best = 0n;
  for (const r of reports.slice(1)) {
    const gain = r.utilities.map((v, i) => v - reports[0].utilities[i]);
    const robust = gain.reduce((s, v) => s + v, 0n) - gain.reduce((m, v) => (m > v ? m : v), 0n);
    if (robust > best) {
      best = robust;
      selected = r;
    }
  }
  return {
    amount: veto ? 0n : selected.q,
    forecast: {
      origins: count,
      lagMass: String(lagMass),
      totalMass: String(totalMass),
      alternatives: reports.map((r) => r.report),
      veto,
    },
  };
}
export type RecoveryForecast = ReturnType<typeof recoveryDecision>['forecast'];

/** Repeated historical clocks may reuse only identical projections. Lag weights are applied outside the cache. */
export function recoveryOrder(
  terms: RecoveryTerms,
  sizes: bigint[],
  xs: readonly bigint[],
  ts: readonly bigint[],
  count: number,
  totalMs: number,
  capital: bigint
) {
  assert(
    Number.isSafeInteger(count) &&
      count >= 0 &&
      Number.isSafeInteger(totalMs) &&
      totalMs >= 0 &&
      totalMs <= count * HOUR
  );
  assert(sizes.length > 0 && sizes[0] === terms.ceiling);
  const key = createHash('sha256')
    .update(JSON.stringify(terms, (_, v) => (typeof v === 'bigint' ? String(v) : v)))
    .update('|' + sizes.join(',') + '|' + xs.join(',') + '|' + ts.join(','))
    .digest('hex');
  let scores = cache.get(key);
  if (!scores) {
    const paths = recoveryPaths(terms, xs, ts);
    scores = sizes.map((q) => ({
      q,
      paths: paths.map((p) => [
        projectPosition(terms, q, p, 0, 1n),
        projectPosition(terms, q, p, 0, 2n),
        projectPosition(terms, q, p, 1, 1n),
        projectPosition(terms, q, p, 1, 2n),
      ]),
    }));
    if (cache.size >= 4096) cache.clear();
    cache.set(key, scores);
  }
  return recoveryDecision(
    scores,
    BigInt(totalMs + HOUR / 2),
    BigInt(count + 1) * BigInt(HOUR),
    terms.costs.sellFee,
    capital
  );
}
