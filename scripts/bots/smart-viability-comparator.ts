/** Complete baseline of the one-early-entry reference, for every later
 * challenger to be compared with. From the repository root:
 *   smart-viability-comparator.ts [DIRECTORY] > comparator.json
 * Without a directory the sealed archive is read. With one, the 64 replayed
 * files of smart-viability-comparator-replay.ts must first match the archive
 * byte for byte. The output is deterministic and identical in both cases. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cohortPanels } from './smart-cohort-panels';
import { cycleMetrics } from './smart-cycle-metrics';
import type { Spot } from './smart-dual-margin-metrics';
import { NETWORK } from './smart-dual-margin-model';
import { entryCases } from './smart-second-entry-study';
import { HOUR, PRIOR, units, xor } from './smart-validation-replay';
import { archivedControls, compareControls, REFERENCE } from './smart-viability-comparator-replay';
import {
  delayTable,
  distinctHours,
  drawnDelays,
  failureEvents,
  failuresBySchedule,
  ledgerSessions,
  omissions,
  percent,
  SPAN,
  singleUser,
  valuation,
  viabilitySummary,
  type LedgerRun,
  type Session,
} from './smart-viability-metrics';
import { earnings } from './smart-wallet-earnings-metrics';
import { daiOutcomes } from './smart-wallet-earnings-report';

type Summary = ReturnType<typeof viabilitySummary>;

/** Headline values printed in docs/reports/smart-affordable/README.md and
 * docs/reports/smart-second-entry/README.md. XOR is rounded to 0.001. */
export const PUBLISHED = {
  hourly: {
    approved: 1800,
    refused: 720,
    fills: 1239,
    roundTrips: 606,
    idle: 1328,
    idleGroups: 80,
    failures: 9,
    unfinished: 27,
    pending: 8,
    worstDrawdownBps: 791,
    cashXor: '64.970',
    markedXor: '92.466',
    feesXor: '134.805',
    dual: 192,
    dualAfterOneCharge: 61,
    dualFlatOrDown: 74,
    daiLosses: 1179,
    holdingDaiLosses: 1260,
    medianCashXor: '0',
    medianDaiPct: '-0.63',
  },
  persistent: {
    approved: 1800,
    refused: 720,
    fills: 1029,
    roundTrips: 505,
    idle: 1434,
    idleGroups: 80,
    failures: 5,
    unfinished: 19,
    pending: 0,
    worstDrawdownBps: 791,
    cashXor: '67.103',
    markedXor: '85.826',
    feesXor: '111.740',
    dual: 166,
    dualAfterOneCharge: 49,
    dualFlatOrDown: 74,
    daiLosses: 1179,
    holdingDaiLosses: 1260,
    medianCashXor: '0',
    medianDaiPct: '-0.63',
  },
} as const;

/** Round a base-unit amount to three decimals, halves away from zero. */
export function milli(value: bigint) {
  const unit = 10n ** 15n,
    size = value < 0n ? -value : value,
    n = (size + unit / 2n) / unit;
  return (value < 0n && n ? '-' : '') + n / 1000n + '.' + String(n % 1000n).padStart(3, '0');
}

/** Project the recomputed summary onto the published fields. */
export function headlineOf(s: Summary) {
  return {
    approved: s.sessions.approved,
    refused: s.sessions.refused,
    fills: s.orders.filled,
    roundTrips: s.orders.completedRoundTrips,
    idle: s.sessions.idle,
    idleGroups: s.groups.idle,
    failures: s.orders.failed,
    unfinished: s.sessions.unfinished,
    pending: s.sessions.pending,
    worstDrawdownBps: s.drawdown.worstBps,
    cashXor: milli(units(s.spendable.totalXor)),
    markedXor: milli(units(s.marked.totalXor)),
    feesXor: milli(units(s.fees.totalXor)),
    dual: s.jointGains.actual.both,
    dualAfterOneCharge: s.jointGains.afterOneCharge.both,
    dualFlatOrDown: s.jointGains.actual.bothFlatOrDown,
    daiLosses: s.daiReturnPct.markedLosses,
    holdingDaiLosses: s.daiReturnPct.holdingLosses,
    medianCashXor: s.spendable.medianXor!,
    // Published medians were truncated to one basis point.
    medianDaiPct: s.daiReturnPct.marked.median!.slice(0, -4),
  };
}

/** Recompute the same totals with the three older, separately written scorers. */
export function crossCheck(runs: readonly LedgerRun[], spots: readonly Spot[], s: Summary) {
  const rows = runs.flatMap((r) => r.outcomes.flatMap((g) => g.rows));
  const { base } = cycleMetrics(rows, rows, spots);
  assert.deepEqual(
    [
      base.scheduled,
      base.approved,
      base.active,
      base.idle,
      base.resolved,
      base.unfinished,
      base.dual,
      base.afterFee,
      base.passiveFlatOrDown,
      base.xorOnly,
      base.daiOnly,
      base.neither,
      base.fills,
      base.cycles,
      base.failedBuys,
      base.failedSales,
      base.open,
      base.pending,
      base.worstDrawdownBps,
      base.cashXor,
      base.markedXor,
      base.feesXor,
    ],
    [
      s.sessions.scheduled,
      s.sessions.approved,
      s.sessions.active,
      s.sessions.idle,
      s.sessions.settled,
      s.sessions.unfinished,
      s.jointGains.actual.both,
      s.jointGains.afterOneCharge.both,
      s.jointGains.actual.bothFlatOrDown,
      s.jointGains.actual.xorOnly,
      s.jointGains.actual.daiOnly,
      s.jointGains.actual.neither,
      s.orders.filled,
      s.orders.completedRoundTrips,
      s.orders.failedBuys,
      s.orders.failedSales,
      s.sessions.open,
      s.sessions.pending,
      s.drawdown.worstBps,
      s.spendable.totalXor,
      s.marked.totalXor,
      s.fees.totalXor,
    ],
    'Disagrees with the cycle scorer'
  );
  const e = earnings(rows);
  assert.deepEqual(
    [e.positive, e.negative, e.medianApprovedXor, e.medianActiveXor, e.networkFeesXor, e.poolFeesXor, e.worstCashXor],
    [
      s.spendable.gains,
      s.spendable.losses,
      s.spendable.medianXor,
      s.spendable.medianActiveXor,
      s.fees.networkXor,
      s.fees.poolXor,
      s.spendable.worstXor,
    ],
    'Disagrees with the earnings scorer'
  );
  const { approved: dai } = daiOutcomes(rows, spots as Spot[]);
  assert.deepEqual(
    [dai.sessions, dai.loss, dai.passiveLoss, dai.beatHold, dai.medianBps],
    [
      s.sessions.approved,
      s.daiReturnPct.markedLosses,
      s.daiReturnPct.holdingLosses,
      s.versusHoldingXor.markedAhead,
      String(Number(s.daiReturnPct.marked.median!.slice(0, -4).replace('.', ''))),
    ],
    'Disagrees with the DAI scorer'
  );
}

/** Subsets for one book. Every row names the condition that selects it. */
function breakdown<K extends string | number>(all: Session[], key: (s: Session) => K) {
  return Array.from(Map.groupBy(all, key), ([value, rows]) => ({ value, ...viabilitySummary(rows) })).sort((a, b) =>
    a.value < b.value ? -1 : a.value > b.value ? 1 : 0
  );
}

/** Small per-schedule view for paired comparisons. */
function compact(rows: Session[]) {
  const s = viabilitySummary(rows);
  const { seed, users, depth, haircut } = rows[0].schedule;
  return { schedule: rows[0].schedule.name, users, seed, depth, haircut, ...headlineOf(s) };
}

/** Report the 24 primary schedules, then each diagnostic separately. */
function book(runs: LedgerRun[], rates: ReadonlyMap<number, Spot>, reserves: (startMs: number, at: number) => string) {
  const sessions = (kind: string) => runs.filter((r) => r.kind === kind).flatMap((r) => ledgerSessions(r, rates));
  const main = sessions('primary');
  const primary = runs.filter((r) => r.kind === 'primary');
  assert.equal(primary.length, 24);
  const summary = viabilitySummary(main);
  crossCheck(
    primary,
    primary[0].outcomes.map((g) => rates.get(g.startMs)!),
    summary
  );
  const profiles = { normal: sessions('normal'), slow: sessions('slow'), hour: sessions('hour') };
  return {
    primary: summary,
    startsWithXorFlatOrDown: viabilitySummary(main.filter((s) => s.price.flatOrDown)),
    startsWithXorUp: viabilitySummary(main.filter((s) => !s.price.flatOrDown)),
    singleUser: singleUser(main),
    omissions: omissions(main),
    distinctHours: distinctHours(main),
    failureEvents: { primary: failureEvents(main), oneHour: failureEvents(profiles.hour) },
    ordersByRealizedDelay: delayTable(main),
    ordersByDrawnDelay: { primary: drawnDelays(main, reserves), oneHour: drawnDelays(profiles.hour, reserves) },
    failuresBySchedule: failuresBySchedule(main),
    byStart: breakdown(main, (s) => s.startMs),
    byWalletsPerGroup: breakdown(main, (s) => s.schedule.users),
    bySaleDepthAndHaircut: breakdown(main, (s) => s.schedule.depth + '% depth, ' + s.schedule.haircut + ' bp'),
    bySeed: breakdown(main, (s) => s.schedule.seed),
    byDelayProfile: {
      // Same depth, haircut and seed as the three fixed profiles, for a like-for-like reading.
      mixedMatched: viabilitySummary(
        main.filter(({ schedule: s }) => s.seed === 17 && s.depth === 50 && s.haircut === 50)
      ),
      seconds12to90: viabilitySummary(profiles.normal),
      seconds180to900: viabilitySummary(profiles.slow),
      oneHour: viabilitySummary(profiles.hour),
    },
    overlappingStarts: viabilitySummary(sessions('rolling')),
    bySchedule: primary.map((r) => compact(main.filter((s) => s.schedule.name === r.schedule.name))),
  };
}

/** Read controls, price them from the pinned panels and score both books. */
export function comparatorReport(directory?: string) {
  const expected = archivedControls();
  if (directory !== undefined) {
    const { matched, schedules } = compareControls(expected, (i) => readFileSync(join(directory, i + '.json'), 'utf8'));
    assert.equal(matched, schedules, 'Replayed reference differs from the archive');
  }
  const cases = entryCases();
  const runs = expected.map((line, i): LedgerRun => {
    const { replay } = JSON.parse(line);
    return { kind: cases[i].kind, carry: replay.carry, schedule: replay.schedule, outcomes: replay.outcomes };
  });
  const { grants } = cohortPanels();
  const rates = new Map<number, Spot>(),
    markets = new Map(grants.map((g) => [g.startMs, g.market]));
  for (const { startMs, market: m } of grants) {
    const at = (i: number) => ({ x: String(m.xorReserves.at(i)), t: String(m.tokenReserves.at(i)) });
    rates.set(startMs, { startMs, initial: at(PRIOR), end: at(-1) });
  }
  // Primary and fixed-delay schedules read one historical book per hour.
  const reserves = (startMs: number, at: number) => {
    const m = markets.get(startMs)!,
      i = m.timestamps.indexOf(Math.floor(at / HOUR) * HOUR);
    assert(i >= PRIOR, 'Order outside its observed session');
    return m.xorReserves[i] + '/' + m.tokenReserves[i];
  };
  const books = {
    hourly: book(
      runs.filter((r) => !r.carry),
      rates,
      reserves
    ),
    persistent: book(
      runs.filter((r) => r.carry),
      rates,
      reserves
    ),
  };
  for (const name of ['hourly', 'persistent'] as const)
    assert.deepEqual(headlineOf(books[name].primary), PUBLISHED[name], 'Published headline changed');
  return {
    comparator: { ...REFERENCE, arm: 'control' },
    networkFeeXor: xor(NETWORK),
    observedHoursPerSession: SPAN / HOUR,
    publishedHeadlineMatched: true,
    starts: grants
      .filter((g) => !g.phase)
      .map(({ startMs, panel, check }) => {
        const v = valuation(rates.get(startMs)!);
        return {
          startMs,
          start: new Date(startMs).toISOString(),
          panel,
          approved: check.rejection === undefined,
          holdingXorDaiPct: percent(v.daiReturn(0n)),
          xorFlatOrDown: v.flatOrDown,
        };
      }),
    books,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  assert(args.length <= 1);
  process.stdout.write(JSON.stringify(comparatorReport(args[0]), null, 2) + '\n');
}
