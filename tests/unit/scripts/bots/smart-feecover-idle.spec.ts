// @vitest-environment node
/** Inspect hypothetical whole exits on reviewed idle openings only. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { gradeIdleCover, idleCover, type feecoverIdle } from '../../../../scripts/bots/smart-feecover-idle';
import { HOUR, HOURS } from '../../../../scripts/bots/smart-validation-replay';

const order = { input: '100', fee: '10', minimum: '98' };
const costs = { sellFee: 10n, buyRate: 0n, sellRate: 0n };
const books = (...sales: bigint[]) => [10n, 10n, ...sales].map((n) => ({ x: n * 100000n, t: 1000000n }));
it('charges the missing sale and blocks the receipt hour even for a perfect timer', () => {
  const run = (...sales: bigint[]) => idleCover(order, books(...sales), 1n, costs, 100n);
  expect(run(13n, 13n, 15n, 15n)).toEqual({ status: 'possible', ideal: 3, early: 3, backup: 5, recovered: 5 });
  expect(run(13n, 13n, 13n, 13n)).toMatchObject({ ideal: 3, early: 3, backup: null, recovered: null });
  expect(run(13n, 15n, 15n)).toMatchObject({ ideal: 3, early: 3, backup: null, recovered: null });
  expect(run(13n, 12n, 12n)).toMatchObject({ status: 'reversed', ideal: null });
});
it('keeps natural reversals free only in the hindsight bound and preserves prior costs', () => {
  const v = idleCover(order, books(17n, 13n, 13n, 13n, 15n, 15n), 2n, costs, 100n);
  expect(v).toMatchObject({ status: 'possible', ideal: 4, early: 7, backup: 7, recovered: null });
  const path = books(15n, 15n);
  expect(idleCover(order, [path[0], { ...path[1], x: 900000n }, ...path.slice(2)], 1n, costs, 100n).status).toBe(
    'excess'
  );
  expect(idleCover(order, [path[0], { ...path[1], x: 1300000n }, ...path.slice(2)], 1n, costs, 100n).status).toBe(
    'stale'
  );
  expect(() => idleCover(order, path.slice(0, 3), 1n, costs, 100n)).toThrow();
  expect(() => idleCover(order, path, 1n, costs, 97n)).toThrow();
});
it('counts overlapping bid and exit hours once, including starts with no proposal', () => {
  const row = { at: HOUR, ...idleCover(order, books(13n, 13n, 15n, 15n), 1n, costs, 100n) };
  const g = gradeIdleCover([[row], [row], []].map((quotes, phase) => ({ quotes, phase, startMs: 0 })));
  expect(g).toMatchObject({
    idle: 3,
    reviewed: 2,
    quotes: 2,
    hours: 1,
    filled: 2,
    recovered: { starts: 2, first: 2, quotes: 2, hours: 1, saleHours: 1 },
  });
});
it('matches both approved calendars and leaves all future labels out of the signed ledger', () => {
  const load = (path: string) => JSON.parse(readFileSync('docs/reports/smart-feecover/' + path + '.json', 'utf8'));
  const results: ReturnType<typeof feecoverIdle> = load('idle');
  const traces: {
    scenario: string;
    startMs: number;
    events: unknown[];
    decisions: { action: string; at: number }[];
  }[] = load('feecover/fills');
  expect(results.map((r) => r.scenario)).toEqual(['delay', 'delayHalf']);
  for (const { scenario, grants, primary, daily } of results) {
    expect(gradeIdleCover(grants)).toEqual(daily);
    expect(gradeIdleCover(grants.filter((g) => !g.phase))).toEqual(primary);
    const idle = traces.filter((t) => t.scenario === scenario && !t.events.length);
    expect(grants.map((g) => g.startMs)).toEqual(idle.map((t) => t.startMs));
    for (const [i, g] of grants.entries()) {
      expect(g.quotes.map((q) => q.at)).toEqual(
        idle[i].decisions.filter((d) => d.action === 'opening').map((d) => d.at)
      );
      for (const q of g.quotes) {
        if (q.backup !== null) expect(q.backup).toBeGreaterThanOrEqual(q.ideal! + 2);
        if (q.recovered !== null) {
          expect(q.recovered).toBeGreaterThanOrEqual(q.early! + 2);
          expect(q.at + q.recovered * HOUR).toBeLessThan(g.startMs + HOURS * HOUR);
        }
      }
    }
  }
});
