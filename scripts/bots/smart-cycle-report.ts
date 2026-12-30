/** Reconstruct and audit the full-cycle experiment from its development archive.
 * Pass --pack DIRECTORY for a deterministic archive, or one archive to score. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { summarizeAdmissions } from './smart-admission-economics';
import { cohortPanels } from './smart-cohort-panels';
import { cycleMetrics } from './smart-cycle-metrics';
import { idleOpportunities } from './smart-cycle-opportunity';
import { archivedOffers, reconstructShadow } from './smart-cycle-reconstruct';
import { cycleAction } from './smart-cycle-model';
import { withCycle, type CycleRecord, type CycleDecision, type CycleArm } from './smart-cycle-study';
import type { Spot } from './smart-dual-margin-metrics';
import { ahead, NETWORK, dualForecast } from './smart-dual-margin-model';
import { firstCycle, probabilityScore } from './smart-first-group-scores';
import { firstControls } from './smart-first-group-study';
import { entryActivity } from './smart-second-entry-activity';
import { packSecond } from './smart-second-entry-report';
import { entryCases } from './smart-second-entry-study';
import { CAPITAL, HOUR, HOURS, PRIOR, units, xor } from './smart-validation-replay';
import { earnings } from './smart-wallet-earnings-metrics';
import { daiOutcomes } from './smart-wallet-earnings-report';

type Trial = CycleArm['trial'];
type Grant = ReturnType<typeof cohortPanels>['grants'][number];
type Pair = CycleRecord & { control: Trial };
type Group = Trial['replay']['outcomes'][number];

/** Mark the same final settled balance at the last sale's pre-inclusion spot
 * and at expiry. Later fees remain charged at both marks. Descriptive only. */
export function closingMarks(groups: readonly Group[], rates: ReadonlyMap<number, Spot>) {
  const counts = { both: 0, saleOnly: 0, expiryOnly: 0, bufferedBoth: 0, bufferedExpiryOnly: 0 };
  for (const { startMs, rows, traces } of groups) {
    const spot = rates.get(startMs);
    assert(spot && spot.startMs === startMs);
    const launch = { capitalX: BigInt(spot.initial.x), capitalT: BigInt(spot.initial.t) };
    for (const w of rows) {
      if (!w.accepted || w.open || w.pending || units(w.cashXor) <= 0n) continue;
      const sale = traces.findLast((r) => r.wallet === w.wallet && r.side === 'sell' && r.status === 'filled');
      assert(sale, 'Missing sale for settled XOR gain');
      const wealth = CAPITAL + units(w.cashXor);
      const atSale = (amount: bigint) => ahead(amount, BigInt(sale.inclusionX), BigInt(sale.inclusionT), launch);
      const atEnd = (amount: bigint) => ahead(amount, BigInt(spot.end.x), BigInt(spot.end.t), launch);
      if (atEnd(wealth)) {
        if (atSale(wealth)) counts.both++;
        else counts.expiryOnly++;
        if (atEnd(wealth - NETWORK)) {
          if (atSale(wealth - NETWORK)) counts.bufferedBoth++;
          else counts.bufferedExpiryOnly++;
        }
      } else if (atSale(wealth)) counts.saleOnly++;
    }
  }
  return counts;
}

/** Recover one original lot even when it incurred failures, required multiple
 * sales, or was followed by other trades. Freeze its cash until expiry. */
export function cycleResult(d: CycleDecision, g: Group, s: Spot) {
  const score = firstCycle as (
    probe: Pick<Parameters<typeof firstCycle>[0], 'at' | 'startMs' | 'wallet' | 'input' | 'added'>,
    g: Group
  ) => ReturnType<typeof firstCycle>;
  const lot = score({ ...d, added: true, input: d.gross }, g);
  const launch = { capitalX: BigInt(s.initial.x), capitalT: BigInt(s.initial.t) };
  const win = (x: string, t: string, charge = 0n) =>
    lot.positive && ahead(CAPITAL + lot.cash - charge, BigInt(x), BigInt(t), launch);
  const receipts = g.traces.filter((o) => o.wallet === d.wallet);
  const next = receipts.findIndex((o, i) => i > 0 && o.side === 'buy');
  const sale = receipts
    .slice(0, next < 0 ? undefined : next)
    .findLast((o) => o.side === 'sell' && o.status === 'filled');
  assert(d.signed && d.startMs === s.startMs && BigInt(d.cash) === CAPITAL && (!lot.positive || sale));
  const immediate = !!sale && win(sale.inclusionX, sale.inclusionT),
    dual = win(s.end.x, s.end.t);
  return { ...lot, immediate, dual, recovered: dual && !immediate, buffered: win(s.end.x, s.end.t, NETWORK) };
}

/** Compare the previous level forecast and the new scenario fractions on
 * identical first submissions of the unchanged comparator. No probability
 * is imputed for unmatched quotes in the paired score. */
function scoreFirst(runs: Pair[], grants: Map<number, Grant>, rates: Map<number, Spot>) {
  const old = new Map<string, number>();
  const samples: { startMs: number; event: boolean; previous: number; cycle: number }[] = [];
  let signed = 0,
    won = 0,
    unsupportedWins = 0,
    avoided = 0,
    avoidedWins = 0,
    avoidedFails = 0;
  for (const r of runs) {
    const orders = Map.groupBy(
      r.shadow.filter((d) => d.signed),
      (d) => d.startMs
    );
    for (const g of r.control.replay.outcomes) {
      const { startMs } = g;
      const m = grants.get(startMs)!.market;
      for (const w of g.rows) {
        const d = orders.get(startMs)?.find((o) => o.wallet === w.wallet);
        if (!d) continue;
        const lot = cycleResult(d, g, rates.get(startMs)!);
        signed++;
        won += Number(lot.dual);
        const f = d.forecast;
        if (f.avoid) {
          avoided++;
          avoidedWins += Number(lot.dual);
          avoidedFails += Number(lot.failed);
        }
        if (!f.full?.paths || !f.half?.paths) {
          unsupportedWins += Number(lot.dual);
          continue;
        }
        const hour = Math.floor((d.at - startMs) / HOUR),
          key = [startMs, hour, f.horizon, d.gross, d.held, d.cash, d.available].join('/');
        if (!old.has(key)) {
          const prior = dualForecast(
            {
              capitalX: m.xorReserves[PRIOR],
              capitalT: m.tokenReserves[PRIOR],
              cash: BigInt(d.cash),
              available: BigInt(d.available),
              gross: BigInt(d.gross),
              held: BigInt(d.held),
              timeLeftMs: startMs + (HOURS - 1) * HOUR - d.at,
            },
            m.xorReserves.slice(hour, hour + PRIOR + 1),
            m.tokenReserves.slice(hour, hour + PRIOR + 1)
          );
          assert(prior.full && prior.half);
          old.set(key, Math.min(prior.full.wins, prior.half.wins) / prior.full.paths);
        }
        samples.push({
          startMs,
          event: lot.dual,
          previous: old.get(key)!,
          cycle: Math.min(f.full.direct + f.full.recovered, f.half.direct + f.half.recovered) / f.full.paths,
        });
      }
    }
  }
  const compare = (key: 'previous' | 'cycle') => {
    const rows = samples.map((s) => ({ ...s, probability: s[key] }));
    const dates = [...Map.groupBy(rows, (r) => r.startMs).values()];
    return {
      ...probabilityScore(rows),
      equalDateBrier: dates.length ? dates.reduce((n, r) => n + probabilityScore(r)!.brier, 0) / dates.length : null,
    };
  };
  return {
    signed,
    won,
    unsupported: signed - samples.length,
    unsupportedWins,
    avoided,
    avoidedWins,
    avoidedFails,
    paired: samples.length,
    previous: compare('previous'),
    cycle: compare('cycle'),
  };
}

/** Report sequential reasons why proposals in a previously unsigned group
 * had too little evidence. Keep clocks, wallets and repeated proposals explicit. */
export function supportCounts(proposals: readonly CycleDecision[]) {
  const c = { eligible: 0, matched: 0, confirmed: 0, positive: 0, withoutDay: 0, withoutSale: 0, added: 0 };
  for (const d of proposals) {
    if (d.source !== 'extra') continue;
    c.eligible++;
    const { full, half } = d.forecast;
    if (!full?.paths || !half?.paths) continue;
    c.matched++;
    const both = [full, half];
    if (!both.every((f) => f.confirmed > 0)) continue;
    c.confirmed++;
    if (!both.every((f) => BigInt(f.score) > 0n)) continue;
    c.positive++;
    if (!both.every((f) => BigInt(f.withoutDay) > 0n)) continue;
    c.withoutDay++;
    if (!both.every((f) => BigInt(f.withoutSale) > 0n)) continue;
    c.withoutSale++;
    if (both.every((f) => f.confirmed > f.misses + f.open)) c.added++;
  }
  assert.equal(c.added, proposals.filter((d) => d.source === 'extra' && d.forecast.add).length);
  return c;
}

/** Count at most one deferral per wallet allocation. A later signed
 * purchase is a replacement even if its receipt misses or stays pending. */
export function deferrals(decisions: readonly CycleDecision[]) {
  const groups = Map.groupBy(decisions, (d) => [d.startMs, d.wallet].join('/'));
  let wallets = 0,
    vetoes = 0,
    replaced = 0,
    firstAttempt = 0,
    nowIdle = 0,
    sameHour = 0;
  for (const orders of groups.values()) {
    const blocked = orders.filter((d) => d.source !== 'extra' && !d.signed);
    vetoes += blocked.length;
    if (!blocked.length) continue;
    wallets++;
    const at = blocked[0].at;
    const first = !orders.some((d) => d.signed && d.at < at);
    firstAttempt += Number(first);
    const later = orders.find((d) => d.signed && d.at > at);
    if (later) {
      replaced++;
      sameHour += Number(Math.floor(later.at / HOUR) === Math.floor(at / HOUR));
    } else if (first) nowIdle++;
  }
  return { vetoes, wallets, firstAttempt, replaced, sameHour, nowIdle };
}

/** Count interventions including unsent orders. Attribute the first new lot
 * separately from other wallets and the later paths of the same participants. */
function interventions(runs: Pair[], rates: Map<number, Spot>) {
  const decisions = runs.flatMap((r) => r.decisions),
    extras = decisions.filter((d) => d.source === 'extra');
  const lots: (ReturnType<typeof cycleResult> & { startMs: number; idle: boolean })[] = [];
  let peers = 0n,
    buyers = 0n,
    other = 0n;
  for (const r of runs) {
    const byStart = Map.groupBy(
      r.decisions.filter((d) => d.signed && d.source === 'extra'),
      (d) => d.startMs
    );
    for (const [i, g] of r.trial.replay.outcomes.entries()) {
      const ref = r.control.replay.outcomes[i];
      const bids = byStart.get(g.startMs) ?? [];
      assert(bids.length <= 1);
      const d = bids[0];
      if (d) lots.push({ ...cycleResult(d, g, rates.get(d.startMs)!), startMs: g.startMs, idle: !ref.traces.length });
      for (const w of g.rows) {
        const delta = units(w.cashXor) - units(ref.rows[w.wallet].cashXor);
        if (!d) other += delta;
        else if (w.wallet === d.wallet) buyers += delta;
        else peers += delta;
      }
    }
  }
  const describe = (group: typeof lots) => ({
    count: group.length,
    fromIdle: group.filter((l) => l.idle).length,
    filled: group.filter((l) => l.filled).length,
    positive: group.filter((l) => l.positive).length,
    failed: group.filter((l) => l.failed).length,
    open: group.filter((l) => l.open).length,
    failedSales: group.reduce((n, l) => n + l.failedSales, 0),
    atSale: group.filter((l) => l.immediate).length,
    dual: group.filter((l) => l.dual).length,
    recovered: group.filter((l) => l.recovered).length,
    buffered: group.filter((l) => l.buffered).length,
    cashXor: xor(group.reduce((n, l) => n + l.cash, 0n)),
  });
  const added = describe(lots);
  assert.equal(added.count, extras.filter((d) => d.signed).length);
  return {
    considered: decisions.length,
    extraProposals: extras.length,
    support: supportCounts(decisions),
    unmatched: extras.filter((d) => d.forecast.reason === 'unmatched').length,
    deferrals: runs
      .map((r) => deferrals(r.decisions))
      .reduce((s, d) => ({
        vetoes: s.vetoes + d.vetoes,
        wallets: s.wallets + d.wallets,
        firstAttempt: s.firstAttempt + d.firstAttempt,
        replaced: s.replaced + d.replaced,
        sameHour: s.sameHour + d.sameHour,
        nowIdle: s.nowIdle + d.nowIdle,
      })),
    added,
    dates: Array.from(
      Map.groupBy(lots, (l) => l.startMs),
      ([startMs, items]) => ({ startMs, ...describe(items) })
    ).sort((a, b) => a.startMs - b.startMs),
    buyersOtherXor: xor(buyers - units(added.cashXor)),
    peersXor: xor(peers),
    otherGroupsXor: xor(other),
  };
}

/** Apply all frozen book-level criteria to disjoint starts. Diagnose other
 * clocks separately so that duplicate price histories cannot inflate gains. */
function summarize(runs: Pair[], grants: Map<number, Grant>, rates: Map<number, Spot>) {
  const evaluate = (group: Pair[]) => {
    const first = group[0].control.replay.outcomes;
    const spots = first.map((g) => rates.get(g.startMs)!);
    const pairs = group.map((r) => ({ control: r.control, active: r.trial }));
    const rows = (t: Trial) => t.replay.outcomes.flatMap((g) => g.rows);
    const before = pairs.flatMap((r) => rows(r.control)),
      after = pairs.flatMap((r) => rows(r.active));
    const metrics = cycleMetrics(before, after, spots);
    const source = interventions(group, rates);
    assert.equal(
      units(metrics.delta.cashXor),
      units(source.added.cashXor) + units(source.buyersOtherXor) + units(source.peersXor) + units(source.otherGroupsXor)
    );
    return { pairs, before, after, spots, metrics, source };
  };
  const primary = runs.filter((r) => r.kind === 'primary');
  const { pairs, before, after, spots, metrics, source } = evaluate(primary);
  const economics = summarizeAdmissions(pairs);
  const closing = {
    before: closingMarks(
      primary.flatMap((r) => r.control.replay.outcomes),
      rates
    ),
    after: closingMarks(
      primary.flatMap((r) => r.trial.replay.outcomes),
      rates
    ),
  };
  for (const [marks, totals] of [
    [closing.before, metrics.base],
    [closing.after, metrics.active],
  ] as const) {
    assert.equal(marks.both + marks.expiryOnly, totals.dual);
    assert.equal(marks.bufferedBoth + marks.bufferedExpiryOnly, totals.afterFee);
  }
  const { delta: d, withoutOne, withoutPair } = metrics;
  assert(withoutOne?.deletions === 14 && withoutPair?.deletions === 12);
  const gates = {
    schedules: economics.passed === economics.scenarios,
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
      source,
    } = evaluate(group);
    return { kind, base, active, delta, source };
  });
  return {
    qualifies: Object.values(gates).every(Boolean),
    gates,
    metrics,
    closing,
    source,
    forecasts: scoreFirst(primary, grants, rates),
    idleOpportunities: idleOpportunities(
      primary.flatMap((r) =>
        r.control.replay.outcomes
          .filter((g) => g.rows[0].accepted && !g.traces.length)
          .map((g) => ({
            startMs: g.startMs,
            offers: r.shadow.filter((d) => d.startMs === g.startMs && d.source === 'extra'),
            market: grants.get(g.startMs)!.market,
          }))
      )
    ),
    activity: entryActivity(pairs),
    earnings: { before: earnings(before), after: earnings(after) },
    dai: { before: daiOutcomes(before, spots), after: daiOutcomes(after, spots) },
    schedules: { count: economics.scenarios, passed: economics.passed, criteria: economics.criteria },
    diagnostics,
  };
}

/** Verify both paired histories. Decisions must be identical up to and
 * including the forecast on their first different action. */
export function verifyFork(control: Trial, r: CycleRecord) {
  const first = r.shadow.findIndex((d) => d.signed !== cycleAction('screen', d.source, d.forecast));
  if (first < 0) {
    assert.deepEqual(r.decisions, r.shadow, 'Unexplained forecast drift');
    assert.deepEqual(r.trial, control, 'Unexplained order drift');
    return;
  }
  assert.deepEqual(r.decisions.slice(0, first), r.shadow.slice(0, first));
  assert.deepEqual(r.decisions[first], { ...r.shadow[first], signed: !r.shadow[first].signed });
}

/** Reconstruct terminal prices from the same pinned development panels.
 * Validate both shadow and candidate forecasts before computing returns. */
export function cycleReport(file: string) {
  return withCycle(({ audit }) => {
    const data = cohortPanels();
    const grants = new Map(data.grants.map((g) => [g.startMs, g]));
    const offers = archivedOffers();
    const rebuild = reconstructShadow(new Map(data.grants.map((g) => [g.startMs, g.market])));
    const rates = new Map<number, Spot>();
    for (const { startMs, market: m } of data.grants) {
      const at = (i: number) => ({ x: String(m.xorReserves.at(i)), t: String(m.tokenReserves.at(i)) });
      rates.set(startMs, { startMs, initial: at(PRIOR), end: at(-1) });
    }
    const verify = audit(data.grants),
      controls = firstControls(),
      cases = entryCases();
    const raw = file.endsWith('.ndjson.gz') ? readFileSync(file) : packSecond(file);
    const lines = gunzipSync(raw, { maxOutputLength: 384 * 1024 * 1024 })
      .toString()
      .trimEnd()
      .split('\n');
    assert.equal(lines.length, cases.length);
    const runs = cases.map(({ kind, design }, i) => {
      const r: CycleRecord = JSON.parse(lines[i]),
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
      assert.deepEqual(r.shadow, rebuild(control, offers[i]), 'Incomplete reference offers');
      verify('shadow', { trial: control, decisions: r.shadow });
      verify('screen', r);
      verifyFork(control, r);
      return { ...r, control };
    });
    const book = (carry: boolean) =>
      summarize(
        runs.filter((r) => r.trial.replay.carry === carry),
        grants,
        rates
      );
    const hourly = book(false),
      persistent = book(true);
    return {
      qualifies: hourly.qualifies && persistent.qualifies,
      decisions: runs.reduce((n, r) => n + r.shadow.length + r.decisions.length, 0),
      schedules: runs.length,
      hourly,
      persistent,
    };
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length === 2 && args[0] === '--pack') process.stdout.write(packSecond(args[1]));
  else {
    assert.equal(args.length, 1);
    process.stdout.write(JSON.stringify(cycleReport(args[0]), null, 2) + '\n');
  }
}
