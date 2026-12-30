// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import {
  combinatorial,
  decision,
  fitPolicy,
  HOLD,
  policyName,
  trainingRows,
  utility,
  walkForward,
} from '../../../../scripts/bots/smart-validation-folds';
import { CASH, HOUR, HOURS, POLICIES, units, type Grant } from '../../../../scripts/bots/smart-validation-replay';

vi.unmock('@/lib/substrate/sdk/assets/consts');

/** Synthetic policies with independent portfolio outcomes on the same calendar. */
function grant(hour: number, profits: bigint[] = [1n]): Grant {
  return {
    panel: 'test',
    startMs: Date.UTC(2026, 0, 1) + hour * HOUR,
    phase: 0,
    reviews: POLICIES.map((_, i) => {
      const r = { ...CASH, cash: profits[i] ?? 0n, marked: profits[i] ?? 0n };
      return { review: 'accepted', results: { direct: r, delay: r, fees: r, half: r, thin: r, failure: r } };
    }),
  };
}

describe('Smart model selection boundaries', () => {
  it('requires both the entire information interval and a 24h embargo, in either direction', () => {
    const test = grant(0);
    const a = grant(-862),
      b = grant(862);
    const rows = [a, grant(-861), grant(-336), test, grant(861), b];
    expect(trainingRows(rows, [test], true)).toEqual([a]);
    expect(trainingRows(rows, [test], false)).toEqual([a, b]);
    expect(trainingRows(rows, [test, grant(863)], false)).toEqual([a]);
    expect(() => trainingRows(rows, [], true)).toThrow();
  });

  it('prefers holding to nonpositive outcomes and breaks positive ties by release order', () => {
    const loss = grant(0, [-1n, -2n]);
    expect(fitPolicy([loss], 'direct')).toBe(HOLD);
    expect(utility(loss, HOLD, 'balanced')).toBe(0n);
    expect(decision(loss, HOLD, 'half')).toEqual({ review: 'hold', result: CASH });
    expect(decision(loss, 0, 'half').result.cash).toBe(-1n);
    expect(policyName(HOLD)).toBe('hold-xor');
    expect(() => policyName(-2)).toThrow();
    expect(policyName(fitPolicy([grant(0, [0n, 1n, 1n])], 'balanced'))).toBe('smart-v6');
  });

  it('charges downside twice and distinguishes cash from marked inventory, drawdown and turnover', () => {
    const row = grant(0, [units('1'), units('0.8')]);
    const r = row.reviews[0].results;
    r.delay = { ...CASH, cash: units('-0.5'), marked: units('4'), fills: 300, drawdown: 100n };
    r.thin = r.failure = { ...CASH, cash: units('9') };
    expect(utility(row, 0, 'direct')).toBe(units('24'));
    expect(utility(row, 0, 'balanced')).toBe(units('15.9'));
    expect(utility(row, 0, 'cautious')).toBe(units('15.8'));
    expect(fitPolicy([row], 'direct')).toBe(0);
    expect(fitPolicy([row], 'balanced')).toBe(1);
  });

  it('refits three inner folds for each of four tests without depending on purged, test or future returns', () => {
    const rows = Array.from({ length: 14 }, (_, i) => grant(i * HOURS));
    const folds = walkForward(rows);
    expect(folds.map((f) => f.audit.train.dailyRows)).toEqual([8, 9, 10, 11]);
    expect(folds[0].audit.inner.map((f) => f.train.dailyRows)).toEqual([3, 4, 5]);
    expect(folds[0].audit.rule).toBe('balanced');
    for (const [i, fold] of folds.entries()) {
      const changed = rows.map((r, j) => (j >= 8 + i ? grant(j * HOURS, [0n, units('20')]) : r));
      expect(walkForward(changed)[i].audit).toEqual(fold.audit);
      expect(walkForward(changed)[i].test).not.toEqual(fold.test);
    }
    const changed = rows.map((r, j) => (j >= 5 ? grant(j * HOURS, [0n, units('20')]) : r));
    const next = walkForward(changed)[0];
    expect(next.audit.inner).toEqual(folds[0].audit.inner);
    expect(next.audit.selected).toBe('smart-v6');
    expect(next.audit.innerUtilityUnits24).toEqual(['0', '0', '0']);
  });

  it('covers every test pair exactly once and distributes each group across all six paths', () => {
    const rows = Array.from({ length: 14 }, (_, i) => grant(i * HOURS, i > 6 ? [1n, 0n] : [0n, 1n]));
    const { splits, paths } = combinatorial(rows);
    expect(new Set(splits.map((s) => s.groups.join(','))).size).toBe(21);
    expect(paths.map((p) => p.length)).toEqual([14, 14, 14, 14, 14, 14]);
    const visits = new Set<string>();
    for (const [i, split] of splits.entries()) {
      const held = split.groups.flatMap((g) => [2 * g, 2 * g + 1]);
      for (const j of split.training) expect(held.every((k) => Math.abs(j - k) * HOURS >= 862)).toBe(true);
      const changed = rows.map((r, j) => (held.includes(j) ? grant(j * HOURS, [0n, 0n, units('50')]) : r));
      expect(combinatorial(changed).splits[i]).toEqual(split);
      for (const [k, g] of split.groups.entries()) {
        const path = split.paths[k];
        visits.add([path, g].join(','));
        expect(paths[path].slice(2 * g, 2 * g + 2).map(policyName)).toEqual([split.selected, split.selected]);
      }
    }
    expect(visits.size).toBe(42);
  });

  it('rejects duplicate starts, overlapping primary grants, gaps in the policy menu and missing tests', () => {
    const rows = Array.from({ length: 14 }, (_, i) => grant(i * HOURS));
    expect(() => walkForward([...rows, rows[13]])).toThrow(/calendar/);
    expect(() => walkForward(rows.slice(1))).toThrow();
    expect(() => combinatorial([grant(1), ...rows.slice(1)])).toThrow(/Overlapping/);
    rows[0].reviews.pop();
    expect(() => walkForward(rows)).toThrow(/calendar/);
  });
});
