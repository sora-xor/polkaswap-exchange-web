/** Build the paired report from the verified archive or a directory of whole
 * schedules. Run with --pack DIRECTORY to write the compressed archive. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { summarizeAdmissions } from './smart-admission-economics';
import { cohortComparison, type WalletRow } from './smart-cohort-metrics';
import { cohortPanels } from './smart-cohort-panels';
import { marginAudit } from './smart-dual-margin-audit';
import { dualOutcomes, type Spot } from './smart-dual-margin-metrics';
import { ahead, NETWORK } from './smart-dual-margin-model';
import { dualManifest, type dualTrial } from './smart-dual-margin-study';
import { firstCycle } from './smart-first-group-scores';
import type { FirstProbe } from './smart-first-group-study';
import { firstControls } from './smart-first-group-study';
import { entryActivity } from './smart-second-entry-activity';
import { packSecond } from './smart-second-entry-report';
import { entryCases } from './smart-second-entry-study';
import { CAPITAL, PRIOR, units, xor } from './smart-validation-replay';
import { earnings, walletChanges } from './smart-wallet-earnings-metrics';
import { daiOutcomes } from './smart-wallet-earnings-report';

type Arm = ReturnType<typeof dualTrial>;
type Trial = Arm['trial'];
type Name = 'expand' | 'screen';
type Item = Record<Name, Arm> & { kind: ReturnType<typeof entryCases>[number]['kind'] };
type Matched = Item & { control: Trial; spots: Spot[] };

/** Count dual wins only on fully settled wallets. Reject idle price
 * appreciation even if the DAI value of a passive holding has risen. */
function won(w: WalletRow, s: Spot) {
  assert.equal(w.startMs, s.startMs);
  return (
    w.accepted &&
    !w.pending &&
    !w.open &&
    ahead(CAPITAL + units(w.cashXor), BigInt(s.end.x), BigInt(s.end.t), {
      capitalX: BigInt(s.initial.x),
      capitalT: BigInt(s.initial.t),
    })
  );
}

/** Attribute first buys to the wallet's final outcome. A purchase can
 * displace other trades and a filled entry may never result in a sale. */
export function attribution(runs: readonly Pick<Matched, 'control' | 'expand' | 'screen' | 'spots'>[], name: Name) {
  // The archived cycle scorer consumes only the identity and gross order.
  const cycleFor = firstCycle as (
    p: Pick<FirstProbe, 'at' | 'startMs' | 'wallet' | 'input' | 'added'>,
    g: Parameters<typeof firstCycle>[1]
  ) => ReturnType<typeof firstCycle>;
  const additions: {
    startMs: number;
    cash: bigint;
    closed: boolean;
    positive: boolean;
    dual: boolean;
    robust: boolean;
    idle: boolean;
    group: bigint;
  }[] = [];
  const effects = new Map<
    number,
    { open: number; failedBuys: number; failedSales: number; cycles: number; marked: bigint; other: bigint }
  >();
  const changes = {
    kept: 0,
    lost: 0,
    new: 0,
    newFromIdle: 0,
    extraSignatures: 0,
    extraFills: 0,
    extraDual: 0,
    extraGroupsUp: 0,
    extraGroupsDown: 0,
  };
  const first = {
    passed: { signed: 0, filled: 0, dual: 0 },
    failed: { signed: 0, filled: 0, dual: 0 },
  };
  const decisions = { considered: 0, passed: 0, signed: 0, tooLate: 0, skipped: 0 };
  let direct = 0n,
    peers = 0n,
    other = 0n;
  for (const r of runs) {
    const arm = r[name],
      byStart = Map.groupBy(arm.decisions, (d) => d.startMs);
    for (const d of arm.decisions) {
      decisions.considered++;
      if (d.forecast.enter) decisions.passed++;
      if (d.signed) decisions.signed++;
      else decisions.skipped++;
      if (d.forecast.reason === 'expiry') decisions.tooLate++;
    }
    for (const [i, g] of arm.trial.replay.outcomes.entries()) {
      const previous = r.control.replay.outcomes[i],
        spot = r.spots[i];
      assert(previous.startMs === g.startMs && spot.startMs === g.startMs);
      const bids = (byStart.get(g.startMs) ?? []).filter((d) => d.signed);
      const extra = bids.find((d) => d.source === 'extra');
      const date = effects.get(g.startMs) ?? {
        open: 0,
        failedBuys: 0,
        failedSales: 0,
        cycles: 0,
        marked: 0n,
        other: 0n,
      };
      effects.set(g.startMs, date);
      let group = 0n;
      for (const w of g.rows) {
        const old = previous.rows[w.wallet],
          before = won(old, spot),
          after = won(w, spot);
        if (before && after) changes.kept++;
        if (before && !after) changes.lost++;
        if (!before && after) {
          changes.new++;
          if (!old.fills && !old.failures && !old.pending) changes.newFromIdle++;
        }
        const delta = units(w.cashXor) - units(old.cashXor);
        group += delta;
        date.open += Number(w.open) - Number(old.open);
        date.failedBuys += w.failedBuys - old.failedBuys;
        date.failedSales += w.failedSales - old.failedSales;
        date.cycles += w.cycles - old.cycles;
        date.marked += units(w.markedXor) - units(old.markedXor);
        if (!extra) date.other += delta;
        if (!extra) other += delta;
        else if (extra.wallet === w.wallet) direct += delta;
        else peers += delta;
        const firstBid = bids.find((d) => d.wallet === w.wallet);
        if (!firstBid) continue;
        const buy = g.traces.find((o) => o.wallet === w.wallet && o.side === 'buy');
        assert(buy && buy.quotedAt === firstBid.at);
        const bucket = firstBid.forecast.enter ? first.passed : first.failed;
        bucket.signed++;
        if (buy.status === 'filled') bucket.filled++;
        if (after) bucket.dual++;
        if (firstBid === extra) {
          changes.extraSignatures++;
          if (buy.status === 'filled') changes.extraFills++;
          if (after) changes.extraDual++;
        }
      }
      if (extra) {
        const { startMs, wallet, at, gross } = extra;
        const lot = cycleFor({ startMs, wallet, at, input: gross, added: true }, g);
        const value = (fee: bigint) =>
          lot.positive &&
          ahead(CAPITAL + lot.cash - fee, BigInt(spot.end.x), BigInt(spot.end.t), {
            capitalX: BigInt(spot.initial.x),
            capitalT: BigInt(spot.initial.t),
          });
        additions.push({
          startMs,
          cash: lot.cash,
          closed: lot.positive || lot.nonpositive,
          positive: lot.positive,
          dual: value(0n),
          robust: value(NETWORK),
          idle: !previous.traces.length,
          group,
        });
      }
      if (extra && group > 0n) changes.extraGroupsUp++;
      if (extra && group < 0n) changes.extraGroupsDown++;
    }
  }
  const summarizeLots = (lots: typeof additions) => ({
    signatures: lots.length,
    closed: lots.filter((l) => l.closed).length,
    positive: lots.filter((l) => l.positive).length,
    dual: lots.filter((l) => l.dual).length,
    afterFee: lots.filter((l) => l.robust).length,
    lotXor: xor(lots.reduce((n, l) => n + l.cash, 0n)),
    groupDeltaXor: xor(lots.reduce((n, l) => n + l.group, 0n)),
  });
  const lots = summarizeLots(additions);
  assert.equal(lots.signatures, changes.extraSignatures);
  const dates = Array.from(
    Map.groupBy(additions, (l) => l.startMs),
    ([startMs, group]) => ({ startMs, ...summarizeLots(group) })
  ).sort((a, b) => a.startMs - b.startMs);
  return {
    changes,
    first,
    decisions,
    lots,
    dates,
    effectsByStart: Array.from(effects, ([startMs, { marked, other, ...counts }]) => ({
      startMs,
      ...counts,
      markedXor: xor(marked),
      otherGroupsXor: xor(other),
    })).sort((a, b) => a.startMs - b.startMs),
    inactive: summarizeLots(additions.filter((l) => l.idle)),
    extraWalletsXor: xor(direct),
    sameWalletOtherXor: xor(direct - units(lots.lotXor)),
    peersXor: xor(peers),
    otherGroupsXor: xor(other),
  };
}

/** Calculate the paired effect excluding the most favorable entire start
 * across all clocks and wallets, separately for cash and settled dual gains. */
export function differences(
  e: ReturnType<typeof summarizeAdmissions>,
  baseline: ReturnType<typeof dualOutcomes>,
  active: ReturnType<typeof dualOutcomes>
) {
  const starts = e.before.starts.map((from, i) => {
    const to = e.after.starts[i],
      startMs = from.startMs;
    const a = active.byDate.find((d) => d.startMs === startMs),
      b = baseline.byDate.find((d) => d.startMs === startMs);
    assert(a && b && to.startMs === startMs && to.paths === from.paths && a.approved === b.approved);
    return {
      startMs,
      dual: a.dual - b.dual,
      afterFee: a.afterFee - b.afterFee,
      cashXor: xor(units(to.totalCashXor) - units(from.totalCashXor)),
    };
  });
  const cash = units(e.after.totalCashXor) - units(e.before.totalCashXor);
  const best = starts.reduce((a, b) => (units(a.cashXor) >= units(b.cashXor) ? a : b));
  const dual = active.dual - baseline.dual;
  assert.equal(
    dual,
    starts.reduce((n, s) => n + s.dual, 0)
  );
  return {
    starts,
    dual,
    cashXor: xor(cash),
    dualWithoutBest: dual - Math.max(...starts.map((s) => s.dual)),
    cashWithoutBestXor: xor(cash - units(best.cashXor)),
  };
}

/** Preserve approval denominators and inventory. These descriptive spot
 * comparisons are evaluated only after the last receipt of a session. */
function profile(rows: WalletRow[], spots: Spot[]) {
  return { dual: dualOutcomes(rows, spots), earnings: earnings(rows), dai: daiOutcomes(rows, spots) };
}

/** A reserve assumption is a separate experiment. Fixed profiles and
 * overlapping calendar starts never enter the pooled decision criteria. */
function summarize(runs: Matched[], name: Name) {
  const main = runs.filter((r) => r.kind === 'primary');
  const pairs = main.map((r) => ({ control: r.control, active: r[name].trial }));
  const economics = summarizeAdmissions(pairs);
  const rows = (trial: Trial) => trial.replay.outcomes.flatMap((g) => g.rows);
  const before = pairs.flatMap((p) => rows(p.control)),
    after = pairs.flatMap((p) => rows(p.active));
  const base = profile(before, main[0].spots),
    active = profile(after, main[0].spots);
  const delta = differences(economics, base.dual, active.dual);
  const source = attribution(main, name);
  const { changes } = source;
  assert.equal(changes.kept + changes.lost, base.dual.dual);
  assert.equal(changes.kept + changes.new, active.dual.dual);
  assert.equal(
    units(source.extraWalletsXor) + units(source.peersXor) + units(source.otherGroupsXor),
    units(delta.cashXor)
  );
  const b = economics.before,
    a = economics.after;
  const gates = {
    dual: delta.dual > 0,
    cash: units(delta.cashXor) > 0n,
    mark: units(active.earnings.totalMarkedXor) > units(base.earnings.totalMarkedXor),
    cycles: a.cycles > b.cycles,
    fills: a.fills > b.fills,
    idle: a.idle < b.idle,
    failures: a.failures < b.failures,
    drawdown: a.worstDrawdownBps < b.worstDrawdownBps,
    unfinished: active.dual.unresolved <= base.dual.unresolved,
    afterFee: active.dual.afterFee >= base.dual.afterFee,
    dualWithoutBest: delta.dualWithoutBest > 0,
    cashWithoutBest: units(delta.cashWithoutBestXor) > 0n,
  };
  const diagnostics = runs
    .filter((r) => r.kind !== 'primary')
    .map((r) => {
      const old = rows(r.control),
        next = rows(r[name].trial);
      const { cash, delta } = cohortComparison(old, next);
      const prev = dualOutcomes(old, r.spots),
        current = dualOutcomes(next, r.spots);
      return {
        name: r.control.replay.schedule.name,
        kind: r.kind,
        cash,
        delta,
        dualBefore: prev.dual,
        dualAfter: current.dual,
        afterFee: current.afterFee - prev.afterFee,
      };
    });
  return {
    base,
    active,
    source,
    delta,
    gates,
    qualifies: Object.values(gates).every(Boolean),
    activity: entryActivity(pairs),
    wallets: walletChanges(before, after),
    economics,
    diagnostics,
  };
}

/** The archived endpoints are used for scoring only. Rebuild them from
 * the two development panels independently of all recorded decisions. */
export function dualReport(source: string) {
  assert.equal(dualManifest(), readFileSync('docs/reports/smart-dual-margin/protocol.sha256', 'utf8'));
  const previous = firstControls(),
    cases = entryCases();
  const read = (file: string) => {
    const raw = file.endsWith('.ndjson.gz') ? readFileSync(file) : packSecond(file);
    const lines = gunzipSync(raw, { maxOutputLength: 384 * 1024 * 1024 })
      .toString()
      .trimEnd()
      .split('\n');
    assert.equal(lines.length, cases.length);
    return lines;
  };
  const inputs = read(source),
    spots = read('docs/reports/smart-wallet-earnings/replay.ndjson.gz');
  const { grants } = cohortPanels();
  const audit = marginAudit(grants);
  const levels = new Map(
    grants.map((g) => {
      const price = (i: number) => ({ x: String(g.market.xorReserves.at(i)), t: String(g.market.tokenReserves.at(i)) });
      return [g.startMs, { startMs: g.startMs, initial: price(PRIOR), end: price(-1) }];
    })
  );
  const runs: Matched[] = cases.map(({ kind, design }, i) => {
    const control = previous[i],
      r: Item = JSON.parse(inputs[i]);
    assert.equal(r.kind, kind);
    const endpoints: Spot[] = JSON.parse(spots[i]).spots;
    assert.deepEqual(
      endpoints,
      control.replay.outcomes.map((g) => levels.get(g.startMs))
    );
    for (const arm of ['expand', 'screen'] as const) {
      const trial = r[arm].trial;
      assert.deepEqual(trial.replay.schedule, design.schedule);
      assert.equal(trial.replay.carry, design.carry);
      assert.equal(trial.replay.mode, design.mode);
      assert.deepEqual(
        trial.replay.outcomes.map((g) => g.startMs),
        control.replay.outcomes.map((g) => g.startMs)
      );
      audit(arm, r[arm]);
      if (arm === 'expand' && !r[arm].decisions.some((d) => d.source === 'extra' && d.signed))
        assert.deepEqual(trial, control);
    }
    return { ...r, control, spots: endpoints };
  });
  const book = (carry: boolean) => {
    const data = runs.filter((r) => r.control.replay.carry === carry);
    return { expand: summarize(data, 'expand'), screen: summarize(data, 'screen') };
  };
  const ordinary = book(false),
    persistent = book(true);
  return {
    qualifies: {
      expand: ordinary.expand.qualifies && persistent.expand.qualifies,
      screen: ordinary.screen.qualifies && persistent.screen.qualifies,
    },
    ordinary,
    persistent,
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length === 2 && args[0] === '--pack') process.stdout.write(packSecond(args[1]));
  else {
    assert(args.length === 1);
    process.stdout.write(JSON.stringify(dualReport(args[0]), null, 2) + '\n');
  }
}
