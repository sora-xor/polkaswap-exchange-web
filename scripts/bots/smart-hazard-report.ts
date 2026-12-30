/** Build docs/reports/smart-hazard/summary.json from the development panels and archives.
 *
 *   node --import ./scripts/bots/smart-viability-guard.mjs --import tsx \
 *     scripts/bots/smart-hazard-report.ts SECTION > DIR/SECTION.json
 *   node … scripts/bots/smart-hazard-report.ts join DIR > docs/reports/smart-hazard/summary.json
 *
 * Sections are independent, so they can run in separate processes. Every run is deterministic. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { feeLots, realizedLot } from './smart-affordable-lots';
import type { Arm, Offer } from './smart-affordable-study';
import { cohortPanels } from './smart-cohort-panels';
import {
  bidAt,
  calibrationTables,
  ceilingTable,
  decisionTable,
  FORMS,
  lifeCeiling,
  ownPriceCeiling,
  panelBooks,
  scoreReport,
  walkForward,
  type CeilingRow,
  type EvaluatedLot,
} from './smart-hazard-evaluate';
import {
  archive,
  grantTapes,
  ledgerFailures,
  ledgerLots,
  ledgerTable,
  matchFirstLots,
  receiptCause,
  type Replay,
  type Trial,
} from './smart-hazard-ledger';
import { HazardModel, STRESS, type Assumptions, type Form } from './smart-hazard-model';
import {
  afterFailures,
  approvedSessions,
  breakEven,
  compactTable,
  dependence,
  orderSizes,
  outcomeTable,
  populationLives,
  quarterCheck,
  semanticsSplit,
  structureScores,
  timing,
  type Session,
} from './smart-hazard-outcomes';
import { GRID, lotLives, SHIPPED, UPDATE, type Delay, type Execution, type Rule } from './smart-hazard-paths';
import { NETWORK } from './smart-dual-margin-model';
import { HOUR, HOURS, PRIOR, units, xor } from './smart-validation-replay';

const BASE: Execution = { depth: 50, haircut: 50, persistent: false };
/** Archived semantics. A late order is included and charged. */
const ARCHIVED: Record<string, Delay> = {
  'grid-minute': GRID.minute,
  'grid-ten': GRID.ten,
  'grid-mixed': GRID.mixed,
  minute: UPDATE.minute,
  ten: UPDATE.ten,
  mixed: UPDATE.mixed,
  hour: GRID.hour,
};
/** Shipped order life. A late order expires for free. */
const LIFE: Record<string, Delay> = {
  floor: SHIPPED.floor,
  minute: SHIPPED.minute,
  mixed: SHIPPED.mixed,
  half: SHIPPED.half,
  limit: SHIPPED.limit,
  ceiling: SHIPPED.ceiling,
};
const EXECUTIONS = ([50, 100] as const).flatMap((depth) =>
  ([50, 25] as const).flatMap((haircut) =>
    [false, true].map((persistent): Execution => ({ depth, haircut, persistent }))
  )
);
type FeeRun = Arm & { kind: string; shadow: Offer[] };
type SecondRun = { kind: string; control: Trial };
type QueueRun = { policy: string; replay: Replay };

const load = () => {
  const data = cohortPanels();
  return { data, sessions: approvedSessions(data.grants), sizes: orderSizes() };
};
const fees = () => archive<FeeRun>('docs/reports/smart-affordable/replay.ndjson.gz');
const reference = () => archive<SecondRun>('docs/reports/smart-second-entry/replay.ndjson.gz');

/** Full tables of the base case for every delay, under both order semantics. */
function lives(rule: Rule, delays: Record<string, Delay>) {
  const { sessions, sizes } = load();
  return Object.fromEntries(
    Object.entries(delays).map(([name, delay]) => {
      const rows = populationLives(sessions, sizes.middle, rule, delay, BASE);
      return [
        name,
        {
          delay,
          compact: compactTable(rows, delay),
          joint: outcomeTable(rows),
          afterFailures: afterFailures(rows, NETWORK),
          breakEven: breakEven(rows, sessions, sizes.middle),
          timing: timing(rows),
          dependence: dependence(rows, sessions, 50),
          structures: structureScores(rows),
        },
      ];
    })
  );
}

/** The declared cross of rule, delay, depth, haircut and liquidity book, and the two order-size ends. */
function cross(rule: Rule) {
  const { sessions, sizes } = load();
  const cells: unknown[] = [];
  const add = (semantics: string, name: string, delay: Delay, execution: Execution, size: keyof typeof sizes) => {
    const rows = populationLives(sessions, sizes[size], rule, delay, execution);
    cells.push({ semantics, rule, delay: name, ...execution, size, ...compactTable(rows, delay) });
  };
  for (const [semantics, delays] of [
    ['archived', ARCHIVED],
    ['shipped', LIFE],
  ] as const)
    for (const [name, delay] of Object.entries(delays)) {
      for (const execution of EXECUTIONS) add(semantics, name, delay, execution, 'middle');
      if (rule === 'policy') for (const size of ['low', 'high'] as const) add(semantics, name, delay, BASE, size);
    }
  return cells;
}

const evaluated = (
  sessions: readonly Session[],
  gross: bigint,
  { rule, delay, execution }: Assumptions
): EvaluatedLot[] => populationLives(sessions, gross, rule, delay, execution).map((r) => ({ ...r, gross }));

/** The declared test: one-hour orders, half depth, full haircut, every population hour. */
function forecast() {
  const { data, sessions, sizes } = load();
  const model = new HazardModel(panelBooks(data.grants));
  const scored = walkForward(model, sessions, evaluated(sessions, sizes.middle, STRESS));
  return {
    ...scoreReport(scored),
    calibration: Object.fromEntries(FORMS.map((f) => [f, calibrationTables(scored, f)])),
    decisions: Object.fromEntries(FORMS.map((f) => [f, decisionTable(scored, f)])),
  };
}

/** Score lots enumerated under one set of assumptions with a forecaster that makes the same ones. */
export function matchedForecasts(
  model: HazardModel,
  sessions: readonly Session[],
  gross: bigint,
  assume: Assumptions,
  forms?: readonly Form[]
) {
  return walkForward(model, sessions, evaluated(sessions, gross, assume), assume, forms);
}

/** Matched assumptions in every other delay, depth and book. Secondary. */
function forecastCells(delays: readonly string[]) {
  const { data, sessions, sizes } = load();
  return delays.flatMap((name) =>
    EXECUTIONS.filter((e) => e.haircut === 50).map((execution) => {
      const [semantics, key] = name.split(':');
      const delay = (semantics === 'shipped' ? LIFE : ARCHIVED)[key];
      const assume: Assumptions = { rule: 'policy', delay, execution };
      // A fresh model per cell bounds the label cache.
      const model = new HazardModel(panelBooks(data.grants));
      const scored = matchedForecasts(model, sessions, sizes.middle, assume);
      const { byStart, ...report } = scoreReport(scored);
      return {
        semantics,
        delay: key,
        ...execution,
        ...report,
        startsScored: byStart.length,
        decisions: decisionTable(scored, 'state'),
      };
    })
  );
}

/** Archived offers and lots: receipts, causes, competition, forecasts and fee ceilings. */
function ledger() {
  const { data, sessions } = load();
  const primary = data.grants.filter((g) => !g.phase);
  const grants = new Map(primary.map((g) => [g.startMs, g]));
  const tapes = grantTapes(primary);
  const starts = sessions.map((s) => s.startMs);
  const fee = fees().filter((r) => r.kind !== 'rolling'),
    second = reference().filter((r) => r.kind !== 'rolling'),
    queue = archive<QueueRun>('docs/reports/smart-queue/replay.ndjson.gz').filter(
      ({ replay: { schedule: s } }) => (s as { calendar?: string }).calendar === 'primary' && s.profile === 'mixed'
    );
  let receipts = 0;
  const all = [
    ...fee.map((r) => r.trial.replay),
    ...second.map((r) => r.control.replay),
    ...queue.map((r) => r.replay),
  ];
  for (const replay of all as Replay[])
    for (const g of replay.outcomes)
      for (const o of g.traces) {
        const { depth, haircut } = replay.schedule;
        receiptCause(o, tapes.get(g.startMs)!, { depth, haircut, carry: replay.carry });
        receipts++;
      }
  const describe = (replays: readonly Replay[]) => ({
    schedules: replays.length,
    failures: ledgerFailures(replays, tapes),
    lots: ledgerTable(
      replays.flatMap((r) => ledgerLots(r, tapes)),
      starts
    ),
  });
  const arms = { reference: second.map((r) => ({ kind: r.kind, trial: r.control })), affordable: fee } as Record<
    string,
    { kind: string; trial: Trial }[]
  >;
  const policies = Object.entries(arms).flatMap(([policy, runs]) =>
    ['primary', 'normal', 'slow', 'hour'].flatMap((kind) =>
      [5, 10].flatMap((users) =>
        [false, true].map((persistent) => {
          const own = runs
            .filter(
              (r) => r.kind === kind && r.trial.replay.schedule.users === users && r.trial.replay.carry === persistent
            )
            .map((r) => r.trial.replay);
          assert(own.length);
          return { policy, kind, users, persistent, ...describe(own) };
        })
      )
    )
  );
  const competition = ['off', 'outsider', 'guard'].flatMap((policy) =>
    [5, 10].flatMap((users) =>
      [false, true].map((persistent) => {
        const own = queue
          .filter((r) => r.policy === policy && r.replay.schedule.users === users && r.replay.carry === persistent)
          .map((r) => r.replay);
        assert(own.length);
        return { queue: policy, users, persistent, ...describe(own) };
      })
    )
  );
  const match = Object.entries(arms).flatMap(([policy, runs]) =>
    runs
      .filter((r) => r.kind !== 'primary')
      .map(({ kind, trial }) => ({
        policy,
        kind,
        users: trial.replay.schedule.users,
        persistent: trial.replay.carry,
        ...matchFirstLots(trial, grants, tapes),
      }))
  );
  return { receipts, policies, competition, match };
}

type Item = { d: Offer; hour: number; signed: boolean };

/** Distinct eligible purchases of the disjoint starts, from the archived reference and candidate. */
export function recordedOffers(runs: readonly FeeRun[], sessions: readonly Session[]) {
  const byStart = new Map(sessions.map((s) => [s.startMs, s]));
  const distinct = new Map<string, Item>();
  for (const r of runs)
    for (const d of [...r.shadow, ...r.decisions]) {
      const hour = Math.floor((d.at - d.startMs) / HOUR);
      const key = [d.startMs, hour, d.gross, d.cash, d.available, d.x, d.t].join('/');
      const seen = distinct.get(key);
      if (seen) seen.signed ||= d.signed;
      else distinct.set(key, { d, hour, signed: d.signed });
    }
  const items = [...distinct.values()].sort(
    (a, b) => a.d.startMs - b.d.startMs || a.hour - b.hour || (BigInt(a.d.gross) < BigInt(b.d.gross) ? -1 : 1)
  );
  const isolated = (
    { d, hour }: Pick<Item, 'd' | 'hour'>,
    delay: Delay = GRID.hour,
    available = BigInt(d.available)
  ) => {
    const s = byStart.get(d.startMs)!;
    const lot = {
      at: PRIOR + hour,
      last: PRIOR + HOURS - 1,
      gross: BigInt(d.gross),
      available,
      ordinaryBps: s.ordinaryBps,
      launch: s.tape.pool(PRIOR),
    };
    return lotLives(s.tape, lot, 'policy', delay, BASE);
  };
  // One row per start, hour and size, whatever the wallet's cash. Any signature marks the row.
  // A full session budget keeps rows comparable.
  const groups = [...Map.groupBy(items, (i) => [i.d.startMs, i.hour, i.d.gross].join('/')).values()];
  const rows = (delay: Delay) =>
    groups.map((own) => ({
      startMs: own[0].d.startMs,
      hour: own[0].hour,
      gross: BigInt(own[0].d.gross),
      signed: own.some((i) => i.signed),
      lives: isolated(own[0], delay, units('2')),
    }));
  return { byStart, items, isolated, rows };
}

/** The recorded offers under both order semantics. */
function offerDelays() {
  const { sessions } = load();
  const { rows } = recordedOffers(
    fees().filter((r) => r.kind !== 'rolling'),
    sessions
  );
  const cells = { 'archived:mixed': UPDATE.mixed, 'archived:hour': GRID.hour } as Record<string, Delay>;
  for (const name of ['floor', 'mixed', 'limit', 'ceiling']) cells['shipped:' + name] = LIFE[name];
  return Object.fromEntries(
    Object.entries(cells).map(([name, delay]) => {
      const all = rows(delay);
      const describe = (own: typeof all) => {
        const { byStart: _, ...joint } = outcomeTable(own);
        return { compact: compactTable(own, delay), joint, afterFailures: afterFailures(own, NETWORK) };
      };
      return [name, { all: describe(all), signed: describe(all.filter((r) => r.signed)) }];
    })
  );
}

/** Forecasts on the archives: distinct recorded offers, archived first lots and fee ceilings. */
function offers() {
  const { data, sessions } = load();
  const primary = data.grants.filter((g) => !g.phase);
  const tapes = grantTapes(primary);
  const model = new HazardModel(panelBooks(data.grants));
  const runs = fees().filter((r) => r.kind !== 'rolling');
  const { byStart, items, isolated, rows: enumerate } = recordedOffers(runs, sessions);
  const rows = enumerate(GRID.hour);
  const scored = walkForward(model, sessions, rows);
  const recorded = (own: typeof rows) => ({
    offers: own.length,
    starts: new Set(own.map((r) => r.startMs)).size,
    hours: new Set(own.map((r) => r.startMs + '/' + r.hour)).size,
    outcome: compactTable(own, GRID.hour),
    joint: outcomeTable(own),
  });
  const firstLots = [5, 10].flatMap((users) =>
    ['hour', 'primary'].map((kind) => {
      const lots = runs
        .filter((r) => r.kind === kind && r.trial.replay.schedule.users === users)
        .flatMap((r) => ledgerLots(r.trial.replay as Replay, tapes))
        .filter((l) => !l.order);
      const own = lots.map((l): EvaluatedLot => ({
        startMs: l.startMs,
        hour: Math.floor((l.buy.quotedAt - l.startMs) / HOUR),
        gross: l.gross,
        lives: [{ p: 1, state: l.state, failures: l.failures, net: l.net }],
      }));
      const { byStart: _, ...report } = scoreReport(walkForward(model, sessions, own));
      return { users, kind, ...report };
    })
  );
  const spots = new Map(
    sessions.map(({ startMs, tape }) => {
      const at = (h: number) => ({ x: String(tape.pool(h).x), t: String(tape.pool(h).t) });
      return [startMs, { startMs, initial: at(PRIOR), end: at(PRIOR + HOURS - 1) }];
    })
  );
  // Reconcile the archived attribution before using it.
  const attributed = feeLots(runs, spots);
  const ceilings = (own: readonly { d: Offer; hour: number; realized: Record<'base' | 'retry', bigint | null> }[]) =>
    Object.fromEntries(
      (['base', 'retry'] as const).map((key) => {
        const predictions = own.map(({ d, hour }) => {
          const s = byStart.get(d.startMs)!;
          const bid = { ...bidAt(s, hour, BigInt(d.gross)), pool: { x: BigInt(d.x), t: BigInt(d.t) } };
          const capital = s.tape.pool(PRIOR);
          const caps = ([100, 50] as const).map((depth) => {
            const lots = model.matured(bid, { ...STRESS, execution: { ...BASE, depth } });
            const terms = { cash: BigInt(d.cash), capital, pool: bid.pool, available: BigInt(d.available) };
            return ownPriceCeiling(lots, terms, key === 'retry');
          });
          const f = d.forecast as { base?: string | null; retry?: string | null };
          return {
            archived: f[key] == null ? null : BigInt(f[key]),
            own: caps.some((c) => c === null) ? null : caps.reduce((a, b) => (a! < b! ? a : b)),
          };
        });
        const table = (source: 'archived' | 'own') =>
          ceilingTable(
            own.map(({ d, hour, realized }, i): CeilingRow => ({
              startMs: d.startMs,
              hour,
              predicted: predictions[i][source],
              realized: realized[key],
            }))
          );
        return [key, { archivedLevels: table('archived'), ownPrices: table('own') }];
      })
    );
  const isolatedCeilings = items.map((i) => {
    const s = byStart.get(i.d.startMs)!;
    const [life] = isolated(i);
    const terms = { cash: BigInt(i.d.cash), capital: s.tape.pool(PRIOR), available: BigInt(i.d.available) };
    const cap = (extra: 0 | 1) => lifeCeiling(life, terms, s.tape.pool(PRIOR + HOURS - 1), extra);
    return { ...i, realized: { base: cap(0), retry: cap(1) } };
  });
  const signedLots = runs.flatMap((r) =>
    r.decisions
      .filter((d) => d.signed)
      .map((d) => {
        const g = r.trial.replay.outcomes.find((o) => o.startMs === d.startMs)!;
        const lot = realizedLot(d, g, spots.get(d.startMs)!);
        return { d, hour: Math.floor((d.at - d.startMs) / HOUR), realized: { base: lot.base, retry: lot.retry } };
      })
  );
  assert.equal(signedLots.length, attributed.all.orders);
  return {
    recorded: {
      all: recorded(rows),
      signed: recorded(rows.filter((r) => r.signed)),
      unsigned: recorded(rows.filter((r) => !r.signed)),
    },
    scores: scoreReport(scored),
    decisions: decisionTable(scored, 'state'),
    firstLots,
    ceilings: {
      unsignedIsolated: ceilings(isolatedCeilings.filter((i) => !i.signed)),
      allIsolated: ceilings(isolatedCeilings),
      signedLedger: ceilings(signedLots),
    },
  };
}

function quarter() {
  const { data, sizes } = load();
  return quarterCheck(new Map(data.pools), data.latest.startMs, sizes.middle);
}

const describePopulation = () => {
  const { sessions, sizes } = load();
  return {
    starts: sessions.map(({ startMs, panel }) => ({ start: new Date(startMs).toISOString(), panel })),
    hoursPerStart: HOURS - 6,
    orderXor: Object.fromEntries(Object.entries(sizes).map(([k, v]) => [k, xor(v)])),
    networkChargeXor: xor(NETWORK),
  };
};

const SECTIONS: Record<string, () => unknown> = {
  population: describePopulation,
  quarter,
  archived: () => lives('policy', ARCHIVED),
  archivedFirst: () => lives('first', { hour: GRID.hour, mixed: UPDATE.mixed }),
  shipped: () => lives('policy', LIFE),
  crossPolicy: () => cross('policy'),
  crossFirst: () => cross('first'),
  forecast,
  forecastArchived: () => forecastCells(['archived:minute', 'archived:ten', 'archived:mixed', 'archived:hour']),
  forecastShipped: () => forecastCells(['shipped:limit', 'shipped:ceiling']),
  ledger,
  offers,
  offerDelays,
};

type Cell = { compact: Parameters<typeof semanticsSplit>[0] };
type Parts = {
  archived: Record<string, Cell>;
  shipped: Record<string, Cell>;
  offerDelays: Record<string, Record<'all' | 'signed', Cell>>;
};

/** Both order semantics on the same lots. Orders of ten minutes or an hour always expire when shipped. */
export function semantics({ archived, shipped, offerDelays }: Parts) {
  const offers = (group: 'all' | 'signed') => {
    const cell = (name: string) => offerDelays[name][group].compact;
    return {
      mixed: semanticsSplit(cell('archived:mixed'), cell('shipped:mixed')),
      hour: semanticsSplit(cell('archived:hour'), null),
      hourAgainstLimit: semanticsSplit(cell('archived:hour'), cell('shipped:limit')),
      hourAgainstCeiling: semanticsSplit(cell('archived:hour'), cell('shipped:ceiling')),
    };
  };
  return {
    everyHour: {
      minute: semanticsSplit(archived.minute.compact, shipped.minute.compact),
      ten: semanticsSplit(archived.ten.compact, null),
      mixed: semanticsSplit(archived.mixed.compact, shipped.mixed.compact),
      hour: semanticsSplit(archived.hour.compact, null),
      hourAgainstLimit: semanticsSplit(archived.hour.compact, shipped.limit.compact),
      hourAgainstCeiling: semanticsSplit(archived.hour.compact, shipped.ceiling.compact),
    },
    recordedOffers: offers('all'),
    signedOffers: offers('signed'),
  };
}

/** Eight significant digits are ample for a rate and keep reruns readable. Amounts are strings. */
export const compactNumber = (_: string, value: unknown) =>
  typeof value === 'number' && !Number.isInteger(value) ? Number(value.toPrecision(8)) : value;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(Reflect.get(globalThis, Symbol.for('smart-viability-guard')), 'Preload smart-viability-guard.mjs');
  const [name, dir] = process.argv.slice(2);
  if (name === 'join') {
    const parts = Object.fromEntries(
      Object.keys(SECTIONS).map((s) => [s, JSON.parse(readFileSync(join(dir, s + '.json'), 'utf8'))])
    );
    const all = { semantics: semantics(parts as Parts), ...parts };
    process.stdout.write(JSON.stringify(all, compactNumber, 1) + '\n');
  } else {
    assert(name in SECTIONS, 'Unknown section');
    process.stdout.write(JSON.stringify(SECTIONS[name](), compactNumber) + '\n');
  }
}
