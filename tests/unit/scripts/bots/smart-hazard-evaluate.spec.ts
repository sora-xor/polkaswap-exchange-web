// @vitest-environment node
/** Evaluation arithmetic on constructed scores, and causality on recorded books. */
import { expect, it, vi } from 'vitest';
import { cohortPanels } from '../../../../scripts/bots/smart-cohort-panels';
import { NETWORK } from '../../../../scripts/bots/smart-dual-margin-model';
import {
  bidAt,
  calibrationTables,
  ceilingTable,
  classMass,
  compareScores,
  decisionTable,
  lifeCeiling,
  ownPriceCeiling,
  panelBooks,
  scoreReport,
  startScores,
  walkForward,
  type Scored,
} from '../../../../scripts/bots/smart-hazard-evaluate';
import { HazardModel, hazardForecast, type TrainingLot } from '../../../../scripts/bots/smart-hazard-model';
import { approvedSessions, orderSizes, populationLives } from '../../../../scripts/bots/smart-hazard-outcomes';
import { CLASSES, GRID } from '../../../../scripts/bots/smart-hazard-paths';
import { compactNumber } from '../../../../scripts/bots/smart-hazard-report';
import { CAPITAL, HOUR, PRIOR, units, xor } from '../../../../scripts/bots/smart-validation-replay';

// The recorded panels load slowly on a busy machine.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const sharp = [0.05, 0.8, 0.05, 0.05, 0.05],
  flat = [0.2, 0.2, 0.2, 0.2, 0.2];
const scored = (startMs: number, hour: number, good: boolean): Scored => ({
  startMs,
  hour,
  gross: units('1'),
  outcome: good ? [0, 1, 0, 0, 0] : [0, 0, 0, 0, 1],
  realized: good ? 10n : -30n,
  forms: {
    state: { rates: sharp, expected: 5n, pessimistic: hour ? -1n : 1n },
    markov: { rates: flat, expected: -1n, pessimistic: -2n },
    frailty: { rates: flat, expected: -1n, pessimistic: -2n },
    pooled: { rates: flat, expected: -1n, pessimistic: -2n },
    independent: { rates: flat, expected: -1n, pessimistic: -2n },
  },
});

it('averages scores inside a start before comparing starts', () => {
  const rows = [scored(1, 0, true), scored(1, 1, false), scored(2, 0, true)];
  const s = startScores(rows, 'state');
  expect(s.map((r) => [r.startMs, r.rows])).toEqual([
    [1, 2],
    [2, 1],
  ]);
  expect(s[0].log).toBeCloseTo(-(Math.log(0.8) + Math.log(0.05)) / 2, 12);
  expect(startScores(rows, 'equal')[1].brier).toBeCloseTo(0.8, 12);
});

it('requires an improvement that survives deleting any start or neighbouring pair', () => {
  const base = [1, 2, 3, 4].map((startMs) => ({ startMs, rows: 1, brier: 1, log: 1 }));
  const shift = (gaps: number[]) => base.map((b, i) => ({ ...b, brier: 1 + gaps[i], log: 1 + gaps[i] }));
  expect(compareScores(shift([-1, -1, -1, -1]), base).beats).toBe(true);
  // One start provides the whole improvement.
  const lucky = compareScores(shift([-9, 1, 1, 1]), base);
  expect(lucky.brier.mean).toBeLessThan(0);
  expect(lucky.brier.worstWithoutOne).toBe(1);
  expect(lucky.beats).toBe(false);
  const pair = compareScores(shift([-5, -5, 2, 2]), base);
  expect([pair.log.worstWithoutOne < 0, pair.log.worstWithoutPair, pair.beats]).toEqual([true, 2, false]);
  expect(compareScores(base, base).beats).toBe(false);
  expect(() => compareScores(base.slice(1), base)).toThrow();
});

it('reports scores, calibration and decisions with their denominators', () => {
  const rows = [1, 2, 3].flatMap((s) => [scored(s, 0, true), scored(s, 1, s > 1)]);
  const r = scoreReport(rows);
  expect([r.lots, r.starts, r.byStart.length]).toEqual([6, 3, 3]);
  expect(r.scores.equal.brier).toBeCloseTo(0.8, 12);
  expect(r.versus.markov.equal.beats).toBe(false);
  const c = calibrationTables(rows, 'state');
  expect(c.closed0).toHaveLength(1);
  expect(c.closed0[0]).toMatchObject({ rows: 6, starts: 3 });
  expect(c.closed0[0].observed).toBeCloseTo(5 / 6, 12);
  const d = decisionTable(rows, 'state');
  expect(d.expected).toMatchObject({ lots: 6, starts: 3, realizedPositive: 5, startsPositive: 2 });
  expect(d.pessimistic).toMatchObject({ lots: 3, starts: 3, realizedXor: xor(10n) });
  expect(decisionTable(rows, 'markov').expected).toMatchObject({ lots: 0, realizedXor: null });
});

it('forecasts recorded hours from earlier books only', () => {
  const { grants } = cohortPanels();
  const panels = panelBooks(grants);
  expect(panels.map((p) => p.xs.length)).toEqual([4870, 1006]);
  expect(panels[0].start + 4869 * HOUR).toBeLessThan(panels[1].start);
  const [m] = grants;
  const clash = { ...m, market: { ...m.market, xorReserves: m.market.xorReserves.map((x) => x + 1n) } };
  expect(() => panelBooks([m, clash])).toThrow('disagree');
  const session = approvedSessions(grants)[0];
  const gross = orderSizes().middle;
  const hour = 230,
    q = bidAt(session, hour, gross);
  expect(q.pool).toEqual(session.tape.pool(PRIOR + hour));
  const rows = populationLives([session], gross, 'policy', GRID.hour, { depth: 50, haircut: 50, persistent: false })
    .filter((r) => r.hour === hour)
    .map((r) => ({ ...r, gross }));
  const [s] = walkForward(new HazardModel(panels), [session], rows);
  const end = (session.startMs - panels[0].start) / HOUR + hour;
  const past = { start: panels[0].start, xs: panels[0].xs.slice(0, end), ts: panels[0].ts.slice(0, end) };
  const f = hazardForecast([past], q);
  if (!f.ready) throw new Error(f.reason);
  expect(s.forms.state).toEqual({
    rates: CLASSES.map((c) => f.rates[c]),
    expected: f.expected,
    pessimistic: f.pessimistic,
  });
  expect(s.outcome).toEqual(classMass(rows[0].lives));
  expect(s.realized).toBe(rows[0].lives[0].net);
});

it('finds the fee at which own-price lots stop paying', () => {
  const pool = { x: 100n * 10n ** 18n, t: 600n * 10n ** 18n };
  const gross = units('1');
  const lot = (proceeds: bigint, charges: number): TrainingLot => ({
    at: 0,
    last: 24,
    gross,
    begin: pool,
    end: pool,
    stressed: 0n,
    branches: [
      { p: 1, state: 'closed', outcome: 'closed0', failures: 0, opened: 1, hours: [3], net: 0n, charges, proceeds },
    ],
  });
  const bid = { cash: CAPITAL, capital: pool, pool, available: units('2') };
  // A gain of 0.3 XOR before fees over two orders, less the strict base unit.
  const lots = Array.from({ length: 60 }, () => lot(units('1.3'), 2));
  expect(ownPriceCeiling(lots, bid, false)).toBe((units('0.3') - 1n) / 2n);
  expect(ownPriceCeiling(lots, bid, true)).toBe((units('0.3') - 1n) / 3n);
  // A lower DAI value of XOR at the end raises the bar above every gain.
  const falling = lots.map((l) => ({ ...l, end: { x: pool.x * 2n, t: pool.t } }));
  expect(ownPriceCeiling(falling, bid, false)).toBeNull();
});

it('compares predicted and realized ceilings at the network charge', () => {
  const pool = { x: 100n, t: 600n };
  const terms = { cash: CAPITAL, capital: pool, available: units('2') };
  const life = { state: 'closed' as const, net: units('0.05'), charges: 2 };
  expect(lifeCeiling(life, terms, pool, 0)).toBe((units('0.05') + 2n * NETWORK - 1n) / 2n);
  expect(lifeCeiling(life, terms, pool, 1)).toBe((units('0.05') + 2n * NETWORK - 1n) / 3n);
  expect(lifeCeiling({ ...life, state: 'open' }, terms, pool, 0)).toBeNull();
  expect(lifeCeiling({ ...life, net: -units('1') }, terms, pool, 0)).toBeNull();
  expect(lifeCeiling({ ...life, net: units('9') }, terms, pool, 0)).toBe(units('1'));
  const row = (predicted: bigint | null, realized: bigint | null) => ({ startMs: 1, hour: 2, predicted, realized });
  expect(
    ceilingTable([row(NETWORK, NETWORK), row(NETWORK - 1n, NETWORK), row(null, null), row(2n * NETWORK, NETWORK)])
  ).toEqual({
    offers: 4,
    starts: 1,
    hours: 1,
    predictedPass: 2,
    realizedPass: 3,
    bothPass: 2,
    missedWinners: 1,
    predictedImpossible: 1,
    realizedImpossible: 1,
    reachedPrediction: 2,
  });
});

it('rounds statistics but never amounts', () => {
  expect(JSON.stringify({ a: 1 / 3, b: '0.123456789012345678', c: 12345678901 }, compactNumber)).toBe(
    '{"a":0.33333333,"b":"0.123456789012345678","c":12345678901}'
  );
});
