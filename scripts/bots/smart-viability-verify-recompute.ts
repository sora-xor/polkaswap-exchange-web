/** Second implementation of a sample of the program's headline numbers, in exact integers and from
 * the archived inputs. It shares no pricing, scoring or replay code with the studies it checks.
 *
 *   node --import ./scripts/bots/smart-viability-guard.mjs --import tsx \
 *     scripts/bots/smart-viability-verify-recompute.ts > recompute.json
 *
 * The studies' modules are imported only to compare a hindsight bound on a synthetic path. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { layered, type Cell } from './smart-breakeven-bound';
import { cohortPanels } from './smart-cohort-panels';

export type Book = { x: bigint; t: bigint };
const E18 = 10n ** 18n;
/** Recorded charge: flat part 0.0007 XOR times the multiplier, plus 208 bytes at 0.0000001 XOR. */
export const CHARGE = 100020612589707326n;
const HOUR = 3_600_000;
const PRIOR = 502;
const LAST = 335;

/** DAI signed or credited for a gross XOR purchase, after the 0.6% pool fee and a haircut in bp. */
export function bought({ x, t }: Book, gross: bigint, haircut = 50n) {
  const net = (gross * 994n) / 1000n;
  return (((net * t) / (x + net)) * (10_000n - haircut)) / 10_000n;
}

/** XOR signed or credited for a whole DAI sale on 1/`share` of the pool. */
export function sold({ x, t }: Book, held: bigint, share = 2n, haircut = 50n) {
  const raw = (held * (x / share)) / (t / share + held);
  const kept = (raw * (10n ** 20n - 600000000000000018n)) / 10n ** 20n;
  return (kept * (10_000n - haircut)) / 10_000n;
}

/** Smallest fall in DAI per XOR, in millionths, at which a round trip on one product curve pays.
 * A null pool means no price impact. */
export function requiredFall(gross: bigint, poolXor: bigint | null, charges = 2n, share = 2n) {
  const x = (poolXor ?? 10n ** 12n) * E18;
  const buy = { x, t: 7n * x };
  const held = bought(buy, gross);
  const pays = (v: bigint) => sold({ x: (buy.x * buy.t) / v, t: v }, held, share) >= gross + charges * CHARGE;
  let good = buy.t / 1000n,
    bad = buy.t;
  assert(pays(good) && !pays(bad));
  while (bad - good > 1n) {
    const mid = (good + bad) / 2n;
    if (pays(mid)) good = mid;
    else bad = mid;
  }
  return Number(1_000_000n - (good * good * 1_000_000n) / (buy.t * buy.t)) / 1e6;
}

/** Best gain of any sequence of whole round trips, by trying every sequence of books and searching every
 * size. Exponential in the number of books, so only for short synthetic paths. */
export function exhaustive(books: readonly Book[], capital = 10n * E18) {
  const trip = (buy: Book, sale: Book, balance: bigint) => {
    const low = 10n * CHARGE,
      high = balance - CHARGE - (8720n * balance + 9_999n) / 10_000n;
    const gain = (q: bigint) => {
      const held = bought(buy, q);
      if (19n * ((q * 994n) / 1000n) > buy.x || 19n * held > sale.t / 2n) return null;
      return sold(sale, held) - q - 2n * CHARGE;
    };
    let best: bigint | null = null;
    const look = (q: bigint) => {
      if (q < low || q > high) return;
      const g = gain(q);
      if (g !== null && (best === null || g > best)) best = g;
    };
    if (high < low) return null;
    // The gain is concave up to rounding. Refine a grid around its best point down to single units.
    let from = low,
      to = high;
    while (to - from > 400n) {
      const step = (to - from) / 40n;
      let top = from,
        value: bigint | null = null;
      for (let q = from; q <= to; q += step) {
        const g = gain(q);
        if (g !== null && (value === null || g > value)) {
          value = g;
          top = q;
        }
      }
      from = top - step > low ? top - step : low;
      to = top + step < high ? top + step : high;
    }
    for (let q = from; q <= to; q++) look(q);
    look(low);
    look(high);
    return best as bigint | null;
  };
  let nodes = 0;
  const search = (start: number, balance: bigint, left: number): bigint => {
    let best = balance;
    if (!left) return best;
    for (let i = start; i < books.length; i++)
      for (let j = i + 1; j < books.length; j++) {
        nodes++;
        const g = trip(books[i], books[j], balance);
        if (g === null || g <= 0n) continue;
        const total = search(j + 1, balance + g, left - 1);
        if (total > best) best = total;
      }
    return best;
  };
  return { gain: search(0, capital, 9) - capital, nodes };
}

type Trace = {
  wallet: number;
  quotedAt: number;
  due: number;
  side: 'buy' | 'sell';
  input: string;
  output: string | null;
  status: 'filled' | 'failed' | 'pending';
  inclusionX: string;
};
type Run = {
  kind: string;
  control: {
    replay: {
      carry: boolean;
      outcomes: { startMs: number; rows: { wallet: number; accepted: boolean }[]; traces: Trace[] }[];
    };
  };
};
/** One launch and one final book per start. */
export type Ends = Map<number, { launch: Book; end: Book }>;

/** Totals of one liquidity model from order receipts alone. */
export function ledgerTotals(runs: readonly Run[], ends: Ends) {
  const sum = {
    approved: 0,
    idle: 0,
    settled: 0,
    unfinished: 0,
    fills: 0,
    trips: 0,
    failedBuys: 0,
    failedSales: 0,
    pending: 0,
    change: 0n,
    ahead: 0,
    aheadAfterCharge: 0,
  };
  for (const { control } of runs)
    for (const { startMs, rows, traces } of control.replay.outcomes) {
      const { launch, end } = ends.get(startMs)!;
      for (const { wallet, accepted } of rows) {
        const own = traces.filter((o) => o.wallet === wallet);
        if (!accepted) {
          assert(!own.length);
          continue;
        }
        sum.approved++;
        let change = 0n,
          held = 0n;
        for (const o of own) {
          if (o.status === 'pending') {
            sum.pending++;
            continue;
          }
          change -= CHARGE;
          if (o.status === 'failed') {
            if (o.side === 'buy') sum.failedBuys++;
            else sum.failedSales++;
            continue;
          }
          sum.fills++;
          if (o.side === 'buy') {
            change -= (BigInt(o.input) * 1000n + 993n) / 994n;
            held += BigInt(o.output!);
          } else {
            change += BigInt(o.output!);
            held -= BigInt(o.input);
            if (!held) sum.trips++;
          }
        }
        assert(held >= 0n);
        sum.change += change;
        if (!own.length) sum.idle++;
        else if (held) sum.unfinished++;
        else sum.settled++;
        const wins = (extra: bigint) => {
          const cash = 10n * E18 + change - extra;
          return cash > 10n * E18 && cash * end.t * launch.x > 10n * E18 * launch.t * end.x;
        };
        if (!held && own.length) {
          sum.ahead += Number(wins(0n));
          sum.aheadAfterCharge += Number(wins(CHARGE));
        }
      }
    }
  return sum;
}

/** Orders, failures and pending orders by the delay that was drawn. */
export function delayCounts(runs: readonly Run[]) {
  const cell = () => ({ orders: 0, failed: 0, pending: 0, crossedAnHour: 0, beyond414s: 0 });
  const counts = { hour: cell(), shorter: cell() };
  for (const { control } of runs)
    for (const { traces } of control.replay.outcomes)
      for (const o of traces) {
        const c = o.due - o.quotedAt >= HOUR ? counts.hour : counts.shorter;
        c.orders++;
        c.failed += Number(o.status === 'failed');
        c.pending += Number(o.status === 'pending');
        c.crossedAnHour += Number(Math.floor(o.due / HOUR) !== Math.floor(o.quotedAt / HOUR));
        c.beyond414s += Number(o.due - o.quotedAt > 414_000);
      }
  return counts;
}

/** Lots bought at every hour with one-hour orders, half depth and the first-profitable-offer rule. */
export function firstRuleLots(sessions: readonly (readonly Book[])[], gross: bigint) {
  const count = { lots: 0, missed: 0, closed: [0, 0, 0, 0], open: 0 };
  let total = 0n;
  for (const books of sessions)
    for (let h = 0; h < 330; h++) {
      count.lots++;
      const held = bought(books[h + 1], gross);
      if (held < bought(books[h], gross)) {
        count.missed++;
        total -= CHARGE;
        continue;
      }
      let failures = 0,
        previous = 0n,
        out: bigint | null = null;
      for (let j = h + 2; j <= LAST - 2; j++) {
        const minimum = sold(books[j], held);
        const legal = 19n * held <= books[j].t / 2n && minimum > gross + BigInt(failures + 2) * CHARGE;
        const ready = legal && (!failures || (previous > 0n && minimum >= previous));
        previous = legal ? minimum : 0n;
        if (!ready) continue;
        const received = sold(books[j + 1], held);
        if (received >= minimum) {
          out = received;
          break;
        }
        failures++;
        previous = 0n;
        j++;
      }
      total += (out ?? 0n) - gross - BigInt(failures + (out === null ? 1 : 2)) * CHARGE;
      if (out === null) count.open++;
      else count.closed[Math.min(3, failures)]++;
    }
  return { ...count, meanXor: Number(total / BigInt(count.lots)) / 1e18 };
}

const mean = (v: readonly number[]) => v.reduce((a, b) => a + b, 0) / v.length;

/** Solve a small linear system by elimination. */
function solve(a: number[][], b: number[]) {
  const m = a.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < m.length; c++)
    for (let r = 0; r < m.length; r++) {
      if (r === c) continue;
      const k = m[r][c] / m[c][c];
      for (let i = c; i <= m.length; i++) m[r][i] -= k * m[c][i];
    }
  return m.map((row, i) => row[m.length] / row[i]);
}

type Row = { f: number[]; y: number; w: number };
/** Logistic regression with the protocol's normal prior, by plain Newton steps. */
export function logistic(rows: readonly Row[]) {
  const centre = [0, 1, 0, 0],
    precision = [1, 4, 4, 4];
  let b = [...centre];
  for (let n = 0; n < 60 && rows.length; n++) {
    const g = b.map((v, i) => precision[i] * (v - centre[i]));
    const h = b.map((_, i) => b.map((__, j) => (i === j ? precision[i] : 0)));
    for (const { f, y, w } of rows) {
      const p = 1 / (1 + Math.exp(-f.reduce((s, v, i) => s + v * b[i], 0)));
      f.forEach((v, i) => {
        g[i] += w * (p - y) * v;
        f.forEach((u, j) => (h[i][j] += w * p * (1 - p) * v * u));
      });
    }
    const step = solve(h, g);
    b = b.map((v, i) => v - step[i]);
    if (Math.max(...step.map(Math.abs)) < 1e-12) break;
  }
  return b;
}

/** Walk-forward Brier scores for "the signed purchase minimum survives one hour". */
export function purchaseScores(starts: readonly (readonly Book[])[], gross = 1179921875000000000n) {
  const history: Row[][] = [],
    rates: number[] = [];
  const scores = { base: [] as number[], walk: [] as number[], calibrated: [] as number[] };
  for (const books of starts) {
    const beta = logistic(history.flat());
    const base = (rates.reduce((a, b) => a + b, 0) + 0.5) / (rates.length + 1);
    const z = books.map((b) => Math.log(Number(b.t) / Number(b.x)));
    const signed = books.map((b) => bought(b, gross));
    const own: Row[] = [],
      loss = { base: [] as number[], walk: [] as number[], calibrated: [] as number[] };
    for (let i = PRIOR; i < PRIOR + LAST; i++) {
      const moves = Array.from({ length: PRIOR }, (_, k) => z[i - k] - z[i - k - 1]);
      let updates = 0;
      for (let k = i - PRIOR + 1; k <= i; k++)
        updates += Number(books[k].x !== books[k - 1].x || books[k].t !== books[k - 1].t);
      const p = 1 - (updates + 1) / (PRIOR + 2) / 2;
      const rms = Math.sqrt(mean(moves.map((v) => v * v)));
      const day = Math.sqrt(mean(moves.slice(0, 24).map((v) => v * v)));
      const clip = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
      const f = [
        1,
        Math.log(p / (1 - p)),
        Math.log(clip(day / rms, 0.25, 4)),
        clip((z[i] - z[i - 24]) / (Math.sqrt(24) * rms), -3, 3),
      ];
      const y = Number(signed[i + 1] >= signed[i]);
      const q = history.length ? 1 / (1 + Math.exp(-f.reduce((s, v, k) => s + v * beta[k], 0))) : p;
      own.push({ f, y, w: 4 / LAST });
      loss.base.push((base - y) ** 2);
      loss.walk.push((p - y) ** 2);
      loss.calibrated.push((q - y) ** 2);
    }
    for (const k of ['base', 'walk', 'calibrated'] as const) scores[k].push(mean(loss[k]));
    history.push(own);
    rates.push(mean(own.map((r) => r.y)));
  }
  const gains = scores.walk.map((v, i) => v - scores.calibrated[i]);
  let extreme = 0;
  for (let mask = 0; mask < 2 ** gains.length; mask++) {
    const flipped = gains.reduce((s, v, i) => s + (mask & (1 << i) ? -v : v), 0);
    extreme += Number(flipped >= gains.reduce((a, b) => a + b, 0) - 1e-15);
  }
  return {
    brier: { base: mean(scores.base), walk: mean(scores.walk), calibrated: mean(scores.calibrated) },
    beatsWalkIn: gains.filter((g) => g > 0).length,
    p: extreme / 2 ** gains.length,
  };
}

/** A short synthetic path with large swings, repeats and one new low. */
export const syntheticPath = (seed: number, length = 8): Book[] => {
  let state = seed >>> 0;
  const next = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  const k = 65n * E18 * 7n * 65n * E18;
  let v = Number(7n * 65n * E18);
  const books: Book[] = [];
  for (let i = 0; i < length; i++) {
    if (i && next() < 0.2) books.push(books[i - 1]);
    else {
      v *= Math.exp((next() - 0.5) * 0.9);
      const t = BigInt(Math.round(v / 1e6)) * 1_000_000n;
      books.push({ x: k / t, t });
    }
  }
  return books;
};

/** Run every recomputation. */
export function recomputeReport() {
  const { grants } = cohortPanels();
  const primary = grants.filter((g) => !g.phase).sort((a, b) => a.startMs - b.startMs);
  const books = primary.map(({ market: m }) => m.xorReserves.map((x, i) => ({ x, t: m.tokenReserves[i] })));
  const ends: Ends = new Map(
    primary.map((g, i) => [g.startMs, { launch: books[i][PRIOR], end: books[i][PRIOR + LAST] }])
  );
  const runs = gunzipSync(readFileSync('docs/reports/smart-second-entry/replay.ndjson.gz'), {
    maxOutputLength: 2 ** 30,
  })
    .toString()
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line) as Run)
    .filter((r) => r.kind === 'primary');
  assert(runs.length === 48);
  const cell: Cell = { fee: CHARGE, lot: 'band', haircut: 50, depth: 50, delay: 0, ceiling: true };
  const bounds = [1, 2, 3, 4, 5, 6].map((seed) => {
    const path = syntheticPath(seed);
    const own = exhaustive(path);
    const gain = (bound: 'receipts' | 'upper') => layered(path, cell, bound).wealth.at(-1)! - 10n * E18;
    const receipts = gain('receipts'),
      upper = gain('upper');
    return {
      seed,
      sequences: own.nodes,
      exhaustive: own.gain,
      receipts,
      upper,
      gap: own.gain - receipts,
      bounded: own.gain <= upper,
    };
  });
  const quantiles = (list: number[]) => {
    const sorted = list.toSorted((a, b) => a - b);
    const at = (p: number) => sorted[Math.floor(p * (sorted.length - 1))];
    return { count: sorted.length, low: at(0), tenth: at(0.1), median: at(0.5), high: at(1) };
  };
  const bids = runs.flatMap((r) =>
    r.control.replay.outcomes.flatMap((o) =>
      o.traces
        .filter((t) => t.side === 'buy' && t.status === 'filled')
        .map((t) => ({ hour: Math.floor(t.due / HOUR), x: Number(t.inclusionX) / 1e18 }))
    )
  );
  const approved = primary.flatMap((g, i) => (g.check.rejection === undefined ? [books[i].slice(PRIOR)] : []));
  const flat = CHARGE - 208n * 10n ** 11n;
  return {
    charge: {
      flat,
      bytes: 208n * 10n ** 11n,
      multiplier: Number((flat * 10n ** 15n) / (7n * 10n ** 14n)) / 1e15,
      second: flat + 215n * 10n ** 11n,
    },
    requiredFall: Object.fromEntries(
      [
        ['1.18', 118n * 10n ** 16n],
        ['2.02', 202n * 10n ** 16n],
        ['3', 3n * E18],
      ].map(([name, q]) => [
        name as string,
        {
          at65: requiredFall(q as bigint, 65n),
          at65AfterOneFailure: requiredFall(q as bigint, 65n, 3n),
          at65FullDepth: requiredFall(q as bigint, 65n, 2n, 1n),
          at75: requiredFall(q as bigint, 75n),
          at81: requiredFall(q as bigint, 81n),
          at100: requiredFall(q as bigint, 100n),
          noImpact: requiredFall(q as bigint, null),
          noImpactAfterOneFailure: requiredFall(q as bigint, null, 3n),
        },
      ])
    ),
    bounds,
    ledger: {
      hourly: ledgerTotals(
        runs.filter((r) => !r.control.replay.carry),
        ends
      ),
      persistent: ledgerTotals(
        runs.filter((r) => r.control.replay.carry),
        ends
      ),
    },
    delays: delayCounts(runs),
    /** XOR side of the pool at every filled reference purchase, and once per distinct hour. */
    purchasePoolXor: {
      orders: quantiles(bids.map((b) => b.x)),
      hours: quantiles([...new Map(bids.map((b) => [b.hour, b.x])).values()]),
    },
    launchPoolXor: approved.map((b) => Number(b[0].x) / 1e18),
    firstRuleHour: firstRuleLots(approved, 1090092756653682967n),
    purchaseScores: purchaseScores(books),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.stdout.write(
    JSON.stringify(recomputeReport(), (_, v) => (typeof v === 'bigint' ? v.toString() : v), 2) + '\n'
  );
}
