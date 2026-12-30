/** Offline scoring of the fee rule. Use --pack DIR or a packed ledger.
 * All valuation endpoints are isolated from the decision engine. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { summarizeAdmissions } from './smart-admission-economics';
import { idleFees } from './smart-affordable-idle';
import { feeLots, lotSummary, realizedLot } from './smart-affordable-lots';
import { feeReceipts } from './smart-affordable-receipts';
import { compatible, reprice, withFeeRule, type FeeRun, type Arm } from './smart-affordable-study';
import { cohortPanels } from './smart-cohort-panels';
import { cycleMetrics } from './smart-cycle-metrics';
import { archivedOffers, reconstructShadow } from './smart-cycle-reconstruct';
import { withCycle, type CycleDecision } from './smart-cycle-study';
import type { Spot } from './smart-dual-margin-metrics';
import { NETWORK } from './smart-dual-margin-model';
import { firstControls } from './smart-first-group-study';
import { entryActivity } from './smart-second-entry-activity';
import { packSecond } from './smart-second-entry-report';
import { entryCases } from './smart-second-entry-study';
import { HOUR, PRIOR, units, xor } from './smart-validation-replay';
import { earnings } from './smart-wallet-earnings-metrics';
import { daiOutcomes } from './smart-wallet-earnings-report';

type Trial = Arm['trial'];
type Grant = ReturnType<typeof cohortPanels>['grants'][number];
type Run = FeeRun & { control: Trial; original: CycleDecision[] };

/** A candidate cannot diverge before the first approved new signature.
 * Without an intervention every decision and receipt must remain identical. */
export function checkActions(control: Trial, record: FeeRun) {
  assert(compatible(record.decisions));
  assert(record.shadow.every((d) => d.signed === (d.source !== 'extra')));
  const i = record.shadow.findIndex((d) => d.source === 'extra' && d.forecast.enter);
  if (i < 0) {
    assert.deepEqual(record.decisions, record.shadow);
    assert.deepEqual(record.trial, control);
  } else {
    assert.deepEqual(record.decisions.slice(0, i), record.shadow.slice(0, i));
    assert.deepEqual(record.decisions[i], { ...record.shadow[i], signed: true });
  }
}

/** Keep all wallet histories intact. Credit changes outside the added trade
 * separately, including later starts with no direct intervention. */
function additions(group: Run[], rates: Map<number, Spot>) {
  const proposals = group.flatMap((r) => r.decisions.filter((d) => d.source === 'extra'));
  const accepted = proposals.filter((d) => d.signed);
  const lots: (ReturnType<typeof realizedLot> & { startMs: number; hour: number; idle: boolean })[] = [];
  const newFailedBuys: {
    schedule: string;
    startMs: number;
    at: number;
    delayMs: number;
    source: Arm['decisions'][number]['source'];
    forecastPassed: boolean;
  }[] = [];
  let others = 0n,
    buyers = 0n,
    later = 0n;
  for (const r of group) {
    const newBids = Map.groupBy(
      r.decisions.filter((d) => d.source === 'extra' && d.signed),
      (d) => d.startMs
    );
    for (const [i, g] of r.trial.replay.outcomes.entries()) {
      const ref = r.control.replay.outcomes[i];
      const bids = newBids.get(g.startMs) ?? [];
      assert(bids.length <= 1);
      const d = bids[0];
      // A later ordinary order may change after the policy alters receipt history.
      for (const o of g.traces) {
        if (o.side !== 'buy' || o.status !== 'failed') continue;
        if (
          ref.traces.some(
            (t) => t.side === 'buy' && t.status === 'failed' && t.wallet === o.wallet && t.quotedAt === o.quotedAt
          )
        )
          continue;
        const bid = r.decisions.find(
          (b) => b.signed && b.startMs === g.startMs && b.wallet === o.wallet && b.at === o.quotedAt
        );
        assert(bid);
        newFailedBuys.push({
          schedule: r.trial.replay.schedule.name,
          startMs: g.startMs,
          at: o.quotedAt,
          delayMs: o.due - o.quotedAt,
          source: bid.source,
          forecastPassed: bid.forecast.enter,
        });
      }
      if (d) {
        const lot = realizedLot(d, g, rates.get(g.startMs)!);
        assert(lot.first && lot.predictedRetry !== null && lot.predictedRetry >= NETWORK);
        lots.push({
          ...lot,
          startMs: g.startMs,
          hour: Math.floor((d.at - g.startMs) / HOUR),
          idle: !ref.traces.length,
        });
      }
      for (const w of g.rows) {
        const amount = units(w.cashXor) - units(ref.rows[w.wallet].cashXor);
        if (!d) later += amount;
        else if (w.wallet === d.wallet) buyers += amount;
        else others += amount;
      }
    }
  }
  const summary = lotSummary(lots);
  assert.equal(lots.length, accepted.length);
  return {
    proposals: proposals.length,
    supportsAnyFee: proposals.filter((d) => d.forecast.base != null).length,
    supportsActual: proposals.filter((d) => d.forecast.base != null && BigInt(d.forecast.base) >= NETWORK).length,
    signed: lots.length,
    newFailedBuys,
    fromIdle: lots.filter((l) => l.idle).length,
    byHour: Array.from(Map.groupBy(lots, (l) => [l.startMs, l.hour].join('/')).values(), (rows) => ({
      startMs: rows[0].startMs,
      hour: rows[0].hour,
      fromIdle: rows.filter((l) => l.idle).length,
      predictedRetryXor: [...new Set(rows.map((l) => xor(l.predictedRetry!)))],
      ...lotSummary(rows),
    })).sort((a, b) => a.startMs - b.startMs || a.hour - b.hour),
    cashXor: summary.cashXor,
    buyerRemainderXor: xor(buyers - units(summary.cashXor)),
    peersXor: xor(others),
    noAddedBidXor: xor(later),
  };
}

/** Evaluate fixed and mixed profiles separately. No repeated phase is
 * allowed to contribute to primary schedule comparisons. */
function summarize(runs: Run[], rates: Map<number, Spot>, grants: Map<number, Grant>) {
  const compare = (group: Run[]) => {
    const pairs = group.map((r) => ({ control: r.control, active: r.trial }));
    const spots = group[0].trial.replay.outcomes.map((g) => rates.get(g.startMs)!);
    const before = pairs.flatMap((r) => r.control.replay.outcomes),
      after = pairs.flatMap((r) => r.active.replay.outcomes);
    const rows = before.flatMap((g) => g.rows),
      next = after.flatMap((g) => g.rows);
    const metrics = cycleMetrics(rows, next, spots);
    const added = additions(group, rates);
    assert.equal(
      units(metrics.delta.cashXor),
      units(added.cashXor) + units(added.buyerRemainderXor) + units(added.peersXor) + units(added.noAddedBidXor)
    );
    const score = (arms: Arm[], totals: typeof metrics.base) => {
      const groups = arms.flatMap((r) => r.trial.replay.outcomes);
      const wallets = groups.flatMap((g) => g.rows);
      const receipts = feeReceipts(groups, rates),
        lots = feeLots(arms, rates);
      assert.equal(receipts.expiry.atActual, totals.dual);
      assert(receipts.expiryRetry.atActual <= totals.afterFee);
      assert.equal(lots.first.orders, totals.active);
      assert.equal(lots.all.closed, totals.cycles);
      assert.equal(lots.all.failures, totals.failures);
      assert.equal(lots.all.cashXor, totals.cashXor);
      return {
        receipts,
        lots,
        medianXor: earnings(wallets).medianApprovedXor,
        dai: daiOutcomes(wallets, spots).approved,
      };
    };
    const reference = score(
      group.map((r) => ({ trial: r.control, decisions: r.shadow })),
      metrics.base
    );
    const candidate = score(group, metrics.active);
    return { pairs, metrics, reference, candidate, added };
  };
  const main = runs.filter((r) => r.kind === 'primary');
  const { pairs, metrics, reference, candidate, added } = compare(main);
  const schedules = summarizeAdmissions(pairs);
  const { delta: d, withoutOne, withoutPair } = metrics;
  assert(withoutOne?.deletions === 14 && withoutPair?.deletions === 12);
  const gates = {
    schedules: schedules.passed === schedules.scenarios,
    dual: d.dual > 0,
    buffered: d.afterFee > 0,
    flatOrDown: d.passiveFlatOrDown >= 0,
    cash: units(d.cashXor) > 0n,
    marked: units(d.markedXor) > 0n,
    cycles: d.cycles > 0,
    fills: d.fills > 0,
    idle: d.idle < 0,
    failures: d.failures < 0,
    drawdown: d.worstDrawdownBps < 0,
    unfinished: d.unfinished <= 0,
    withoutOne: withoutOne.dual > 0 && units(withoutOne.cashXor) > 0n,
    withoutPair: withoutPair.dual > 0 && units(withoutPair.cashXor) > 0n,
  };
  const diagnostics = ['normal', 'slow', 'hour', 'rolling'].map((kind) => {
    const group = runs.filter((r) => r.kind === kind);
    assert.equal(group.length, 2);
    const {
      metrics: { base, active, delta },
      reference,
      candidate,
      added,
    } = compare(group);
    return { kind, base, active, delta, reference, candidate, added };
  });
  const idle = idleFees(
    main.flatMap((r) =>
      r.control.replay.outcomes
        .filter((g) => g.rows[0].accepted && !g.traces.length)
        .map((g) => ({
          startMs: g.startMs,
          offers: r.original.filter((d) => d.startMs === g.startMs && d.source === 'extra'),
          market: grants.get(g.startMs)!.market,
        }))
    )
  );
  return {
    qualifies: Object.values(gates).every(Boolean),
    gates,
    metrics,
    reference,
    candidate,
    added,
    activity: entryActivity(pairs),
    idle,
    schedules: { count: schedules.scenarios, passed: schedules.passed, criteria: schedules.criteria },
    diagnostics,
  };
}

/** Independently reconstruct unsigned reference proposals from first-group
 * records and signed receipts. Audit the original and candidate with their
 * respective price and queue checks before exposing any terminal valuations. */
export function feeReport(file: string) {
  return withFeeRule((engine) =>
    withCycle((original) => {
      const data = cohortPanels(),
        cases = entryCases(),
        controls = firstControls(),
        offers = archivedOffers();
      const grants = new Map(data.grants.map((g) => [g.startMs, g]));
      const rates = new Map<number, Spot>();
      for (const { startMs, market: m } of data.grants) {
        const at = (i: number) => ({ x: String(m.xorReserves.at(i)), t: String(m.tokenReserves.at(i)) });
        rates.set(startMs, { startMs, initial: at(PRIOR), end: at(-1) });
      }
      const reconstruct = reconstructShadow(new Map(data.grants.map((g) => [g.startMs, g.market])));
      const price = reprice(data.grants),
        verify = engine.audit(data.grants),
        prior = original.audit(data.grants);
      const raw = file.endsWith('.ndjson.gz') ? readFileSync(file) : packSecond(file);
      const lines = gunzipSync(raw, { maxOutputLength: 384 * 1024 * 1024 })
        .toString()
        .trimEnd()
        .split('\n');
      assert.equal(lines.length, cases.length);
      const runs = cases.map(({ kind, design }, i) => {
        const r: FeeRun = JSON.parse(lines[i]),
          control = controls[i],
          replay = r.trial.replay;
        assert.equal(r.kind, kind);
        assert.equal(replay.carry, design.carry);
        assert.equal(replay.mode, design.mode);
        assert.deepEqual(replay.schedule, design.schedule);
        assert.deepEqual(
          replay.outcomes.map((g) => g.startMs),
          control.replay.outcomes.map((g) => g.startMs)
        );
        const decisions = reconstruct(control, offers[i]);
        prior('shadow', { trial: control, decisions });
        assert.deepEqual(r.shadow, decisions.map(price), 'Incomplete fee shadow');
        checkActions(control, r);
        verify('expand', r);
        return { ...r, control, original: decisions };
      });
      const book = (carry: boolean) =>
        summarize(
          runs.filter((r) => r.trial.replay.carry === carry),
          rates,
          grants
        );
      const hourly = book(false),
        persistent = book(true);
      return {
        qualifies: hourly.qualifies && persistent.qualifies,
        schedules: runs.length,
        feeXor: xor(NETWORK),
        decisions: runs.reduce((n, r) => n + r.shadow.length + r.decisions.length, 0),
        hourly,
        persistent,
      };
    })
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length === 2 && args[0] === '--pack') process.stdout.write(packSecond(args[1]));
  else {
    assert.equal(args.length, 1);
    process.stdout.write(JSON.stringify(feeReport(args[0]), null, 2) + '\n');
  }
}
