/** Build docs/reports/smart-control/summary.json from the development panels and sealed archives.
 *
 *   node --import ./scripts/bots/smart-viability-guard.mjs --import tsx \
 *     scripts/bots/smart-control-report.ts run DIR PART COUNT [NAME...]
 *   node … scripts/bots/smart-control-report.ts join DIR > docs/reports/smart-control/summary.json
 *
 * Every job writes one file and depends on no other job, so any partition gives the same bytes. With names, only
 * jobs that contain one of them run. The computations are declared in docs/reports/smart-control/protocol.md. No
 * strategy replay runs here. */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { FeeRun } from './smart-affordable-study';
import { cohortPanels } from './smart-cohort-panels';
import {
  boughtOdds,
  byStart,
  COSTS,
  engineMinimum,
  engineRule,
  entryEdge,
  episodes,
  exitEdge,
  EXPOSURES,
  feeCeiling,
  firstExit,
  forcedExit,
  gapAt,
  inequality,
  LAST,
  logPrice,
  lotMean,
  modelExit,
  MODELS,
  modelsFor,
  movesBefore,
  detailOf,
  programsFor,
  sellBeforeEnd,
  shippedExit,
  truncate,
  walkLot,
  walletResults,
  type Exit,
  type Expired,
  type Exposure,
  type ModelName,
} from './smart-control-evidence';
import {
  between,
  bookAt,
  cycleProgram,
  decide,
  exitProgram,
  expected,
  holdProgram,
  priceChain,
  requiredRetention,
  robustChoice,
  type PriceModel,
} from './smart-control-model';
import { NETWORK } from './smart-dual-margin-model';
import { CUTOFF, primaryStarts } from './smart-fillprice-data';
import { archive, grantTapes, ledgerLots, type LedgerLot, type Replay, type Trial } from './smart-hazard-ledger';
import { approvedSessions, compactTable, orderSizes, populationLives, type Session } from './smart-hazard-outcomes';
import { buyPrice, lotLives, netInput } from './smart-hazard-paths';
import { recordedOffers } from './smart-hazard-report';
import { HOUR, HOURS, PRIOR, units, xor } from './smart-validation-replay';
import { ledgerSessions, medianOf, tailMean, valuation, type LedgerRun } from './smart-viability-metrics';

const NAMES = Object.keys(EXPOSURES) as Exposure[];
const ACCOUNTS = ['zero', 'marked'] as const;
type Account = (typeof ACCOUNTS)[number];
const STEP = 6;
/** Grid points that absorb the tail of a walk. Reversion pulls the price away from the edge. */
const edgeOf = ({ halfLife }: PriceModel) => (halfLife === null ? 10 : 0);
const each = <T>(make: (e: Exposure) => T) => Object.fromEntries(NAMES.map((e) => [e, make(e)])) as Record<Exposure, T>;
const HOURS_LEFT = [330, 240, 168, 96, 48, 24, 12, 6] as const;
const BASE = { ...COSTS, persistent: false } as const;
const decimal = (v: bigint) => Number(v) / 1e18;
const read = (file: string) => JSON.parse(readFileSync(file, 'utf8'));
const middleOf = (values: readonly number[]) => [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) / 2)];

type Purchase = { startMs: number; hour: number; gross: bigint };

/** Panels, model inputs and purchases that every job can use. */
function load() {
  const data = cohortPanels();
  const starts = primaryStarts(data);
  assert(Math.max(...data.grants.map((g) => g.market.timestamps.at(-1)!)) === CUTOFF, 'Unexpected last close');
  const sessions = approvedSessions(data.grants);
  const sealed: { date: string; reversionHalfLifeHours: number }[] = read('docs/reports/smart-fillprice/summary.json')
    .evaluation.parameters;
  const inputs = new Map(
    sessions.map((s) => {
      const moves = movesBefore(starts, s.startMs);
      const date = new Date(s.startMs).toISOString().slice(0, 10);
      const fitted = sealed.find((p) => p.date === date);
      assert(fitted, 'No sealed half-life');
      return [s.startMs, { ...moves, fitted: fitted.reversionHalfLifeHours, date }];
    })
  );
  const models = new Map([...inputs].map(([startMs, i]) => [startMs, modelsFor(i, i.fitted)]));
  return { data, sessions, inputs, models, sizes: orderSizes() };
}
let shared: ReturnType<typeof load> | undefined;
const base = () => (shared ??= load());

let offers: ReturnType<typeof recordedOffers> | undefined;
const recorded = () =>
  (offers ??= recordedOffers(
    archive<FeeRun>('docs/reports/smart-affordable/replay.ndjson.gz').filter((r) => r.kind !== 'rolling'),
    base().sessions
  ));
/** The 77 distinct signed purchases, or every sixth hour of the approved starts with the middle size. */
function purchases(kind: 'signed' | 'grid'): Purchase[] {
  const { sessions, sizes } = base();
  if (kind === 'grid')
    return sessions.flatMap(({ startMs }) =>
      Array.from({ length: Math.ceil((HOURS - 6) / STEP) }, (_, i) => ({
        startMs,
        hour: i * STEP,
        gross: sizes.middle,
      }))
    );
  const own = recorded()
    .rows(EXPOSURES.floor)
    .filter((r) => r.signed);
  assert.equal(own.length, 77);
  return own.map(({ startMs, hour, gross }) => ({ startMs, hour, gross }));
}
const lotOf = ({ tape, ordinaryBps }: Session, { hour, gross }: Purchase) => ({
  at: PRIOR + hour,
  last: LAST,
  gross,
  available: units('2'),
  ordinaryBps,
  launch: tape.pool(PRIOR),
});

/** Compare with a sealed table whose fractions were rounded. Amounts are strings and must be equal. */
function same(actual: unknown, sealed: unknown, path = ''): void {
  if (typeof sealed === 'number' && typeof actual === 'number')
    assert(Math.abs(actual - sealed) <= 1e-7 * Math.max(1, Math.abs(sealed)), 'Differs from the sealed table: ' + path);
  else if (sealed && typeof sealed === 'object')
    for (const [k, v] of Object.entries(sealed)) same((actual as Record<string, unknown>)[k], v, path + '/' + k);
  else assert.equal(actual, sealed, 'Differs from the sealed table: ' + path);
}

// ---------------------------------------------------------------- Jobs

/** Declared computation 1. The spendable means must first equal the sealed ones. */
function lots(kind: 'signed' | 'hours', name: Exposure) {
  const { sessions, sizes } = base();
  const delay = EXPOSURES[name];
  const sealed = read('docs/reports/smart-hazard/summary.json');
  const rows =
    kind === 'signed'
      ? recorded()
          .rows(delay)
          .filter((r) => r.signed)
      : populationLives(sessions, sizes.middle, 'policy', delay, BASE);
  const table = compactTable(rows, delay);
  if (name !== 'minute')
    same(
      table,
      kind === 'signed' ? sealed.offerDelays['shipped:' + name].signed.compact : sealed.shipped[name].compact
    );
  else if (kind === 'signed') {
    // The one-minute values of the program's independent verification.
    const checked = readFileSync('docs/reports/smart-viability/verification/minute.txt', 'utf8').match(
      /^minute (.+)$/m
    )!;
    const { meanXor, startMeanXor } = JSON.parse(checked[1]);
    same({ meanXor: table.meanXor, startMeanXor: table.startMeanXor }, { meanXor, startMeanXor });
  }
  const both = <T>(make: (m: 'net' | 'marked') => T) => ({ spendable: make('net'), marked: make('marked') });
  return {
    ...both((m) => inequality(rows, m)),
    fee: both((m) => feeCeiling(rows, m)),
    bought: both((m) => boughtOdds(rows, m)),
  };
}

/** Amendment 2: wait an hour and buy only if the new quote pays the first signed minimum. */
function confirm(name: Exposure) {
  const rows = purchases('signed').map((p) => {
    const session = base().sessions.find((s) => s.startMs === p.startMs)!;
    const lot = lotOf(session, p);
    const pays = (hour: number) => buyPrice(session.tape.pool(hour), netInput(p.gross), 50);
    const stands = pays(lot.at + 1) >= pays(lot.at) && lot.last - lot.at > 2;
    const lives = stands ? walkLot(session.tape, { ...lot, at: lot.at + 1 }, shippedExit, EXPOSURES[name]) : [];
    return { startMs: p.startMs, lives };
  });
  const kept = rows.filter((r) => r.lives.length);
  const score = (m: 'net' | 'marked') => ({
    perOffer: byStart(
      rows.map((r) => ({ startMs: r.startMs, value: r.lives.length ? decimal(lotMean(r.lives, m)) : 0 }))
    ),
    bought: boughtOdds(kept, m),
  });
  return { stands: kept.length / rows.length, spendable: score('net'), marked: score('marked') };
}

/** Amendment 2: what each further wallet in line loses, from the sealed queue table. */
function queue() {
  const { crowd } = read('docs/reports/smart-breakeven/summary.json') as {
    crowd: { start: string; approved: boolean; shipped: { netByPosition: string[] } | null }[];
  };
  const rows = crowd.flatMap(({ start, approved, shipped }) =>
    approved && shipped ? [{ start, nets: shipped.netByPosition.slice(0, 4).map(units) }] : []
  );
  const step = (i: number) => rows.map((r) => r.nets[i] - r.nets[i + 1]);
  const mean = (v: bigint[]) => v.reduce((a, b) => a + b, 0n) / BigInt(v.length);
  return {
    starts: rows.length,
    meanLossXor: [0, 1, 2].map((i) => xor(mean(step(i)))),
    byStart: rows.map((r, i) => ({ start: r.start, firstXor: xor(r.nets[0]), nextLosesXor: xor(step(0)[i]) })),
  };
}

const EXITS = [
  'shipped',
  'first',
  'forced',
  ...MODELS.flatMap((m) => ACCOUNTS.map((a) => `${m}-${a}` as const)),
] as const;
type ExitName = (typeof EXITS)[number];
type Result = { net: string; marked: string; dual: number; closed: number; failures: number; hours: number };
type LotResult = Purchase & { exposure: Exposure; exits: Record<ExitName, Result> };

/** Declared computation 2 on recorded paths: the same purchase under eleven exits. */
function exits(kind: 'signed' | 'grid', startMs: number, name: Exposure) {
  const session = base().sessions.find((s) => s.startMs === startMs)!;
  const model = base().models.get(startMs)!;
  const delay = EXPOSURES[name];
  return purchases(kind)
    .filter((p) => p.startMs === startMs)
    .map((p) => {
      const { tape } = session,
        lot = lotOf(session, p);
      const all: Record<string, Exit> = { shipped: shippedExit, first: firstExit, forced: forcedExit };
      for (const m of MODELS)
        for (const a of ACCOUNTS)
          all[`${m}-${a}`] = modelExit(programsFor(tape, lot, model[m], m, a, { exposure: delay.next }));
      const results = EXITS.map((exit) => {
        const lives = walkLot(tape, lot, all[exit], delay);
        if (exit === 'shipped' || exit === 'first')
          assert.deepEqual(lives, lotLives(tape, lot, exit === 'first' ? 'first' : 'policy', delay, BASE));
        const sum = (v: (l: (typeof lives)[number]) => number) => lives.reduce((s, l) => s + l.p * v(l), 0);
        const result: Result = {
          net: String(lotMean(lives, 'net')),
          marked: String(lotMean(lives, 'marked')),
          dual: sum((l) => Number(l.dual)),
          closed: sum((l) => Number(l.state === 'closed')),
          failures: sum((l) => l.failures),
          hours: sum((l) => (l.state === 'missed' ? 0 : l.ended - l.opened)),
        };
        return [exit, result];
      });
      return { ...p, gross: String(p.gross), exposure: name, exits: Object.fromEntries(results) };
    });
}

/** Value lost by the shipped exit inside each model, for every signed purchase, from the first hour held. */
function insideModel(name: Exposure) {
  const limits: Record<Exposure, number> = { floor: 1, minute: 6, limit: 6, ceiling: 12 };
  const charges = limits[name];
  const exposure = EXPOSURES[name].next;
  return purchases('signed').map((p) => {
    const session = base().sessions.find((s) => s.startMs === p.startMs)!;
    const lot = lotOf(session, p),
      hours = lot.last - lot.at;
    const cells = MODELS.flatMap((m) =>
      ACCOUNTS.map((a) => {
        const own = programsFor(session.tape, lot, base().models.get(p.startMs)![m], m, a, { exposure });
        const rule = engineRule(own, { gross: p.gross, hours, ordinaryBps: session.ordinaryBps, lagMs: 414_000 });
        const shipped = exitProgram({
          ...own.offers,
          rows: own.chain.rows,
          hours: hours - 1,
          final: own.final,
          fee: NETWORK,
          exposure,
          rule,
          charges,
        });
        const row = own.chain.rows[own.at];
        const best = expected(row, own.exit.value[hours - 1][0]);
        return [`${m}-${a}`, { best: String(best), shipped: String(expected(row, shipped.value[hours - 1][0])), worth: String(own.worth) }]; // prettier-ignore
      })
    );
    return { startMs: p.startMs, hour: p.hour, gap: gapAt(session.tape, lot.at).gap, cells: Object.fromEntries(cells) };
  });
}

/** A typical lot: median inputs, the middle size, and the median hour and gap of the signed purchases. */
function typical() {
  const { inputs, sessions, sizes } = base();
  const all = [...inputs.values()];
  const signed = purchases('signed');
  const books = sessions.map((s) => s.tape.pool(PRIOR)).sort((a, b) => (a.x < b.x ? -1 : 1));
  const gaps = signed.map((p) => gapAt(sessions.find((s) => s.startMs === p.startMs)!.tape, PRIOR + p.hour).gap);
  return {
    moves: { sd24: middleOf(all.map((i) => i.sd24)), update: middleOf(all.map((i) => i.update)) },
    fitted: middleOf(all.map((i) => i.fitted)),
    book: books[Math.floor((books.length - 1) / 2)],
    size: sizes.middle,
    gap: middleOf(gaps),
    hour: middleOf(signed.map((p) => p.hour)),
    ordinaryBps: sessions[0].ordinaryBps,
  };
}

/** Lowest receipt that each rule accepts for the typical lot, by age, hours left and failed sales. */
function thresholds(name: Exposure) {
  const t = typical();
  const exposure = EXPOSURES[name].next;
  const models = modelsFor(t.moves, t.fitted);
  const hours = HOURS - 1 - t.hour;
  const held = [1, 6, 12, 18, 48, 96, hours - 24, hours - 6, hours - 2, hours - 1].filter(
    (v, i, all) => v >= 1 && v < hours && all.indexOf(v) === i
  );
  const programs = Object.fromEntries(
    MODELS.flatMap((m) =>
      ACCOUNTS.map((a) => [
        `${m}-${a}`,
        holdProgram({
          model: models[m],
          detail: detailOf(m),
          book: t.book,
          gap: t.gap,
          size: t.size,
          costs: COSTS,
          unsold: a,
          fee: NETWORK,
          exposure,
          hours,
        }),
      ])
    )
  );
  return {
    typical: {
      ...t,
      ordinaryBps: Number(t.ordinaryBps),
      book: { x: xor(t.book.x), t: xor(t.book.t) },
      size: xor(t.size),
      hours,
    },
    breakEvenXor: xor(t.size + 2n * NETWORK),
    /** Value of the held lot with this many sale charges left. */
    budget: Object.fromEntries(
      Object.entries(programs).map(([key, p]) => {
        const lot = { ...p.offers, rows: p.chain.rows, hours: hours - 1, final: p.final, fee: NETWORK, exposure };
        const worth = (value: readonly bigint[]) => xor(expected(p.chain.rows[p.at], value));
        const limited = [1, 2, 3, 5, 19].map((charges) => [
          charges,
          worth(exitProgram({ ...lot, charges }).value[hours - 1][0]),
        ]);
        return [key, { ...Object.fromEntries(limited), unlimited: worth(p.exit.value[hours - 1][0]) }];
      })
    ),
    rows: held.map((age) => ({
      hoursHeld: age,
      hoursLeft: hours - age,
      shippedXor: [0, 1, 2].map((k) => decimal(engineMinimum(t.size, hours - age, age, k, 414_000))),
      best: Object.fromEntries(Object.entries(programs).map(([k, p]) => [k, exitEdge(p, hours - age)])),
    })),
  };
}

/** Declared computations 3 and 4 for one start and model. */
function band(startMs: number, name: ModelName) {
  const { sizes, sessions, models } = base();
  const session = sessions.find((s) => s.startMs === startMs)!;
  const { tape } = session,
    model = models.get(startMs)![name],
    exposure = EXPOSURES.limit;
  const { level: reference } = gapAt(tape, PRIOR);
  const level = bookAt(tape.pool(PRIOR), reference - logPrice(tape.pool(PRIOR)));
  const chain = priceChain(model, HOURS - 1, 0, detailOf(name));
  const orders = { exposure: exposure.next };
  const cells = ACCOUNTS.map((unsold) => {
    const cycle = cycleProgram({
      ...orders,
      chain,
      level,
      size: sizes.middle,
      costs: COSTS,
      fee: NETWORK,
      hours: HOURS - 1,
      unsold,
      repeat: true,
      entryFrom: 0,
    });
    const reached: number[] = [];
    for (let hour = 0; hour < HOURS - 6; hour++) {
      const { gap } = gapAt(tape, PRIOR + hour);
      const gain = between(chain.gaps, cycle.gain[HOURS - 1 - hour], gap);
      if (gain !== null && gain > 0n) reached.push(hour);
    }
    const purchased = reached.map((hour) => {
      const lot = lotOf(session, { startMs, hour, gross: sizes.middle });
      const program = programsFor(tape, lot, model, name, unsold, orders);
      const recordedXor = each((e) =>
        xor(lotMean(walkLot(tape, lot, modelExit(program), EXPOSURES[e]), unsold === 'zero' ? 'net' : 'marked'))
      );
      return { hour, gap: gapAt(tape, lot.at).gap, promisedXor: xor(program.worth), recordedXor };
    });
    return [
      unsold,
      {
        edges: HOURS_LEFT.map((h) => ({ hoursLeft: h, gap: entryEdge(chain.gaps, cycle.gain[h], edgeOf(model)) })),
        sessionXor: xor(between(chain.gaps, cycle.flat[HOURS - 1], gapAt(tape, PRIOR).gap)!),
        episodes: episodes(reached),
        purchased,
      },
    ];
  });
  const gaps = Array.from({ length: HOURS - 6 }, (_, h) => gapAt(tape, PRIOR + h).gap);
  return { startMs, name, model, hours: gaps.length, highestGap: Math.max(...gaps), ...Object.fromEntries(cells) };
}

type LifeRun = { kind: string; life414: Arm; life126: Arm };
type Arm = { trial: { replay: Replay }; expired: Expired[] };
const READINGS = ['archived', 'life414', 'life126', 'blocked', 'stopped'] as const;
/** Today's app under the assumed mix of delays and with 12 to 90 seconds for every order. */
const TODAY = ['stopped', 'fast'] as const;
const ALL_READINGS = [...READINGS, 'fast'] as const;
type Reading = (typeof ALL_READINGS)[number];

/** Declared computations 5 to 7 with amendment 1. Primary schedules only. */
function sessionsJob() {
  const { data, sessions } = base();
  const primary = data.grants.filter((g) => !g.phase);
  const tapes = grantTapes(primary);
  const approved = new Set(sessions.map((s) => s.startMs));
  const spots = new Map(
    primary.map(({ startMs }) => {
      const at = (h: number) => ({
        x: String(tapes.get(startMs)!.pool(h).x),
        t: String(tapes.get(startMs)!.pool(h).t),
      });
      return [startMs, { startMs, initial: at(PRIOR), end: at(LAST) }];
    })
  );
  const prices = new Map([...spots].map(([startMs, s]) => [startMs, valuation(s)]));
  const archived = archive<{ kind: string; control: Trial }>('docs/reports/smart-second-entry/replay.ndjson.gz');
  const reference = (kind: string) =>
    archived.filter((r) => r.kind === kind).map((r) => ({ replay: r.control.replay, expired: [] as Expired[] }));
  const life = archive<LifeRun>('docs/reports/smart-lifetime/replay.ndjson.gz').filter((r) => r.kind === 'primary');
  const arm = (key: 'life414' | 'life126') =>
    life.map((r) => ({ replay: r[key].trial.replay, expired: r[key].expired }));
  const cut = (reading: 'blocked' | 'stopped') =>
    arm('life414').map(({ replay, expired }) => ({ replay: truncate(replay, expired, reading), expired }));
  const readings: Record<Reading, { replay: Replay; expired: Expired[] }[]> = {
    archived: reference('primary'),
    fast: reference('normal'),
    life414: arm('life414'),
    life126: arm('life126'),
    blocked: cut('blocked'),
    stopped: cut('stopped'),
  };
  const books = [false, true].map((carry) => {
    const own = Object.fromEntries(
      ALL_READINGS.map((reading) => {
        const runs = readings[reading].filter((r) => r.replay.carry === carry);
        assert.equal(runs.length, reading === 'fast' ? 2 : 24);
        if (reading === 'fast')
          for (const o of runs.flatMap((r) => r.replay.outcomes.flatMap((g) => g.traces)))
            assert(o.due - o.quotedAt <= 90_000 && o.status === 'filled');
        const scored = runs.map(({ replay }) => {
          const lots = ledgerLots(replay, tapes);
          const wallets = walletResults(replay, lots, approved);
          if (reading !== 'blocked' && reading !== 'stopped') {
            // The receipts must give the ledger's own totals before any of them are removed.
            const rows = ledgerSessions({ ...(replay as unknown as LedgerRun), kind: 'primary' }, spots).filter((s) => s.accepted); // prettier-ignore
            assert.deepEqual(
              wallets.map((w) => [w.startMs, w.wallet, w.net, w.marked]),
              rows.map((s) => [s.startMs, s.wallet, s.cash, s.marked])
            );
          }
          return { replay, lots, wallets };
        });
        return [reading, scored];
      })
    ) as Record<Reading, { replay: Replay; lots: LedgerLot[]; wallets: ReturnType<typeof walletResults> }[]>;
    const user = Object.fromEntries(
      ALL_READINGS.map((reading) => {
        const all = own[reading].flatMap((r) => r.wallets);
        const nets = all.map((w) => w.net);
        const share = (test: (w: (typeof all)[number]) => boolean) => all.filter(test).length / all.length;
        const behind = (w: (typeof all)[number]) => prices.get(w.startMs)!.daiLoss(w.marked);
        const sum = (v: bigint[]) => v.reduce((a, b) => a + b, 0n);
        return [
          reading,
          {
            sessions: all.length,
            totalXor: xor(sum(nets)),
            meanXor: byStart(all.map((w) => ({ startMs: w.startMs, value: decimal(w.net) }))),
            markedMeanXor: byStart(all.map((w) => ({ startMs: w.startMs, value: decimal(w.marked) }))),
            medianXor: xor(medianOf(nets)!),
            worst5PercentMeanXor: xor(tailMean(nets)!),
            worstXor: xor(nets.reduce((a, b) => (b < a ? b : a))),
            purchases: all.reduce((s, w) => s + w.purchases, 0),
            traded: share((w) => w.purchases > 0),
            unsold: share((w) => w.open),
            behindXor: share((w) => w.net < 0n),
            aheadXor: share((w) => w.net > 0n),
            behindMarkedXor: share((w) => w.marked < 0n),
            behindDai: share(behind),
            behindBoth: share((w) => w.net < 0n && behind(w)),
            aheadBoth: share((w) => w.net > 0n && !w.open && prices.get(w.startMs)!.daiGain(w.net)),
          },
        ];
      })
    );
    const held = Array.from(approved, (startMs) => prices.get(startMs)!.daiLoss(0n));
    const later = Object.fromEntries(
      (['archived', 'life414'] as const).map((reading) => [
        reading,
        [0, 24, 48, 72, 120, 168, 240, 288].map((hour) => {
          const all = own[reading].flatMap((r) => (r.wallets.length ? [{ n: r.wallets.length, lots: r.lots }] : []));
          const lots = all.flatMap((r) => r.lots).filter((l) => l.buy.quotedAt >= l.startMs + hour * HOUR);
          const n = BigInt(all.reduce((s, r) => s + r.n, 0));
          const mean = (key: 'net' | 'marked') => xor(lots.reduce((s, l) => s + l[key], 0n) / n);
          return { fromHour: hour, lots: lots.length, spendableXor: mean('net'), markedXor: mean('marked') };
        }),
      ])
    );
    return { book: carry ? 'persistent' : 'hourly', user, stayingOut: { behindDai: held.filter(Boolean).length / held.length }, later, forced: forced(own.archived, tapes) }; // prettier-ignore
  });
  return { books };
}

/** Sell every unsold lot of the reference at the last useful quote, with its schedule's depth and haircut. */
function forced(runs: { replay: Replay; lots: LedgerLot[] }[], tapes: ReturnType<typeof grantTapes>) {
  const sales = runs.flatMap(({ replay, lots }) =>
    lots
      .filter((l) => l.state === 'open')
      .map((l) => {
        const sold = l.sales.filter((s) => s.status === 'filled').reduce((s, o) => s + BigInt(o.input), 0n);
        const held = BigInt(l.buy.output!) - sold;
        const { depth, haircut } = replay.schedule;
        const own = sellBeforeEnd(tapes.get(l.startMs)!, held, { depth, haircut });
        return { ...own, startMs: l.startMs, schedule: replay.schedule.name, inventory: l.marked - l.net, before: l.net, pending: l.pending }; // prettier-ignore
      })
  );
  const total = (own: typeof sales, key: 'prompt' | 'late' | 'inventory') => own.reduce((s, l) => s + l[key], 0n);
  const legal = sales.filter((s) => s.allowed && s.prompt > 0n);
  return {
    sessions: sales.length,
    legal: legal.length,
    pendingAtEnd: sales.filter((s) => s.pending).length,
    schedules: new Set(legal.map((s) => s.schedule)).size,
    starts: new Set(legal.map((s) => s.startMs)).size,
    spendableGainXor: xor(total(legal, 'prompt')),
    /** The mark already values the DAI at the final book less one charge. */
    markedChangeXor: xor(total(legal, 'prompt') - total(legal, 'inventory')),
    ifLastBookFirst: {
      missed: legal.filter((s) => s.lateMisses).length,
      spendableGainXor: xor(total(legal, 'late')),
      // An unsold lot after a miss keeps its mark.
      markedChangeXor: xor(legal.reduce((s, l) => s + l.late - (l.lateMisses ? 0n : l.inventory), 0n)),
    },
    stillBehind: legal.filter((s) => s.before + s.prompt < 0n).length,
    byStart: Array.from(
      Map.groupBy(legal, (s) => s.startMs),
      ([startMs, own]) => ({
        startMs,
        sessions: own.length,
        spendableGainXor: xor(total(own, 'prompt')),
        markedChangeXor: xor(total(own, 'prompt') - total(own, 'inventory')),
      })
    ),
  };
}

type Setting = {
  name: string;
  fee?: number;
  depth?: number;
  size?: string;
  exposure?: number;
  halfLife?: number;
  lapse?: number;
  blocked?: boolean;
};
const SETTINGS: Setting[] = [
  { name: 'base' },
  ...[0, 0.25, 0.5, 2].map((fee) => ({ name: `fee × ${fee}`, fee })),
  ...[0.5, 2, 4, 1e6].map((depth) => ({ name: `depth × ${depth}`, depth })),
  ...['0.5', 'low', 'high', '2', '3'].map((size) => ({ name: `order ${size}`, size })),
  ...[0, 0.5, 1].map((exposure) => ({ name: `exposure ${exposure}`, exposure })),
  ...[2, 4, 30, 60].map((halfLife) => ({ name: `half-life ${halfLife} h`, halfLife })),
  { name: 'expiry 0.2, continues', lapse: 0.2 },
  { name: 'expiry 0.2, blocked', lapse: 0.2, blocked: true },
];

/** Declared computation 8: value of a session that starts at its 168-hour mean, one input changed. */
function sensitivity(s: Setting, name: Exclude<ModelName, 'walk'>) {
  const t = typical();
  const { low, high } = base().sizes;
  const scale = BigInt(Math.round((s.depth ?? 1) * 1000));
  const own = modelsFor(t.moves, t.fitted)[name];
  const model: PriceModel = s.halfLife ? { ...own, halfLife: s.halfLife } : own;
  const at = bookAt(t.book, 0);
  const level = { x: (at.x * scale) / 1000n, t: (at.t * scale) / 1000n };
  const size = s.size === 'low' ? low : s.size === 'high' ? high : s.size ? units(s.size) : t.size;
  const chain = priceChain(model, HOURS - 1, 0);
  const result = ACCOUNTS.map((unsold) => {
    const cycle = cycleProgram({
      chain,
      level,
      size,
      costs: COSTS,
      fee: (NETWORK * BigInt(Math.round((s.fee ?? 1) * 100))) / 100n,
      exposure: s.exposure ?? EXPOSURES.limit.next,
      lapse: s.lapse,
      blocked: s.blocked,
      hours: HOURS - 1,
      unsold,
      repeat: true,
      entryFrom: 0,
    });
    const centre = chain.gaps.findIndex((g) => Math.abs(g) < 1e-9);
    return [
      unsold,
      {
        sessionXor: xor(cycle.flat[HOURS - 1][centre]),
        edges: [330, 168, 48].map((h) => entryEdge(chain.gaps, cycle.gain[h], edgeOf(model))),
      },
    ];
  });
  return { setting: s.name, model: name, halfLife: model.halfLife, orderXor: xor(size), ...Object.fromEntries(result) };
}

type Job = { name: string; weight: number; run: () => unknown };
/** All jobs in a fixed order. Building the list needs the starts only. */
function jobs(): Job[] {
  const starts = base().sessions.map((s) => s.startMs);
  const list: Job[] = [
    { name: 'sessions', weight: 40, run: sessionsJob },
    { name: 'queue', weight: 1, run: queue },
  ];
  for (const e of NAMES) {
    list.push({ name: `lots-signed-${e}`, weight: 20, run: () => lots('signed', e) });
    list.push({ name: `confirm-${e}`, weight: 2, run: () => confirm(e) });
    list.push({ name: `lots-hours-${e}`, weight: 30, run: () => lots('hours', e) });
    list.push({ name: `inside-${e}`, weight: e === 'floor' ? 30 : 90, run: () => insideModel(e) });
    list.push({ name: `thresholds-${e}`, weight: 5, run: () => thresholds(e) });
    for (const s of starts) {
      list.push({ name: `exits-signed-${s}-${e}`, weight: 10, run: () => exits('signed', s, e) });
      list.push({ name: `exits-grid-${s}-${e}`, weight: 45, run: () => exits('grid', s, e) });
    }
  }
  for (const s of starts)
    for (const m of MODELS)
      list.push({ name: `band-${s}-${m}`, weight: m === 'long' ? 40 : 12, run: () => band(s, m) });
  for (const [i, s] of SETTINGS.entries())
    for (const m of ['fitted', 'short', 'long'] as const)
      if (!s.halfLife || m === 'fitted')
        list.push({ name: `sensitivity-${i}-${m}`, weight: m === 'long' ? 20 : 4, run: () => sensitivity(s, m) });
  return list;
}

/** Give each part a similar load, whatever the results. */
export function partition<T extends { weight: number }>(list: readonly T[], count: number): T[][] {
  assert(Number.isInteger(count) && count > 0);
  const parts = Array.from({ length: count }, () => ({ load: 0, own: [] as T[] }));
  for (const job of [...list].sort((a, b) => b.weight - a.weight)) {
    const part = parts.reduce((a, b) => (b.load < a.load ? b : a));
    part.own.push(job);
    part.load += job.weight;
  }
  return parts.map((p) => p.own);
}

/** Round only for the report. No amount in base units passes through here. */
export const show = (value: unknown) =>
  JSON.stringify(
    value,
    (_, v) =>
      typeof v === 'bigint' ? xor(v) : typeof v === 'number' && !Number.isInteger(v) ? Number(v.toFixed(9)) : v,
    2
  ) + '\n';

// ---------------------------------------------------------------- Join

type StoredLot = Omit<LotResult, 'gross'> & { gross: string };

/** Compare every exit with the shipped one on the same purchases. */
export function exitTable(rows: readonly StoredLot[]) {
  const value = (r: StoredLot, exit: ExitName, key: 'net' | 'marked') => decimal(BigInt(r.exits[exit][key]));
  return Object.fromEntries(
    EXITS.map((exit) => {
      const mean = (key: 'dual' | 'closed' | 'failures' | 'hours') =>
        byStart(rows.map((r) => ({ startMs: r.startMs, value: r.exits[exit][key] }))).value;
      const score = (key: 'net' | 'marked') => {
        const { byStart: own, ...level } = byStart(
          rows.map((r) => ({ startMs: r.startMs, value: value(r, exit, key) }))
        );
        const change = byStart(
          rows.map((r) => ({ startMs: r.startMs, value: value(r, exit, key) - value(r, 'shipped', key) }))
        );
        return { ...level, starts: own.length, change };
      };
      return [
        exit,
        {
          spendable: score('net'),
          marked: score('marked'),
          dual: mean('dual'),
          closed: mean('closed'),
          failedSales: mean('failures'),
          hoursHeld: mean('hours'),
        },
      ];
    })
  );
}

const amount = (value: number) => BigInt(Math.round(value * 1e12)) * 10n ** 6n;

/** Assemble the published summary. Nothing here reads a panel. */
export function joinReport(directory: string) {
  const file = (name: string) => read(join(directory, name + '.json'));
  const manifest: string[] = file('manifest');
  const all = (prefix: string) => manifest.filter((n) => n.startsWith(prefix)).map(file);
  const signed = each((e) => file(`lots-signed-${e}`)),
    hours = each((e) => file(`lots-hours-${e}`));
  const exitsOf = (kind: 'signed' | 'grid') =>
    each((e) =>
      exitTable(
        all(`exits-${kind}-`)
          .flat()
          .filter((r: StoredLot) => r.exposure === e)
      )
    );
  const inside = each((e) => {
    const rows = file(`inside-${e}`) as Awaited<ReturnType<typeof insideModel>>;
    return Object.fromEntries(
      Object.keys(rows[0].cells).map((key) => {
        const pick = (v: (c: { best: string; shipped: string; worth: string }) => bigint) =>
          byStart(rows.map((r) => ({ startMs: r.startMs, value: decimal(v(r.cells[key])) })));
        const { byStart: _, ...worth } = pick((c) => BigInt(c.worth));
        const { byStart: __, ...lost } = pick((c) => BigInt(c.best) - BigInt(c.shipped));
        return [key, { worthOfPurchase: worth, lostByShippedExit: lost }];
      })
    );
  });
  type Band = ReturnType<typeof band> & Record<Account, { edges: { hoursLeft: number; gap: number | null }[]; sessionXor: string; episodes: number; purchased: { hour: number; gap: number; promisedXor: string; recordedXor: Record<Exposure, string> }[] }>; // prettier-ignore
  const bands = all('band-') as Band[];
  const bandTable = Object.fromEntries(
    MODELS.flatMap((m) =>
      ACCOUNTS.map((a) => {
        const own = bands.filter((b) => b.name === m);
        const lots = own.flatMap((b) => b[a].purchased.map((p) => ({ ...p, startMs: b.startMs })));
        const score = (value: (l: (typeof lots)[number]) => string) =>
          lots.length ? byStart(lots.map((l) => ({ startMs: l.startMs, value: Number(value(l)) }))) : null;
        const total = own.reduce((s, b) => s + b.hours, 0);
        return [
          `${m}-${a}`,
          {
            hours: lots.length,
            share: lots.length / total,
            episodes: own.reduce((s, b) => s + b[a].episodes, 0),
            starts: new Set(lots.map((l) => l.startMs)).size,
            edges: HOURS_LEFT.map((h, i) => {
              const gaps = own.map((b) => b[a].edges[i].gap);
              const found = gaps.filter((g): g is number => g !== null);
              return { hoursLeft: h, startsWithEntry: found.length, medianRise: found.length ? Math.exp(middleOf(found)) - 1 : null }; // prettier-ignore
            }),
            promised: score((l) => l.promisedXor),
            recorded: each((e) => score((l) => l.recordedXor[e])),
          },
        ];
      })
    )
  );
  const { books } = file('sessions') as ReturnType<typeof sessionsJob>;
  const lotChoice = Object.fromEntries(
    (['spendable', 'marked'] as const).map((account) => {
      const value = (table: typeof signed, e: Exposure, how: 'value' | 'pooled') =>
        amount(table[e][account].value[how]);
      const cells = (['value', 'pooled'] as const).map((how) => {
        const enter = Object.fromEntries(
          NAMES.flatMap((e) => [
            [`${e}, skill lasts`, value(signed, e, how)],
            [`${e}, no skill`, value(hours, e, how)],
          ])
        );
        const abstain = Object.fromEntries(Object.keys(enter).map((k) => [k, 0n]));
        const retention = each((e) => requiredRetention(value(signed, e, how), value(hours, e, how)));
        return [
          how === 'value' ? 'startMean' : 'pooled',
          { enter, retention, choice: robustChoice({ abstain, enter }) },
        ];
      });
      return [account, Object.fromEntries(cells)];
    })
  );
  /** The reference against staying out. Without skill each purchase is worth an arbitrary hour at this exposure. */
  const sessionChoice = (readings: readonly Reading[], exposure: Exposure) =>
    books.map(({ book, user }) => {
      const cells = (['spendable', 'marked'] as const).map((account) => {
        const enter = Object.fromEntries(
          readings.flatMap((r) => {
            const u = user[r];
            const lasting = (account === 'spendable' ? u.meanXor : u.markedMeanXor).value!;
            const perLot = hours[exposure][account].value.value;
            return [
              [`${r}, skill lasts`, amount(lasting)],
              [`${r}, no skill`, amount((perLot * u.purchases) / u.sessions)],
            ];
          })
        );
        const abstain = Object.fromEntries(Object.keys(enter).map((k) => [k, 0n]));
        const retention = Object.fromEntries(
          readings.map((r) => [r, requiredRetention(enter[`${r}, skill lasts`], enter[`${r}, no skill`])])
        );
        return [account, { enter, retention, choice: robustChoice({ abstain, enter }) }];
      });
      return { book, ...Object.fromEntries(cells) };
    });
  const main = exitsOf('signed'),
    grid = exitsOf('grid');
  const persistence = each((e) =>
    Object.fromEntries(
      EXITS.map((exit) => [
        exit,
        Object.fromEntries(
          (['spendable', 'marked'] as const).map((account) => [
            account,
            requiredRetention(amount(main[e][exit][account].value!), amount(grid[e][exit][account].value!)),
          ])
        ),
      ])
    )
  );
  const confirmed = each((e) => file(`confirm-${e}`)) as Record<Exposure, ReturnType<typeof confirm>>;
  const line = file('queue') as ReturnType<typeof queue>;
  const typicalLot = file('thresholds-limit').typical as { size: string; book: { x: string } };
  /** The calculator with measured inputs. A second purchase after this lot is either impossible or unaffected. */
  const example = each((e) =>
    Object.fromEntries(
      (['spendable', 'marked'] as const).map((account) => {
        const own = signed[e];
        const odds = ({ win, gainXor, lossXor }: ReturnType<typeof boughtOdds>) => ({
          win,
          gain: amount(gainXor ?? 0),
          loss: amount(lossXor ?? 0),
        });
        const wait = books[0].later.archived.find((l: { fromHour: number }) => l.fromHour === 120)!;
        const later = units(account === 'spendable' ? wait.spendableXor : wait.markedXor);
        const inputs = {
          fee: NETWORK,
          size: units(typicalLot.size),
          depth: units(typicalLot.book.x),
          costs: COSTS,
          lot: odds(own.bought[account]),
          arbitrary: amount(hours[e][account].value.pooled),
          charges: own.fee[account].charges,
          miss: own.bought[account].missed,
          lapse: 0,
          later,
          stand: confirmed[e].stands,
          confirmed: odds(confirmed[e][account].bought),
          peers: units(line.meanLossXor[0]),
        };
        return [account, { onlyLot: decide({ ...inputs, laterAfter: 0n }), extraLot: decide({ ...inputs, laterAfter: later }) }]; // prettier-ignore
      })
    )
  );
  return {
    networkFeeXor: xor(NETWORK),
    inputs: file('inputs'),
    primary: main.limit['fitted-zero'].spendable.change,
    inequality: { signed, everyHour: hours },
    exits: { signed: main, everySixthHour: grid, persistence },
    confirm: confirmed,
    queue: line,
    calculator: example,
    insideModel: inside,
    thresholds: each((e) => file(`thresholds-${e}`)),
    band: { rules: bandTable, highestRise: Object.fromEntries(bands.filter((b) => b.name === 'fitted').map((b) => [b.startMs, Math.exp(b.highestGap) - 1])) }, // prettier-ignore
    oneUser: books,
    robust: { lot: lotChoice, session: sessionChoice(READINGS, 'limit'), today: sessionChoice(TODAY, 'minute') },
    sensitivity: all('sensitivity-'),
  };
}

function run(directory: string, part: number, count: number, names: readonly string[]) {
  assert(globalThis[Symbol.for('smart-viability-guard') as never], 'Preload smart-viability-guard.mjs');
  const list = jobs();
  const chosen = names.length ? list.filter((j) => names.some((n) => j.name.includes(n))) : list;
  const own = partition(chosen, count)[part];
  if (!part) {
    writeFileSync(join(directory, 'manifest.json'), show(list.map((j) => j.name)));
    writeFileSync(join(directory, 'inputs.json'), show(Object.fromEntries(base().inputs)));
  }
  for (const job of own) {
    const since = performance.now();
    writeFileSync(join(directory, job.name + '.json'), show(job.run()));
    process.stderr.write(`${job.name} ${Math.round((performance.now() - since) / 100) / 10} s\n`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mode, directory, part, count, ...names] = process.argv.slice(2);
  if (mode === 'join') process.stdout.write(show(joinReport(directory)));
  else if (mode === 'run') run(directory, Number(part), Number(count), names);
  else throw new Error('Use run DIR PART COUNT, or join DIR');
}
