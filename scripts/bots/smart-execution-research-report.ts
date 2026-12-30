/** Reproduce the development literature review diagnostics with
 * node --import tsx scripts/bots/smart-execution-research-report.ts
 * Only the three named, sealed replays and the pinned development panels are inputs. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import type { cohortPanels } from './smart-cohort-panels';
import type { Spot } from './smart-dual-margin-metrics';
import { dualForecast, NETWORK } from './smart-dual-margin-model';
import type { Decision, dualTrial } from './smart-dual-margin-study';
import {
  canClear,
  openingBand,
  opportunityHours,
  dropBoundary,
  feeCeiling,
  frozenLot,
  hurdle,
  relativeForecast,
  sizeCap,
} from './smart-execution-research';
import { firstCycle, probabilityScore } from './smart-first-group-scores';
import { CAPITAL, HOUR, HOURS, PRIOR, units, xor } from './smart-validation-replay';

type Arm = ReturnType<typeof dualTrial>;
type Trial = Arm['trial'];
type Group = Trial['replay']['outcomes'][number];
type Grant = ReturnType<typeof cohortPanels>['grants'][number];
type Pair = { expand: Arm; control: Trial; spots: Spot[] };
const digests = {
  'dual-margin': '6610eb925ec625a499342ed8c5b8e61fdb56b8a0826af3a9c0285afbab720d2f',
  'second-entry': '7939def5288d556b519a635108a3b3aee2b5594c34c04d05c8dffb2e68b063a5',
  'wallet-earnings': '1e88fc53b98cd872c240574e12dc8aadeb56f5f50823ae21c4181a2dbf3a8a79',
};

/** Match schedules before comparing wallets. Exclude all overlapping and fixed-delay schedules. */
function pairs() {
  const read = <T>(name: keyof typeof digests) => {
    const raw = readFileSync('docs/reports/smart-' + name + '/replay.ndjson.gz');
    assert.equal(createHash('sha256').update(raw).digest('hex'), digests[name]);
    const lines = gunzipSync(raw)
      .toString()
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as T & { kind: string });
    assert.equal(lines.length, 64);
    const selected = lines.filter((l) => l.kind === 'primary');
    assert.equal(selected.length, 48);
    return selected;
  };
  const ref = read<Pick<Pair, 'control'>>('second-entry');
  const rates = read<{ trial: Trial; spots: Spot[] }>('wallet-earnings');
  return read<Pick<Pair, 'expand'>>('dual-margin').map(({ expand }, i) => {
    const { control } = ref[i],
      { trial, spots } = rates[i];
    for (const r of [control.replay, trial.replay]) {
      assert.deepEqual(r.schedule, expand.trial.replay.schedule);
      assert.equal(r.carry, expand.trial.replay.carry);
      assert.deepEqual(
        r.outcomes.map((g) => g.startMs),
        spots.map((s) => s.startMs)
      );
    }
    return { control, expand, spots };
  });
}

/** Summarize paired date contributions with no retraining or reordering of past receipts. */
export function attribution(
  rows: { startMs: number; dual: number; cash: bigint; failures: number; drawdown: number; oldDrawdown: number }[]
) {
  const dates = Array.from(new Set(rows.map((r) => r.startMs))).sort((a, b) => a - b);
  const sum = (omitted: number[]) => {
    const keep = rows.filter((r) => !omitted.includes(r.startMs));
    const [first, second] = omitted.map((d) => new Date(d).toISOString().slice(0, 10));
    return {
      omitted: omitted.length ? { first, second } : null,
      dual: keep.reduce((n, r) => n + r.dual, 0),
      cash: xor(keep.reduce((n, r) => n + r.cash, 0n)),
      failures: keep.reduce((n, r) => n + r.failures, 0),
      oldDrawdownBps: Math.max(0, ...keep.map((r) => r.oldDrawdown)),
      drawdownBps: Math.max(0, ...keep.map((r) => r.drawdown)),
    };
  };
  return {
    total: sum([]),
    withoutAdjacent: dates.slice(1).flatMap((d, i) => (d - dates[i] === HOURS * HOUR ? [sum([dates[i], d])] : [])),
  };
}

/** Fixed-receipt effects of changing the uniform charge, and revaluing terminal
 * cash at the last sale's pre-inclusion spot. No unsold or pending gains count. */
function balances(runs: Pair[], arm: 'control' | 'expand') {
  const s = {
    resolved: 0,
    dual: 0,
    passiveUp: 0,
    passiveFlatOrDown: 0,
    requiresLaterRise: 0,
    robust: 0,
    robustRequiresLaterRise: 0,
    halfFee: 0,
    free: 0,
    halfFeeWithRetry: 0,
  };
  for (const r of runs) {
    const { outcomes } = arm === 'control' ? r.control.replay : r.expand.trial.replay;
    for (const [i, g] of outcomes.entries()) {
      const spot = r.spots[i];
      const minimum = hurdle(spot);
      for (const w of g.rows) {
        const paid = w.fills + w.failures;
        if (!w.accepted || w.open || w.pending || !paid) continue;
        const cash = units(w.cashXor);
        const receipts = g.traces.filter((o) => o.wallet === w.wallet);
        assert.equal(receipts.length, paid);
        assert(receipts.every((o) => o.status !== 'pending' && BigInt(o.fee) === NETWORK));
        assert(units(w.feesXor) >= BigInt(paid) * NETWORK);
        const cap = feeCeiling(cash, minimum, paid),
          retry = feeCeiling(cash, minimum, paid, 1);
        s.resolved++;
        if (cap === null) continue;
        assert(retry !== null);
        s.free++;
        s.halfFee += Number(cap >= NETWORK / 2n);
        s.halfFeeWithRetry += Number(retry >= NETWORK / 2n);
        if (cap < NETWORK) continue;
        s.dual++;
        if (BigInt(spot.initial.x) * BigInt(spot.end.t) > BigInt(spot.end.x) * BigInt(spot.initial.t)) s.passiveUp++;
        else s.passiveFlatOrDown++;
        const sale = g.traces.findLast((o) => o.wallet === w.wallet && o.side === 'sell' && o.status === 'filled');
        assert(sale);
        const then = hurdle({ initial: spot.initial, end: { x: sale.inclusionX, t: sale.inclusionT } });
        s.requiresLaterRise += Number(cash < then);
        if (retry >= NETWORK) {
          s.robust++;
          s.robustRequiresLaterRise += Number(cash - NETWORK < then);
        }
      }
    }
  }
  return s;
}

/** Cost of increasing a first purchase if the original observations and sale time
 * remain available. Require the actual lot to be exactly reproducible first. */
export function sizeProbe(d: Decision, g: Group, s: Spot, depth: 50 | 100, haircut: 25 | 50, m: Grant['market']) {
  const [a, b] = g.traces.filter((t) => t.wallet === d.wallet);
  assert(d.source === 'extra' && d.signed && a.side === 'buy' && b.side === 'sell' && a.quotedAt === d.at);
  assert(a.status === 'filled' && b.status === 'filled' && b.input === a.output && b.sold === '0');
  const quote = (o: typeof a) => ({ x: BigInt(o.quoteX), t: BigInt(o.quoteT) });
  const settled = (o: typeof a) => ({ x: BigInt(o.inclusionX), t: BigInt(o.inclusionT) });
  const price = (q: bigint) => frozenLot(q, quote(a), settled(a), quote(b), settled(b), depth, haircut);
  const gross = BigInt(d.gross),
    cap = sizeCap(quote(a), BigInt(s.initial.t));
  const cash = price(gross),
    resized = cap > gross ? price(cap) : 'no increase';
  assert(typeof cash === 'bigint' && cash === BigInt(b.output!) - gross - 2n * NETWORK);
  const minimum = hurdle(s),
    ceiling = feeCeiling(cash, minimum, 2, 1);
  // Later forecasts never see this scan. Keep the recorded buy and remove other
  // traders at future hourly resets to isolate the available whole-lot exits.
  const from = PRIOR + 1 + Math.floor((a.due - d.startMs) / HOUR);
  const book = (i: number) => ({ x: m.xorReserves[i], t: m.tokenReserves[i] });
  let laterRobust = 0,
    afterRecordedSale = 0;
  for (let j = from; j < PRIOR + HOURS - 1; j++) {
    const gain = frozenLot(gross, quote(a), settled(a), book(j), book(j + 1), depth, haircut);
    if (typeof gain === 'bigint' && gain >= minimum + NETWORK) {
      laterRobust++;
      if (m.timestamps[j] > b.due) afterRecordedSale++;
    }
  }
  return {
    laterRobust,
    afterRecordedSale,
    date: new Date(g.startMs).toISOString().slice(0, 10),
    gross: xor(gross),
    liquidityOnlyCap: xor(cap),
    exceedsCashLimit: cap > openingBand().max,
    anyProtectedSizeCouldSurvive: canClear(
      settled(a),
      { x: settled(b).x / (depth === 50 ? 2n : 1n), t: settled(b).t / (depth === 50 ? 2n : 1n) },
      minimum - 1n + 3n * NETWORK,
      openingBand().min,
      openingBand().max,
      haircut
    ),
    depth,
    haircut,
    cash: xor(cash),
    originalRobust: cash >= minimum + NETWORK,
    feeCeilingWithRetry: ceiling === null ? null : xor(ceiling),
    status: typeof resized === 'bigint' ? 'settled' : resized,
    resizedCash: typeof resized === 'bigint' ? xor(resized) : null,
    resizedRobust: typeof resized === 'bigint' && resized >= minimum + NETWORK,
  };
}

/** Forecasts take exactly the prefix preceding the quote, the known terms and
 * launch reserves. Validate original forecasts before evaluating a new assumption. */
export function forecastPair(d: Decision, m: Grant['market']) {
  const i = PRIOR + Math.floor((d.at - d.startMs) / HOUR);
  const timeLeftMs = d.startMs + (HOURS - 1) * HOUR - d.at;
  assert(m.timestamps[PRIOR] === d.startMs && m.timestamps[i] <= d.at && m.timestamps[i] + HOUR > d.at);
  const q = {
    capitalX: m.xorReserves[PRIOR],
    capitalT: m.tokenReserves[PRIOR],
    x: BigInt(d.x),
    t: BigInt(d.t),
    gross: BigInt(d.gross),
    held: BigInt(d.held),
    cash: BigInt(d.cash),
    available: BigInt(d.available),
    timeLeftMs,
  };
  const xs = m.xorReserves.slice(i - PRIOR, i),
    ts = m.tokenReserves.slice(i - PRIOR, i);
  const level = dualForecast(q, [...xs, q.x], [...ts, q.t]);
  assert.deepEqual(d.forecast, level);
  assert(level.reason !== 'expiry');
  return { level, relative: relativeForecast(q, xs, ts) };
}

/** Compare bounded scenario scores on the first actual signed order per wallet.
 * Hold the first cycle's proceeds unchanged until expiry, omitting any later lots. */
function study(runs: Pair[], markets: Map<number, Grant['market']>) {
  assert.equal(runs.length, 24);
  const sizes: ReturnType<typeof sizeProbe>[] = [];
  const changes: Parameters<typeof attribution>[0] = [];
  const forecasts: {
    startMs: number;
    extra: boolean;
    event: boolean;
    robust: boolean;
    level: number;
    relative: number;
    levelPass: boolean;
    relativePass: boolean;
  }[] = [];
  const cache = new Map<string, ReturnType<typeof forecastPair>>();
  for (const { expand, control, spots } of runs) {
    const { schedule, outcomes } = expand.trial.replay;
    for (const [i, g] of outcomes.entries()) {
      const s = spots[i],
        prev = control.replay.outcomes[i],
        minimum = hurdle(s);
      assert.equal(s.startMs, g.startMs);
      const won = (w: Group['rows'][number]) =>
        Number(w.accepted && !w.open && !w.pending && units(w.cashXor) >= minimum);
      for (const w of g.rows) {
        const old = prev.rows[w.wallet];
        assert.equal(old.wallet, w.wallet);
        assert.equal(old.accepted, w.accepted);
        changes.push({
          startMs: g.startMs,
          dual: won(w) - won(old),
          cash: units(w.cashXor) - units(old.cashXor),
          failures: w.failures - old.failures,
          oldDrawdown: old.drawdownBps,
          drawdown: w.drawdownBps,
        });
        const a = g.traces.find((t) => t.wallet === w.wallet);
        if (!a) continue;
        const d = expand.decisions.find((o) => o.startMs === g.startMs && o.wallet === w.wallet && o.signed);
        assert(d && d.at === a.quotedAt && BigInt(d.cash) === CAPITAL && d.held === a.minimum);
        assert(BigInt(d.gross) >= openingBand().min && BigInt(d.gross) <= openingBand().max);
        const extra = d.source === 'extra';
        if (extra) sizes.push(sizeProbe(d, g, s, schedule.depth, schedule.haircut, markets.get(g.startMs)!));
        const key = [d.startMs, d.at, d.x, d.t, d.gross, d.held, d.cash, d.available].join('/');
        if (!cache.has(key)) cache.set(key, forecastPair(d, markets.get(g.startMs)!));
        const { level, relative } = cache.get(key)!;
        assert.deepEqual(level, d.forecast);
        const score = (f: typeof relative) => Math.min(f.full.wins, f.half.wins) / f.full.paths;
        const cycle = firstCycle as (
          p: Pick<Parameters<typeof firstCycle>[0], 'at' | 'wallet' | 'startMs' | 'input' | 'added'>,
          g: Group
        ) => ReturnType<typeof firstCycle>;
        const lot = cycle({ ...d, input: d.gross, added: true }, g);
        forecasts.push({
          startMs: g.startMs,
          extra,
          event: lot.positive && lot.cash >= minimum,
          robust: lot.positive && lot.cash >= minimum + NETWORK,
          level: score(level),
          relative: score(relative),
          levelPass: level.enter,
          relativePass: relative.enter,
        });
      }
    }
  }
  const summary = (rows: typeof forecasts) => {
    const compare = (k: 'level' | 'relative') => {
      const pass = rows.filter((r) => (k === 'level' ? r.levelPass : r.relativePass));
      const samples = rows.map((r) => ({ probability: r[k], event: r.event, startMs: r.startMs }));
      const score = probabilityScore(samples);
      assert(score && Number.isFinite(score.brier));
      const dates = Array.from(Map.groupBy(samples, (r) => r.startMs).values());
      return {
        ...score,
        equalDateBrier: dates.reduce((sum, group) => sum + probabilityScore(group)!.brier, 0) / dates.length,
        pass: pass.length,
        winsPassing: pass.filter((r) => r.event).length,
        robustPassing: pass.filter((r) => r.robust).length,
      };
    };
    return { level: compare('level'), relative: compare('relative'), robust: rows.filter((r) => r.robust).length };
  };
  return {
    control: balances(runs, 'control'),
    expand: balances(runs, 'expand'),
    paired: attribution(changes),
    first: {
      states: cache.size,
      all: summary(forecasts),
      extra: summary(forecasts.filter((r) => r.extra)),
      byDate: Array.from(
        Map.groupBy(forecasts, (r) => r.startMs),
        ([ms, rows]) => ({ date: new Date(ms).toISOString().slice(0, 10), ...summary(rows) })
      ),
    },
    sizes: Array.from(
      Map.groupBy(sizes, (r) => JSON.stringify(r)),
      ([, group]) => ({ ...group[0], count: group.length })
    ),
  };
}

/** Generate exact charge and drop thresholds alongside fixed-decision measurements. */
export async function research() {
  const runs = pairs();
  const { cohortPanels } = await import('./smart-cohort-panels');
  const markets = new Map(
    cohortPanels()
      .grants.filter((g) => !g.phase)
      .map((g) => [g.startMs, g.market])
  );
  assert.equal(markets.size, 14);
  const { min, max } = openingBand();
  const opportunities = runs[0].spots.flatMap((s, i) => {
    const groups = runs.filter((r) => !r.control.replay.carry).map((r) => r.control.replay.outcomes[i]);
    if (!groups[0].rows[0].accepted) return [];
    const m = markets.get(s.startMs)!;
    const books = m.xorReserves.slice(PRIOR).map((x, j) => ({ x, t: m.tokenReserves[j + PRIOR] }));
    assert.equal(books.length, HOURS);
    for (const [price, book] of [
      [s.initial, books[0]],
      [s.end, books[HOURS - 1]],
    ] as const)
      assert(BigInt(price.x) === book.x && BigInt(price.t) === book.t);
    return [
      {
        date: new Date(s.startMs).toISOString().slice(0, 10),
        idleGroups: groups.filter((g) => !g.traces.length).length,
        requiredGain: xor(hurdle(s)),
        ...opportunityHours(books, hurdle(s)),
      },
    ];
  });
  return {
    digests,
    opening: { min: xor(min), max: xor(max) },
    opportunities,
    fee: xor(NETWORK),
    boundary: [units('1'), min, max, units('2'), units('3')].flatMap((q) =>
      [2, 3].flatMap((n) =>
        ([25, 50] as const).map((haircut) => {
          const { numerator, denominator } = dropBoundary(q, n, haircut);
          return {
            gross: xor(q),
            charges: n,
            haircut,
            dropPercentTruncated: xor((numerator * 100n * units('1')) / denominator),
          };
        })
      )
    ),
    hourly: study(
      runs.filter((r) => !r.control.replay.carry),
      markets
    ),
    persistent: study(
      runs.filter((r) => r.control.replay.carry),
      markets
    ),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  research().then((result) => console.log(JSON.stringify(result, null, 2)));
}
