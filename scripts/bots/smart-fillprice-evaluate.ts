/** Part 3 of docs/reports/smart-fillprice/protocol.md. Walk-forward scores of the
 * three frozen forms against every declared baseline, equal weight per start, and
 * the fee ceilings they imply on archived offers. Diagnostics only. */
import assert from 'node:assert/strict';
import { affordableForecast } from './smart-affordable-model';
import { historyAt, LAST_ANCHOR, seriesBefore, type ArchivedOffer, type Start } from './smart-fillprice-data';
import { relativeCeiling, simulatedCeiling, type Ceiling } from './smart-fillprice-economics';
import {
  bestSale,
  CAPITAL,
  FEE,
  isolatedLot,
  levelOrigins,
  lotCeiling,
  passageTarget,
  purchaseHolds,
  rebase,
  relativeOrigins,
  requiredGain,
  saleHolds,
  saleWindow,
  STANDARD,
  type Lot,
} from './smart-fillprice-labels';
import {
  eraSurvival,
  fitParams,
  legalSale,
  observe,
  pathForecast,
  purchaseMinimum,
  purchaseSurvival,
  saleMinimum,
  saleSurvival,
  simulate,
  type Depth,
  type Params,
  type PathForm,
  type Pool,
  type Profile,
  type Sample,
  type Signal,
} from './smart-fillprice-model';
import {
  brier,
  concordance,
  deletions,
  logLoss,
  mean,
  pinball,
  reliability,
  signFlip,
  startMean,
  weightedQuantiles,
} from './smart-fillprice-stats';
import { watchRegime } from './smart-regime-odds-model';
import { HOUR, HOURS, PRIOR } from './smart-validation-replay';

const END = PRIOR + HOURS - 1;
const FORMS = ['reversion', 'state', 'calibrated'] as const;
const PATH_FORMS = ['walk', 'reversion', 'state'] as const satisfies readonly PathForm[];
const MODELS = ['walk', ...FORMS, 'level', 'relative'] as const;
const CONSTANTS = ['constant', 'base', 'baseByTime'] as const;
type Model = (typeof MODELS)[number];
type Name = Model | (typeof CONSTANTS)[number];
const NAMES: readonly Name[] = [...MODELS, ...CONSTANTS];
export const CHARGES = [0, 2, 3] as const;
const DEPTHS: readonly Depth[] = [100, 50];
const PROFILES: readonly Profile[] = ['prompt', 'hour'];
const TESTS = 12;
export const CUTOFFS = [0.5, 0.6, 0.7, 0.8, 0.9] as const;

const xor = (v: bigint) => Number(v) / 1e18;
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const laplace = (events: number, total: number) => (events + 1) / (total + 2);

type Common = { startMs: number; approved: boolean; regime: string; hours: number };
export type EventRow = Common & { event: boolean; p: Record<Model, number> };
/** Whether both reserves stayed unchanged for the hour, with the forecast floors. */
export type QuietRow = { startMs: number; event: boolean; p: Record<PathForm, number> };
export type ValueRow = Common & { outcome: number; q: Record<Exclude<Model, 'calibrated'> | 'unchanged', number[]> };

/** Causal direction label of the standing regime study at the quote. */
function regimeAt(start: Start, hour: number) {
  const at = PRIOR + hour;
  const window = start.books.slice(at - PRIOR, at + 1);
  return watchRegime(
    window.map((b) => b.x),
    window.map((b) => b.t),
    start.books[at].x,
    start.books[at].t
  ).regime;
}

/** Survival of the protected amounts one hour later. */
export function survivalRows(start: Start, params: Params) {
  const purchase: EventRow[] = [],
    sale: EventRow[] = [],
    quiet: QuietRow[] = [],
    signals: Signal[] = [];
  for (let e = 0; e < HOURS - 1; e++) {
    const at = PRIOR + e;
    const quote = start.books[at],
      next = start.books[at + 1];
    const past = start.books.slice(at - PRIOR, at);
    const signal = observe(historyAt(start, e), quote);
    signals.push(signal);
    quiet.push({
      startMs: start.startMs,
      event: quote.x === next.x && quote.t === next.t,
      p: {
        walk: eraSurvival(signal, params, 'walk').low,
        reversion: eraSurvival(signal, params, 'reversion').low,
        state: eraSurvival(signal, params, 'state').low,
      },
    });
    const held = purchaseMinimum(quote, STANDARD),
      floor = saleMinimum(quote, held, 50);
    const count = { buyLevel: 0, sellLevel: 0, buyRelative: 0, sellRelative: 0 };
    const buys = past.map((b) => purchaseMinimum(b, STANDARD)),
      sales = past.map((b) => saleMinimum(b, held, 50));
    for (let i = 0; i + 1 < past.length; i++) {
      count.buyLevel += Number(buys[i + 1] >= buys[i]);
      count.sellLevel += Number(sales[i + 1] >= sales[i]);
      const moved = rebase(quote, past[i], past[i + 1]);
      count.buyRelative += Number(purchaseMinimum(moved, STANDARD) >= held);
      count.sellRelative += Number(saleMinimum(moved, held, 50) >= floor);
    }
    const n = past.length - 1;
    const common = {
      startMs: start.startMs,
      approved: start.approved,
      regime: regimeAt(start, e),
      hours: HOURS - 1 - e,
    };
    const forms = (predict: typeof purchaseSurvival) => ({
      walk: predict(signal, params, 'walk'),
      reversion: predict(signal, params, 'reversion'),
      state: predict(signal, params, 'state'),
      calibrated: predict(signal, params, 'calibrated'),
    });
    purchase.push({
      ...common,
      event: purchaseHolds(quote, next, STANDARD),
      p: { ...forms(purchaseSurvival), level: laplace(count.buyLevel, n), relative: laplace(count.buyRelative, n) },
    });
    sale.push({
      ...common,
      event: saleHolds(quote, next, held, 50),
      p: { ...forms(saleSurvival), level: laplace(count.sellLevel, n), relative: laplace(count.sellRelative, n) },
    });
  }
  return { purchase, sale, quiet, signals };
}

type Variant = { charges: (typeof CHARGES)[number]; depth: Depth; profile: Profile; kind: 'held' | 'joint' };
const nameOf = ({ charges, depth, profile, kind }: Variant) => `${kind}-${charges}-${depth}-${profile}`;
export const VARIANTS: readonly Variant[] = [
  ...CHARGES.flatMap((charges) =>
    DEPTHS.flatMap((depth) => PROFILES.map((profile) => ({ charges, depth, profile, kind: 'held' as const })))
  ),
  ...([2, 3] as const).map((charges) => ({
    charges,
    depth: 50 as const,
    profile: 'hour' as const,
    kind: 'joint' as const,
  })),
];

/** Odds of every model for one lot, plus proceeds quantiles as a share of gross. */
export function lotForecasts(
  input: { past: readonly Pool[]; quote: Pool; gross: bigint; held: bigint; hours: number; label: string },
  signal: Signal,
  params: Params,
  count = 2000
) {
  const { past, quote, gross, held, hours, label } = input;
  const targets = CHARGES.map((k) => passageTarget(gross, k));
  const paths = Object.fromEntries(
    PATH_FORMS.map((form) => [form, simulate(signal, params, form, hours, label, count)])
  ) as Record<PathForm, ReturnType<typeof simulate>>;
  const fill = purchaseSurvival(signal, params, 'calibrated');
  const p: Record<string, Record<Model, number>> = Object.fromEntries(VARIANTS.map((v) => [nameOf(v), {}])) as never;
  const quantiles = {} as Record<Exclude<Model, 'calibrated'>, number[]>;
  const buys = past.map((b) => purchaseMinimum(b, gross));
  for (const depth of DEPTHS)
    for (const profile of PROFILES) {
      const main = depth === 50 && profile === 'hour';
      const set = (kind: Variant['kind'], k: number, model: Model, value: number) => {
        const cell = p[nameOf({ charges: CHARGES[k], depth, profile, kind })];
        if (cell) cell[model] = value;
      };
      for (const form of PATH_FORMS) {
        const query = { quote, held, depth, profile, targets, params, form };
        const f = pathForecast(query, signal, paths[form]);
        f.passage.forEach((r, k) => {
          set('held', k, form, r.held);
          set('joint', k, form, r.joint);
        });
        if (main) quantiles[form] = f.quantiles.map((v) => xor(v) / xor(gross));
        if (form === 'walk')
          pathForecast({ ...query, form: 'calibrated' }, signal, paths.walk).passage.forEach((r, k) => {
            set('held', k, 'calibrated', r.held);
            set('joint', k, 'calibrated', r.held * fill);
          });
      }
      const historical = {
        level: { exits: levelOrigins(past, held, hours, depth, profile), fills: (o: number) => buys[o + 1] >= buys[o] },
        relative: {
          exits: relativeOrigins(past, quote, held, hours, depth, profile),
          fills: (o: number) => purchaseMinimum(rebase(quote, past[o], past[o + 1]), gross) >= held,
        },
      };
      for (const model of ['level', 'relative'] as const) {
        const { exits, fills } = historical[model];
        const filled = main ? exits.map((_, o) => fills(o)) : [];
        targets.forEach((target, k) => {
          const hit = exits.map((x) => !!x && x.out >= target);
          set('held', k, model, laplace(hit.filter(Boolean).length, hit.length));
          if (main) set('joint', k, model, laplace(hit.filter((h, o) => h && filled[o]).length, hit.length));
        });
        if (main) quantiles[model] = weightedQuantiles(exits.map((x) => (x ? xor(x.out) / xor(gross) : 0)));
      }
    }
  return { p, quantiles, paths };
}

/** Passage and proceeds rows for the standard lot every sixth hour. */
export function passageRows(start: Start, params: Params, count = 2000) {
  const events: Record<string, EventRow[]> = Object.fromEntries(VARIANTS.map((v) => [nameOf(v), []]));
  const values: ValueRow[] = [];
  for (let e = 0; e <= LAST_ANCHOR; e += 6) {
    const at = PRIOR + e,
      hours = END - at;
    const quote = start.books[at];
    const past = start.books.slice(at - PRIOR, at);
    const signal = observe(historyAt(start, e), quote);
    const held = purchaseMinimum(quote, STANDARD);
    const input = { past, quote, gross: STANDARD, held, hours, label: `${start.startMs}/${e}` };
    const { p, quantiles } = lotForecasts(input, signal, params, count);
    const common = { startMs: start.startMs, approved: start.approved, regime: regimeAt(start, e), hours };
    const filled = purchaseHolds(quote, start.books[at + 1], STANDARD);
    for (const v of VARIANTS) {
      const best = bestSale(start.books, held, v.depth, v.profile, ...saleWindow(at, hours, v.profile));
      const reached = !!best && best.out >= passageTarget(STANDARD, v.charges);
      const name = nameOf(v);
      events[name].push({ ...common, event: v.kind === 'held' ? reached : reached && filled, p: p[name] });
      if (name === 'held-2-50-hour') {
        const now = legalSale(quote, held, 50) ? xor(saleMinimum(quote, held, 50)) / xor(STANDARD) : 0;
        values.push({
          ...common,
          outcome: best ? xor(best.out) / xor(STANDARD) : 0,
          q: { ...quantiles, unchanged: [now, now, now, now, now] },
        });
      }
    }
  }
  return { events, values };
}

/** Refit at each start using only earlier hours, then score, then release its labels. */
export function walkForward(starts: readonly Start[], count = 2000) {
  const samples = { purchase: [] as Sample[], sale: [] as Sample[], passage: [] as Sample[] };
  const purchase: EventRow[] = [],
    sale: EventRow[] = [],
    quiet: QuietRow[] = [],
    values: ValueRow[] = [];
  const events: Record<string, EventRow[]> = Object.fromEntries(VARIANTS.map((v) => [nameOf(v), []]));
  const params = new Map<number, Params>();
  for (const start of starts) {
    const series = seriesBefore(starts, start.startMs).map(({ books }) => ({
      xs: books.map((b) => b.x),
      ts: books.map((b) => b.t),
    }));
    for (const s of Object.values(samples))
      assert(
        s.every((r) => r.start + (HOURS - 1) * HOUR < start.startMs),
        'Unexpired training label'
      );
    const fitted = fitParams(series, samples, String(start.startMs));
    params.set(start.startMs, fitted);
    const hourly = survivalRows(start, fitted);
    const rows = passageRows(start, fitted, count);
    purchase.push(...hourly.purchase);
    sale.push(...hourly.sale);
    quiet.push(...hourly.quiet);
    values.push(...rows.values);
    for (const v of VARIANTS) events[nameOf(v)].push(...rows.events[nameOf(v)]);
    const sample = (signal: Signal, p: number, event: boolean) => ({
      start: start.startMs,
      p,
      heat: signal.heat,
      shock: signal.shock,
      event,
    });
    hourly.signals.forEach((s, i) => {
      samples.purchase.push(sample(s, hourly.purchase[i].p.walk, hourly.purchase[i].event));
      samples.sale.push(sample(s, hourly.sale[i].p.walk, hourly.sale[i].event));
    });
    for (const k of CHARGES)
      rows.events[nameOf({ charges: k, depth: 50, profile: 'hour', kind: 'held' })].forEach((r, i) =>
        samples.passage.push(sample(hourly.signals[6 * i], r.p.walk, r.event))
      );
  }
  return { purchase, sale, quiet, values, events, params };
}

const third = (hours: number) => Math.min(2, Math.floor(((hours - 24) * 3) / (HOURS - 24)));

/** Expanding base rates from earlier starts of the scored population. */
export function withConstants(rows: readonly EventRow[]) {
  const starts = [...Map.groupBy(rows, (r) => r.startMs)].sort(([a], [b]) => a - b);
  return starts.flatMap(([, group], i) => {
    const earlier = starts.slice(0, i).map(([, g]) => g);
    const rate = (pick: (r: EventRow) => boolean) => {
      const rates = earlier.flatMap((g) => {
        const chosen = g.filter(pick);
        return chosen.length ? [mean(chosen.map((r) => Number(r.event)))] : [];
      });
      return (rates.reduce((a, b) => a + b, 0) + 0.5) / (rates.length + 1);
    };
    const base = rate(() => true),
      thirds = [0, 1, 2].map((t) => rate((r) => third(Math.max(24, r.hours)) === t));
    return group.map((r) => ({
      ...r,
      p: { ...r.p, constant: 0.5, base, baseByTime: thirds[third(Math.max(24, r.hours))] } as Record<Name, number>,
    }));
  });
}

type Loss = { startMs: number; loss: Record<string, number> };
/** Mean loss per start for every forecast. */
function startLosses<T extends { startMs: number }>(
  rows: readonly T[],
  names: readonly string[],
  loss: (r: T, name: string) => number
): Loss[] {
  return [...Map.groupBy(rows, (r) => r.startMs)]
    .sort(([a], [b]) => a - b)
    .map(([startMs, group]) => ({
      startMs,
      loss: Object.fromEntries(names.map((n) => [n, mean(group.map((r) => loss(r, n)))])),
    }));
}

/** Paired comparison with each reference. Positive gains favour the forecast. */
function compare(losses: readonly Loss[], names: readonly string[], references: readonly string[]) {
  const starts = losses.map((l) => l.startMs);
  return Object.fromEntries(
    names.map((name) => {
      const against = Object.fromEntries(
        references
          .filter((r) => r !== name)
          .map((r) => {
            const gains = losses.map((l) => l.loss[r] - l.loss[name]);
            const worst = deletions(starts, gains, HOURS * HOUR);
            const { value, low, high } = startMean(gains);
            return [
              r,
              {
                gain: value,
                low,
                high,
                better: gains.filter((g) => g > 0).length,
                withoutOne: worst.one,
                withoutPair: worst.pair,
                p: signFlip(gains).greater,
              },
            ];
          })
      );
      const rows = Object.values(against);
      const stable = rows.every(
        (r) => r.gain! > 0 && r.withoutOne > 0 && (r.withoutPair === null || r.withoutPair > 0)
      );
      const p = Math.max(...rows.map((r) => r.p));
      return [
        name,
        {
          against,
          verdict: stable && p <= 0.05 / TESTS ? 'demonstrated' : stable && p <= 0.05 ? 'suggestive' : 'none',
        },
      ];
    })
  );
}

const REFERENCES = ['constant', 'base', 'baseByTime', 'walk'] as const;

/** Scores for one binary endpoint and population. */
export function scoreEvents(all: readonly EventRow[], detail: boolean) {
  const rows = withConstants(all);
  const losses = startLosses(rows, NAMES, (r, n) => brier(r.p[n as Name], r.event));
  const logs = startLosses(rows, NAMES, (r, n) => logLoss(r.p[n as Name], r.event));
  const rate = mean([...Map.groupBy(rows, (r) => r.startMs).values()].map((g) => mean(g.map((r) => Number(r.event)))));
  const table = (list: readonly Loss[]) =>
    Object.fromEntries(NAMES.map((n) => [n, mean(list.map((l) => l.loss[n]))])) as Record<Name, number>;
  const summary = {
    starts: losses.length,
    quotes: rows.length,
    events: rows.filter((r) => r.event).length,
    startMeanRate: rate,
    hindsightConstant: rate * (1 - rate),
    brier: table(losses),
    log: table(logs),
  };
  if (!detail) return summary;
  const weight = new Map([...Map.groupBy(rows, (r) => r.startMs)].map(([k, g]) => [k, 1 / g.length]));
  return {
    ...summary,
    skill: compare(losses, ['walk', ...FORMS], REFERENCES),
    logSkill: compare(logs, ['walk', ...FORMS], REFERENCES),
    rejected: compare(losses, ['level', 'relative'], REFERENCES),
    reliability: Object.fromEntries(
      MODELS.map((m) => [
        m,
        reliability(rows.map((r) => ({ p: r.p[m], event: r.event, weight: weight.get(r.startMs)! }))),
      ])
    ),
    concordance: Object.fromEntries(
      MODELS.map((m) => {
        const values = [...Map.groupBy(rows, (r) => r.startMs).values()].flatMap((g) => {
          const v = concordance(g.map((r) => ({ p: r.p[m], event: r.event })));
          return v === null ? [] : [v];
        });
        return [m, startMean(values)];
      })
    ),
    byRegime: [...Map.groupBy(rows, (r) => r.regime)]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([regime, group]) => ({
        regime,
        starts: new Set(group.map((r) => r.startMs)).size,
        quotes: group.length,
        rate: mean([...Map.groupBy(group, (r) => r.startMs).values()].map((g) => mean(g.map((r) => Number(r.event))))),
        brier: table(startLosses(group, NAMES, (r, n) => brier(r.p[n as Name], r.event))),
      })),
    byStart: losses.map((l, i) => ({
      date: day(l.startMs),
      rate: mean(rows.filter((r) => r.startMs === l.startMs).map((r) => Number(r.event))),
      brier: l.loss,
      log: logs[i].loss,
    })),
  };
}

/** Pinball scores of the best executable proceeds as a share of gross principal. */
export function scoreValues(all: readonly ValueRow[]) {
  const names = ['walk', 'reversion', 'state', 'level', 'relative', 'unchanged', 'base'] as const;
  const starts = [...Map.groupBy(all, (r) => r.startMs)].sort(([a], [b]) => a - b);
  const rows = starts.flatMap(([, group], i) => {
    const earlier = starts.slice(0, i).flatMap(([, g]) => g.map((r) => ({ v: r.outcome, w: 1 / g.length })));
    const base = earlier.length
      ? weightedQuantiles(
          earlier.map((r) => r.v),
          earlier.map((r) => r.w)
        )
      : null;
    return group.map((r) => ({ ...r, q: { ...r.q, base: base ?? r.q.unchanged } as Record<string, number[]> }));
  });
  const losses = startLosses(rows, names, (r, n) => pinball(r.q[n], r.outcome));
  return {
    starts: losses.length,
    quotes: rows.length,
    pinball: Object.fromEntries(names.map((n) => [n, mean(losses.map((l) => l.loss[n]))])),
    medianBias: Object.fromEntries(
      names.map((n) => [
        n,
        startMean(
          [...Map.groupBy(rows, (r) => r.startMs).values()].map((g) => mean(g.map((r) => r.q[n][2] - r.outcome)))
        ),
      ])
    ),
    coverage80: Object.fromEntries(
      names.map((n) => [
        n,
        mean(
          [...Map.groupBy(rows, (r) => r.startMs).values()].map((g) =>
            mean(g.map((r) => Number(r.outcome >= r.q[n][0] && r.outcome <= r.q[n][4])))
          )
        ),
      ])
    ),
    skill: compare(losses, ['walk', 'reversion', 'state'], ['base', 'unchanged', 'walk']),
    rejected: compare(losses, ['level', 'relative'], ['base', 'unchanged', 'walk']),
    byStart: losses.map((l) => ({ date: day(l.startMs), pinball: l.loss })),
  };
}

/** Descriptive check of the 414 s survival floor. Carries no skill claim. */
export function scoreQuiet(rows: readonly QuietRow[]) {
  const names = ['walk', 'reversion', 'state', 'constant', 'base'] as const;
  const starts = [...Map.groupBy(rows, (r) => r.startMs)].sort(([a], [b]) => a - b);
  const rates = starts.map(([, g]) => mean(g.map((r) => Number(r.event))));
  const all = starts.flatMap(([, g], i) => {
    const base = (rates.slice(0, i).reduce((a, b) => a + b, 0) + 0.5) / (i + 1);
    return g.map((r) => ({ ...r, p: { ...r.p, constant: 0.5, base } }));
  });
  const losses = startLosses(all, names, (r, n) => brier(r.p[n as (typeof names)[number]], r.event));
  return {
    starts: starts.length,
    hours: rows.length,
    unchanged: startMean(rates),
    brier: Object.fromEntries(names.map((n) => [n, mean(losses.map((l) => l.loss[n]))])),
    meanFloor: Object.fromEntries(
      PATH_FORMS.map((n) => [n, startMean(starts.map(([, g]) => mean(g.map((r) => r.p[n]))))])
    ),
  };
}

const CEILINGS = ['level', 'relative', ...PATH_FORMS] as const;
const REALIZED = PROFILES.flatMap((profile) =>
  DEPTHS.flatMap((depth) => [false, true].map((carry) => ({ profile, depth, carry })))
);

/** Forecast every distinct fresh offer and replay it alone on the recorded books. */
export function offerRows(
  starts: readonly Start[],
  offers: readonly ArchivedOffer[],
  params: Map<number, Params>,
  count = 2000
) {
  const byStart = new Map(starts.map((s) => [s.startMs, s]));
  return offers.map((o) => {
    const s = byStart.get(o.startMs)!;
    const at = PRIOR + o.hour,
      hours = o.hours;
    assert(hours >= 24 && hours <= END - at);
    const fitted = params.get(o.startMs)!;
    const launch = s.books[PRIOR],
      end = s.books[END];
    const history = historyAt(s, o.hour);
    const past = s.books.slice(at - PRIOR, at);
    const signal = observe(history, o.quote);
    const input = { past, quote: o.quote, gross: o.gross, held: o.held, hours, label: `${o.startMs}/${o.hour}` };
    const { p, paths } = lotForecasts(input, signal, fitted, count);
    const absolute = affordableForecast(
      {
        capitalX: launch.x,
        capitalT: launch.t,
        cash: CAPITAL,
        available: o.available,
        gross: o.gross,
        held: o.held,
        timeLeftMs: hours * HOUR,
      },
      [...history.xs, o.quote.x],
      [...history.ts, o.quote.t]
    );
    assert(absolute.reason !== 'expiry');
    const both = (make: (depth: Depth) => Ceiling) => ({ full: make(100), half: make(50) });
    const ceilings = {
      relative: both((d) => relativeCeiling(o, o.quote, launch, past, hours, d)),
      walk: both((d) => simulatedCeiling(o, o.quote, launch, paths.walk, d)),
      reversion: both((d) => simulatedCeiling(o, o.quote, launch, paths.reversion, d)),
      state: both((d) => simulatedCeiling(o, o.quote, launch, paths.state, d)),
    };
    const joint = (c: { full: Ceiling; half: Ceiling }) => {
      const { full, half } = c;
      if (full.retry === null || half.retry === null) return null;
      return full.retry < half.retry ? full.retry : half.retry;
    };
    const retry: Record<(typeof CEILINGS)[number], bigint | null> = {
      level: absolute.retry === null ? null : BigInt(absolute.retry),
      relative: joint(ceilings.relative),
      walk: joint(ceilings.walk),
      reversion: joint(ceilings.reversion),
      state: joint(ceilings.state),
    };
    const minimum = requiredGain(launch, end);
    const books = s.books.slice(at, at + hours + 1);
    const realized = REALIZED.map(({ profile, depth, carry }) => {
      const lot = isolatedLot(o, books, depth, profile, carry);
      const cash = lot.proceeds - BigInt(lot.paid) * FEE;
      return {
        lot,
        cash,
        gain: lot.sold && cash > 0n,
        dual: lot.sold && cash >= minimum,
        buffered: lot.sold && cash - FEE >= minimum,
        ceiling: lotCeiling(lot, minimum, o.available, 1),
      };
    });
    const buffered = p['joint-3-50-hour'],
      gain = p['joint-2-50-hour'];
    return {
      startMs: o.startMs,
      hour: o.hour,
      regime: regimeAt(s, o.hour),
      signed: o.sources.has('ordinary') || o.sources.has('incumbent'),
      gain,
      buffered,
      fill: { event: purchaseHolds(s.books[at], s.books[at + 1], o.gross) },
      retry,
      wins: {
        level: Math.min(absolute.full.base.wins, absolute.half.base.wins) / absolute.paths,
        relative: Math.min(ceilings.relative.full.wins, ceilings.relative.half.wins),
        walk: Math.min(ceilings.walk.full.wins, ceilings.walk.half.wins),
        reversion: Math.min(ceilings.reversion.full.wins, ceilings.reversion.half.wins),
        state: Math.min(ceilings.state.full.wins, ceilings.state.half.wins),
      },
      realized,
    };
  });
}

type OfferRow = ReturnType<typeof offerRows>[number];
const hourMean = (rows: readonly OfferRow[], pick: (r: OfferRow) => number) =>
  mean([...Map.groupBy(rows, (r) => r.hour).values()].map((h) => mean(h.map(pick))));
const perStart = (rows: readonly OfferRow[], pick: (r: OfferRow) => number) =>
  [...Map.groupBy(rows, (r) => r.startMs)].sort(([a], [b]) => a - b).map(([, g]) => hourMean(g, pick));

/** Outcomes of a selected set of offers under one execution assumption. */
function fared(rows: readonly OfferRow[], total: readonly OfferRow[], index: number) {
  const outcome = (r: OfferRow) => r.realized[index];
  const count = (test: (o: Lot, r: OfferRow) => boolean) => rows.filter((r) => test(outcome(r).lot, r)).length;
  const chosen = new Set(rows);
  return {
    offers: rows.length,
    hours: new Set(rows.map((r) => r.startMs + '/' + r.hour)).size,
    starts: new Set(rows.map((r) => r.startMs)).size,
    misses: count((l) => !l.filled),
    open: count((l) => l.filled && !l.sold),
    gains: rows.filter((r) => outcome(r).gain).length,
    dual: rows.filter((r) => outcome(r).dual).length,
    buffered: rows.filter((r) => outcome(r).buffered).length,
    /** Mean over starts of net XOR per eligible hour, zero when not accepted. */
    netPerEligibleHour: mean(perStart(total, (r) => (chosen.has(r) ? xor(outcome(r).cash) : 0))),
    byStart: [...Map.groupBy(rows, (r) => r.startMs)]
      .sort(([a], [b]) => a - b)
      .map(([startMs, g]) => ({
        date: day(startMs),
        offers: g.length,
        hours: new Set(g.map((r) => r.hour)).size,
        gains: g.filter((r) => outcome(r).gain).length,
        dual: g.filter((r) => outcome(r).dual).length,
        netPerHour: hourMean(g, (r) => xor(outcome(r).cash)),
      })),
  };
}

/** Fee ceilings, the frozen decision rule and the full cut-off table. */
export function offerEconomics(rows: readonly OfferRow[]) {
  const main = REALIZED.findIndex((r) => r.profile === 'hour' && r.depth === 50 && !r.carry);
  const zero = (v: bigint | null) => (v === null ? 0 : xor(v));
  const ceilings = Object.fromEntries(
    CEILINGS.map((name) => {
      const known = rows.filter((r) => r.retry[name] !== null);
      return [
        name,
        {
          positive: known.length,
          forecast: startMean(perStart(rows, (r) => zero(r.retry[name]))),
          realized: startMean(perStart(rows, (r) => zero(r.realized[main].ceiling))),
          overstatement: startMean(perStart(rows, (r) => zero(r.retry[name]) - zero(r.realized[main].ceiling))),
          covered: known.filter((r) => zero(r.realized[main].ceiling) >= zero(r.retry[name])).length,
        },
      ];
    })
  );
  const accept: Record<string, (r: OfferRow) => boolean> = {
    level: (r) => (r.retry.level ?? -1n) >= FEE,
    relative: (r) => (r.retry.relative ?? -1n) >= FEE,
    walk: (r) => (r.retry.walk ?? -1n) >= FEE,
    reversion: (r) => (r.retry.reversion ?? -1n) >= FEE,
    state: (r) => (r.retry.state ?? -1n) >= FEE,
    calibrated: (r) => r.buffered.calibrated > 0.5,
    all: () => true,
  };
  const rule = Object.fromEntries(
    Object.entries(accept).map(([name, test]) => [name, fared(rows.filter(test), rows, main)])
  );
  const execution = REALIZED.map((r, i) => ({
    ...r,
    all: fared(rows, rows, i),
    level: fared(rows.filter(accept.level), rows, i),
  })).map(({ all, level, ...r }) => {
    const brief = ({ byStart: _, ...rest }: typeof all) => rest;
    return { ...r, all: brief(all), level: brief(level) };
  });
  const cutoffs = Object.fromEntries(
    MODELS.map((m) => [
      m,
      CUTOFFS.map((cut) => {
        const { byStart: _, ...rest } = fared(
          rows.filter((r) => r.gain[m] > cut),
          rows,
          main
        );
        return { cut, ...rest };
      }),
    ])
  );
  const event = (pick: (r: OfferRow) => boolean, p: (r: OfferRow, m: Model) => number) =>
    Object.fromEntries(
      MODELS.map((m) => {
        const loss = perStart(rows, (r) => brier(p(r, m), pick(r)));
        const ranks = [...Map.groupBy(rows, (r) => r.startMs).values()].flatMap((g) => {
          const v = concordance(g.map((r) => ({ p: p(r, m), event: pick(r) })));
          return v === null ? [] : [v];
        });
        return [m, { brier: mean(loss), concordance: startMean(ranks) }];
      })
    );
  const rate = (pick: (r: OfferRow) => boolean) => startMean(perStart(rows, (r) => Number(pick(r))));
  return {
    offers: rows.length,
    hours: new Set(rows.map((r) => r.startMs + '/' + r.hour)).size,
    starts: new Set(rows.map((r) => r.startMs)).size,
    signed: rows.filter((r) => r.signed).length,
    rates: {
      purchaseSurvives: rate((r) => r.fill.event),
      gains: rate((r) => r.realized[main].gain),
      dual: rate((r) => r.realized[main].dual),
      buffered: rate((r) => r.realized[main].buffered),
    },
    gainScores: event(
      (r) => r.realized[main].gain,
      (r, m) => r.gain[m]
    ),
    ceilings,
    rule,
    cutoffs,
    execution,
    byRegime: [...Map.groupBy(rows, (r) => r.regime)]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([regime, group]) => {
        const { byStart: _, ...rest } = fared(group, group, main);
        return { regime, ...rest };
      }),
  };
}

/** Assemble every declared table. */
export function evaluation(run: ReturnType<typeof walkForward>) {
  const approved = <T extends { approved: boolean }>(rows: readonly T[]) => rows.filter((r) => r.approved);
  const main = nameOf({ charges: 2, depth: 50, profile: 'hour', kind: 'held' });
  return {
    primary: {
      purchaseSurvival: scoreEvents(run.purchase, true),
      saleSurvival: scoreEvents(run.sale, true),
      passage: scoreEvents(approved(run.events[main]), true),
      proceeds: scoreValues(approved(run.values)),
    },
    secondary: {
      survivalApproved: {
        purchase: scoreEvents(approved(run.purchase), false),
        sale: scoreEvents(approved(run.sale), false),
      },
      passageApproved: Object.fromEntries(
        Object.entries(run.events).map(([name, rows]) => [name, scoreEvents(approved(rows), false)])
      ),
      passageAllStarts: Object.fromEntries(
        Object.entries(run.events).map(([name, rows]) => [name, scoreEvents(rows, false)])
      ),
      proceedsAllStarts: scoreValues(run.values).pinball,
    },
    lifetimeFloor: scoreQuiet(run.quiet),
    parameters: [...run.params].map(([startMs, p]) => ({
      date: day(startMs),
      reversionSpeed: p.reversion.speed,
      reversionRaw: p.reversion.raw,
      reversionNullMean: p.reversion.bias,
      reversionNullSd: p.reversion.sd,
      reversionHalfLifeHours: p.reversion.speed > 0 ? Math.LN2 / p.reversion.speed : null,
      state: p.state,
      calibration: p.calibration,
    })),
  };
}
