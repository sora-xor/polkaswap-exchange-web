/** Part 1 of docs/reports/smart-fillprice/protocol.md. Tests why the forecast that
 * assumes a return to earlier absolute reserves overstated sale proceeds. Labels
 * use later books, so nothing here may feed a decision. */
import assert from 'node:assert/strict';
import { affordableForecast } from './smart-affordable-model';
import { priceCohortOrder } from './smart-cohort-book';
import type { cohortPanels } from './smart-cohort-panels';
import {
  historyAt,
  LAST_ANCHOR,
  seriesBefore,
  type archivedReference,
  type ArchivedOffer,
  type Start,
} from './smart-fillprice-data';
import {
  bestSale,
  CAPITAL,
  isolatedLot,
  levelOrigins,
  logProceeds,
  lotCeiling,
  purchaseHolds,
  requiredGain,
  saleHolds,
  saleWindow,
  SELL_RATE,
  STANDARD,
} from './smart-fillprice-labels';
import { logDepth, logPrice, purchaseMinimum, saleMinimum, type Pool } from './smart-fillprice-model';
import {
  flipSigns,
  gapMoments,
  generator,
  jackknife,
  mean,
  revertingPath,
  signFlip,
  startMean,
  varianceRatio,
} from './smart-fillprice-stats';
import { HOUR, HOURS, PRIOR } from './smart-validation-replay';

type Reference = ReturnType<typeof archivedReference>;
const END = PRIOR + HOURS - 1;
const RATIOS = [2, 6, 24, 72, 168] as const;
const GAPS = [1, 24, 72, 168] as const;
const HALF_LIVES = [24, 72, 168, 336] as const;
const DRAWS = 2000;
const xor = (v: bigint) => Number(v) / 1e18;
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const atLeast = (nulls: readonly number[], v: number) => (1 + nulls.filter((n) => n >= v).length) / (nulls.length + 1);

/** H1. Compare variance ratios and the return towards the trailing 502-hour mean
 * with random signs on the same updates. Power uses simulated reverting series. */
export function reversionTest(starts: readonly Start[], draws = DRAWS, trials = 200) {
  const series = seriesBefore(starts, Infinity);
  // Map every start to its slice of a stitched series, so flipped paths stay continuous.
  const place = starts.map((s) => {
    const begin = s.startMs - PRIOR * HOUR;
    const k = series.findIndex((v) => v.fromMs <= begin && begin < v.fromMs + v.books.length * HOUR);
    const from = (begin - series[k].fromMs) / HOUR;
    assert(series[k].books[from].x === s.books[0].x && series[k].books.length >= from + PRIOR + HOURS);
    return { k, from };
  });
  const z = series.map((v) => v.books.map(logPrice));
  const windows = (paths: readonly ArrayLike<number>[]) =>
    place.map(({ k, from }) => Array.prototype.slice.call(paths[k], from, from + PRIOR + HOURS) as number[]);
  const slope = (rows: readonly (readonly number[])[], h: number, omit = -1) => {
    let cross = 0,
      square = 0;
    for (const [i, row] of rows.entries()) {
      if (i === omit) continue;
      const m = gapMoments(row, PRIOR, h, PRIOR);
      cross += m.cross;
      square += m.square;
    }
    return cross / square;
  };
  const measure = (paths: readonly ArrayLike<number>[]) => {
    const rows = windows(paths);
    const session = rows.map((r) => r.slice(PRIOR));
    return { ratios: RATIOS.map((k) => varianceRatio(session, k)), slopes: GAPS.map((h) => slope(rows, h)) };
  };
  const actual = measure(z);
  const random = generator('h1/null');
  const nulls = Array.from({ length: draws }, () => measure(z.map((p) => flipSigns(p, random))));
  const rows = windows(z);
  const slopes = GAPS.map((h, j) => {
    const sample = nulls.map((n) => n.slopes[j]);
    const bias = mean(sample);
    const { value, se, low, high } = jackknife(rows.length, (omit) => slope(rows, h, omit));
    const net = value - bias;
    return {
      hours: h,
      slope: value,
      nullMean: bias,
      nullSd: Math.sqrt(sample.reduce((s, v) => s + (v - bias) ** 2, 0) / (draws - 1)),
      corrected: net,
      se,
      low: low - bias,
      high: high - bias,
      p: atLeast(sample, value),
      impliedHalfLifeHours: net > 0 && net < 1 ? -h / Math.log2(1 - net) : null,
    };
  });
  const cut = GAPS.map((_, j) => nulls.map((n) => n.slopes[j]).sort((a, b) => b - a)[Math.floor(0.025 * draws)]);
  const ratios = RATIOS.map((k, j) => {
    const sample = nulls.map((n) => n.ratios[j]);
    const session = rows.map((r) => r.slice(PRIOR));
    const jack = jackknife(session.length, (omit) =>
      varianceRatio(
        session.filter((_, i) => i !== omit),
        k
      )
    );
    return {
      hours: k,
      ratio: actual.ratios[j],
      nullMean: mean(sample),
      low: jack.low,
      high: jack.high,
      pReversion: (1 + sample.filter((v) => v <= actual.ratios[j]).length) / (draws + 1),
      pTrend: atLeast(sample, actual.ratios[j]),
    };
  });
  const power = HALF_LIVES.map((halfLife) => {
    const draw = generator(`h1/power/${halfLife}`);
    const hits = { day: 0, week: 0, either: 0 };
    for (let i = 0; i < trials; i++) {
      const { slopes: s } = measure(z.map((p) => revertingPath(p, halfLife, draw)));
      const a = s[1] >= cut[1],
        b = s[3] >= cut[3];
      hits.day += Number(a);
      hits.week += Number(b);
      hits.either += Number(a || b);
    }
    return { halfLifeHours: halfLife, day: hits.day / trials, week: hits.week / trials, either: hits.either / trials };
  });
  const detected = slopes[1].p <= 0.025 || slopes[3].p <= 0.025;
  return {
    starts: starts.length,
    draws,
    ratios,
    slopes,
    power,
    detected,
    supported: !detected || slopes[3].high < 0.5,
    fullReturnRejected: slopes[3].high < 1,
  };
}

/** Hours since the last reserve change at every book of a start. */
export function ages(books: readonly Pool[]) {
  let age = 0;
  return books.map((b, i) => {
    const same = i > 0 && b.x === books[i - 1].x && b.t === books[i - 1].t;
    age = i === 0 ? 0 : same ? age + 1 : 0;
    return age;
  });
}

/** Mean per start of a selected subset minus all admissible hours, with a null that
 * rotates the selection around the session and keeps its clustering. */
export function selectionContrast(
  groups: readonly { startMs: number; values: readonly (number | null)[]; selected: ReadonlySet<number> }[],
  label: string,
  draws = DRAWS
) {
  const used = groups.filter((g) => g.selected.size > 0);
  const average = (values: readonly (number | null)[]) => {
    const known = values.filter((v): v is number => v !== null);
    return known.length ? mean(known) : null;
  };
  const contrast = (g: (typeof used)[number], shift: number) => {
    const n = g.values.length;
    const picked = average([...g.selected].map((e) => g.values[(e + shift) % n]));
    const all = average(g.values);
    return picked === null || all === null ? null : picked - all;
  };
  const rows = used.map((g) => ({
    startMs: g.startMs,
    hours: g.selected.size,
    selected: average([...g.selected].map((e) => g.values[e])),
    all: average(g.values),
    difference: contrast(g, 0),
  }));
  const present = rows.filter((r): r is typeof r & { difference: number } => r.difference !== null);
  const usable = used.filter((_, i) => rows[i].difference !== null);
  const observed = mean(present.map((r) => r.difference));
  const random = generator(`h2/${label}`);
  const nulls = Array.from({ length: draws }, () => {
    const parts = usable.flatMap((g) => {
      const v = contrast(g, 1 + Math.floor(random() * (g.values.length - 1)));
      return v === null ? [] : [v];
    });
    return mean(parts);
  });
  return {
    interval: startMean(present.map((r) => r.difference)),
    selected: mean(present.map((r) => r.selected!)),
    all: mean(present.map((r) => r.all!)),
    nullMean: mean(nulls),
    pLower: (1 + nulls.filter((v) => v <= observed).length) / (draws + 1),
    pHigher: (1 + nulls.filter((v) => v >= observed).length) / (draws + 1),
    byStart: rows.map((r) => ({ ...r, date: day(r.startMs) })),
  };
}

/** H2. Path after eligible offers against all hours of the same sessions. */
export function adverseSelection(starts: readonly Start[], hours: Reference['hours']) {
  const rows = starts
    .filter((s) => hours.get(s.startMs)!.size > 0)
    .map((s) => {
      const z = s.books.map(logPrice);
      const fall = (h: number) =>
        Array.from({ length: LAST_ANCHOR + 1 }, (_, e) => z[PRIOR + e] - z[Math.min(END, PRIOR + e + h)]);
      const exits = Array.from({ length: LAST_ANCHOR + 1 }, (_, e) => {
        const at = PRIOR + e;
        const held = purchaseMinimum(s.books[at], STANDARD);
        const best = bestSale(s.books, held, 50, 'hour', ...saleWindow(at, END - at, 'hour'));
        return best ? Math.log(xor(best.out) / xor(STANDARD)) : null;
      });
      return {
        startMs: s.startMs,
        selected: new Set([...hours.get(s.startMs)!].filter((e) => e <= LAST_ANCHOR)),
        prior24: Array.from({ length: LAST_ANCHOR + 1 }, (_, e) => z[PRIOR + e] - z[PRIOR + e - 24]),
        fall1: fall(1),
        fall24: fall(24),
        fall168: fall(168),
        proceeds: exits,
        purchase: Array.from({ length: LAST_ANCHOR + 1 }, (_, e) =>
          Number(purchaseHolds(s.books[PRIOR + e], s.books[PRIOR + e + 1], STANDARD))
        ),
      };
    });
  const test = (key: 'prior24' | 'fall1' | 'fall24' | 'fall168' | 'proceeds' | 'purchase') =>
    selectionContrast(
      rows.map((r) => ({ startMs: r.startMs, values: r[key], selected: r.selected })),
      key
    );
  const result = {
    starts: rows.length,
    hours: rows.reduce((n, r) => n + r.selected.size, 0),
    priorMove24h: test('prior24'),
    fall1h: test('fall1'),
    fall24h: test('fall24'),
    fall168h: test('fall168'),
    logBestProceeds: test('proceeds'),
    purchaseSurvival: test('purchase'),
  };
  const low = Math.min(result.fall24h.pLower, result.fall168h.pLower),
    high = Math.min(result.fall24h.pHigher, result.fall168h.pHigher);
  return { ...result, verdict: low <= 0.025 ? 'supported' : high <= 0.025 ? 'reversed' : 'inconclusive' };
}

const BUCKETS = [
  ['0', 0, 0],
  ['1-2', 1, 2],
  ['3-5', 3, 5],
  ['6-11', 6, 11],
  ['12+', 12, Infinity],
] as const;

/** H3. One-hour survival of protected minimums by the age of the quote. */
export function staleness(starts: readonly Start[], tape: ReturnType<typeof cohortPanels>['pools']) {
  const rows = starts.map((s) => {
    const age = ages(s.books);
    return Array.from({ length: HOURS - 1 }, (_, e) => {
      const now = s.books[PRIOR + e],
        next = s.books[PRIOR + e + 1];
      const held = purchaseMinimum(now, STANDARD);
      const buy = purchaseMinimum(next, STANDARD),
        out = saleMinimum(now, held, 50),
        later = saleMinimum(next, held, 50);
      return {
        age: age[PRIOR + e],
        update: Number(now.x !== next.x || now.t !== next.t),
        purchase: Number(buy >= held),
        sale: Number(later >= out),
        purchaseLoss: buy < held ? Math.log(xor(held) / xor(buy)) : null,
        saleLoss: later < out && later > 0n ? Math.log(xor(out) / xor(later)) : null,
      };
    });
  });
  type Key = 'update' | 'purchase' | 'sale' | 'purchaseLoss' | 'saleLoss';
  const average = (row: (typeof rows)[number], key: Key, test: (age: number) => boolean) => {
    const known = row.flatMap((r) => (test(r.age) && r[key] !== null ? [r[key]] : []));
    return known.length ? mean(known) : null;
  };
  const byStart = (key: Key, test: (age: number) => boolean) =>
    rows.map((row) => average(row, key, test)).filter((v): v is number => v !== null);
  const buckets = BUCKETS.map(([name, low, high]) => {
    const test = (a: number) => a >= low && a <= high;
    return {
      hours: name,
      count: rows.reduce((n, row) => n + row.filter((r) => test(r.age)).length, 0),
      update: startMean(byStart('update', test)),
      purchase: startMean(byStart('purchase', test)),
      sale: startMean(byStart('sale', test)),
      purchaseLoss: startMean(byStart('purchaseLoss', test)),
      saleLoss: startMean(byStart('saleLoss', test)),
    };
  });
  const contrast = (key: Key) => {
    const values = rows.flatMap((row) => {
      const a = average(row, key, (v) => v === 0),
        b = average(row, key, (v) => v >= 3);
      return a === null || b === null ? [] : [a - b];
    });
    return { ...startMean(values), p: signFlip(values).twoSided, positive: values.filter((v) => v > 0).length };
  };
  const freshMinusStale = {
    update: contrast('update'),
    purchase: contrast('purchase'),
    sale: contrast('sale'),
    purchaseLoss: contrast('purchaseLoss'),
    saleLoss: contrast('saleLoss'),
  };
  const last = starts.at(-1)!;
  const quarters = [...tape.keys()].sort((a, b) => a - b).map((at) => ({ x: tape.get(at)![0], t: tape.get(at)![1] }));
  const hourly = last.books.slice(PRIOR);
  assert(hourly.every((b, i) => b.x === quarters[i * 4].x && b.t === quarters[i * 4].t));
  const updates = hourly.slice(1).filter((b, i) => b.x !== hourly[i].x || b.t !== hourly[i].t).length;
  const u = updates / (hourly.length - 1);
  const subhour = [1, 2, 3, 4].map((d) => {
    const pairs = quarters.slice(0, -d).map((now, i) => {
      const next = quarters[i + d];
      const held = purchaseMinimum(now, STANDARD);
      return {
        update: Number(now.x !== next.x || now.t !== next.t),
        purchase: Number(purchaseHolds(now, next, STANDARD)),
        sale: Number(saleHolds(now, next, held, 50)),
      };
    });
    return {
      minutes: 15 * d,
      quotes: pairs.length,
      update: mean(pairs.map((p) => p.update)),
      updateModel: 1 - (1 - u) ** (d / 4),
      purchase: mean(pairs.map((p) => p.purchase)),
      sale: mean(pairs.map((p) => p.sale)),
      survivalModel: 1 - (1 - (1 - u) ** (d / 4)) / 2,
    };
  });
  return {
    starts: starts.length,
    buckets,
    freshMinusStale,
    supported: { purchase: freshMinusStale.purchase.p <= 0.025, sale: freshMinusStale.sale.p <= 0.025 },
    subhour: { starts: 1, hourlyUpdateRate: u, delays: subhour },
  };
}

/** Split the overstatement of ln(best executable proceeds) at one decision hour. */
export function decompose(start: Pick<Start, 'books'>, hour: number, held: bigint, left = END - PRIOR - hour) {
  const at = PRIOR + hour;
  const books = start.books.slice(at - PRIOR, at);
  const now = logPrice(start.books[at]);
  const real = bestSale(start.books, held, 50, 'hour', ...saleWindow(at, left, 'hour'));
  const origins = levelOrigins(books, held, left, 50, 'hour');
  const known = origins.flatMap((exit, o) => {
    if (!exit) return [];
    const { value, impact } = logProceeds(held, books[exit.index], 50);
    const from = logPrice(books[o]);
    return [{ value, impact, from, move: logPrice(books[exit.index]) - from, depth: logDepth(books[exit.index]) }];
  });
  if (!real || !known.length) return { missingOrigins: origins.length - known.length, row: null };
  const exit = start.books[real.index];
  const { value, impact } = logProceeds(held, exit, 50);
  const average = (key: 'value' | 'impact' | 'from' | 'move' | 'depth') => mean(known.map((k) => k[key]));
  const level = now - average('from'),
    move = logPrice(exit) - now - average('move'),
    depth = impact - average('impact');
  return {
    missingOrigins: origins.length - known.length,
    row: {
      total: average('value') - value,
      level,
      move,
      depth,
      ownImpact: impact,
      liquidityDrift: logDepth(exit) - average('depth'),
      realized: value,
    },
  };
}

type Part = NonNullable<ReturnType<typeof decompose>['row']>;
const PARTS = ['total', 'level', 'move', 'depth', 'ownImpact', 'liquidityDrift', 'realized'] as const;

/** Start-equal means with jackknife intervals. */
function summarizeParts(rows: readonly { startMs: number; hour: number; row: Part }[]) {
  const groups = [...Map.groupBy(rows, (r) => r.startMs)].sort(([a], [b]) => a - b);
  const starts = groups.map(([startMs, group]) => {
    const hours = [...Map.groupBy(group, (r) => r.hour).values()];
    const value = (key: keyof Part) => mean(hours.map((h) => mean(h.map((r) => r.row[key]))));
    return {
      date: day(startMs),
      hours: hours.length,
      ...(Object.fromEntries(PARTS.map((k) => [k, value(k)])) as Record<keyof Part, number>),
    };
  });
  const parts = Object.fromEntries(PARTS.map((k) => [k, startMean(starts.map((s) => s[k]))])) as Record<
    keyof Part,
    ReturnType<typeof startMean>
  >;
  return { starts: starts.length, hours: starts.reduce((n, s) => n + s.hours, 0), parts, byStart: starts };
}

/** Attribution, H4 and the proceeds side of H5. */
export function attribution(starts: readonly Start[], offers: readonly ArchivedOffer[]) {
  const byStart = new Map(starts.map((s) => [s.startMs, s]));
  let missingRealized = 0,
    partialOrigins = 0;
  const take = (startMs: number, hour: number, held: bigint, left?: number) => {
    const { row, missingOrigins } = decompose(byStart.get(startMs)!, hour, held, left);
    missingRealized += Number(!row);
    partialOrigins += Number(missingOrigins > 0);
    return row;
  };
  const ordinary = starts
    .filter((s) => s.approved)
    .flatMap((s) =>
      Array.from({ length: Math.floor(LAST_ANCHOR / 6) + 1 }, (_, i) => 6 * i).flatMap((hour) => {
        const row = take(s.startMs, hour, purchaseMinimum(s.books[PRIOR + hour], STANDARD));
        return row ? [{ startMs: s.startMs, hour, row }] : [];
      })
    );
  const eligible = offers.map((o) => {
    const s = byStart.get(o.startMs)!;
    const at = PRIOR + o.hour;
    const history = historyAt(s, o.hour);
    const launch = s.books[PRIOR],
      end = s.books[END];
    const forecast = affordableForecast(
      {
        capitalX: launch.x,
        capitalT: launch.t,
        cash: CAPITAL,
        available: o.available,
        gross: o.gross,
        held: o.held,
        timeLeftMs: o.hours * HOUR,
      },
      [...history.xs, o.quote.x],
      [...history.ts, o.quote.t]
    );
    if (o.forecast) assert.deepEqual(o.forecast, forecast, 'Archived absolute-level forecast changed');
    assert(forecast.reason !== 'expiry');
    const lot = isolatedLot(o, s.books.slice(at, at + o.hours + 1), 50, 'hour', false);
    const realized = lotCeiling(lot, requiredGain(launch, end), o.available, 1);
    return {
      startMs: o.startMs,
      hour: o.hour,
      accepted: forecast.enter,
      forecast: forecast.retry === null ? 0 : xor(BigInt(forecast.retry)),
      realized: realized === null ? 0 : xor(realized),
      row: take(o.startMs, o.hour, o.held, o.hours),
    };
  });
  const known = eligible.filter((e): e is typeof e & { row: Part } => e.row !== null);
  const all = summarizeParts(ordinary),
    offered = summarizeParts(known),
    accepted = summarizeParts(known.filter((e) => e.accepted));
  // A real return to earlier levels makes the later move offset the level premise.
  const offset = (rows: readonly { startMs: number; row: Part }[]) => {
    const dates = [...new Set(rows.map((r) => r.startMs))].sort((a, b) => a - b);
    return jackknife(dates.length, (omit) => {
      const used = rows.filter((r) => r.startMs !== dates[omit]);
      const x = mean(used.map((r) => r.row.level)),
        y = mean(used.map((r) => r.row.move));
      return (
        used.reduce((s, r) => s + (r.row.level - x) * (r.row.move - y), 0) /
        used.reduce((s, r) => s + (r.row.level - x) ** 2, 0)
      );
    });
  };
  const errors = [...Map.groupBy(eligible, (e) => e.startMs)]
    .sort(([a], [b]) => a - b)
    .map(([startMs, rows]) => {
      const hourly = (list: typeof rows, pick: (r: (typeof rows)[number]) => number) =>
        list.length
          ? mean([...Map.groupBy(list, (r) => r.hour).values()].map((h) => mean(h.map((r) => pick(r)))))
          : null;
      const chosen = rows.filter((r) => r.accepted);
      return {
        date: day(startMs),
        offers: rows.length,
        accepted: chosen.length,
        acceptedHours: new Set(chosen.map((r) => r.hour)).size,
        forecastAll: hourly(rows, (r) => r.forecast)!,
        realizedAll: hourly(rows, (r) => r.realized)!,
        errorAll: hourly(rows, (r) => r.forecast - r.realized)!,
        forecastAccepted: hourly(chosen, (r) => r.forecast),
        realizedAccepted: hourly(chosen, (r) => r.realized),
        errorAccepted: hourly(chosen, (r) => r.forecast - r.realized),
        proceedsErrorAll: hourly(
          rows.filter((r) => r.row),
          (r) => r.row!.total
        ),
        proceedsErrorAccepted: hourly(
          chosen.filter((r) => r.row),
          (r) => r.row!.total
        ),
      };
    });
  const chosen = errors.filter((e) => e.errorAccepted !== null);
  const worse = chosen.filter((e) => e.errorAccepted! > e.errorAll).length;
  const fx = mean(eligible.map((e) => e.forecast)),
    fy = mean(eligible.map((e) => e.realized));
  const spread = eligible.reduce((s, e) => s + (e.forecast - fx) ** 2, 0);
  const share = Math.abs(offered.parts.depth.value! / offered.parts.total.value!);
  return {
    missingRealized,
    partialOrigins,
    allHours: all,
    eligible: offered,
    accepted,
    moveOnLevel: { allHours: offset(ordinary), eligible: offset(known) },
    selection: {
      startsWithAccepted: chosen.length,
      acceptedWorse: worse,
      supported: chosen.length > 0 && 2 * worse > chosen.length,
      slopeRealizedOnForecast:
        spread > 0 ? eligible.reduce((s, e) => s + (e.forecast - fx) * (e.realized - fy), 0) / spread : null,
      errorAll: startMean(errors.map((e) => e.errorAll)),
      errorAccepted: startMean(chosen.map((e) => e.errorAccepted!)),
      difference: startMean(chosen.map((e) => e.errorAccepted! - e.errorAll)),
      byStart: errors,
    },
    depthMaterial: { shareOfTotal: share, material: share >= 0.1 || Math.abs(offered.parts.depth.value!) >= 0.01 },
  };
}

/** H5. How often and how much reserves move other than along the swap curve. */
export function liquidityMoves(starts: readonly Start[]) {
  const rows = starts.map((s) => {
    const session = s.books.slice(PRIOR - 1);
    let updates = 0,
      moved = 0,
      price = 0,
      depth = 0,
      largest = 0;
    for (let i = 1; i < session.length; i++) {
      const a = session[i - 1],
        b = session[i];
      if (a.x === b.x && a.t === b.t) continue;
      const dz = logPrice(b) - logPrice(a),
        dl = logDepth(b) - logDepth(a);
      updates++;
      moved += Number(Math.abs(dl) > 0.001);
      price += (dz / 2) ** 2;
      depth += dl ** 2;
      largest = Math.max(largest, Math.abs(dl));
    }
    const l = s.books.map(logDepth);
    return {
      date: day(s.startMs),
      approved: s.approved,
      updates,
      liquidityUpdates: moved,
      shareOfUpdates: moved / updates,
      shareOfVariance: depth / (depth + price),
      largest,
      sessionDrift: l[END] - l[PRIOR],
      againstTrailing: mean(l.slice(PRIOR)) - mean(l.slice(0, PRIOR)),
    };
  });
  const pick = (key: 'shareOfUpdates' | 'shareOfVariance' | 'sessionDrift' | 'againstTrailing') =>
    startMean(rows.map((r) => r[key]));
  return {
    shareOfUpdates: pick('shareOfUpdates'),
    shareOfVariance: pick('shareOfVariance'),
    sessionDrift: pick('sessionDrift'),
    againstTrailing: pick('againstTrailing'),
    byStart: rows,
  };
}

/** H6. Price every included reference order at its inclusion pool and at the book
 * observed in the same hour. The gap is simulated impact of the group itself. */
export function peerImpact(starts: readonly Start[], controls: Reference['controls']) {
  const byStart = new Map(starts.map((s) => [s.startMs, s]));
  const summarize = (carry: boolean, side: 'buy' | 'sell') => {
    const rows: { startMs: number; gap: number }[] = [];
    for (const { replay } of controls) {
      if (replay.carry !== carry) continue;
      const { depth, haircut } = replay.schedule;
      for (const g of replay.outcomes)
        for (const o of g.traces) {
          if (o.side !== side || o.status === 'pending') continue;
          const book = byStart.get(g.startMs)!.books[PRIOR + Math.floor((o.due - g.startMs) / HOUR)];
          const order = {
            kind: 'order' as const,
            at: 0,
            side,
            input: BigInt(o.input),
            sold: BigInt(o.sold),
            minimum: 1n,
            fee: BigInt(o.fee),
          };
          const output = (pool: Pool) =>
            xor(priceCohortOrder(pool, order, { depth, haircut, sellRate: SELL_RATE }).output);
          rows.push({
            startMs: g.startMs,
            gap: Math.log(output({ x: BigInt(o.inclusionX), t: BigInt(o.inclusionT) }) / output(book)),
          });
        }
    }
    const groups = [...Map.groupBy(rows, (r) => r.startMs)].sort(([a], [b]) => a - b);
    return {
      orders: rows.length,
      affected: rows.filter((r) => r.gap !== 0).length,
      gap: startMean(groups.map(([, g]) => mean(g.map((r) => r.gap)))),
      absolute: startMean(groups.map(([, g]) => mean(g.map((r) => Math.abs(r.gap))))),
      worst: rows.length ? Math.min(...rows.map((r) => r.gap)) : null,
    };
  };
  const result = {
    hourly: { buy: summarize(false, 'buy'), sell: summarize(false, 'sell') },
    persistent: { buy: summarize(true, 'buy'), sell: summarize(true, 'sell') },
  };
  const material = [result.hourly.buy, result.hourly.sell, result.persistent.buy, result.persistent.sell].some(
    (r) => (r.absolute.value ?? 0) >= 0.01
  );
  return { ...result, peersMaterial: material };
}
