// @vitest-environment node
/** Receipt status cannot determine whether the original signature was a partial sale. */
import { expect, it } from 'vitest';
import { HOUR } from '../../../../scripts/bots/smart-passage-model';
import {
  gradeSignatures,
  remainingCredit,
  signedRisk,
  protectionReason,
} from '../../../../scripts/bots/smart-replacement-coverage';

it('keeps partial, remaining and high-impact sales out of ordinary retries and prioritizes expiry', () => {
  expect(protectionReason(6, true, false, 1n, 19n, 300n, false)).toBe('expiry');
  expect(protectionReason(7, true, false, 1n, 19n, 300n, false)).toBe('partial');
  expect(protectionReason(7, false, true, 1n, 19n, 300n, false)).toBe('remainder');
  expect(protectionReason(7, false, false, 1n, 19n, 300n, false)).toBe('impact');
  expect(protectionReason(7, false, false, 1n, 19n, 500n, true)).toBe('eligible');
  expect(protectionReason(7, false, false, 1n, 19n, 500n, false)).toBe('other');
  expect(() => protectionReason(0, false, false, 1n, 19n, 300n, false)).toThrow();
});
const leg = { input: 1000n, sold: 1000n, rate: 0n, depth: 25n };
const series = Array<bigint>(503).fill(100000n);

it('depletes the stressed reserves by the previous leg before repricing the remaining amount', () => {
  expect(remainingCredit(leg, 100000n, 100000n)).toBe(885n);
  expect(remainingCredit({ ...leg, sold: 0n }, 100000n, 100000n)).toBe(956n);
  expect(() => remainingCredit({ ...leg, sold: -1n }, 100000n, 100000n)).toThrow();
});
it('excludes historical follow-up reaching the first miss and checks the actual signature', () => {
  const xs = series.slice();
  xs[455] = 90000n;
  xs[479] = 80000n;
  const r = signedRisk(leg, xs, series, 885n, 23, HOUR / 2);
  expect(r).toMatchObject({ days: 19, misses: 1, fillBps: 9736, delayedBps: 9473 });
  expect(signedRisk(leg, xs, series, 885n, 22, HOUR).misses).toBe(2);
  expect(signedRisk(leg, xs, series, 885n, 480, HOUR).fillBps).toBeNull();
  expect(() => signedRisk(leg, xs, series, 886n, 23, HOUR)).toThrow();
  expect(() => signedRisk(leg, xs.concat(1000n), series, 885n, 23, HOUR)).toThrow();
});
it('scores paid signatures by hour and excludes unobserved receipts', () => {
  const risk = signedRisk(leg, series, series, 885n, 1, HOUR);
  const a = { at: HOUR, status: 'filled', risk };
  expect(
    gradeSignatures([a, a, { ...a, at: 2 * HOUR, status: 'failed' }, { ...a, at: 3 * HOUR, status: 'pending' }])
  ).toEqual({
    orders: 3,
    hours: 2,
    observed: 0.5,
    predicted: 1,
    brier: 0.5,
    delayedBrier: 0.5,
  });
  expect(gradeSignatures([])).toBeNull();
});
