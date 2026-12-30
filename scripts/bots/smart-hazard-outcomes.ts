/** Joint outcomes of isolated lots bought at every eligible hour of each approved start.
 * Neighbouring hours share most of their future, so a calendar start is the only cluster. */
import assert from 'node:assert/strict';
import type { cohortPanels } from './smart-cohort-panels';
import { NETWORK } from './smart-dual-margin-model';
import { hurdle, openingBand } from './smart-execution-research';
import {
  clusterRatio,
  cumulativeIncidence,
  fitMissLaw,
  incidenceAt,
  missLikelihood,
  weightedMean,
  weightedQuantiles,
  type MissRun,
  type Spell,
} from './smart-hazard-estimators';
import {
  buyPrice,
  lotLives,
  netInput,
  saleFits,
  salePrice,
  Tape,
  type Delay,
  type Execution,
  type Life,
  type Rule,
} from './smart-hazard-paths';
import { HOUR, HOURS, PRIOR, units, xor } from './smart-validation-replay';

export type Grant = ReturnType<typeof cohortPanels>['grants'][number];
export type Session = { startMs: number; panel: string; tape: Tape; ordinaryBps: bigint };
export type Row = { startMs: number; hour: number; lives: Life[] };
const BUDGET = 2n * 10n ** 18n;
const LAST = PRIOR + HOURS - 1;
const ROWS = ['missed', 'closed0', 'closed1', 'closed2', 'closed3', 'open'] as const;
type RowClass = (typeof ROWS)[number];

/** Least, middle and greatest fresh order allowed by the strategy's outer limits. */
export function orderSizes() {
  const { min, max } = openingBand();
  assert(max > min && min > 0n);
  return { low: min, middle: (min + max) / 2n, high: max };
}

/** The approved disjoint starts in date order. Refused starts can never open a lot. */
export function approvedSessions(grants: readonly Grant[]): Session[] {
  return grants.flatMap(({ phase, check, startMs, panel, market }) => {
    if (phase || check.rejection !== undefined) return [];
    assert(market.timestamps.length === PRIOR + HOURS && market.timestamps[PRIOR] === startMs);
    const tape = new Tape({ start: market.timestamps[0], xs: market.xorReserves, ts: market.tokenReserves });
    return [{ startMs, panel, tape, ordinaryBps: 100n * BigInt(check.impactLimit) }];
  });
}

/** Buy the same amount at each hour with at least five whole hours after the quote. */
export function populationLives(
  sessions: readonly Session[],
  gross: bigint,
  rule: Rule,
  delay: Delay,
  execution: Execution
): Row[] {
  return sessions.flatMap(({ startMs, tape, ordinaryBps }) => {
    const launch = tape.pool(PRIOR);
    return Array.from({ length: HOURS - 6 }, (_, hour) => {
      const lot = { at: PRIOR + hour, last: LAST, gross, available: BUDGET, ordinaryBps, launch };
      return { startMs, hour, lives: lotLives(tape, lot, rule, delay, execution) };
    });
  });
}

const classOf = ({ state, failures }: Life): RowClass =>
  state !== 'closed' ? state : (`closed${Math.min(3, failures)}` as RowClass);
const share = (part: number, whole: number) => (whole > 0 ? part / whole : null);
const text = (value: bigint | null) => (value === null ? null : xor(value));

/** Sum a weight per start, keeping starts in date order and including empty ones. */
function perStart(rows: readonly Row[], count: (l: Life, r: Row) => number, total: (l: Life, r: Row) => number) {
  const clusters = new Map<number, { count: number; total: number }>();
  for (const r of rows) {
    const c = clusters.get(r.startMs) ?? { count: 0, total: 0 };
    for (const l of r.lives) {
      c.count += l.p * count(l, r);
      c.total += l.p * total(l, r);
    }
    clusters.set(r.startMs, c);
  }
  return clusterRatio([...clusters.values()]);
}

/** Probability, net result and two-currency share of every final outcome. */
export function outcomeTable(rows: readonly Row[]) {
  const all = rows.flatMap((r) => r.lives.map((l) => ({ l, r })));
  const outcomes = ROWS.map((name) => {
    const own = all.filter(({ l }) => classOf(l) === name);
    const weight = own.reduce((s, { l }) => s + l.p, 0);
    const nets = own.map(({ l }) => ({ value: l.net, weight: l.p }));
    const [low, median, high] = weightedQuantiles(nets, [0.1, 0.5, 0.9]);
    const sum = (test: (l: Life) => boolean) =>
      share(
        own.reduce((s, { l }) => s + (test(l) ? l.p : 0), 0),
        weight
      );
    return {
      outcome: name,
      probability: perStart(
        rows,
        (l) => Number(classOf(l) === name),
        () => 1
      ),
      lots: own.length,
      startsSeen: new Set(own.map(({ r }) => r.startMs)).size,
      endHours: new Set(own.map(({ l, r }) => r.startMs + '/' + l.ended)).size,
      meanXor: text(weightedMean(nets)),
      lowXor: text(low),
      medianXor: text(median),
      highXor: text(high),
      meanMarkedXor: text(weightedMean(own.map(({ l }) => ({ value: l.marked, weight: l.p })))),
      profitable: sum((l) => l.net > 0n),
      profitableAfterCharge: sum((l) => l.net > NETWORK),
      dual: sum((l) => l.dual),
      dualAfterCharge: sum((l) => l.spare),
      exhausted: sum((l) => l.exhausted),
      pending: sum((l) => l.pending),
    };
  });
  const total = weightedMean(all.map(({ l }) => ({ value: l.net, weight: l.p })));
  const byStart = [...Map.groupBy(rows, (r) => r.startMs)].map(([startMs, own]) => ({
    startMs,
    meanXor: text(weightedMean(own.flatMap((r) => r.lives.map((l) => ({ value: l.net, weight: l.p }))))),
    closed: own.reduce((s, r) => s + r.lives.reduce((n, l) => n + (l.state === 'closed' ? l.p : 0), 0), 0) / own.length,
    dual: own.reduce((s, r) => s + r.lives.reduce((n, l) => n + (l.dual ? l.p : 0), 0), 0) / own.length,
  }));
  return {
    lots: rows.length,
    starts: byStart.length,
    meanXor: text(total),
    meanMarkedXor: text(weightedMean(all.map(({ l }) => ({ value: l.marked, weight: l.p })))),
    dual: perStart(
      rows,
      (l) => Number(l.dual),
      () => 1
    ),
    outcomes,
    byStart,
  };
}

/** What a lot is worth once k sales have failed, and the closure probability it needs. */
export function afterFailures(rows: readonly Row[], wait: bigint) {
  const lives = rows
    .flatMap((r) => r.lives.map((l) => ({ l, startMs: r.startMs })))
    .filter(({ l }) => l.state !== 'missed');
  return [0, 1, 2, 3].map((k) => {
    const own = lives.filter(({ l }) => l.failures >= k);
    const weight = own.reduce((s, { l }) => s + l.p, 0);
    const pick = (keep: (l: Life) => boolean) =>
      weightedMean(own.filter(({ l }) => keep(l)).map(({ l }) => ({ value: l.net, weight: l.p })));
    const portion = (keep: (l: Life) => boolean) =>
      share(
        own.reduce((s, { l }) => s + (keep(l) ? l.p : 0), 0),
        weight
      );
    const gain = pick((l) => l.net > 0n);
    const loss = pick((l) => l.net <= 0n);
    const required = (w: bigint) =>
      gain === null || loss === null ? null : Number(((w - loss) * 10n ** 9n) / (gain - loss)) / 1e9;
    return {
      failedSales: k,
      weight,
      starts: new Set(own.map((o) => o.startMs)).size,
      closed: portion((l) => l.state === 'closed'),
      profitable: portion((l) => l.net > 0n),
      dual: portion((l) => l.dual),
      meanXor: text(pick(() => true)),
      meanGainXor: text(gain),
      meanLossXor: text(loss),
      requiredProfitable: required(0n),
      requiredProfitableWithCharge: required(wait),
    };
  });
}

/** Proceeds of closed lots against the exact break-even after k failed sales. */
export function breakEven(rows: readonly Row[], sessions: readonly Session[], gross: bigint) {
  const hurdles = new Map(
    sessions.map(({ startMs, tape }) => {
      const spot = (h: number) => ({ x: String(tape.pool(h).x), t: String(tape.pool(h).t) });
      return [startMs, hurdle({ initial: spot(PRIOR), end: spot(LAST) })];
    })
  );
  const sold = rows.flatMap((r) =>
    r.lives.filter((l) => l.state === 'closed').map((l) => ({ l, need: hurdles.get(r.startMs)! }))
  );
  return [0, 1, 2, 3].map((k) => {
    const own = sold.filter(({ l }) => Math.min(3, l.failures) === k);
    const weight = own.reduce((s, { l }) => s + l.p, 0);
    const quantile = weightedQuantiles(
      own.map(({ l }) => ({ value: l.proceeds, weight: l.p })),
      [0.1, 0.25, 0.5, 0.75, 0.9]
    );
    const above = (extra: (l: Life, need: bigint) => bigint) =>
      share(
        own.reduce(
          (s, { l, need }) => s + (l.proceeds - gross - BigInt(l.charges) * NETWORK > extra(l, need) ? l.p : 0),
          0
        ),
        weight
      );
    return {
      failedSales: k,
      weight,
      costXor: xor(gross + BigInt(2 + k) * NETWORK),
      proceedsXor: quantile.map(text),
      coversCost: above(() => 0n),
      // The strict two-currency minimum is one base unit above the rounded benchmark.
      coversBoth: above((_, need) => need - 1n),
    };
  });
}

/** First signable offer and closing by failure count, with each lot censored at its own expiry. */
export function timing(rows: readonly Row[], at: readonly number[] = [6, 24, 72, 168, 330]) {
  const first: Spell[] = [],
    close: Spell[] = [],
    offers: { value: number; weight: number }[] = [],
    closes: { value: number; weight: number }[] = [];
  for (const { lives } of rows)
    for (const l of lives) {
      if (l.state === 'missed') continue;
      const weight = l.p,
        signed = l.attempts[0];
      first.push(signed ? { time: signed.hour - l.opened, cause: 0, weight } : { time: LAST - l.opened, weight });
      if (signed) offers.push({ value: signed.hour - l.opened, weight });
      const time = l.ended - l.opened;
      close.push(l.state === 'closed' ? { time, cause: Math.min(2, l.failures), weight } : { time, weight });
      if (l.state === 'closed') closes.push({ value: time, weight });
    }
  const offered = cumulativeIncidence(first, 1),
    closing = cumulativeIncidence(close, 3);
  return {
    hours: at.map((hour) => ({
      hour,
      offered: 1 - incidenceAt(offered, hour, 1).free,
      closedAfter: incidenceAt(closing, hour, 3).reached,
    })),
    offerHours: weightedQuantiles(offers, [0.1, 0.5, 0.9]),
    closeHours: weightedQuantiles(closes, [0.1, 0.5, 0.9]),
  };
}

type Signed = {
  startMs: number;
  k: number;
  hour: number;
  p: number;
  missed: boolean;
  held: bigint;
  minimum: bigint;
  next?: { hour: number; minimum: bigint };
  ended: boolean;
};

/** Every signed sale, weighted by the chance that its lot reached it. */
export function signedSales(rows: readonly Row[]): Signed[] {
  return rows.flatMap(({ startMs, lives }) =>
    lives.flatMap((l) =>
      l.attempts.map((a, k) => ({
        startMs,
        k,
        p: l.p,
        held: l.held,
        ...a,
        ...(l.attempts[k + 1] && { next: l.attempts[k + 1] }),
        ended: a.missed && !l.attempts[k + 1],
      }))
    )
  );
}

/** Miss probability per start. `unique` counts each start, hour and prior failure count once. */
function missRate(sales: readonly Signed[], starts: readonly number[], unique: boolean) {
  const clusters = new Map(starts.map((s) => [s, { count: 0, total: 0 }]));
  if (!unique)
    for (const s of sales) {
      const c = clusters.get(s.startMs)!;
      c.total += s.p;
      if (s.missed) c.count += s.p;
    }
  else
    for (const group of Map.groupBy(sales, (s) => [s.startMs, s.hour, s.k].join('/')).values()) {
      const c = clusters.get(group[0].startMs)!;
      const weight = group.reduce((n, s) => n + s.p, 0);
      c.total++;
      c.count += group.reduce((n, s) => n + (s.missed ? s.p : 0), 0) / weight;
    }
  return clusterRatio([...clusters.values()]);
}

/** Relative price change in basis points, rounded toward zero. A statistic, not an amount. */
const bps = (from: bigint, to: bigint) => Number(((to - from) * 1_000_000n) / from) / 100;

/** Dependence between failures, and what a lot is offered after one. */
export function dependence(rows: readonly Row[], sessions: readonly Session[], depth: 50 | 100) {
  const sales = signedSales(rows),
    starts = sessions.map((s) => s.startMs);
  const both = (own: readonly Signed[]) => ({
    lots: missRate(own, starts, false),
    saleHours: missRate(own, starts, true),
  });
  const byAttempt = [0, 1, 2, 3].map((k) => ({
    priorFailures: k,
    ...both(sales.filter((s) => (k < 3 ? s.k === k : s.k >= 3))),
  }));
  const tapes = new Map(sessions.map((s) => [s.startMs, s.tape]));
  const features = sales.map((s) => {
    const tape = tapes.get(s.startMs)!;
    const quote = (h: number) => salePrice(tape.pool(h), s.held, depth, 50);
    const day = Array.from({ length: 24 }, (_, i) => quote(s.hour - i));
    const low = day.reduce((a, b) => (a < b ? a : b)),
      high = day.reduce((a, b) => (a > b ? a : b));
    let since = 0;
    while (s.hour - since > 0 && tape.nextChange(s.hour - since - 1) > s.hour - since) since++;
    return { s, range: bps(low, high), move: bps(day[1], day[0]), since };
  });
  const [middle] = weightedQuantiles(
    features.map((f) => ({ value: f.range, weight: f.s.p })),
    [0.5]
  );
  const split = (name: string, test: (f: (typeof features)[number]) => boolean) => ({
    group: name,
    ...both(features.filter(test).map((f) => f.s)),
  });
  const failed = sales.filter((s) => s.missed);
  const total = failed.reduce((n, s) => n + s.p, 0);
  const again = failed.filter((s) => s.next);
  const weigh = (value: (s: Signed) => number) => again.map((s) => ({ value: value(s), weight: s.p }));
  const change = weigh((s) => bps(s.minimum, s.next!.minimum));
  return {
    pooled: both(sales),
    byAttempt,
    afterAnyMiss: both(sales.filter((s) => s.k > 0)),
    range: [
      split('at most the median 24-hour range', (f) => f.range <= middle!),
      split('above the median 24-hour range', (f) => f.range > middle!),
    ],
    medianRangeBps: middle,
    lastMove: [
      split('fell or unchanged', (f) => f.move <= 0),
      split('up to 0.5%', (f) => f.move > 0 && f.move <= 50),
      split('0.5% to 5%', (f) => f.move > 50 && f.move <= 500),
      split('above 5%', (f) => f.move > 500),
    ],
    hoursSinceChange: [
      split('0', (f) => f.since === 0),
      split('1–5', (f) => f.since >= 1 && f.since <= 5),
      split('6–23', (f) => f.since >= 6 && f.since <= 23),
      split('24 or more', (f) => f.since >= 24),
    ],
    nextOffer: {
      failures: total,
      neverAgain: share(
        failed.reduce((n, s) => n + (s.ended ? s.p : 0), 0),
        total
      ),
      hours: weightedQuantiles(
        weigh((s) => s.next!.hour - s.hour),
        [0.1, 0.5, 0.9]
      ),
      changeBps: weightedQuantiles(change, [0.1, 0.5, 0.9]),
      lower: share(
        change.reduce((n, c) => n + (c.value < 0 ? c.weight : 0), 0),
        change.reduce((n, c) => n + c.weight, 0)
      ),
    },
  };
}

/** Fit each miss structure without one start and score that start's recorded attempts. */
export function structureScores(rows: readonly Row[]) {
  const starts = [...Map.groupBy(rows, (r) => r.startMs)].map(([startMs, own]) => ({
    startMs,
    runs: own.flatMap((r) =>
      r.lives
        .filter((l) => l.state !== 'missed')
        .map((l): MissRun => ({ misses: l.failures, closed: l.state === 'closed', weight: l.p }))
    ),
  }));
  const kinds = ['common', 'markov', 'frailty'] as const;
  const all = starts.flatMap((s) => s.runs);
  const folds = starts.map(({ startMs, runs }) => {
    const rest = starts.filter((s) => s.startMs !== startMs).flatMap((s) => s.runs);
    const attempts = runs.reduce((n, r) => n + r.weight! * (r.misses + Number(r.closed)), 0);
    // Average per attempt, so a start with many overlapping lots has no more influence.
    const scores = kinds.map((kind) => (attempts ? -missLikelihood(fitMissLaw(kind, rest), runs) / attempts : null));
    return { startMs, attempts, scores };
  });
  const used = folds.filter((f) => f.attempts > 0);
  return {
    kinds,
    fitted: kinds.map((kind) => fitMissLaw(kind, all)),
    meanLogScore: kinds.map((_, i) => used.reduce((s, f) => s + f.scores[i]!, 0) / used.length),
    folds,
  };
}

/** Does a short delay see a share of the hourly change? Test on the one quarter-hour tape. */
export function quarterCheck(pools: ReadonlyMap<number, readonly [bigint, bigint]>, startMs: number, gross: bigint) {
  const step = HOUR / 4;
  const book = (i: number) => {
    const pair = pools.get(startMs + i * step);
    assert(pair, 'Missing quarter-hour reserves');
    return { x: pair[0], t: pair[1] };
  };
  const net = netInput(gross);
  const held = buyPrice(book(0), net, 50);
  const count = 4 * (HOURS - 1) + 1;
  const sales: bigint[] = [],
    buys: bigint[] = [];
  let changes = 0,
    active = 0;
  for (let i = 0; i < count; i++) {
    const pool = book(i);
    sales.push(saleFits(pool, held, 50) ? salePrice(pool, held, 50, 50) : 0n);
    buys.push(buyPrice(pool, net, 50));
  }
  for (let i = 0; i + 4 < count; i += 4) {
    const moved = [0, 1, 2, 3].filter((k) => {
      const a = book(i + k),
        b = book(i + k + 1);
      return a.x !== b.x || a.t !== b.t;
    }).length;
    changes += moved;
    active += Number(moved > 0);
  }
  const rates = (quotes: readonly bigint[]) => {
    const rate = (lag: number) => {
      let n = 0,
        missed = 0;
      for (let i = 0; i + 4 < count; i++) {
        if (!quotes[i]) continue;
        n++;
        if (quotes[i + lag] < quotes[i]) missed++;
      }
      return { n, missed, rate: missed / n };
    };
    const hour = rate(4);
    return [1, 2, 3, 4].map((lag) => ({ minutes: 15 * lag, ...rate(lag), uniform: (hour.rate * lag) / 4 }));
  };
  return {
    startMs,
    hours: HOURS - 1,
    hoursWithChange: active,
    quarterChanges: changes,
    sale: rates(sales),
    buy: rates(buys),
  };
}

/** One line per cell of the full cross: classes, result, charges for failures and holding time.
 * A purchase that expires unincluded is a free no-trade and scales every other row. */
export function compactTable(rows: readonly Row[], delay: Delay) {
  const free = delay.expires ?? 0;
  const all = rows.flatMap((r) => r.lives);
  const lots = rows.length;
  const sum = (value: (l: Life) => number) => (all.reduce((s, l) => s + l.p * value(l), 0) / lots) * (1 - free);
  const failed = sum((l) => l.failures + Number(l.state === 'missed'));
  const mean = weightedMean(all.map((l) => ({ value: l.net, weight: l.p })))!;
  const scale = (value: bigint) => (value * BigInt(Math.round((1 - free) * 1e9))) / 10n ** 9n;
  const filled = sum((l) => Number(l.state !== 'missed'));
  const byStart = [...Map.groupBy(rows, (r) => r.startMs).values()].map((own) =>
    weightedMean(own.flatMap((r) => r.lives.map((l) => ({ value: l.net, weight: l.p }))))!
  );
  const total = byStart.reduce((a, b) => a + b, 0n),
    n = BigInt(byStart.length);
  const without = byStart.map((v) => (n > 1n ? (total - v) / (n - 1n) : 0n));
  return {
    lots,
    starts: byStart.length,
    classes: {
      expiredPurchase: free,
      ...Object.fromEntries(ROWS.map((c) => [c, sum((l) => Number(classOf(l) === c))])),
    },
    meanXor: xor(scale(mean)),
    /** Range of the equal-start mean after deleting one start. */
    startMeanXor: xor(scale(total / n)),
    startMeanWithoutOneXor: [
      xor(scale(without.reduce((a, b) => (a < b ? a : b)))),
      xor(scale(without.reduce((a, b) => (a > b ? a : b)))),
    ],
    startsPositive: byStart.filter((v) => v > 0n).length,
    dual: sum((l) => Number(l.dual)),
    dualAfterCharge: sum((l) => Number(l.spare)),
    failedOrders: failed,
    failureChargesXor: xor((NETWORK * BigInt(Math.round(failed * 1e9))) / 10n ** 9n),
    expiredSales: sum((l) => l.expired),
    holdingHours: share(
      sum((l) => (l.state === 'missed' ? 0 : l.ended - l.opened)),
      filled
    ),
    unsoldGivenFilled: share(
      sum((l) => Number(l.state === 'open')),
      filled
    ),
  };
}

type Compact = ReturnType<typeof compactTable>;

/** Replace the archived treatment of late orders by the shipped one on the same lots.
 * Split the change in the mean into charges for failed orders and everything else.
 * Null means that every purchase expires, so nothing is traded and nothing is lost. */
export function semanticsSplit(archived: Compact, shipped: Compact | null) {
  const mean = units(archived.meanXor),
    charges = units(archived.failureChargesXor);
  const after = shipped ? units(shipped.meanXor) : 0n;
  const left = shipped ? units(shipped.failureChargesXor) : 0n;
  const included = shipped ? 1 - shipped.classes.expiredPurchase : 0;
  const perPurchase = (value: bigint) =>
    included ? xor((value * 10n ** 9n) / BigInt(Math.round(included * 1e9))) : null;
  return {
    archivedMeanXor: xor(mean),
    shippedMeanXor: xor(after),
    changeXor: xor(after - mean),
    chargesRemovedXor: xor(charges - left),
    everythingElseXor: xor(after - mean - (charges - left)),
    /** The same results per purchase that reached a block. */
    shippedMeanPerPurchaseXor: perPurchase(after),
    shippedChargesPerPurchaseXor: perPurchase(left),
    purchasesIncluded: included,
    holdingHours: [archived.holdingHours, shipped?.holdingHours ?? null],
    unsoldGivenFilled: [archived.unsoldGivenFilled, shipped?.unsoldGivenFilled ?? null],
  };
}
