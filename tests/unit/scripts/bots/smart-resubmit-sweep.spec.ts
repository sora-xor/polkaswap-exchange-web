// @vitest-environment node
/** Check the exploratory depth sweep against the separately replayed matched calendars. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import type { resubmitDepth } from '../../../../scripts/bots/smart-resubmit-depth';
import { resubmitSweep } from '../../../../scripts/bots/smart-resubmit-sweep';
import { HOUR, units } from '../../../../scripts/bots/smart-validation-replay';

it('rejects missing or impossible depth ranges before running the ledger', () => {
  for (const [a, b] of [
    [9, 11],
    [21, 20],
    [33, 101],
    [10.5, 20],
    [NaN, 90],
  ])
    expect(() => resubmitSweep(a, b)).toThrow('Invalid depth range');
});

it('matches all three Next arms at five independent checkpoints and accounts for every change', () => {
  const read = (name: string) => JSON.parse(readFileSync('docs/reports/smart-resubmit/' + name + '.json', 'utf8'));
  const all: ReturnType<typeof resubmitSweep> = read('sweep');
  const checkpoints: ReturnType<typeof resubmitDepth> = read('depth');
  expect(all.map((r) => r.depth)).toEqual(Array.from({ length: 91 }, (_, i) => i + 10));
  for (const { depth, events, primary, daily } of all) {
    const reference = checkpoints.find((r) => r.depth === depth);
    expect(new Set(events.map((e) => e.startMs)).size).toBe(events.length);
    for (const { now, later, decision: e } of events) {
      expect(now.signedAt).toBe(e.at);
      expect(later.signedAt === null || later.signedAt >= e.at + HOUR).toBe(true);
      expect(e.robust).toBe(e.wait);
    }
    for (const kind of ['primary', 'daily'] as const) {
      const g = kind === 'primary' ? primary : daily;
      const rows = events.filter((e) => kind === 'daily' || !e.phase);
      expect(g.now.grants).toBe(kind === 'daily' ? 177 : 14);
      if (reference) {
        expect(reference[kind].replacement).toMatchObject(g.now);
        expect(reference[kind].resubmitWait).toMatchObject(g.later);
        expect(reference[kind].resubmit).toMatchObject(g.selected);
        expect(reference[kind].resubmit.resubmit.eligible).toBe(rows.length);
      }
      for (const arm of ['later', 'selected'] as const) {
        const changed = rows.filter((e) => arm === 'later' || e.decision.wait);
        for (const key of ['failures', 'fills'] as const) {
          const metric = key === 'failures' ? 'failed' : 'fills';
          expect(g[arm][metric] - g.now[metric]).toBe(changed.reduce((n, r) => n + r.later[key] - r.now[key], 0));
        }
        const delta = changed.reduce((n, r) => n + units(r.later.cashXor) - units(r.now.cashXor), 0n);
        const rounding = delta - (units(g[arm].meanCashXor) - units(g.now.meanCashXor)) * BigInt(g.now.grants);
        expect(rounding < 0n ? -rounding : rounding).toBeLessThan(2n * BigInt(g.now.grants));
        expect(units(g[arm].totalFeesXor) - units(g.now.totalFeesXor)).toBe(
          changed.reduce((n, r) => n + units(r.later.feesXor) - units(r.now.feesXor), 0n)
        );
        expect(g[arm].idle).toBe(g.now.idle);
      }
    }
  }
});
