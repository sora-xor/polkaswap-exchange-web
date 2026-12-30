/**
 * Design numbers for the prospective study: docs/reports/smart-prospect/summary.json.
 *
 *   node --import ./scripts/bots/smart-viability-guard.mjs --import tsx \
 *     scripts/bots/smart-prospect-report.ts > docs/reports/smart-prospect/summary.json
 *
 * Reads only six published development summaries. No panel, ledger or new observation is opened, and no
 * policy is scored. Every published total stays an exact integer until it becomes a mean for statistics.
 * The output is formatted with the repository's Prettier settings, so it equals the archived file byte for byte.
 */
import assert from 'node:assert/strict';
import { fork, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { pathToFileURL } from 'node:url';
import { format, resolveConfig } from 'prettier';
import { generator } from './smart-fillprice-stats';
import {
  breakEvenLine,
  cleanTrials,
  clusteredCounts,
  criticalT,
  designEffect,
  detectable,
  exactInterval,
  falseStopsWithTwoStates,
  fixedStarts,
  lossIndex,
  type MissCosts,
  moments,
  sequentialStarts,
  stopThreshold,
  trialsForRate,
  years,
} from './smart-prospect-power';
import {
  type Value,
  dismissalEvidence,
  dismissalRule,
  fewestStarts,
  gainEvidence,
  gainRule,
  perSession,
  ratio,
} from './smart-prospect-sequence';

export const ONE = 10n ** 18n;
/** Cash floor of the shipped policy: `cashBps` for smart-v22 in src/features/bot-trading/frontier-order.ts. */
const CASH_FLOOR = 8720n;
const WALLET = 10n * ONE;
const FEE_ALLOWANCE = 2n * ONE;
/** Network fee of a swap of 208 bytes. A byte more adds 1e-7 XOR, which the rounding of the bound covers. */
export const NETWORK_FEE = 100_020_612_589_707_326n;
/** Most that a purchase takes from the wallet, fee included. It must leave 87.2% of the peak, at least 8.72 XOR. */
export const LARGEST_LOT = WALLET - (WALLET * CASH_FLOOR) / 10_000n;
/** Charges of one session that fit in the allowance. */
export const CHARGES = FEE_ALLOWANCE / NETWORK_FEE;
const TENTH_OF_MILLI = 10n ** 14n;
/**
 * Most that one session can lose, rounded up to 0.0001 XOR. The cash floor holds after the last purchase that
 * went through, whatever happened before, and only one lot is open at a time. That purchase paid one of the
 * charges. Afterwards the wallet can only gain from sales or lose the other charges. A session without any
 * purchase loses charges only, which is less.
 */
export const WORST_LOSS =
  ((LARGEST_LOT + (CHARGES - 1n) * NETWORK_FEE + TENTH_OF_MILLI - 1n) / TENTH_OF_MILLI) * TENTH_OF_MILLI;
/** 0.036 XOR per wallet session, about the reference's own development mean. */
export const WORTHWHILE = (36n * ONE) / 1000n;
/** 0.25 XOR per wallet session. Every published start mean and difference stays below 0.2. */
export const GAIN_CAP = ONE / 4n;
export const ALPHA = 0.05;
/** First hour after the reserved interval, and the first launch that needs no reserved close as history. */
export const RESERVED_END = Date.UTC(2027, 0, 14, 16);
export const HOUR = 3_600_000;
export const HISTORY = 502;
/** Hourly quotes of the warm-up, split like calendar starts. */
const WARMUP = [336, 166] as const;
/**
 * Clustering for which the stop rule keeps its error rate if the rates of clusters follow a beta distribution: one
 * condition for the whole warm-up and nearly twice the correlation measured between hours of one start.
 */
export const MARGIN = { correlation: 0.08, clusters: [502] } as const;
/** 95% limits of a standard deviation from ten values, as multiples: sqrt(9 / chi-square quantile). */
const SD_RANGE = [Math.sqrt(9 / 19.0228), Math.sqrt(9 / 2.7004)] as const;
const BOOKS = ['hourly', 'persistent'] as const;
type Book = (typeof BOOKS)[number];

/** Exact base units from a plain decimal string with up to 18 decimals. */
export function base(value: string) {
  const match = /^(-?)(\d+)(?:\.(\d{1,18}))?$/.exec(value);
  assert(match, 'Not a plain decimal amount');
  const units = BigInt(match[2] + (match[3] ?? '').padEnd(18, '0'));
  return match[1] ? -units : units;
}

/** Launch of the first start whose 502 completed hours of history are all after the reserved interval. */
export const firstCleanLaunch = (reservedEnd = RESERVED_END) => reservedEnd + (HISTORY + 1) * HOUR;

interface Comparator {
  networkFeeXor: string;
  starts: { startMs: number; approved: boolean }[];
  books: Record<
    Book,
    {
      primary: { sessions: { approved: number }; orders: { includedBuys: number } };
      byStart: {
        value: number;
        sessions: { approved: number };
        spendable: { totalXor: string };
        marked: { totalXor: string };
        orders: { includedBuys: number };
      }[];
    }
  >;
}
interface Study extends Record<Book, { metrics: { dates: { startMs: number; cashXor: string }[] } }> {}
interface SignedLots {
  classes: Record<'missed' | 'closed0' | 'closed1' | 'closed2' | 'closed3', number>;
  /** Failed purchases and failed sales per signed lot. */
  failedOrders: number;
  meanXor: string;
  startMeanXor: string;
}
interface Hazard {
  offers: { recorded: { all: { offers: number; hours: number }; signed: { offers: number; hours: number } } };
  offerDelays: Record<string, { signed: { compact: SignedLots } }>;
}
interface FillPrice {
  diagnosis: {
    lifetime: {
      survival: {
        hourly: { byStart: { intervals: number; adversePurchaseEnds: number; adverseSaleEnds: number }[] };
        quarterHour: { intervals: number; adversePurchaseEnds: number; adverseSaleEnds: number };
      };
    };
  };
}
type LifetimeArm = Record<Book, { byStart: { value: number; change: { cashXor: string } }[] }>;
interface Lifetime {
  life414: LifetimeArm;
  life126: LifetimeArm;
}
export interface Sources {
  comparator: Comparator;
  affordable: Study;
  cycle: Study;
  hazard: Hazard;
  fillprice: FillPrice;
  lifetime: Lifetime;
}

const PATHS = {
  comparator: 'docs/reports/smart-viability/comparator.json',
  affordable: 'docs/reports/smart-affordable/summary.json',
  cycle: 'docs/reports/smart-cycle/summary.json',
  hazard: 'docs/reports/smart-hazard/summary.json',
  fillprice: 'docs/reports/smart-fillprice/summary.json',
  lifetime: 'docs/reports/smart-lifetime/summary.json',
} as const;

const round = (x: number, digits = 4) => (Number.isFinite(x) ? Number(x.toPrecision(digits)) : null);

/** Mean difference per session of every approved start, in XOR. Each start is a pair: hourly, persistent. */
export function startValues(sources: Sources) {
  const { comparator } = sources;
  const approved = comparator.starts.filter((s) => s.approved).map((s) => s.startMs);
  const pairs = (total: (book: Book, start: number) => string, sign = 1n) =>
    approved.map((start) =>
      BOOKS.map((book) => {
        const { sessions } = comparator.books[book].byStart.find((s) => s.value === start)!;
        return perSession(sign * base(total(book, start)), 0n, sessions.approved);
      })
    );
  const study = (data: Study) =>
    pairs((book, start) => data[book].metrics.dates.find((d) => d.startMs === start)!.cashXor);
  // Sign turned: what the expired orders cost, so that the effect to detect is a gain.
  const lifetime = (arm: LifetimeArm) =>
    pairs((book, start) => arm[book].byStart.find((s) => s.value === start)!.change.cashXor, -1n);
  return {
    reference: pairs(
      (book, start) => comparator.books[book].byStart.find((s) => s.value === start)!.spendable.totalXor
    ),
    /** Unsold DAI at its price instead of zero. For analysis only. */
    marked: pairs((book, start) => comparator.books[book].byStart.find((s) => s.value === start)!.marked.totalXor),
    affordable: study(sources.affordable),
    cycle: study(sources.cycle),
    life414: lifetime(sources.lifetime.life414),
    life126: lifetime(sources.lifetime.life126),
  };
}

/** Resample whole starts, keeping both books of one start together. */
function resample(rows: readonly (readonly number[])[], label: string) {
  const random = generator(`prospect/${label}`);
  return () => rows[Math.floor(random() * rows.length)];
}

/** Shift every book of the published starts to the same mean. */
const shifted = (rows: readonly (readonly number[])[], mean: number) => {
  const means = rows[0].map((_, i) => moments(rows.map((r) => r[i])).mean);
  return rows.map((r) => r.map((x, i) => x - means[i] + mean));
};

/**
 * What a missed purchase and a missed sale cost per signed lot, from the hazard study's own cases: "floor"
 * without misses, "limit" with an average price path and "ceiling" with every move inside the order's life. A
 * missed purchase costs its charge and the gain forgone. The rest of the drop belongs to the sales. The line
 * runs through the point where the mean crosses zero between the two neighboring cases.
 */
export function missCosts(hazard: Hazard, charge: number, weight: 'meanXor' | 'startMeanXor') {
  const cases = ['floor', 'limit', 'ceiling'].map((name) => {
    const c = hazard.offerDelays[`shipped:${name}`].signed.compact,
      failedSales = c.failedOrders - c.classes.missed,
      closed = c.classes.closed0 + c.classes.closed1 + c.classes.closed2 + c.classes.closed3;
    return {
      name,
      purchaseMiss: c.classes.missed,
      saleMiss: failedSales / (failedSales + closed),
      mean: ratio(base(c[weight]), ONE),
    };
  });
  const gain = cases[0].mean,
    purchase = charge + gain,
    next = cases.findIndex((c) => c.mean < 0),
    [a, b] = [cases[next - 1], cases[next]],
    share = a.mean / (a.mean - b.mean),
    zero = {
      purchase: a.purchaseMiss + share * (b.purchaseMiss - a.purchaseMiss),
      sale: a.saleMiss + share * (b.saleMiss - a.saleMiss),
    };
  const costs: MissCosts = { gain, purchase, sale: (gain - purchase * zero.purchase) / zero.sale };
  const limit = cases[1];
  return { costs, cases, purchaseShare: (limit.purchaseMiss * purchase) / (gain - limit.mean) };
}

const REPETITIONS = 4000;
const LOOKS = 3000;

/** Each study owns distinct generator labels. Keep all repetitions for a label on the same thread. */
export function errorStudies(reference: readonly (readonly number[])[], reps: number) {
  const [worst, m, cap] = [WORST_LOSS, WORTHWHILE, GAIN_CAP].map((value) => ratio(value, ONE));
  const looks = LOOKS;
  // The rules only read their input. Reuse the finite outcomes, drawing afresh at every look.
  const coin = (mean: number, shared: number, label: string) => {
    const random = generator(`prospect/coin/${label}`);
    const probability = (1 + mean / cap) / 2;
    const outcomes = [
      [cap, cap],
      [cap, -cap],
      [-cap, cap],
      [-cap, -cap],
    ];
    return () => {
      const u = random(),
        v = random() < shared ? u : random();
      return outcomes[(u < probability ? 0 : 2) + (v < probability ? 0 : 1)];
    };
  };
  const rare = (share: number, gain: number, loss: number, label: string) => {
    const random = generator(`prospect/rare/${label}`);
    const down = [-loss],
      up = [gain];
    return () => (random() < share ? down : up);
  };
  const error = (r: { within: (n: number) => number }) => ({
    within57Starts: round(r.within(57), 3),
    within3000Starts: round(r.within(looks), 3),
  });
  const studies = 5 * reps;
  const wrongGain = (draw: () => readonly Value[]) =>
    error(sequentialStarts(draw, () => gainRule(worst, ALPHA), studies, looks));
  const wrongDismissal = (draw: () => readonly Value[]) =>
    error(sequentialStarts(draw, () => dismissalRule(m, cap, ALPHA), studies, looks));
  /**
   * Somebody watches the first half of each start and gives a share of the starts up when it suits the claim.
   * `counted` says what becomes of such a start. Zero in the gain test means that it is left out.
   */
  const givenUp = (mean: number, size: number, sign: 1 | -1, share: number, counted: Value, label: string) => {
    const random = generator(`prospect/given-up/${label}`);
    const halves = [mean / 2 - size, mean / 2 + size];
    const completed = halves.map((first) => halves.map((second) => [first + second, first + second]));
    const abandoned = [counted, counted];
    return () => {
      // Draw both halves before the conditional third draw to keep the seeded stream in step.
      const first = random() < 0.5 ? 0 : 1;
      const second = random() < 0.5 ? 0 : 1;
      return sign * halves[first] > 0 && random() < share ? abandoned : completed[first][second];
    };
  };
  return {
    gain: () => ({
      // The verifier's counterexamples: a steady gain and rare losses that cancel it.
      ...Object.fromEntries(
        [
          [0.05, 0.06],
          [0.04, 0.05],
          [0.03, 0.036],
          [0.1, 0.1],
        ].map(([share, gain]) => {
          const loss = (gain * (1 - share)) / share;
          return [
            `gain ${gain}, loss ${round(loss)} in ${round(100 * share)}% of starts`,
            wrongGain(rare(share, gain, loss, `${share}`)),
          ];
        })
      ),
      'gain 0.036, worst loss in 1.1% of starts': wrongGain(rare(m / (m + worst), m, worst, 'worst')),
      'published starts shifted to zero, both books': wrongGain(resample(shifted(reference, 0), 'null')),
      'published starts shifted to zero, hourly book': wrongGain(
        resample(
          shifted(reference, 0).map((r) => [r[0]]),
          'null/hourly'
        )
      ),
    }),
    dismissal: () => ({
      'independent books': wrongDismissal(coin(m, 0, 'independent')),
      'books that share 90% of their values': wrongDismissal(coin(m, 0.9, 'shared')),
      'published starts shifted to the worthwhile gain': wrongDismissal(resample(shifted(reference, m), 'worthwhile')),
    }),
    lostStarts: () => ({
      note: 'Gain: mean zero, starts with a bad first half are given up. Dismissal: both books gain the worthwhile amount, a tenth of the starts with a good first half is given up',
      gainIfLeftOut: wrongGain(givenUp(0, 0.75, -1, 1, 0, 'gain/out')),
      gainAsCounted: wrongGain(givenUp(0, 0.75, -1, 1, null, 'gain/null')),
      dismissalIfCountedAsWorstLoss: wrongDismissal(givenUp(m, 0.1, 1, 0.1, -worst, 'dismissal/worst')),
      dismissalAsCounted: wrongDismissal(givenUp(m, 0.1, 1, 0.1, null, 'dismissal/null')),
    }),
  };
}

/** Compute the power, dismissal and mechanics sections while independent error studies run. */
function designSummary(sources: Sources, values: ReturnType<typeof startValues>, reps: number) {
  const xor = (value: bigint) => ratio(value, ONE),
    [worst, m, cap] = [WORST_LOSS, WORTHWHILE, GAIN_CAP].map(xor),
    { comparator, hazard, fillprice } = sources,
    launches = comparator.starts.length,
    approved = comparator.starts.filter((s) => s.approved).length,
    approval = approved / launches,
    looks = LOOKS;

  const span = (starts: number | null) =>
    starts === null ? `more than ${looks} starts` : { starts, years: round(years(starts, approval), 3) };
  const better = (rows: readonly (readonly number[])[], label: string, bound = worst) =>
    sequentialStarts(resample(rows, label), () => gainRule(bound, ALPHA), reps, looks);
  const dismissed = (rows: readonly (readonly number[])[], label: string) =>
    sequentialStarts(resample(rows, label), () => dismissalRule(m, cap, ALPHA), reps, looks);

  /** Everything about one published set of differences per start and book. */
  const need = (rows: readonly (readonly number[])[], label: string) => {
    const books = Object.fromEntries(
      BOOKS.map((book, i) => {
        const column = rows.map((r) => r[i]),
          { mean, sd } = moments(column);
        return [
          book,
          {
            changedStarts: column.filter((x) => x !== 0).length,
            meanXor: round(mean),
            sdXor: round(sd),
            largestXor: round(Math.max(...column.map(Math.abs))),
            /** t-test. Valid only if rare large losses are impossible. */
            fixedWithoutRareLosses: span(fixedStarts(mean / sd)),
          },
        ];
      })
    );
    const smaller = Math.min(...BOOKS.map((_, i) => moments(rows.map((r) => r[i])).mean)),
      r = better(rows, label);
    return {
      ...books,
      claimInBothBooks: { median: span(r.median), power80: span(r.power80) },
      fewestForAnyTest: span(fewestStarts(smaller, worst)),
    };
  };

  // Effect of prices inside the order's life on one approved session, from signed purchases of the hazard study.
  const charge = ratio(base(comparator.networkFeeXor), ONE),
    perLot = missCosts(hazard, charge, 'meanXor'),
    perStart = missCosts(hazard, charge, 'startMeanXor'),
    lotMean = (name: string) => perLot.cases.find((c) => c.name === name)!.mean,
    primary = comparator.books.hourly.primary;
  const pricePath = (to: string) =>
    comparator.books.hourly.byStart
      .filter((s) => s.sessions.approved)
      .map((s) => [((lotMean('floor') - lotMean(to)) * s.orders.includedBuys) / s.sessions.approved]);
  const single = (rows: readonly (readonly number[])[], label: string) => {
    const { mean, sd } = moments(rows.map(([x]) => x)),
      r = better(rows, label);
    return {
      meanXor: round(mean),
      sdXor: round(sd),
      fixedWithoutRareLosses: span(fixedStarts(mean / sd)),
      claim: { median: span(r.median), power80: span(r.power80) },
      fewestForAnyTest: span(fewestStarts(mean, worst)),
    };
  };

  const hourly = values.reference.map((r) => r[0]),
    ref = moments(hourly),
    margin = (criticalT(ref.n - 1, 0.025) * ref.sd) / Math.sqrt(ref.n);
  const effects = {
    referenceAgainstNothing: {
      note: 'Also a challenger that doubles the reference and varies as much as it',
      ...need(values.reference, 'reference'),
      meanInterval95: [round(ref.mean - margin), round(ref.mean + margin)],
      fixedIfSdAtItsLimits: SD_RANGE.map((k) => span(fixedStarts(ref.mean / (ref.sd * k)))),
    },
    halfOfReference: need(shifted(values.reference, ref.mean / 2), 'half'),
    lifetimeReplay: { life414: need(values.life414, 'life414'), life126: need(values.life126, 'life126') },
    pricesInsideTheOrderLife: {
      purchasesPerApprovedSession: round(primary.orders.includedBuys / primary.sessions.approved),
      floorToLimit: single(pricePath('limit'), 'limit'),
      floorToCeiling: single(pricePath('ceiling'), 'ceiling'),
    },
    likeEarlierChallengers: { affordable: need(values.affordable, 'affordable'), cycle: need(values.cycle, 'cycle') },
  };

  // Other bounds and another endpoint. For analysis only: the frozen endpoint is spendable XOR.
  const smallest = (rows: readonly (readonly number[])[]) =>
    Math.min(...BOOKS.map((_, i) => moments(rows.map((r) => r[i])).mean));
  const variant = (rows: readonly (readonly number[])[], bound: number, label: string) => ({
    worstLossXor: round(bound, 5),
    gainXor: round(smallest(rows)),
    power80: span(better(rows, label, bound).power80),
    fewestForAnyTest: span(fewestStarts(smallest(rows), bound)),
  });
  const sensitivity = {
    note: 'Fewest starts: 80% power, 5% error, at this gain and this largest loss',
    firstCorrection: variant(values.reference, 3.28, 'bound/3.28'),
    failedSalesCostNothing: variant(values.reference, xor(LARGEST_LOT), 'bound/lot'),
    markedWealth: variant(values.marked, worst, 'marked'),
  };

  // Dismissal.
  let idle = 1;
  while (dismissalEvidence(Array(idle).fill(0), m, cap) < 1 / ALPHA) idle++;
  /** The same study when some of its starts are lost. The order of starts does not matter. */
  const afterLosing = (lost: number) => {
    let n = lost;
    while (dismissalEvidence([...Array(lost).fill(null), ...Array(n - lost).fill(0)], m, cap) < 1 / ALPHA) n++;
    const times = sequentialStarts(
      resample(shifted(values.reference, 0), `lost/${lost}`),
      () => {
        const rule = dismissalRule(m, cap, ALPHA);
        for (let i = 0; i < lost; i++) rule([null, null]);
        return rule;
      },
      reps,
      looks
    );
    return { challengerNeverDiffers: span(n), noTrueGainPower80: span(times.power80! + lost) };
  };
  const none = dismissed(shifted(values.reference, 0), 'none'),
    worse = dismissed(shifted(values.reference, -m), 'worse');
  const byStarts = [13, 19, 26, 38, 54, 65, 78];
  const dismissal = {
    challengerNeverDiffers: span(idle),
    noTrueGain: { median: span(none.median), power80: span(none.power80) },
    losesAsMuchAsWorthwhile: { median: span(worse.median), power80: span(worse.power80) },
    withLostStarts: { one: afterLosing(1), two: afterLosing(2) },
    chanceWithin: byStarts.map((n) => ({
      ...(span(n) as object),
      noTrueGain: round(none.within(n), 3),
      losesAsMuchAsWorthwhile: round(worse.within(n), 3),
    })),
  };

  // Mechanics.
  const survival = fillprice.diagnosis.lifetime.survival,
    cluster = (side: 'adversePurchaseEnds' | 'adverseSaleEnds') =>
      designEffect(
        survival.hourly.byStart.map((s) => s[side]),
        survival.hourly.byStart[0].intervals,
        335
      ),
    clusters = { purchase: cluster('adversePurchaseEnds'), sale: cluster('adverseSaleEnds') },
    correlation = Math.max(clusters.purchase.correlation, clusters.sale.correlation),
    offers = hazard.offers.recorded;
  const interval = (k: number, n: number) => {
    const { low, high } = exactInterval(k, n);
    return { events: k, trials: n, low: round(low), high: round(high) };
  };
  const draws = 5 * reps;
  // The spread between ten starts is known within a factor, and so is the correlation that follows from it.
  const unlucky = Math.max(
    ...(['adversePurchaseEnds', 'adverseSaleEnds'] as const).map((side) => {
      const rates = survival.hourly.byStart.map((s) => s[side]),
        { mean } = moments(rates);
      return designEffect(
        rates.map((x) => mean + (x - mean) * SD_RANGE[1]),
        survival.hourly.byStart[0].intervals,
        335
      ).correlation;
    })
  );
  const conditions = {
    'as measured, two conditions': { correlation, clusters: WARMUP },
    'as measured, one condition': { correlation, clusters: MARGIN.clusters },
    'correlation 0.08, two conditions': { correlation: MARGIN.correlation, clusters: WARMUP },
    'correlation 0.08, one condition': MARGIN,
    'correlation 0.15, one condition': { correlation: 0.15, clusters: MARGIN.clusters },
  };
  const line = ({ costs, cases }: ReturnType<typeof missCosts>, label: string) => {
    const random = generator(`prospect/stop/${label}`),
      exact = stopThreshold(costs, MARGIN.correlation, MARGIN.clusters, random, 5 * draws),
      // Rounded up to a hundredth, which leaves room for the simulation error.
      threshold = Math.ceil(exact * 100) / 100;
    const chances = ({ correlation: c, clusters: k }: { correlation: number; clusters: readonly number[] }) => {
      const stops = (rates: { purchase: number; sale: number }) =>
        lossIndex(costs, rates, c, k, random, draws).filter((x) => x >= threshold).length / draws;
      const twoStates = falseStopsWithTwoStates(costs, c, k, threshold);
      return {
        breakEvenAtMost: round(Math.max(...breakEvenLine(costs).map(stops)), 3),
        breakEvenAtMostIfCalmOrBad: { chance: round(twoStates.chance, 3), badShare: twoStates.badShare },
        ...Object.fromEntries(
          cases.map((x) => [x.name, round(stops({ purchase: x.purchaseMiss, sale: x.saleMiss }), 3)])
        ),
        ...Object.fromEntries(
          [10, 15, 20, 25, 30, 40].map((x) => [
            `${x}% on both sides`,
            round(stops({ purchase: x / 100, sale: x / 100 }), 3),
          ])
        ),
      };
    };
    return {
      lossPerLotXor: {
        gainWithoutMisses: round(costs.gain),
        perMissedPurchase: round(costs.purchase),
        perMissedSaleQuote: round(costs.sale),
      },
      breakEven: {
        purchasesOnly: round(costs.gain / costs.purchase),
        salesOnly: round(costs.gain / costs.sale),
        sameRateOnBothSides: round(costs.gain / (costs.purchase + costs.sale)),
      },
      thresholdBeforeRounding: round(exact),
      stopAtIndex: threshold,
      sameRateAtThatIndex: round(threshold / (costs.purchase + costs.sale)),
      chanceToStop: Object.fromEntries(Object.entries(conditions).map(([name, c]) => [name, chances(c)])),
    };
  };
  /** Chance of at least `from` missed purchases when the hours of one start share a rate. */
  const tail = (rate: number, from: number, hours: readonly number[] = WARMUP) =>
    round(
      clusteredCounts(rate, clusters.purchase.correlation, hours)
        .slice(from)
        .reduce((a, b) => a + b, 0),
      3
    );
  /** Clean orders that refute a share of late ones, and the count if delays cluster like prices of one start. */
  const clean = (share: number) => {
    let n = cleanTrials(share);
    while (clusteredCounts(share, correlation, [n])[0] > 0.025) n++;
    return { share, twoSided: cleanTrials(share), oneSided: cleanTrials(share, 1), twoSidedIfClustered: n };
  };

  return {
    purpose: 'Design numbers computed from published development summaries. No policy was scored.',
    design: {
      worstLossXor: worst,
      worthwhileXor: m,
      gainCapXor: cap,
      alphaPerClaim: ALPHA,
      power: 0.8,
      simulatedStudies: reps,
      simulatedStudiesForErrorRates: 5 * reps,
      looksPerStudy: looks,
      reservedEnd: new Date(RESERVED_END).toISOString(),
      firstLaunchWithoutReservedHistory: new Date(firstCleanLaunch()).toISOString(),
    },
    approval: { ...interval(approved, launches), approvedStartsPerYear: round(1 / years(1, approval), 3) },
    sdRangeFactors: SD_RANGE.map((x) => round(x)),
    effects,
    sensitivity,
    withinYears: [1, 2, 3].map((y) => {
      const starts = Math.floor(y / years(1, approval));
      return { years: y, approvedStarts: starts, detectableWithoutRareLossesXor: round(detectable(starts) * ref.sd) };
    }),
    claimWithin57Starts: round(better(values.reference, 'claim57').within(57), 3),
    evidenceAfterTenPublishedStarts: BOOKS.map((_, i) =>
      round(
        gainEvidence(
          values.reference.map((r) => r[i]),
          worst
        )
      )
    ),
    dismissal,
    mechanics: {
      missCosts: {
        cases: perLot.cases.map((c, i) => ({
          case: c.name,
          purchaseMiss: round(c.purchaseMiss),
          saleMissPerSaleOrder: round(c.saleMiss),
          perLotXor: round(c.mean),
          perStartXor: round(perStart.cases[i].mean),
        })),
        purchaseShareOfTheDropFromFloorToLimit: round(perLot.purchaseShare),
        correlationWithinAStart: {
          purchase: round(clusters.purchase.correlation),
          sale: round(clusters.sale.correlation),
          largestWithin95: round(unlucky, 2),
        },
        clusterShape:
          'Beta-distributed rates, except breakEvenAtMostIfCalmOrBad: every cluster is calm or bad, with the share of bad ones that stops most often',
        equalWeightPerStart: line(perStart, 'start'),
        equalWeightPerLot: line(perLot, 'lot'),
      },
      withdrawnRules: {
        note: 'Chance to stop at a true rate of missed purchases, with clusters of one start',
        '24 of 502 hourly quotes': Object.fromEntries([0.02, 0.025, 0.0306].map((r) => [r, tail(r, 24)])),
        '4 of 21 eligible hours': Object.fromEntries([0.0306, 0.05, 0.1].map((r) => [r, tail(r, 4, [11, 10])])),
      },
      lateOrders: {
        note: 'Shares of delays that the lifetime replay draws beyond the order life, and clean orders that refute them',
        beyond414s: clean(0.2),
        beyond126s: clean(0.3),
      },
      cleanTrials: Object.fromEntries(
        [0.01, 0.02, 0.03, 0.05, 0.1].map((r) => [r, { twoSided: cleanTrials(r), oneSided: cleanTrials(r, 1) }])
      ),
      trialsForRate: [0.01, 0.02, 0.03, 0.05, 0.1].map((rate) => ({
        rate,
        within1Point: rate > 0.01 ? trialsForRate(rate, 0.01) : null,
        within2Points: trialsForRate(rate, 0.02),
        within5Points: trialsForRate(rate, 0.05),
      })),
      delayQuantiles: {
        medianWithin10Points: trialsForRate(0.5, 0.1),
        ninetiethWithin5Points: trialsForRate(0.1, 0.05),
      },
      clustering: {
        note: 'Hourly adverse moves by start, share of the hour ends. Factor for 335 hours of one start',
        purchase: { meanRate: round(clusters.purchase.mean), factorPerStart: round(clusters.purchase.factor) },
        sale: { meanRate: round(clusters.sale.mean), factorPerStart: round(clusters.sale.factor) },
      },
      quarterHour: interval(
        Math.round(survival.quarterHour.adversePurchaseEnds * survival.quarterHour.intervals),
        survival.quarterHour.intervals
      ),
      eligibleOffers: {
        offers: offers.all.offers,
        distinctHours: offers.all.hours,
        signed: offers.signed.offers,
        signedDistinctHours: offers.signed.hours,
        distinctHoursPerApprovedStart: round(offers.all.hours / approved, 3),
      },
    },
  };
}

type Studies = ReturnType<typeof errorStudies>;
type StudyResults = { [K in keyof Studies]: ReturnType<Studies[K]> };

/** Reassemble in publication order, irrespective of worker completion order. */
function combine({ mechanics, ...design }: ReturnType<typeof designSummary>, results: StudyResults) {
  return {
    ...design,
    errorRates: {
      gainClaimedAlthoughMeanIsZero: results.gain,
      dismissedAlthoughBothBooksGainTheWorthwhile: results.dismissal,
    },
    lostStarts: results.lostStarts,
    mechanics,
  };
}

/** Synchronous calculation for callers sizing a study and for machines with fewer than four cores. */
export function prospectSummary(sources: Sources, reps = REPETITIONS) {
  const values = startValues(sources);
  const studies = errorStudies(values.reference, reps);
  return combine(designSummary(sources, values, reps), {
    gain: studies.gain(),
    dismissal: studies.dismissal(),
    lostStarts: studies.lostStarts(),
  });
}

/** Send only approved development means to three guarded processes. The parent owns all raw source reads. */
async function parallelSummary(sources: Sources) {
  const values = startValues(sources);
  const workers: ChildProcess[] = [];
  const closed: Promise<void>[] = [];
  const workerFile = new URL('./smart-prospect-worker.ts', import.meta.url);
  const guard = new URL('./smart-viability-guard.mjs', import.meta.url);
  /** Reject a failed launch or an early exit instead of accepting an incomplete report. */
  function run<K extends keyof Studies>(study: K) {
    return new Promise<StudyResults[K]>((resolve, reject) => {
      const worker = fork(workerFile, [], {
        execArgv: ['--import', guard.href, '--import', 'tsx'],
        serialization: 'advanced',
      });
      workers.push(worker);
      let result: StudyResults[K] | undefined;
      worker.once('message', (value: StudyResults[K]) => {
        result = value;
      });
      worker.once('error', reject);
      closed.push(
        new Promise<void>((finish) => {
          worker.once('close', (code, signal) => {
            finish();
            if (code === 0 && result !== undefined) resolve(result);
            else reject(new Error(`Prospect study ${study} did not finish (${signal ?? code})`));
          });
        })
      );
      worker.send({ study, reference: values.reference, reps: REPETITIONS });
    });
  }
  try {
    const [gain, dismissal, lostStarts, design] = await Promise.all([
      run('gain'),
      run('dismissal'),
      run('lostStarts'),
      Promise.resolve().then(() => designSummary(sources, values, REPETITIONS)),
    ]);
    return combine(design, { gain, dismissal, lostStarts });
  } finally {
    for (const worker of workers) {
      if (worker.exitCode === null && worker.signalCode === null) worker.kill();
    }
    await Promise.all(closed);
  }
}

export function loadSources(read = (path: string) => readFileSync(path)) {
  const digests: Record<string, string> = {};
  const data = Object.fromEntries(
    Object.entries(PATHS).map(([name, path]) => {
      const bytes = read(path);
      digests[path] = createHash('sha256').update(bytes).digest('hex');
      return [name, JSON.parse(bytes.toString('utf8'))];
    })
  ) as unknown as Sources;
  return { data, digests };
}

export const SUMMARY = 'docs/reports/smart-prospect/summary.json';

/** The archived file, byte for byte. */
export async function summaryText({ data, digests }: ReturnType<typeof loadSources>) {
  const report = availableParallelism() >= 4 ? await parallelSummary(data) : prospectSummary(data);
  const text = JSON.stringify({ sources: digests, ...report });
  return format(JSON.stringify(JSON.parse(text), null, 2), { ...(await resolveConfig(SUMMARY)), parser: 'json' });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert((globalThis as Record<symbol, unknown>)[Symbol.for('smart-viability-guard')], 'Preload the guard');
  void summaryText(loadSources()).then((text) => process.stdout.write(text));
}
