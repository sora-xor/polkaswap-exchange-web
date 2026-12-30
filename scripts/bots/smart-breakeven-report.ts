/** Reproduce docs/reports/smart-breakeven/summary.json from the pinned development panels.
 *
 *   node --import ./scripts/bots/smart-viability-guard.mjs --import tsx scripts/bots/smart-breakeven-report.ts
 *
 * Add `--part DIR INDEX COUNT` to compute one share of the tasks and `--pack DIR` to join them. The output
 * does not depend on the partition. Hindsight bounds and descriptive tables only, never a strategy. */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import {
  clairvoyant,
  entryHours,
  herdPair,
  lotRange,
  OBSERVED,
  sessionBound,
  type Cell,
} from './smart-breakeven-bound';
import {
  blockPays,
  blocks,
  blockViable,
  extremes,
  quantile,
  runLength,
  spots,
  variation,
} from './smart-breakeven-frontier';
import {
  adverseLoss,
  bestBreakEvenRatio,
  breakEvenRatio,
  buyOut,
  capacity,
  curve,
  cyclesNeeded,
  dualHurdle,
  groupOptimum,
  lotNet,
  movedBook,
  ONE,
  queuedBreakEvenRatio,
  queuedNets,
  retryRatio,
  saleOut,
  splitCeiling,
  sustainableFee,
  viableSizes,
  type Costs,
  type Pool,
} from './smart-breakeven-model';
import { cohortPanels } from './smart-cohort-panels';
import { CAPITAL, HOUR, HOURS, PRIOR, units, xor } from './smart-validation-replay';

const BEST = { haircut: 25, depth: 100, delay: 0 } as const;
/** Shipped order life: included within the quote's own hourly observation or expired without a charge. */
const SHIPPED = { haircut: 50, depth: 50, delay: 0 } as const;
/** Archived stress semantics. The shipped app cannot pay for an order that arrives an hour late. */
const STRESSED = { haircut: 50, depth: 50, delay: 1 } as const;
export const PROFILES = { best: BEST, shipped: SHIPPED, stressed: STRESSED } as const;
export type Profile = keyof typeof PROFILES;
const NAMES = ['best', 'shipped', 'stressed'] as const;
/** The two cost levels without delay. */
const INSTANT = ['best', 'shipped'] as const;
export const FEES = [100, 75, 50, 25, 0] as const;
export const LOTS = ['band', 2, 3, 5, 8] as const;
export const DAYS = [7, 14, 28] as const;
const HAIRCUTS = [25, 50] as const,
  DEPTHS = [100, 50] as const;
const DEPTH_XOR = [50, 65, 100, 200, 1000, null] as const;
const HORIZONS = [1, 2, 3, 6, 12, 24, 48, 72, 168, 335] as const;
const BLOCKS = [24, 48, 72, 168, 336] as const;
const KAPPA = [10, 25, 50, 100] as const;

/** A percentage of the observed charge, rounded down. */
export const feeAt = (percent: number) => (OBSERVED * BigInt(percent)) / 100n;
/** Hypothetical lots are whole XOR. The current range is the string 'band'. */
export const lotAt = (lot: (typeof LOTS)[number]) => (lot === 'band' ? lot : BigInt(lot) * ONE);
const cashMaximum = lotRange({ fee: OBSERVED, lot: 'band' }, CAPITAL).hi;
const SIZES = {
  floor: 10n * OBSERVED,
  cash: cashMaximum,
  two: 2n * ONE,
  three: 3n * ONE,
  five: 5n * ONE,
  eight: 8n * ONE,
};
/** Percentage fall in DAI per XOR for a 1e18-scaled ratio, to four decimals. */
export const dropPercent = (ratio: bigint) => Number(((ONE - ratio) * 1000000n) / ONE) / 10000;
const round = (v: number, digits = 6) => Number(v.toFixed(digits));

type Start = { startMs: number; panel: string; approved: boolean; books: Pool[]; long: Pool[] | null };

/** Session books by disjoint start, joined with the next contiguous start for 28-day sessions. */
export function sessions(grants: ReturnType<typeof cohortPanels>['grants']) {
  const books = (g: (typeof grants)[number]): Pool[] => {
    assert.equal(g.market.timestamps.length, PRIOR + HOURS);
    assert.equal(g.market.timestamps[PRIOR], g.startMs);
    return g.market.xorReserves.slice(PRIOR).map((x, i) => ({ x, t: g.market.tokenReserves[PRIOR + i] }));
  };
  const all = grants.map((g) => ({
    startMs: g.startMs,
    panel: g.panel,
    phase: g.phase,
    approved: g.check.rejection === undefined,
    books: books(g),
  }));
  const primary = all.filter((g) => g.phase === 0);
  const starts: Start[] = primary.map(({ startMs, panel, approved, books: rows }) => {
    const next = primary.find((g) => g.panel === panel && g.startMs === startMs + HOURS * HOUR);
    return { startMs, panel, approved, books: rows, long: next ? [...rows, ...next.books] : null };
  });
  return { starts, all };
}

/** Compact exact record of one start and cell. */
function record(books: readonly Pool[], cell: Cell) {
  const r = sessionBound(books, cell, true, true);
  const entries = entryHours(books, cell);
  return {
    surplus: xor(r.surplus),
    boundGap: String(r.upper - r.surplus),
    partial: xor(r.split!),
    hurdle: xor(r.hurdle),
    dual: r.dual,
    dualUpper: r.dualUpper,
    dualPartial: r.dualSplit!,
    buffered: r.buffered,
    cycles: r.cycles,
    dualCycles: r.dualCycles,
    entryHours: entries.hours,
    entryBooks: entries.books,
  };
}
type Row = ReturnType<typeof record>;

/** Highest single-lot net at a fixed size over every legal pair of inclusion books. */
export function bestPair(books: readonly Pool[], q: bigint, cell: Cell) {
  // A lot range of one size turns the pair optimizer into a legality check at that size.
  let best: { buy: number; sale: number; net: bigint } | null = null;
  for (let i = cell.delay; i < books.length; i++)
    for (let j = i + Math.max(1, cell.delay); j < books.length; j++) {
      if (books[j].t * books[i].x >= books[i].t * books[j].x) continue;
      const net = legalNet(books, i, j, q, cell);
      if (net !== null && (!best || net > best.net)) best = { buy: i, sale: j, net };
    }
  return best;
}

/** Net of one exact size with both impact limits and signed minimums, or null when it is not executable. */
export function legalNet(books: readonly Pool[], i: number, j: number, q: bigint, cell: Cell) {
  const { haircut, delay, depth, fee, ceiling } = cell;
  const buyQuote = books[i - delay],
    saleQuote = books[j - delay];
  const held = buyOut(books[i], q, haircut);
  if (ceiling && (19n * ((q * 994n) / 1000n) > buyQuote.x || 19n * held > saleQuote.t / (depth === 50 ? 2n : 1n)))
    return null;
  if (held < buyOut(buyQuote, q, 50)) return null;
  if (saleOut(books[j], held, cell) < saleOut(saleQuote, held, { haircut: 50, depth })) return null;
  return lotNet(q, books[i], books[j], cell, 2, fee);
}

/** Closed-form tables. No market data. Percentages are falls in DAI per XOR from the purchase spot. */
export function tables() {
  const depth = (x: number | null) => (x === null ? null : BigInt(x) * ONE);
  const costs = HAIRCUTS.flatMap((haircut) => DEPTHS.map((d) => ({ haircut, depth: d }) as Costs));
  const required = Object.entries(SIZES).flatMap(([size, q]) =>
    [2, 3, 4, 5].flatMap((charges) =>
      costs.flatMap((c) =>
        DEPTH_XOR.flatMap((x) =>
          FEES.map((percent) => ({
            size,
            charges,
            ...c,
            poolXor: x,
            feePercent: percent,
            // First, fifth and tenth wallet on both legs. Position cannot matter in an unlimited pool.
            drop: (x === null ? [1] : [1, 5, 10]).map((position) =>
              dropPercent(
                position === 1
                  ? breakEvenRatio(q, depth(x), charges, c, 0n, feeAt(percent))
                  : queuedBreakEvenRatio(q, depth(x)!, charges, c, position, feeAt(percent))
              )
            ),
          }))
        )
      )
    )
  );
  const anySize = DEPTH_XOR.filter((x) => x !== null).flatMap((x) =>
    [2, 3, 4, 5].flatMap((charges) =>
      costs.flatMap((c) =>
        FEES.map((percent) => {
          const { ratio, size } = bestBreakEvenRatio(depth(x)!, charges, c, 0n, feeAt(percent));
          return { poolXor: x, charges, ...c, feePercent: percent, drop: dropPercent(ratio), sizeXor: xor(size) };
        })
      )
    )
  );
  const stress: Costs = { haircut: 50, depth: 50 };
  const moves = [5, 10, 15, 20, 25, 30, 40];
  const pool = { x: 65n * ONE, t: 455n * ONE };
  const fees = Object.entries(SIZES).flatMap(([size, q]) =>
    costs.flatMap((c) =>
      moves.map((move) => {
        const sale = movedBook(pool, (ONE * BigInt(100 - move)) / 100n);
        const out = saleOut(sale, buyOut(pool, q, c.haircut), c);
        const ceilings = [2, 3, 4].map((n) => sustainableFee(out, q, n));
        return { size, ...c, dropPercent: move, feeXor: ceilings.map((v) => (v === null ? null : xor(v))) };
      })
    )
  );
  const retries = (['cash', 'two', 'three'] as const).flatMap((size) =>
    [1, 2, 3].flatMap((failures) =>
      [0, 100, 200, 500, 1000].map((rise) => ({
        size,
        failures,
        riseBps: rise,
        drop: dropPercent(retryRatio(SIZES[size], depth(65), failures, rise, stress)),
      }))
    )
  );
  const dual = [1, 2, 5, 10, 20].flatMap((decline) => {
    const hurdle = (CAPITAL * 100n) / BigInt(100 - decline) - CAPITAL + 1n;
    return [20, 25, 30].map((cycle) => ({
      netDeclinePercent: decline,
      hurdleXor: xor(hurdle),
      cycleDropPercent: cycle,
      cycles: Object.fromEntries(
        Object.entries(SIZES).map(([size, q]) => [
          size,
          cyclesNeeded(hurdle, q, (ONE * BigInt(100 - cycle)) / 100n, stress),
        ])
      ),
    }));
  });
  const drawdown = Object.entries(SIZES).flatMap(([size, q]) =>
    ([1000, 2000, 3000, 5000, null] as const).map((rise) => ({
      size,
      riseBps: rise,
      lossXor: xor(adverseLoss(q, depth(65)!, rise, stress)),
      ofCapitalPercent: Number((adverseLoss(q, depth(65)!, rise, stress) * 1000000n) / CAPITAL) / 10000,
    }))
  );
  return { required, anySize, fees, retries, dual, drawdown };
}

/** Raw moves, block tests and launch depth for one start. */
export function frontier(books: readonly Pool[]) {
  const prices = spots(books);
  const profiles = INSTANT.map((profile) => {
    const { haircut, depth } = PROFILES[profile];
    const costs = { haircut, depth };
    const protectedLot = BLOCKS.map((horizon) => {
      const parts = blocks(books, horizon);
      const paid = [2, 3, 4].map((n) => parts.filter((b) => blockPays(b, cashMaximum, n, costs, OBSERVED)).length);
      return { horizon, blocks: parts.length, paid };
    });
    const hypothetical = [24, 168, 336].flatMap((horizon) =>
      FEES.flatMap((percent) =>
        LOTS.map((lot) => {
          const cell: Cell = { ...costs, delay: 0, fee: feeAt(percent), lot: lotAt(lot), ceiling: true };
          const parts = blocks(books, horizon);
          return {
            horizon,
            feePercent: percent,
            lot,
            blocks: parts.length,
            paid: parts.filter((b) => blockViable(b, cell)).length,
          };
        })
      )
    );
    return { profile, protectedLot, hypothetical };
  });
  return {
    launchXor: xor(books[0].x),
    launchDai: xor(books[0].t),
    launchPrice: round(prices[0]),
    endPrice: round(prices.at(-1)!),
    distinctBooks: new Set(books.map((b) => b.x + '/' + b.t)).size,
    extremes: HORIZONS.map((horizon) => {
      const { drop, rise } = extremes(prices, horizon);
      return { horizon, drop: round(drop), rise: round(rise) };
    }),
    variation: [1, 24].map((step) => {
      const v = variation(prices, step);
      return { step, up: round(v.up), down: round(v.down), net: round(v.net) };
    }),
    profiles,
  };
}

/** How many wallets can share the best protected opportunity of a start. */
export function crowd(books: readonly Pool[], profile: Profile) {
  const cell: Cell = { ...PROFILES[profile], fee: OBSERVED, lot: 'band', ceiling: true };
  const best = bestPair(books, cashMaximum, cell);
  if (!best) return null;
  const [buy, sale] = [books[best.buy], books[best.sale]];
  const hurdle = dualHurdle(books[0], books.at(-1)!);
  const nets = queuedNets(cashMaximum, buy, sale, cell, 10);
  return {
    buy: best.buy,
    sale: best.sale,
    dropPercent: round(100 * (1 - spots([sale])[0] / spots([buy])[0]), 4),
    netXor: xor(best.net),
    buyRun: runLength(books, best.buy),
    saleRun: runLength(books, best.sale),
    breakEven: capacity(cashMaximum, buy, sale, cell),
    afterFailure: capacity(cashMaximum, buy, sale, cell, 3),
    dual: capacity(cashMaximum, buy, sale, cell, 2, hurdle),
    netByPosition: nets.map(xor),
    totals: [1, 5, 10].map((n) => xor(nets.slice(0, n).reduce((a, b) => a + b, 0n))),
    group: (({ wallets, total }) => ({ wallets, totalXor: xor(total) }))(groupOptimum(cashMaximum, buy, sale, cell)),
    splitCeilingXor: xor(splitCeiling(sale, buyOut(buy, cashMaximum, cell.haircut), cell)),
  };
}

type Work = { id: string; run: () => unknown };

/** Fixed list of independent tasks. Every start keeps its own records. */
export function tasks(data: ReturnType<typeof cohortPanels>): Work[] {
  const { starts, all } = sessions(data.grants);
  assert.equal(starts.length, 14);
  assert.equal(starts.filter((s) => s.approved).length, 10);
  const today: Omit<Cell, 'haircut' | 'depth' | 'delay'> = { fee: OBSERVED, lot: 'band', ceiling: true };
  const work: Work[] = [{ id: 'tables', run: tables }];
  for (const [i, s] of starts.entries()) {
    const day = new Date(s.startMs).toISOString().slice(0, 10);
    work.push({ id: `frontier/${day}`, run: () => frontier(s.books) });
    for (const profile of NAMES) work.push({ id: `crowd/${day}/${profile}`, run: () => crowd(s.books, profile) });
    work.push({
      id: `today/${day}`,
      run: () =>
        HAIRCUTS.flatMap((haircut) =>
          DEPTHS.flatMap((depth) =>
            [0, 1].map((delay) => {
              const cell: Cell = { ...today, haircut, depth, delay };
              const path = sessionBound(s.books, cell).path.map((c) => ({
                buy: c.buy,
                sale: c.sale,
                qXor: xor(c.q),
                outXor: xor(c.out),
              }));
              return { haircut, depth, delay, ...record(s.books, cell), path };
            })
          )
        ),
    });
    work.push({
      id: `herd/${day}`,
      run: () =>
        INSTANT.flatMap((profile) =>
          [1, 5, 10].map((wallets) => {
            const cell: Cell = { ...today, ...PROFILES[profile] };
            const value = (role: 'average' | 'last') =>
              clairvoyant(s.books, cell, 'receipts', undefined, herdPair(wallets, role));
            const [average, last] = [value('average'), value('last')];
            return {
              profile,
              wallets,
              averageXor: xor(average.value - CAPITAL),
              lastXor: xor(last.value - CAPITAL),
              cycles: average.cycles,
            };
          })
        ),
    });
    for (const days of DAYS)
      for (const profile of NAMES) {
        const books = days === 7 ? s.books.slice(0, 168) : days === 14 ? s.books : s.long;
        if (!books) continue;
        for (const percent of FEES)
          work.push({
            id: `grid/${days}/${profile}/${percent}/${day}`,
            run: () =>
              LOTS.flatMap((lot) =>
                [true, false].map((ceiling) => {
                  const cell: Cell = { ...PROFILES[profile], fee: feeAt(percent), lot: lotAt(lot), ceiling };
                  return { lot, ceiling, ...record(books, cell) };
                })
              ),
          });
      }
    if (i === starts.length - 1) {
      const tape = [...data.pools].sort(([a], [b]) => a - b).map(([, [x, t]]) => ({ x: BigInt(x), t: BigInt(t) }));
      assert.equal(tape.length, (HOURS - 1) * 4 + 1);
      for (const delay of [0, 1, 4])
        work.push({
          id: `quarter/${delay}`,
          run: () =>
            HAIRCUTS.flatMap((haircut) =>
              DEPTHS.map((depth) => ({ haircut, depth, delay, ...record(tape, { ...today, haircut, depth, delay }) }))
            ),
        });
    }
  }
  for (let part = 0; part < 6; part++)
    work.push({
      id: `overlap/${part}`,
      run: () =>
        all
          .filter((_, i) => i % 6 === part)
          .map((g) => ({
            startMs: g.startMs,
            panel: g.panel,
            approved: g.approved,
            ...Object.fromEntries(
              Object.entries(PROFILES).map(([profile, p]) => {
                const gain = clairvoyant(g.books, { ...today, ...p }).value - CAPITAL;
                return [profile, { surplus: xor(gain), dual: gain >= dualHurdle(g.books[0], g.books.at(-1)!) }];
              })
            ),
          })),
    });
  return work;
}

type RefRow = {
  startMs: number;
  accepted: boolean;
  cashXor: string;
  fills: number;
  failures: number;
  open: boolean;
  pending: boolean;
};
/** One-entry reference by start from its archived replay, reconciled to the published totals. */
export function reference(text: string, starts: readonly Pick<Start, 'startMs' | 'approved' | 'books'>[]) {
  const lines: {
    kind: string;
    control: { replay: { carry: boolean; outcomes: { rows: RefRow[] }[] } };
  }[] = text
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l));
  return [false, true].map((carry) => {
    const rows = lines
      .filter((l) => l.kind === 'primary' && l.control.replay.carry === carry)
      .flatMap((l) => l.control.replay.outcomes.flatMap((o) => o.rows));
    const byStart = starts.map((s) => {
      const group = rows.filter((r) => r.startMs === s.startMs && r.accepted);
      assert.equal(group.length > 0, s.approved);
      const settled = group.filter((r) => r.fills > 0 && !r.open && !r.pending);
      const gains = settled.map((r) => units(r.cashXor));
      const hurdle = dualHurdle(s.books[0], s.books.at(-1)!);
      const total = group.reduce((sum, r) => sum + units(r.cashXor), 0n);
      return {
        startMs: s.startMs,
        approvals: group.length,
        active: group.filter((r) => r.fills + r.failures > 0 || r.pending).length,
        dual: gains.filter((g) => g >= hurdle).length,
        buffered: gains.filter((g) => g >= hurdle + OBSERVED).length,
        totalXor: xor(total),
        meanXor: group.length ? xor(total / BigInt(group.length)) : null,
        bestXor: gains.length ? xor(gains.reduce((a, b) => (a > b ? a : b))) : null,
      };
    });
    return {
      liquidity: carry ? 'persistent' : 'hourly',
      totalXor: xor(rows.reduce((n, r) => n + units(r.cashXor), 0n)),
      byStart,
    };
  });
}

const median = (values: readonly bigint[]) => {
  const s = [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2n : 0n;
};

/** Basis points of a hindsight surplus, or null when hindsight itself finds nothing. */
export const portion = (gain: bigint, surplus: bigint) => (surplus > 0n ? Number((gain * 10000n) / surplus) : null);

/** Smallest share of hindsight surplus, in basis points rounded up, that wins both units in at least
 * `percent` of the given starts. Null when even all of it does not. */
export function captureNeeded(rows: readonly Pick<Row, 'surplus' | 'hurdle'>[], percent: number) {
  const count = Math.ceil((percent * rows.length) / 100);
  const shares = rows
    .map((r) => [units(r.surplus), units(r.hurdle)] as const)
    .filter(([s, h]) => s > 0n && s >= h)
    .map(([s, h]) => Number((h * 10000n + s - 1n) / s))
    .sort((a, b) => a - b);
  return count > 0 && count <= shares.length ? shares[count - 1] : null;
}

/** Combine one cell across starts. Deletions remove whole starts and rescore nothing. */
export function aggregate(rows: readonly (Row & { startMs: number; approved: boolean })[], captureBps: bigint) {
  const approved = rows.filter((r) => r.approved),
    refused = rows.filter((r) => !r.approved);
  const values = approved.map((r) => units(r.surplus));
  const total = values.reduce((a, b) => a + b, 0n);
  const beats = (share: bigint, scale: bigint) =>
    approved.filter((r) => units(r.surplus) * share >= units(r.hurdle) * scale).length;
  const without = values.map((v) => total - v);
  // Adjacent calendar starts, whether or not both were approved. A refusal contributes nothing.
  const share = (r: (typeof rows)[number]) => (r.approved ? units(r.surplus) : 0n);
  const pairs = rows
    .slice(1)
    .flatMap((r, i) => (r.startMs - rows[i].startMs === HOURS * HOUR ? [total - share(r) - share(rows[i])] : []));
  const least = (xs: bigint[]) => (xs.length ? xs.reduce((a, b) => (a < b ? a : b)) : 0n);
  const dual = approved.filter((r) => r.dual).length;
  const quarter = beats(25n, 100n);
  return {
    approved: approved.length,
    dual,
    buffered: approved.filter((r) => r.buffered).length,
    dualPartial: approved.filter((r) => r.dualPartial).length,
    anyProfit: values.filter((v) => v > 0n).length,
    refused: refused.length,
    refusedDual: refused.filter((r) => r.dual).length,
    sumXor: xor(total),
    medianXor: xor(median(values)),
    minXor: xor(least([...values])),
    partialSumXor: xor(approved.reduce((n, r) => n + units(r.partial), 0n)),
    withoutBestXor: xor(least(without)),
    withoutBestPairXor: xor(least(pairs)),
    medianCycles: Number(median(approved.map((r) => BigInt(r.cycles)))),
    share: Object.fromEntries(KAPPA.map((k) => [k, beats(BigInt(k), 100n)])),
    measuredShare: beats(captureBps, 10000n),
    neededBps: Object.fromEntries([50, 60, 80].map((p) => [p, captureNeeded(approved, p)])),
    maxGapUnits: String(rows.reduce((m, r) => (BigInt(r.boundGap) > m ? BigInt(r.boundGap) : m), 0n)),
    // Thresholds from the protocol, as shares of the approved starts that a session length allows.
    supports: 10 * dual >= 8 * approved.length && 10 * quarter >= 6 * approved.length,
  };
}

/** Join task results into the published summary. */
export function pack(data: ReturnType<typeof cohortPanels>, results: ReadonlyMap<string, unknown>) {
  const { starts } = sessions(data.grants);
  const get = <T>(id: string) => {
    assert(results.has(id), 'Missing task ' + id);
    return results.get(id) as T;
  };
  const day = (s: Start) => new Date(s.startMs).toISOString().slice(0, 10);
  type Today = Row & { haircut: number; depth: number; delay: number; path: unknown[] };
  type Grid = Row & { lot: (typeof LOTS)[number]; ceiling: boolean };
  const today = starts.map((s) => ({
    start: day(s),
    startMs: s.startMs,
    approved: s.approved,
    cells: get<Today[]>(`today/${day(s)}`),
  }));
  const pick = (cells: Today[], p: Profile) =>
    cells.find(
      (c) => c.haircut === PROFILES[p].haircut && c.depth === PROFILES[p].depth && c.delay === PROFILES[p].delay
    )!;
  const ref = reference(
    gunzipSync(readFileSync('docs/reports/smart-second-entry/replay.ndjson.gz')).toString('utf8'),
    starts
  );
  assert.deepEqual(
    ref.map((r) => r.totalXor),
    ['64.970012930604921128', '67.102658735190283931']
  );
  // Mean reference gain per approval against one wallet's hindsight surplus, summed over starts.
  const capture = ref.map((r) => {
    const mean = r.byStart.reduce((n, s) => n + (s.meanXor ? units(s.meanXor) : 0n), 0n);
    const sums = NAMES.map((p) => today.reduce((n, s) => n + (s.approved ? units(pick(s.cells, p).surplus) : 0n), 0n));
    return {
      liquidity: r.liquidity,
      sumOfStartMeansXor: xor(mean),
      ofBestBps: portion(mean, sums[0]),
      ofShippedBps: portion(mean, sums[1]),
      ofStressedBps: portion(mean, sums[2]),
      byStart: r.byStart
        .filter((s) => s.meanXor)
        .map((s) => {
          const cells = today.find((t) => t.startMs === s.startMs)!.cells;
          const [best, shipped, stressed] = NAMES.map((p) => units(pick(cells, p).surplus));
          return {
            ...s,
            bestSurplusXor: xor(best),
            shippedSurplusXor: xor(shipped),
            stressedSurplusXor: xor(stressed),
            ofBestBps: portion(units(s.meanXor!), best),
            ofShippedBps: portion(units(s.meanXor!), shipped),
            ofStressedBps: portion(units(s.meanXor!), stressed),
            aboveBest: s.bestXor !== null && units(s.bestXor) > best,
          };
        }),
    };
  });
  const measured = BigInt(Math.max(0, Math.min(...capture.map((c) => c.ofBestBps ?? 0))));
  const cells = DAYS.flatMap((days) =>
    NAMES.flatMap((profile) =>
      FEES.flatMap((percent) =>
        LOTS.flatMap((lot) =>
          [true, false].map((ceiling) => {
            const rows = starts.flatMap((s) => {
              if (days === 28 && !s.long) return [];
              const row = get<Grid[]>(`grid/${days}/${profile}/${percent}/${day(s)}`).find(
                (g) => g.lot === lot && g.ceiling === ceiling
              )!;
              return [{ ...row, startMs: s.startMs, approved: s.approved }];
            });
            return {
              days,
              profile,
              feePercent: percent,
              lot,
              ceiling,
              ...aggregate(rows, measured),
              byStart: rows.map((r) => [
                new Date(r.startMs).toISOString().slice(0, 10),
                r.surplus,
                r.partial,
                r.cycles,
                r.dualCycles,
                r.entryHours,
                r.entryBooks,
                Number(r.dual) + Number(r.buffered),
              ]),
            };
          })
        )
      )
    )
  );
  type Raw = ReturnType<typeof frontier>;
  const raw = starts.map((s) => ({ start: day(s), approved: s.approved, ...get<Raw>(`frontier/${day(s)}`) }));
  const live = raw.filter((r) => r.approved);
  const depthX = median(live.map((r) => units(r.launchXor)));
  const drops = live.map((r) => r.extremes.at(-1)!.drop);
  const buy = { x: depthX, t: depthX * 7n };
  const minimumSizes = [0.25, 0.5, 0.75].map((p) => {
    const drop = quantile(drops, p);
    const ratio = BigInt(Math.round((1 - drop) * 1e9)) * 10n ** 9n;
    const sale = movedBook(buy, ratio);
    return {
      quantile: p,
      dropPercent: round(100 * drop, 4),
      sizes: INSTANT.flatMap((profile) =>
        [2, 3, 4].map((n) => {
          const v = viableSizes(curve(buy, sale, PROFILES[profile]), BigInt(n) * OBSERVED);
          return { profile, charges: n, minXor: v && xor(v.min), maxXor: v && xor(v.max) };
        })
      ),
    };
  });
  type Overlap = {
    startMs: number;
    panel: string;
    approved: boolean;
  } & Record<Profile, { surplus: string; dual: boolean }>;
  const overlap = Array.from({ length: 6 }, (_, i) => get<Overlap[]>(`overlap/${i}`)).flat();
  assert.equal(overlap.length, 177);
  const overlapping = starts.map((s) => {
    const rows = overlap.filter(
      (o) => o.approved && o.panel === s.panel && o.startMs >= s.startMs && o.startMs < s.startMs + HOURS * HOUR
    );
    const wins = (p: Profile) => rows.filter((o) => o[p].dual).length;
    return {
      start: day(s),
      approved: rows.length,
      best: wins('best'),
      shipped: wins('shipped'),
      stressed: wins('stressed'),
    };
  });
  return {
    capitalXor: xor(CAPITAL),
    feeXor: xor(OBSERVED),
    cashMaximumXor: xor(cashMaximum),
    starts: starts.length,
    approved: starts.filter((s) => s.approved).length,
    tables: get('tables'),
    today: {
      byStart: today,
      across: HAIRCUTS.flatMap((haircut) =>
        DEPTHS.flatMap((depth) =>
          [0, 1].map((delay) => ({
            haircut,
            depth,
            delay,
            ...aggregate(
              today.map((s) => ({
                ...s.cells.find((c) => c.haircut === haircut && c.depth === depth && c.delay === delay)!,
                startMs: s.startMs,
                approved: s.approved,
              })),
              measured
            ),
          }))
        )
      ),
      quarterHour: [0, 1, 4].flatMap((delay) => get<Row[]>(`quarter/${delay}`)),
      overlapping,
    },
    reference: ref,
    capture,
    herd: starts.map((s) => ({ start: day(s), approved: s.approved, cells: get(`herd/${day(s)}`) })),
    crowd: starts.map((s) => ({
      start: day(s),
      approved: s.approved,
      best: get(`crowd/${day(s)}/best`),
      shipped: get(`crowd/${day(s)}/shipped`),
      stressed: get(`crowd/${day(s)}/stressed`),
    })),
    frontier: { byStart: raw, medianLaunchXor: xor(depthX), minimumSizes },
    hypothetical: {
      byStartFields: [
        'start',
        'surplusXor',
        'partialBoundXor',
        'cycles',
        'dualCycles',
        'entryHours',
        'entryBooks',
        'dualPlusBuffered',
      ],
      cells,
    },
  };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  assert(
    (globalThis as Record<symbol, unknown>)[Symbol.for('smart-viability-guard')],
    'Preload smart-viability-guard.mjs'
  );
  const [mode, dir, index = '0', count = '1'] = process.argv.slice(2);
  const data = cohortPanels();
  const work = tasks(data);
  const file = (id: string) => join(dir, id.replaceAll('/', '_') + '.json');
  if (mode === '--part') {
    mkdirSync(dir, { recursive: true });
    for (const [i, w] of work.entries())
      if (i % Number(count) === Number(index) && !existsSync(file(w.id)))
        writeFileSync(file(w.id), JSON.stringify(w.run()));
  } else {
    assert(mode === undefined || mode === '--pack');
    const load = (w: Work) =>
      mode ? JSON.parse(readFileSync(file(w.id), 'utf8')) : JSON.parse(JSON.stringify(w.run()));
    console.log(JSON.stringify(pack(data, new Map(work.map((w) => [w.id, load(w)])))));
  }
}
