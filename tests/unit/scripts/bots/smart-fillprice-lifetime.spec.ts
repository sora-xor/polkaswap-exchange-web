import { describe, expect, it } from 'vitest';
import { affordableForecast } from '../../../../scripts/bots/smart-affordable-model';
import type { ArchivedOffer, Start } from '../../../../scripts/bots/smart-fillprice-data';
import { CAPITAL, STANDARD } from '../../../../scripts/bots/smart-fillprice-labels';
import {
  LIFETIME_SECONDS,
  lifetimeSurvival,
  settledOffer,
  settlementSplit,
  splitError,
  survivalBounds,
} from '../../../../scripts/bots/smart-fillprice-lifetime';
import {
  eraSurvival,
  observe,
  purchaseMinimum,
  shifted,
  type Params,
  type Pool,
} from '../../../../scripts/bots/smart-fillprice-model';
import { generator } from '../../../../scripts/bots/smart-fillprice-stats';
import { HOUR, HOURS, PRIOR } from '../../../../scripts/bots/smart-validation-replay';

const UNIT = 10n ** 18n;
const QUOTE: Pool = { x: 86n * UNIT, t: 424n * UNIT };
const AVAILABLE = 2n * UNIT;

function start(label: string, startMs = 1700000 * HOUR, size = 0.08): Start {
  const random = generator(label);
  let z = 0;
  const books = Array.from({ length: PRIOR + HOURS }, (): Pool => {
    if (random() < 0.4) z += (random() - 0.5) * 2 * size;
    return shifted(QUOTE, z);
  });
  return { startMs, approved: true, books } as Start;
}
function offerAt(s: Start, hour: number): ArchivedOffer {
  const quote = s.books[PRIOR + hour];
  return {
    startMs: s.startMs,
    hour,
    hours: HOURS - 1 - hour,
    gross: STANDARD,
    held: purchaseMinimum(quote, STANDARD),
    available: AVAILABLE,
    quote,
    sources: new Set(['test']),
    count: 1,
  };
}

describe('fillprice order lifetime', () => {
  it('uses the shipped preparation limit and era', () => {
    expect(LIFETIME_SECONDS).toBe(414);
  });

  it('bounds survival by unchanged intervals and never below them', () => {
    const up = shifted(QUOTE, 0.1);
    // unchanged, up, down, unchanged
    const bounds = survivalBounds([QUOTE, QUOTE, up, QUOTE, QUOTE]);
    expect(bounds).toEqual({ intervals: 4, low: 0.5, high: 1, adversePurchaseEnds: 0.25, adverseSaleEnds: 0.25 });
    expect(survivalBounds([QUOTE, QUOTE])).toMatchObject({ low: 1, adversePurchaseEnds: 0, adverseSaleEnds: 0 });
    const b = survivalBounds(start('bounds').books);
    expect(b.low).toBeLessThanOrEqual(1 - Math.max(b.adversePurchaseEnds, b.adverseSaleEnds));
    expect(() => survivalBounds([QUOTE])).toThrow();
  });

  it('contains the true 414 s survival of a simulated minute-level market', () => {
    const random = generator('minute');
    let z = 0;
    const minutes = Array.from({ length: 60 * 600 }, () => {
      if (random() < 0.01) z += (random() - 0.5) * 0.1;
      return shifted(QUOTE, z);
    });
    const hourly = minutes.filter((_, i) => i % 60 === 0);
    const { low } = survivalBounds(hourly);
    let survived = 0;
    for (let i = 0; i + 60 < minutes.length; i += 60)
      survived += Number(purchaseMinimum(minutes[i + 6], STANDARD) >= purchaseMinimum(minutes[i], STANDARD));
    const truth = survived / (hourly.length - 1);
    expect(truth).toBeGreaterThan(low);
    expect(truth).toBeLessThan(1);
    // The range is wide. Its width is what the hourly grid cannot resolve.
    expect(1 - low).toBeGreaterThan(5 * (1 - truth));
  });

  it('gives a forecast floor that depends only on the visible update rate', () => {
    const s = start('floor');
    const signal = observe(
      { xs: s.books.slice(0, PRIOR).map((b) => b.x), ts: s.books.slice(0, PRIOR).map((b) => b.t) },
      s.books[PRIOR]
    );
    const params = { state: { fresh: { update: 0.7, repeat: 0.5 }, stale: { update: 0.2, repeat: 0.5 } } } as Params;
    expect(eraSurvival(signal, params, 'walk')).toEqual({ low: 1 - signal.update, high: 1 });
    expect(eraSurvival({ ...signal, age: 0 }, params, 'state').low).toBeCloseTo(0.3, 12);
    expect(eraSurvival({ ...signal, age: 5 }, params, 'state').low).toBeCloseTo(0.8, 12);
  });

  it('reads the quarter-hour tape and refuses gaps', () => {
    const s = start('tape');
    const tape = new Map<number, [bigint, bigint]>();
    for (let i = 0; i <= (HOURS - 1) * 4; i++) {
      const b = s.books[PRIOR + Math.floor(i / 4)];
      tape.set(s.startMs + (i * HOUR) / 4, [b.x, b.t]);
    }
    const typed = tape as unknown as Parameters<typeof lifetimeSurvival>[1];
    const result = lifetimeSurvival([s], typed);
    expect(result.quarterHour.intervals).toBe(1340);
    // Changes only at hour ends, so quarter-hours are quiet four times as often.
    expect(1 - result.quarterHour.low).toBeCloseTo((1 - result.hourly.byStart[0].low) / 4, 12);
    tape.delete(s.startMs + HOUR);
    expect(() => lifetimeSurvival([s], typed)).toThrow('gap');
  });

  it('splits any error into parts that add up', () => {
    const parts = splitError(0.12, { charged: 0.03, free: 0.05, instant: 0.08 });
    expect(parts.total).toBeCloseTo(0.09, 12);
    expect(parts.leftAtInstant + parts.hourWait + parts.paidFailure).toBeCloseTo(parts.total, 12);
    expect(parts.paidFailure).toBeCloseTo(0.02, 12);
  });

  it('replays offers under the three settlements without touching the archived forecast', () => {
    let failures = 0,
      free = 0;
    const starts = Array.from({ length: 4 }, (_, i) => start(`s/${i}`, (1700000 + 400 * i) * HOUR));
    const offers = starts.flatMap((s) => [0, 40, 40, 120].map((hour) => offerAt(s, hour)));
    for (const o of offers) {
      const s = starts.find((v) => v.startMs === o.startMs)!;
      const row = settledOffer(s, o);
      const { charged, free: loose, instant } = row.settled;
      expect(row.split.leftAtInstant + row.split.hourWait + row.split.paidFailure).toBeCloseTo(row.split.total, 12);
      expect(instant.filled).toBe(true);
      expect(instant.failures + loose.failures).toBe(0);
      expect(loose.filled).toBe(charged.filled);
      if (row.proceeds) {
        expect(row.proceeds.hourWait).toBeGreaterThanOrEqual(0); // more hours are executable
        expect(row.proceeds.leftAtInstant + row.proceeds.hourWait).toBeCloseTo(row.proceeds.total, 12);
      }
      const at = PRIOR + o.hour;
      const archived = affordableForecast(
        { capitalX: s.books[PRIOR].x, capitalT: s.books[PRIOR].t, cash: CAPITAL, ...o, timeLeftMs: o.hours * HOUR },
        s.books.slice(at - PRIOR, at + 1).map((b) => b.x),
        s.books.slice(at - PRIOR, at + 1).map((b) => b.t)
      );
      expect(row.accepted).toBe(archived.enter);
      failures += charged.failures;
      free += loose.failures;
    }
    expect(failures).toBeGreaterThan(0);
    expect(free).toBe(0);
    const summary = settlementSplit(starts, offers);
    expect(summary.eligible).toMatchObject({ offers: 16, hours: 12, starts: 4 });
    const { total, leftAtInstant, hourWait, paidFailure } = summary.eligible.ceilings;
    expect(leftAtInstant.value! + hourWait.value! + paidFailure.value!).toBeCloseTo(total.value!, 12);
    expect(summary.byStart.map((r) => r.hours)).toEqual([3, 3, 3, 3]);
  });
});
