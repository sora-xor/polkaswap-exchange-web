/** Chronological selection and combinatorial sensitivity analysis for fixed 14-day Smart grants. */
import assert from 'node:assert/strict';
import {
  CAPITAL,
  CASH,
  HOUR,
  HOURS,
  POLICIES,
  PRIOR,
  type Grant,
  type Result,
  type Scenario,
} from './smart-validation-replay';

export const EMBARGO_HOURS = 24;
export const OBJECTIVES = ['balanced', 'cautious', 'direct'] as const;
type Objective = (typeof OBJECTIVES)[number];
export const HOLD = -1;

/** Only for labeling a decision after the model has been fitted. */
export function policyName(index: number) {
  assert(Number.isInteger(index) && index >= HOLD && index < POLICIES.length);
  return index === HOLD ? 'hold-xor' : POLICIES[index];
}

/** Reject training if even the earliest review close touches a held-out interval.
 * Each information interval is [start − 502h, start + 336h). Exact 24-hour
 * separation is allowed. Combinatorial splits may use later disjoint data.
 */
export function trainingRows(rows: readonly Grant[], test: readonly Grant[], chronological: boolean): Grant[] {
  assert(test.length > 0);
  const separation = (PRIOR + HOURS + EMBARGO_HOURS) * HOUR;
  return rows.filter((row) =>
    test.every((held) => {
      const delta = held.startMs - row.startMs;
      return delta >= separation || (!chronological && delta <= -separation);
    })
  );
}

/** Amounts are in base units. Rank with an integer common denominator of
 * 24. Losses cost twice as much as gains. Neither turnover nor failure to
 * liquidate earns a credit. Drawdown is a fraction of the starting allocation.
 */
export function utility(row: Grant, policy: number, rule: Objective): bigint {
  if (policy === HOLD) return 0n;
  const results = row.reviews[policy].results;
  if (rule === 'direct') return 24n * results.direct.cash;
  const value = ({ cash, drawdown }: Result) =>
    4n * (cash < 0n ? 2n * cash : cash) - (rule === 'balanced' ? 1n : 2n) * drawdown * (CAPITAL / 10000n);
  return 3n * value(results.direct) + value(results.delay) + value(results.half) + value(results.fees);
}

/** Use earlier rows only. Cash wins a zero tie, then the older release wins a policy tie. */
export function fitPolicy(rows: readonly Grant[], rule: Objective) {
  let best = 0n;
  let policy = HOLD;
  for (let p = 0; p < POLICIES.length; p++) {
    const score = rows.reduce((sum, row) => sum + utility(row, p, rule), 0n);
    if (score > best) {
      policy = p;
      best = score;
    }
  }
  return policy;
}

/** Reject duplicate or overlapping labels and incomplete candidate rows. */
function validateCalendar(primary: readonly Grant[]) {
  for (const [i, row] of primary.entries()) {
    assert(Number.isSafeInteger(row.startMs) && row.startMs % HOUR === 0);
    assert(i === 0 || row.startMs - primary[i - 1].startMs >= HOURS * HOUR, 'Overlapping or unordered test grants');
    assert.equal(row.reviews.length, POLICIES.length);
  }
}

/** A fold audit never includes hypothetical scores from its test grant. */
function trainingAudit(train: readonly Grant[]) {
  return {
    dailyRows: train.length,
    accepted: train.filter((row) => row.reviews.at(-1)?.review === 'accepted').length,
    first: train.length ? new Date(train[0].startMs).toISOString() : null,
    lastExclusive: train.length ? new Date(train[train.length - 1].startMs + HOURS * HOUR).toISOString() : null,
  };
}

/** Refit each scoring rule inside each expanding training set. Reuse the
 * chosen rule, never inner weights or an inner fold's selected strategy.
 */
export function walkForward(daily: readonly Grant[]) {
  assert(
    daily.every(
      (g, i) =>
        g.reviews.length === POLICIES.length &&
        Number.isSafeInteger(g.startMs) &&
        (!i || g.startMs > daily[i - 1].startMs)
    ),
    'Malformed training calendar'
  );
  const primary = daily.filter((row) => row.phase === 0);
  validateCalendar(primary);
  assert.equal(primary.length, 14);
  return primary.slice(-4).map((test) => {
    const train = trainingRows(daily, [test], true);
    const inner = train.filter((row) => row.phase === 0).slice(-3);
    assert.equal(inner.length, 3);
    const scores = OBJECTIVES.map(() => 0n);
    const folds = inner.map((validation) => {
      const earlier = trainingRows(train, [validation], true);
      assert(earlier.length > 0);
      const picks = OBJECTIVES.map((rule, i) => {
        const policy = fitPolicy(earlier, rule);
        scores[i] += utility(validation, policy, 'balanced');
        return policyName(policy);
      });
      return { test: new Date(validation.startMs).toISOString(), train: trainingAudit(earlier), picks };
    });
    const winner = scores.reduce((best, score, i) => (score > scores[best] ? i : best), 0);
    const rule = OBJECTIVES[winner];
    const policy = fitPolicy(train, rule);
    return {
      test,
      policy,
      audit: {
        test: new Date(test.startMs).toISOString(),
        train: trainingAudit(train),
        inner: folds,
        innerUtilityUnits24: scores.map(String),
        rule,
        selected: policyName(policy),
      },
    };
  });
}

/** Map all 21 two-group test sets to six complete paths. Assign test
 * occurrences in split order for each group. Every held-out group in every
 * split appears once, and every path scores all seven groups exactly once.
 */
export function combinatorial(primary: readonly Grant[]) {
  validateCalendar(primary);
  assert.equal(primary.length, 14);
  const groups = Array.from({ length: 7 }, (_, i) => primary.slice(2 * i, 2 * i + 2));
  const uses = groups.map(() => 0);
  const paths = Array.from({ length: 6 }, () => Array<number>(14).fill(NaN));
  const splits: Array<{ groups: number[]; paths: number[]; training: number[]; accepted: number; selected: string }> =
    [];
  for (let i = 0; i < groups.length; i++)
    for (let j = i + 1; j < groups.length; j++) {
      const test = [...groups[i], ...groups[j]];
      const train = trainingRows(primary, test, false);
      const policy = fitPolicy(train, 'balanced');
      const assignments = [i, j].map((group) => {
        const path = uses[group]++;
        paths[path][2 * group] = paths[path][2 * group + 1] = policy;
        return path;
      });
      splits.push({
        groups: [i, j],
        paths: assignments,
        training: train.map((row) => primary.indexOf(row)),
        accepted: train.filter((row) => row.reviews.at(-1)?.review === 'accepted').length,
        selected: policyName(policy),
      });
    }
  assert(uses.every((n) => n === 6) && paths.every((path) => path.every(Number.isInteger)));
  return { splits, paths };
}

/** Retrieve a single recorded test result. A model abstention is separate from a refused review. */
export function decision(row: Grant, policy: number, scenario: Scenario) {
  if (policy === HOLD) return { review: 'hold', result: CASH };
  const review = row.reviews[policy];
  return { review: review.review, result: review.results[scenario] };
}
