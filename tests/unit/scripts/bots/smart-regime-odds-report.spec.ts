// @vitest-environment node
/** Independent reconstruction from the sealed daily labels, controls,
 * watch decisions, reservations and wallet ledgers. */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { afterWait } from '../../../../scripts/bots/smart-requote-outcomes';
import type { requoteStudy } from '../../../../scripts/bots/smart-requote-study';
import { units } from '../../../../scripts/bots/smart-validation-replay';
import { expect, it } from 'vitest';
import type { admissionStudy } from '../../../../scripts/bots/smart-admission-study';
import { auditOdds, oddsReport } from '../../../../scripts/bots/smart-regime-odds-report';
import type { oddsStudy } from '../../../../scripts/bots/smart-regime-odds-study';

const root = 'docs/reports/smart-regime-odds/';
const archive = root + 'replay.ndjson.gz';

it('reconciles the rolling estimates, prior Brier benchmark and paired economic evidence', () => {
  const report = oddsReport(archive);
  expect(report).toEqual(JSON.parse(readFileSync(root + 'summary.json', 'utf8')));
  expect(report.forecastImproved).toBe(true);
  expect(report.tradingImproved).toBe(false);
  expect(report.ordinary.regime.economics.after).toMatchObject({
    fills: 1239,
    cycles: 606,
    idle: 1328,
    failures: 9,
    worstDrawdownBps: 791,
  });
  expect(report.persistent.regime.economics.after).toMatchObject({
    fills: 1029,
    cycles: 505,
    idle: 1434,
    failures: 5,
    worstDrawdownBps: 791,
  });
  const old = JSON.parse(readFileSync('docs/reports/smart-admission/summary.json', 'utf8'));
  for (const key of ['ordinary', 'persistent'] as const) {
    const b = report[key];
    const orig = old[key];
    expect(b.scores).toMatchObject({ watches: 1262, starts: 8 });
    for (const endpoint of ['signed', 'filled'] as const) {
      const score = b.scores[endpoint];
      expect(score.events).toBe(orig.scores[endpoint].events);
      expect(score.history.brier).toBeCloseTo(orig.scores[endpoint].history.brier, 12);
      expect(score.admission.brier).toBeCloseTo(orig.scores[endpoint].admission.brier, 12);
      expect(score.vsPooled.gain).toBeCloseTo(score.pooled.brier - score.model.brier, 12);
      expect(b.scores.byRegime.reduce((s, r) => s + r[endpoint].events, 0)).toBe(score.events);
    }
    expect(b.identicalLedgers).toBe(24);
    expect(b.regime).toMatchObject({ advances: 72, starts: 3 });
    expect(b.regime.economics.criteria).toMatchObject({
      moreCash: 24,
      moreFills: 24,
      fewerIdle: 24,
      positiveWithoutAnyStart: 24,
      fewerFailures: 0,
      lowerDrawdown: 0,
    });
    expect(b.regime.economics).toEqual(b.pooled.economics);
    expect(b.zeroBaselineFailures + b.regime.economics.criteria.fewerFailures).toBeLessThanOrEqual(24);
    for (const arm of [b.regime, b.pooled]) {
      expect(arm.economics.before).toEqual(orig.economics.before);
      expect(arm.economics.scenarios).toBe(24);
      expect(arm.byStart).toHaveLength(14);
      const rest = arm.byStart.filter((s) => s.startMs !== arm.bestStartMs);
      expect(rest).toHaveLength(13);
      expect(units(arm.meanDeltaWithoutBestXor)).toBe(
        rest.reduce((s, r) => s + units(r.deltaXor), 0n) / BigInt(rest.reduce((s, r) => s + r.paths, 0))
      );
      expect(arm.advances).toBeLessThanOrEqual(24 * arm.starts);
      expect(arm.newlyActive - arm.newlyIdle).toBe(arm.economics.before.idle - arm.economics.after.idle);
      expect(arm.early.gains + arm.early.losses).toBeLessThanOrEqual(arm.advances);
      expect(units(arm.otherDeltaXor) + units(arm.early.deltaXor)).toBe(
        units(arm.economics.after.totalCashXor) - units(arm.economics.before.totalCashXor)
      );
      expect(arm.newlyProfitable).toBeLessThanOrEqual(arm.newlyActive);
    }
    for (const diagnostic of [b.rolling.five, b.rolling.ten]) {
      expect(diagnostic.schedules).toBe(12);
      expect(diagnostic.scheduleDates).toBeGreaterThan(0);
      expect(diagnostic.watches).toBeGreaterThanOrEqual(diagnostic.scheduleDates);
    }
  }
}, 60000);

it('rejects modified opportunity labels, stale forecasts, and unexpected early orders', () => {
  const record: ReturnType<typeof oddsStudy> = JSON.parse(gunzipSync(readFileSync(archive)).toString().split('\n')[0]);
  const [control]: ReturnType<typeof admissionStudy>[] = JSON.parse(
    gunzipSync(readFileSync('docs/reports/smart-admission/replay.ndjson.gz')).toString().split('\n')[0]
  );
  const prior = record.labels.find((r) => r.phase === 0)!;
  prior.signed = !prior.signed;
  expect(() => auditOdds(record, control)).toThrow();
  prior.signed = !prior.signed;
  const c = record.regime.checks[0];
  c.forecast.days++;
  expect(() => auditOdds(record, control)).toThrow();
  c.forecast.days--;
  c.advanced = !c.advanced;
  expect(() => auditOdds(record, control)).toThrow();
}, 30000);

it('matches all four previously archived rolling five-wallet control histories', () => {
  const records: ReturnType<typeof oddsStudy>[] = gunzipSync(readFileSync(archive))
    .toString()
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line));
  const earlier = gunzipSync(readFileSync('docs/reports/smart-requote/replay.ndjson.gz'))
    .toString()
    .trimEnd()
    .split('\n');
  let compared = 0;
  for (const line of earlier) {
    const t: ReturnType<typeof requoteStudy> = JSON.parse(line);
    const { schedule: s, mode, carry, outcomes } = t.replay;
    if (t.policy !== 'guard' || s.calendar !== 'daily' || mode !== 'spaced') continue;
    const record = records.find((r) => {
      const a = r.shadow.replay;
      return a.carry === carry && a.schedule.name === s.name.replace('daily-', 'primary-');
    })!;
    const dates = new Map(outcomes.map((g) => [g.startMs, g]));
    const expected = t.checks.map((c) => {
      const { startMs, wallet, at } = c;
      const g = dates.get(startMs)!;
      expect(c.advanced).toBe(false);
      const actual = afterWait(g, { startMs, wallet, at, net: (BigInt(c.input) * 994n) / 1000n });
      const { panel, phase } = g.rows[wallet];
      return {
        startMs,
        wallet,
        panel,
        phase,
        signed: actual.signMs !== null,
        filled: actual.fillMs !== null,
        positive: actual.outcome === 'positive',
      };
    });
    expect(record.labels.map(({ regime: _, ...rest }) => rest)).toEqual(expected);
    compared++;
  }
  expect(compared).toBe(4);
}, 60000);
