/** Comparison of what a test plan expects with what the chain did. */

/**
 * - `as expected`: every check holds.
 * - `deviates`: at least one check does not hold. A finding, never a reason to change the check.
 * - `not arranged`: the situation could not be produced, so nothing was tested.
 */
export type Verdict = 'as expected' | 'deviates' | 'not arranged';

export interface Check {
  what: string;
  expected: string;
  observed: string;
  ok: boolean;
}

const text = (value: unknown): string => {
  if (typeof value === 'string' || typeof value === 'bigint') return value.toString();
  return JSON.stringify(value, (_, part) => (typeof part === 'bigint' ? part.toString() : part)) ?? 'undefined';
};

/** Exact comparison. Objects are equal when their JSON text is equal, with `bigint` written as digits. */
export function equal(what: string, expected: unknown, observed: unknown): Check {
  return { what, expected: text(expected), observed: text(observed), ok: text(expected) === text(observed) };
}

/** A condition that is not an equality. `expected` says it in words. */
export function holds(what: string, expected: string, observed: unknown, ok: boolean): Check {
  return { what, expected, observed: text(observed), ok };
}

/** Verdict over all checks of a step. A step without any check has tested nothing. */
export function judge(checks: readonly Check[]): Verdict {
  if (!checks.length) return 'not arranged';
  return checks.every(({ ok }) => ok) ? 'as expected' : 'deviates';
}
