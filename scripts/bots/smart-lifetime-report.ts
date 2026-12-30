/** Audit and score the archived replay with expiring orders. No replay runs here.
 *
 *   smart-lifetime-report.ts --pack DIRECTORY > replay.ndjson.gz
 *   smart-lifetime-report.ts replay.ndjson.gz > summary.json
 *
 * Every number comes from the archive, the sealed reference and the pinned
 * panels. The audit must pass before anything is scored. An expired order is not
 * a trade, so the shared scorers never see it. It is counted here instead. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { summarizeAdmissions } from './smart-admission-economics';
import { cohortPanels } from './smart-cohort-panels';
import { cycleMetrics } from './smart-cycle-metrics';
import type { Spot } from './smart-dual-margin-metrics';
import { NETWORK } from './smart-dual-margin-model';
import { auditArm, sharedPrefix, type AuditGrant } from './smart-lifetime-audit';
import {
  ARCHIVE,
  archivedControls,
  digest,
  WINDOWS,
  type Expiry,
  type LifeArm,
  type LifeRecord,
  type LifeTrial,
} from './smart-lifetime-study';
import { entryCases } from './smart-second-entry-study';
import { PRIOR, xor } from './smart-validation-replay';
import { viabilityGates, type GateBook } from './smart-viability-gates';
import { ledgerSessions, omissions, viabilitySummary, type Session } from './smart-viability-metrics';

type Trial = LifeTrial['trial'];
type Run = { kind: LifeRecord['kind']; reference: Trial; arm: LifeTrial };
const ARMS = Object.keys(WINDOWS) as LifeArm[];
const KINDS = ['normal', 'slow', 'hour', 'rolling'] as const;

/** Join the 64 case files in their fixed order. */
export function packLifetime(directory: string) {
  const lines = entryCases().map((_, i) => {
    const line = readFileSync(join(directory, i + '.json'), 'utf8').trimEnd();
    assert(line && !line.includes('\n'), 'Invalid case file');
    return line;
  });
  return gzipSync(lines.join('\n') + '\n', { level: 9 });
}

/** Smallest gross debit whose 99.4% rounds down to this net pool input. */
const grossOf = (net: bigint) => (net * 1000n + 993n) / 994n;
const zero = () => ({ cash: 0n, fills: 0, roundTrips: 0, failures: 0 });
export type Effect = ReturnType<typeof zero>;

/** Edit one reference session as if its late orders had never settled, with every
 * other receipt unchanged. A late purchase takes its whole lot with it. A late
 * sale of a lot bought in time leaves that lot unsold. Purchases store the net
 * input, so a removed lot is exact within one base unit. `unsold` is the part of
 * `lost` that comes from late sales alone: those lots are still held. */
export function staticEffects({ orders }: Pick<Session, 'orders'>, lifeMs: number) {
  const removed = zero(),
    lost = zero(),
    unsold = zero(),
    late = { filledBuys: 0, filledSales: 0, failedBuys: 0, failedSales: 0, pending: 0 };
  let lot = { late: false, broken: false },
    held = 0n;
  const drop = (cash: bigint) => {
    for (const total of lot.late ? [lost] : [lost, unsold]) {
      total.cash -= cash;
      total.fills--;
    }
  };
  for (const o of orders) {
    const buy = o.side === 'buy',
      slow = o.due - o.quotedAt > lifeMs;
    if (o.status === 'pending') {
      if (slow) late.pending++;
    } else if (o.status === 'failed') {
      if (slow) {
        late[buy ? 'failedBuys' : 'failedSales']++;
        removed.cash += NETWORK;
        removed.failures--;
      } else if (!buy && lot.late) {
        lost.cash += NETWORK;
        lost.failures--;
      }
    } else if (buy) {
      lot = { late: slow, broken: slow };
      held = BigInt(o.output!);
      if (slow) {
        late.filledBuys++;
        drop(-grossOf(BigInt(o.input)) - NETWORK);
      }
    } else {
      held -= BigInt(o.input);
      if (slow) late.filledSales++;
      if (slow || lot.late) {
        lot.broken = true;
        drop(BigInt(o.output!) - NETWORK);
      }
      if (!held && lot.broken) for (const total of lot.late ? [lost] : [lost, unsold]) total.roundTrips--;
    }
  }
  return { removed, lost, unsold, late };
}

const sum = (rows: Effect[]) =>
  rows.reduce(
    (a, b) => ({
      cash: a.cash + b.cash,
      fills: a.fills + b.fills,
      roundTrips: a.roundTrips + b.roundTrips,
      failures: a.failures + b.failures,
    }),
    zero()
  );
const minus = (a: Effect, b: Effect) => ({
  cash: a.cash - b.cash,
  fills: a.fills - b.fills,
  roundTrips: a.roundTrips - b.roundTrips,
  failures: a.failures - b.failures,
});
const show = ({ cash, ...counts }: Effect) => ({ cashXor: xor(cash), ...counts });
const effectOf = (s: Session): Effect => ({
  cash: s.cash,
  fills: s.filledBuys + s.filledSales,
  roundTrips: s.cycles,
  failures: s.failedBuys + s.failedSales,
});

/** Removed failures, lost fills and everything after add up to the whole change. */
export function decompose(before: readonly Session[], after: readonly Session[], lifeMs: number) {
  assert.deepEqual(
    after.map((s) => s.id),
    before.map((s) => s.id),
    'Unpaired sessions'
  );
  const rows = before.map((s, i) => {
    const { removed, lost, unsold, late } = staticEffects(s, lifeMs);
    const total = minus(effectOf(after[i]), effectOf(s));
    return { late, removed, lost, unsold, total, later: minus(minus(total, removed), lost) };
  });
  const touched = rows.filter((r) => Object.values(r.late).some(Boolean));
  const rest = rows.filter((r) => !touched.includes(r));
  const count = (key: keyof (typeof rows)[number]['late']) => rows.reduce((n, r) => n + r.late[key], 0);
  return {
    lateReferenceOrders: {
      filledBuys: count('filledBuys'),
      filledSales: count('filledSales'),
      failedBuys: count('failedBuys'),
      failedSales: count('failedSales'),
      pending: count('pending'),
      sessions: touched.length,
    },
    total: show(sum(rows.map((r) => r.total))),
    removedFailures: show(sum(rows.map((r) => r.removed))),
    lostFills: show(sum(rows.map((r) => r.lost))),
    /** Part of lostFills: sales of lots bought in time, which the static edit leaves unsold. */
    lostFillsFromSalesAlone: show(sum(rows.map((r) => r.unsold))),
    everythingAfter: show(sum(rows.map((r) => r.later))),
    /** Where "everything after" happened: wallets with a late reference order, or all others. */
    afterInSessionsWithLateOrders: show(sum(touched.map((r) => r.later))),
    afterInOtherSessions: show(sum(rest.map((r) => r.later))),
  };
}

/** Expired orders by the delay they drew. `reference` names what the identical
 * signature did in the reference, when it was also signed there. */
export function expiryTable(arms: readonly LifeTrial[], references: readonly Trial[]) {
  const rows = arms.flatMap(({ trial, expired }, i) => {
    const key = (o: { quotedAt: number; wallet: number; side: string; input: string; minimum: string }) =>
      [o.quotedAt, o.wallet, o.side, o.input, o.minimum].join('/');
    const same = new Map(
      references[i].replay.outcomes.flatMap((g) => g.traces.map((t) => [g.startMs + ':' + key(t), t.status] as const))
    );
    return expired.map((e) => ({
      ...e,
      group: [trial.replay.schedule.name, e.startMs, e.wallet].join('/'),
      reference: same.get(e.startMs + ':' + key(e)) ?? 'notSigned',
    }));
  });
  const describe = (group: typeof rows) => {
    const n = (test: (e: (typeof rows)[number]) => boolean) => group.filter(test).length;
    return {
      orders: group.length,
      buys: n((e) => e.side === 'buy'),
      sales: n((e) => e.side === 'sell'),
      reference: {
        filled: n((e) => e.reference === 'filled'),
        failed: n((e) => e.reference === 'failed'),
        pending: n((e) => e.reference === 'pending'),
        notSigned: n((e) => e.reference === 'notSigned'),
      },
    };
  };
  const perWallet = Array.from(Map.groupBy(rows, (e) => e.group).values(), (g) => g.length);
  return {
    ...describe(rows),
    walletSessions: perWallet.length,
    walletSessionsWithSeveral: perWallet.filter((n) => n > 1).length,
    byDrawnSeconds: Array.from(
      Map.groupBy(rows, (e) => e.delayMs / 1000),
      ([seconds, group]) => ({ seconds, ...describe(group) })
    ).sort((a, b) => a.seconds - b.seconds),
  };
}

/** The headline numbers of one set of sessions, with expired orders beside them. */
export function brief(sessions: readonly Session[], expired: readonly (Expiry & { schedule: string })[]) {
  const s = viabilitySummary(sessions);
  const ids = new Set(sessions.map((w) => [w.schedule.name, w.startMs, w.wallet].join('/')));
  const own = expired.filter((e) => ids.has([e.schedule, e.startMs, e.wallet].join('/')));
  const lapsed = new Set(own.map((e) => [e.schedule, e.startMs, e.wallet].join('/')));
  return {
    approved: s.sessions.approved,
    idle: s.sessions.idle,
    idleGroups: s.groups.idle,
    groups: s.groups.approved,
    idleAfterOnlyExpiredOrders: sessions.filter(
      (w) => w.accepted && !w.active && lapsed.has([w.schedule.name, w.startMs, w.wallet].join('/'))
    ).length,
    fills: s.orders.filled,
    roundTrips: s.orders.completedRoundTrips,
    failedBuys: s.orders.failedBuys,
    failedSales: s.orders.failedSales,
    expiredBuys: own.filter((e) => e.side === 'buy').length,
    expiredSales: own.filter((e) => e.side === 'sell').length,
    unfinished: s.sessions.unfinished,
    pending: s.sessions.pending,
    worstDrawdownBps: s.drawdown.worstBps,
    cashXor: s.spendable.totalXor,
    medianCashXor: s.spendable.medianXor,
    worst5PctMeanCashXor: s.spendable.worst5PctMeanXor,
    markedXor: s.marked.totalXor,
    medianMarkedDaiPct: s.daiReturnPct.marked.median,
    dual: s.jointGains.actual.both,
    dualAfterOneCharge: s.jointGains.afterOneCharge.both,
    dualAfterTwoCharges: s.jointGains.afterTwoCharges.both,
    dualFlatOrDown: s.jointGains.actual.bothFlatOrDown,
    networkFeesXor: s.fees.networkXor,
    poolFeesXor: s.fees.poolXor,
    feesPerRoundTripXor: s.fees.perRoundTripXor,
    inventoryShare: s.utilization.inventoryShare,
    capitalShare: s.utilization.capitalShare,
  };
}

/** Score one window in one liquidity book. */
function scoreBook(runs: readonly Run[], arm: LifeArm, rates: ReadonlyMap<number, Spot>) {
  const carry = runs[0].reference.replay.carry;
  assert(runs.every((r) => r.reference.replay.carry === carry));
  const ledger = (kind: string, { replay: { schedule, outcomes } }: Trial) =>
    ledgerSessions({ kind, carry, schedule, outcomes }, rates);
  const compare = (kind: LifeRecord['kind']) => {
    const set = runs.filter((r) => r.kind === kind);
    const before = set.flatMap((r) => ledger(kind, r.reference)),
      after = set.flatMap((r) => ledger(kind, r.arm.trial));
    const expired = set.flatMap(({ arm: a }) =>
      a.expired.map((e) => ({ ...e, schedule: a.trial.replay.schedule.name }))
    );
    const rows = (pick: (r: Run) => Trial) => set.flatMap((r) => pick(r).replay.outcomes.flatMap((g) => g.rows));
    const spots = set[0].reference.replay.outcomes.map((g) => rates.get(g.startMs)!);
    const metrics = cycleMetrics(
      rows((r) => r.reference),
      rows((r) => r.arm.trial),
      spots
    );
    for (const [totals, sessions] of [
      [metrics.base, before],
      [metrics.active, after],
    ] as const) {
      const s = viabilitySummary(sessions);
      assert.deepEqual(
        [totals.dual, totals.afterFee, totals.passiveFlatOrDown, totals.idle, totals.unfinished, totals.cycles],
        [
          s.jointGains.actual.both,
          s.jointGains.afterOneCharge.both,
          s.jointGains.actual.bothFlatOrDown,
          s.sessions.idle,
          s.sessions.unfinished,
          s.orders.completedRoundTrips,
        ],
        'The two scorers disagree'
      );
      assert.deepEqual(
        [totals.cashXor, totals.markedXor, totals.feesXor],
        [s.spendable.totalXor, s.marked.totalXor, s.fees.totalXor],
        'The two scorers disagree'
      );
    }
    const pairs = <K extends string | number>(key: (s: Session) => K) =>
      Array.from(Map.groupBy(before, key), ([value, group]) => {
        const ids = new Set(group.map((s) => s.id));
        return {
          value,
          reference: brief(group, []),
          arm: brief(
            after.filter((s) => ids.has(s.id)),
            expired
          ),
        };
      }).sort((a, b) => (a.value < b.value ? -1 : a.value > b.value ? 1 : 0));
    return {
      set,
      before,
      after,
      metrics,
      pairs,
      reference: brief(before, []),
      arm: brief(after, expired),
      decomposition: decompose(before, after, WINDOWS[arm] * 1000),
      expiries: expiryTable(
        set.map((r) => r.arm),
        set.map((r) => r.reference)
      ),
    };
  };
  const main = compare('primary');
  const { scenarios, passed, criteria } = summarizeAdmissions(
    main.set.map((r) => ({ control: r.reference, active: r.arm.trial }))
  );
  const diagnostics = KINDS.map((kind) => {
    const { set, metrics, reference, arm: active, decomposition, expiries } = compare(kind);
    assert.equal(set.length, 2);
    return {
      kind,
      base: metrics.base,
      active: metrics.active,
      reference,
      arm: active,
      decomposition,
      expiries,
      identical: set.every((r) => JSON.stringify(r.arm.trial) === JSON.stringify(r.reference)),
    };
  });
  const gate: GateBook = {
    metrics: main.metrics,
    schedules: { count: scenarios, passed, criteria: criteria as GateBook['schedules']['criteria'] },
    diagnostics: diagnostics.map(({ kind, base, active }) => ({ kind, base, active })),
  };
  const { metrics } = main;
  const least = (sessions: Session[]) => {
    const { leastWithoutOne, leastWithoutPair } = omissions(sessions);
    return { leastWithoutOne, leastWithoutPair };
  };
  return {
    gate,
    report: {
      reference: main.reference,
      arm: main.arm,
      decomposition: main.decomposition,
      expiries: main.expiries,
      summary: viabilitySummary(main.after),
      schedules: gate.schedules,
      change: {
        ...metrics.delta,
        withoutOne: metrics.withoutOne,
        withoutPair: metrics.withoutPair,
      },
      totalsWithoutStarts: { reference: least(main.before), arm: least(main.after) },
      byStart: main
        .pairs((s) => s.startMs)
        .map((row, i) => {
          const { startMs, panel, cashXor, markedXor, dual, afterFee, cycles, fills } = metrics.dates[i];
          assert.equal(row.value, startMs);
          return { panel, change: { cashXor, markedXor, dual, afterFee, cycles, fills }, ...row };
        }),
      byWalletsPerGroup: main.pairs((s) => s.schedule.users),
      byDepth: main.pairs((s) => s.schedule.depth),
      byHaircut: main.pairs((s) => s.schedule.haircut),
      bySeed: main.pairs((s) => s.schedule.seed),
      diagnostics: diagnostics.map(({ base: _, active: __, ...rest }) => rest),
    },
  };
}

/** Check the whole archive before scoring any of it. */
export function lifetimeReport(file: string) {
  const bytes = readFileSync(file),
    cases = entryCases(),
    controls = archivedControls();
  const lines = gunzipSync(bytes, { maxOutputLength: 512 * 1024 * 1024 })
    .toString()
    .trimEnd()
    .split('\n');
  assert.equal(lines.length, cases.length, 'Incomplete archive');
  const { grants } = cohortPanels();
  const markets: Map<number, AuditGrant> = new Map(grants.map((g) => [g.startMs, g]));
  const rates = new Map<number, Spot>();
  for (const { startMs, market: m } of grants) {
    const at = (i: number) => ({ x: String(m.xorReserves.at(i)), t: String(m.tokenReserves.at(i)) });
    rates.set(startMs, { startMs, initial: at(PRIOR), end: at(-1) });
  }
  const records = lines.map((line, i) => {
    const { kind, reference: seal, ...arms }: LifeRecord = JSON.parse(line);
    assert.equal(kind, cases[i].kind, 'Wrong case order');
    assert.equal(seal, digest(controls[i]), 'Shadow did not reproduce the reference');
    const { trial: _, ...rest } = arms.life414;
    assert.deepEqual([Object.keys(arms).sort(), Object.keys(rest)], [ARMS.toSorted(), ['expired']]);
    return { kind, arms, reference: JSON.parse(controls[i]) as Trial };
  });
  const audits = records.map(({ kind, arms, reference }, i) => {
    const { design } = cases[i];
    return {
      kind,
      carry: design.carry,
      shadow: auditArm({ trial: reference, expired: [] }, design, markets, 3_600_000),
      ...(Object.fromEntries(
        ARMS.map((arm) => [
          arm,
          {
            ...auditArm(arms[arm], design, markets, WINDOWS[arm] * 1000),
            prefix: sharedPrefix(arms[arm], reference),
          },
        ])
      ) as Record<LifeArm, ReturnType<typeof auditArm> & { prefix: ReturnType<typeof sharedPrefix> }>),
    };
  });
  const tally = (rows: Record<string, number>[]) =>
    rows.reduce<Record<string, number>>((all, r) => {
      for (const [key, value] of Object.entries(r)) all[key] = (all[key] ?? 0) + value;
      return all;
    }, {});
  const score = (arm: LifeArm) => {
    const [hourly, persistent] = [false, true].map((carry) =>
      scoreBook(
        records
          .filter((r) => r.reference.replay.carry === carry)
          .map(({ kind, reference, arms }) => ({ kind, reference, arm: arms[arm] })),
        arm,
        rates
      )
    );
    const gates = viabilityGates({ hourly: hourly.gate, persistent: persistent.gate });
    return {
      windowSeconds: WINDOWS[arm],
      qualifies: gates.passed,
      gates,
      hourly: hourly.report,
      persistent: persistent.report,
      audit: (['hourly', 'persistent'] as const).map((book) => {
        const rows = audits.filter((a) => a.carry === (book === 'persistent')).map((a) => a[arm]);
        return {
          book,
          cases: rows.length,
          ...tally(rows.map(({ prefix: _, ...counts }) => counts)),
          prefix: tally(rows.map((r) => r.prefix)),
        };
      }),
    };
  };
  return {
    archive: { cases: lines.length, sha256: digest(bytes) },
    reference: { ...ARCHIVE, arm: 'control', reproduced: records.length, audited: audits.length },
    networkFeeXor: xor(NETWORK),
    /** Known before scoring: no in-time order can meet a changed historical book. */
    inTimeFailures: Object.fromEntries(ARMS.map((arm) => [arm, audits.reduce((n, a) => n + a[arm].failed, 0)])),
    life414: score('life414'),
    life126: score('life126'),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length === 2 && args[0] === '--pack') process.stdout.write(packLifetime(args[1]));
  else {
    assert.equal(args.length, 1, 'Expected --pack DIRECTORY or one archive');
    process.stdout.write(JSON.stringify(lifetimeReport(args[0]), null, 2) + '\n');
  }
}
