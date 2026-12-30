// @vitest-environment node
/** Reconstruct time, fees and forecast denominators from the archived paired receipts. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import type { balanceSkip } from '../../../../scripts/bots/smart-balance-skip';
import { gradeRetries, retryOutcome, type resubmitForks } from '../../../../scripts/bots/smart-resubmit-forks';
import { HOUR, units } from '../../../../scripts/bots/smart-validation-replay';

const read = (name: string) => JSON.parse(readFileSync('docs/reports/smart-' + name + '.json', 'utf8'));
const prior: ReturnType<typeof balanceSkip> = read('balance/skip');

it('counts only new paid misses and excludes a submission reaching expiry', () => {
  const r = prior.flatMap((d) => d.results).find((r) => r.before.attempts.at(-1)?.state === 'pending')!;
  const hour = (r.skip - r.at) / HOUR;
  const now = retryOutcome(r.before, hour, 1n),
    later = retryOutcome(r.after, hour, 1n);
  expect(now).toMatchObject({ signed: 0, closed: false, misses: 0, timeMs: HOUR });
  expect(later).toEqual({ ...now, signed: null });
  expect(() => retryOutcome(r.before, hour + 2, 1n)).toThrow();
  expect(() => retryOutcome(r.before, hour, 0n)).toThrow();
});

it('recovers every eligible choice and each grade from independent receipt histories', () => {
  const data: ReturnType<typeof resubmitForks> = read('resubmit/forks');
  expect(data.map((r) => r.depth)).toEqual([25, 33]);
  for (const d of data) {
    const candidates = prior.find((r) => r.depth === d.depth)!.results;
    for (const r of d.results) {
      const p = candidates.find((x) => x.startMs === r.startMs && x.mode === r.mode && x.skip === r.at)!;
      const hour = (r.at - p.at) / HOUR;
      const fee = BigInt(r.decision.fee);
      expect(r.now).toEqual(retryOutcome(p.before, hour, fee));
      expect(r.later).toEqual(retryOutcome(p.after, hour, fee));
      expect(r.selected).toEqual(r.decision.robust ? r.later : r.now);
      expect(r.grant.selected).toEqual(r.decision.robust ? r.grant.later : r.grant.now);
      expect(units(r.grant.later.cashXor) - units(r.grant.now.cashXor)).toBe(
        units(r.later.cashXor) - units(r.now.cashXor)
      );
      expect(r.later.signed === null || r.later.signed > 0).toBe(true);
    }
    for (const mode of ['ordinary', 'stress'] as const) {
      const rows = d.results.filter((r) => r.mode === mode);
      expect(d[mode].retries).toBe(candidates.filter((r) => r.mode === mode).length);
      expect(d[mode].eligible).toBe(rows.length);
      expect(d[mode].daily).toEqual(gradeRetries(rows));
      expect(d[mode].disjoint).toEqual(gradeRetries(rows.filter((r) => !r.phase)));
      expect(d[mode].daily.hours).toBe(new Set(rows.map((r) => r.at)).size);
      for (const omit of d[mode].daily.later.omissions) {
        const sum = rows
          .filter((r) => r.at !== omit.removed)
          .reduce((n, r) => n + units(r.later.cashXor) - units(r.now.cashXor), 0n);
        expect(units(omit.deltaXor)).toBe(sum);
      }
    }
  }
});

it('gives one vote per hour and preserves unscored orders in the economic totals', () => {
  const [group]: ReturnType<typeof resubmitForks> = read('resubmit/forks');
  const r = group.results[0];
  const winner = { ...r, now: { ...r.now, profit: true } },
    loser = { ...r, at: r.at + HOUR, now: { ...r.now, profit: false } };
  const unscored = { ...loser, decision: { ...r.decision, forecast: { ...r.decision.forecast, now: null } } };
  const result = gradeRetries([winner, winner, loser, unscored]);
  expect(result.now.byOrder?.profit.observedBps).toBe(6666);
  expect(result.now.byHour?.profit.observedBps).toBe(5000);
  expect(result.now.total.orders).toBe(4);
  expect(gradeRetries([]).selected.byHour).toBeNull();
});
