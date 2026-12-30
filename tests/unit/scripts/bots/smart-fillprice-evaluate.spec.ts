import { describe, expect, it } from 'vitest';
import type { ArchivedOffer, Start } from '../../../../scripts/bots/smart-fillprice-data';
import {
  evaluation,
  lotForecasts,
  offerEconomics,
  offerRows,
  passageRows,
  scoreEvents,
  scoreQuiet,
  scoreValues,
  survivalRows,
  VARIANTS,
  walkForward,
  withConstants,
  type EventRow,
  type ValueRow,
} from '../../../../scripts/bots/smart-fillprice-evaluate';
import { FEE, purchaseHolds, STANDARD } from '../../../../scripts/bots/smart-fillprice-labels';
import {
  entryForecast,
  observe,
  purchaseMinimum,
  shifted,
  type Pool,
} from '../../../../scripts/bots/smart-fillprice-model';
import { historyAt } from '../../../../scripts/bots/smart-fillprice-data';
import { generator, mean } from '../../../../scripts/bots/smart-fillprice-stats';
import { HOUR, HOURS, PRIOR } from '../../../../scripts/bots/smart-validation-replay';

const UNIT = 10n ** 18n;
const QUOTE: Pool = { x: 86n * UNIT, t: 424n * UNIT };
const S0 = 1700000 * HOUR;
const COUNT = 60;

function starts(count: number, label: string, size = 0.06): Start[] {
  const random = generator(label);
  let z = 0;
  const books = Array.from({ length: PRIOR + count * HOURS }, () => {
    if (random() < 0.4) z += (random() - 0.5) * 2 * size;
    return shifted(QUOTE, z);
  });
  return Array.from({ length: count }, (_, i) => ({
    startMs: S0 + i * HOURS * HOUR,
    panel: 'test',
    approved: true,
    books: books.slice(i * HOURS, i * HOURS + PRIOR + HOURS),
  }));
}
const list = starts(3, 'evaluate');
const run = walkForward(list, COUNT);

const row = (startMs: number, event: boolean, p: number, hours = 100): EventRow => ({
  startMs,
  approved: true,
  regime: 'range',
  hours,
  event,
  p: { walk: p, reversion: p, state: p, calibrated: p, level: 1 - p, relative: 0.5 },
});

describe('fillprice evaluation', () => {
  it('gives one forecast per anchor and labels it with the later book', () => {
    const { purchase, sale, quiet, signals } = survivalRows(list[0], run.params.get(list[0].startMs)!);
    expect([purchase.length, sale.length, quiet.length, signals.length]).toEqual([335, 335, 335, 335]);
    purchase.forEach((r, e) =>
      expect(r.event).toBe(purchaseHolds(list[0].books[PRIOR + e], list[0].books[PRIOR + e + 1], STANDARD))
    );
    // A quiet hour keeps both sides, and the floor is never above survival.
    quiet.forEach((q, e) => {
      if (q.event) expect(purchase[e].event && sale[e].event).toBe(true);
      expect(q.p.walk).toBeLessThanOrEqual(purchase[e].p.walk);
      expect(q.p.state).toBeLessThanOrEqual(sale[e].p.state + 1e-12);
    });
    for (const v of Object.values(run.events)) expect(v).toHaveLength(3 * 52);
    expect(Object.keys(run.events)).toHaveLength(VARIANTS.length);
  });

  it('does not change a forecast when later books change', () => {
    const at = 120; // session hour of the second start
    const from = S0 + (HOURS + at) * HOUR;
    // Overlapping windows must change alike, so the new price depends on calendar time.
    const altered = list.map((s) => ({
      ...s,
      books: s.books.map((b, i) => {
        const time = s.startMs + (i - PRIOR) * HOUR;
        return time > from ? shifted(QUOTE, 0.5 * Math.sin((time - from) / HOUR)) : b;
      }),
    }));
    const other = walkForward(altered, COUNT);
    const early = (r: { startMs: number }, i: number, step: number) =>
      r.startMs === list[0].startMs || (r.startMs === list[1].startMs && (i % (step === 1 ? 335 : 52)) * step <= at);
    const forecasts = (rows: readonly EventRow[], step: number) =>
      rows.filter((r, i) => early(r, i, step)).map((r) => r.p);
    expect(forecasts(other.purchase, 1)).toEqual(forecasts(run.purchase, 1));
    expect(forecasts(other.sale, 1)).toEqual(forecasts(run.sale, 1));
    for (const name of Object.keys(run.events))
      expect(forecasts(other.events[name], 6)).toEqual(forecasts(run.events[name], 6));
    expect(other.params.get(list[1].startMs)).toEqual(run.params.get(list[1].startMs));
    expect(other.params.get(list[2].startMs)).not.toEqual(run.params.get(list[2].startMs));
  }, 90_000);

  it('uses the public forecaster unchanged', () => {
    const s = list[2],
      hour = 60,
      params = run.params.get(s.startMs)!;
    const history = historyAt(s, hour),
      quote = s.books[PRIOR + hour];
    const signal = observe(history, quote);
    const label = 'api';
    const input = {
      past: s.books.slice(hour, PRIOR + hour),
      quote,
      gross: STANDARD,
      held: purchaseMinimum(quote, STANDARD),
      hours: 200,
      label,
    };
    const { p } = lotForecasts(input, signal, params, COUNT);
    for (const form of ['walk', 'reversion', 'state', 'calibrated'] as const) {
      const f = entryForecast({
        history,
        quote,
        gross: STANDARD,
        hours: 200,
        depth: 50,
        profile: 'hour',
        targets: [STANDARD + 2n * FEE + 1n],
        params,
        form,
        label,
        count: COUNT,
      });
      expect(p['joint-2-50-hour'][form]).toBeCloseTo(f.passage[0].joint, 12);
    }
    expect(passageRows(s, params, COUNT).values).toHaveLength(52);
  });

  it('builds base rates from earlier starts only', () => {
    const rows = [
      ...Array.from({ length: 10 }, (_, i) => row(1, i < 2, 0.5)),
      ...Array.from({ length: 4 }, () => row(2, true, 0.5)),
      row(3, true, 0.5),
    ];
    const base = withConstants(rows).map((r) => r.p.base);
    expect(base[0]).toBe(0.5);
    expect(base[10]).toBeCloseTo((0.2 + 0.5) / 2, 12);
    expect(base[14]).toBeCloseTo((0.2 + 1 + 0.5) / 3, 12);
    // Flipping the outcome of the last start changes none of its own baselines.
    const flipped = withConstants([...rows.slice(0, -1), row(3, false, 0.5)]);
    expect(flipped.at(-1)!.p).toEqual(withConstants(rows).at(-1)!.p);
  });

  it('demonstrates skill only for an informative forecast that survives every deletion', () => {
    const make = (count: number, informative: (k: number) => boolean) => {
      const random = generator('skill');
      return Array.from({ length: count }, (_, k) =>
        Array.from({ length: 60 }, () => {
          const truth = random() < 0.5 ? 0.1 : 0.9;
          const r = row(k * HOURS * HOUR, random() < truth, informative(k) ? truth : 0.5);
          return { ...r, p: { ...r.p, walk: 0.5 } };
        })
      ).flat();
    };
    const verdict = (rows: EventRow[]) => {
      const s = scoreEvents(rows, true) as { skill: Record<string, { verdict: string }> };
      return s.skill.state.verdict;
    };
    expect(verdict(make(14, () => true))).toBe('demonstrated');
    expect(verdict(make(5, () => true))).toBe('suggestive'); // 1/32 is above 0.05/12
    expect(verdict(make(14, () => false))).toBe('none');
    expect(verdict(make(14, (k) => k === 3))).toBe('none'); // one good start only
    const score = scoreEvents(
      make(14, () => true),
      true
    );
    expect(score.brier.state).toBeLessThan(score.brier.level);
    expect(score.hindsightConstant).toBeCloseTo(score.startMeanRate * (1 - score.startMeanRate), 12);
  });

  it('scores proceeds and the lifetime floor by start', () => {
    const value = (startMs: number, outcome: number): ValueRow => {
      const exact = Array(5).fill(outcome),
        off = Array(5).fill(outcome + 1);
      return {
        startMs,
        approved: true,
        regime: 'range',
        hours: 50,
        outcome,
        q: { walk: exact, reversion: off, state: exact, level: off, relative: off, unchanged: off },
      };
    };
    const s = scoreValues([value(1, 1), value(2, 2), value(3, 3)]);
    expect(s.pinball.walk).toBe(0);
    expect(s.medianBias.level.value).toBe(1);
    expect(s.pinball.reversion).toBeCloseTo(mean([0.9, 0.75, 0.5, 0.25, 0.1]), 12);
    const quiet = scoreQuiet(run.quiet);
    expect(quiet).toMatchObject({ starts: 3, hours: 1005 });
    expect(quiet.unchanged.value!).toBeGreaterThan(0.5);
    expect(quiet.brier.walk).toBeLessThan(quiet.brier.constant);
  });

  it('assembles all tables and settles every offer without counting open lots as gains', () => {
    const tables = evaluation(run);
    expect(tables.primary.purchaseSurvival.quotes).toBe(1005);
    expect(tables.primary.passage.quotes).toBe(156);
    expect(tables.parameters).toHaveLength(3);
    const offers = list.flatMap((s) =>
      [10, 100, 200].map((hour): ArchivedOffer => ({
        startMs: s.startMs,
        hour,
        hours: HOURS - 1 - hour,
        gross: STANDARD,
        held: purchaseMinimum(s.books[PRIOR + hour], STANDARD),
        available: 2n * UNIT,
        quote: s.books[PRIOR + hour],
        sources: new Set(hour === 10 ? ['ordinary'] : ['watch']),
        count: 1,
      }))
    );
    const rows = offerRows(list, offers, run.params, COUNT);
    const e = offerEconomics(rows);
    expect(e).toMatchObject({ offers: 9, hours: 9, starts: 3, signed: 3 });
    expect(e.rule.all.offers).toBe(9);
    expect(e.rule.all.misses + e.rule.all.open + rows.filter((r) => r.realized[4].lot.sold).length).toBe(9);
    for (const r of rows)
      for (const o of r.realized) {
        if (!o.lot.sold) expect(o.gain || o.dual || o.buffered).toBe(false);
        if (o.lot.filled && !o.lot.sold) expect(o.cash).toBeLessThan(-STANDARD);
        if (o.dual) expect(o.gain).toBe(true);
      }
    for (const cuts of Object.values(e.cutoffs))
      for (let i = 1; i < cuts.length; i++) expect(cuts[i].offers).toBeLessThanOrEqual(cuts[i - 1].offers);
  });
});
