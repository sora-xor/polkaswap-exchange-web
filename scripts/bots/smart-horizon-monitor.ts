/**
 * Post-score only. Run node --import tsx scripts/bots/smart-horizon-monitor.ts STUDY > STUDY/monitor.json.
 * Each checkpoint grades the lot then visible, not a later purchase. The checkpoints,
 * historical windows and daily grants overlap. No monitoring output enters a decision.
 */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { expiryBook } from './smart-expiry-model';
import { horizonFiles } from './smart-horizon-attribution';
import { terminalLot, terminalRisk } from './smart-horizon-model';
import { visibleState } from './smart-rebound-forecast';
import { saleEpisodes } from './smart-retry-audit';
import { HOUR, HOURS, panelDigest, units, xor } from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';

const arms = ['screen', 'horizon'] as const;
const scenarios = ['delay', 'delayHalf'] as const;
const checks = ['purchase', 168, 72, 24, 6] as const;
type Check = (typeof checks)[number];
type Trace = Omit<Parameters<typeof saleEpisodes>[0], 'fills' | 'failed'> & Parameters<typeof visibleState>[0];
type Books = Pick<ReturnType<typeof comparisonPanels>['older'], 'timestamps' | 'xorReserves' | 'tokenReserves'>;
type Terms = Parameters<typeof terminalLot>[0] & { held: bigint; sellRate: bigint };

/** Start reviewing immediately, after the original purchase receipt. Each full horizon uses
 * one-hour inclusion and ends strictly before this review. No receipt can settle at expiry.
 */
export function monitorRisk(terms: Terms, xs: readonly bigint[], ts: readonly bigint[], depth: 1n | 2n) {
  const hours = terms.remainingMs / HOUR;
  assert(Number.isInteger(hours) && hours > 0 && hours <= HOURS && terms.ageMs >= HOUR);
  const book = expiryBook({ ...terms, cost: terms.basis }, xs, ts, depth);
  const rows: Parameters<typeof terminalRisk>[0][number][] = [];
  for (let end = book.length; end >= hours; end -= 24) {
    const outcome = terminalLot(
      terms,
      (h) => {
        assert(h >= 0 && h < hours);
        const tick = book[end - hours + h];
        return { credit: tick.out, legal: tick.legal };
      },
      0,
      1
    );
    rows.push({ outcome, weight: 1n });
  }
  const r = terminalRisk(rows);
  const noProfit = rows.filter((v) => v.outcome.cash <= 0n).length;
  return {
    paths: rows.length,
    unclosed: Number(r.open),
    openProbability: Number(r.open) / rows.length,
    noProfitProbability: noProfit / rows.length,
    cashXor: xor(r.cash / r.mass),
    debitXor: xor(r.debit / r.mass),
    stats: r.stats,
  };
}

/** Isolate the retrospective label. If the lot closes, stop before any replacement.
 * Pending sales earn no proceeds and pay no fee. Partial credits count once.
 */
function observedLot(
  t: Trace,
  at: number,
  end: number,
  state: ReturnType<typeof visibleState>,
  pendingAtExpiry: boolean
) {
  const future = [...t.fills, ...t.failed]
    .filter((r) => r.timestamp >= at && r.timestamp < end)
    .sort((a, b) => a.timestamp - b.timestamp);
  let cash = -state.basis,
    held = state.held,
    failures = 0,
    partials = 0;
  let close: number | null = null;
  for (const r of future) {
    assert.equal(r.side, 'sell', 'New purchase before liquidation');
    cash -= units(r.fee);
    if ('reason' in r) {
      failures++;
      continue;
    }
    cash += units(r.output);
    held -= units(r.input);
    assert(held >= 0n && !!r.partial === held > 0n);
    if (held) {
      partials++;
      continue;
    }
    assert.equal(r.roundTripNetXor, xor(cash), 'Lot cash mismatch');
    close = r.timestamp;
    break;
  }
  const open = held > 0n;
  if (open) assert.equal(held, units(t.heldDai), 'Residual DAI mismatch');
  return {
    open,
    loss: !open && cash < 0n,
    profitable: !open && cash > 0n,
    pending: open && pendingAtExpiry,
    close,
    exposureHours: ((close ?? end) - at) / HOUR,
    failures,
    partials,
    heldDai: xor(held),
    cashXor: xor(cash),
    debitXor: xor(open && cash < 0n ? -cash : 0n),
  };
}

/** Build reviews using only submissions and receipts strictly before that hour. Orders
 * settling on the boundary are still pending. A new order at the review remains eligible.
 */
export function monitorAccount(t: Trace, m: Books, fee: bigint, sellRate: bigint) {
  assert((t.arm === 'screen' || t.arm === 'horizon') && (t.scenario === 'delay' || t.scenario === 'delayHalf'));
  assert(t.events.every((e) => e.action === 'submit'));
  const end = t.startMs + HOURS * HOUR;
  const session = saleEpisodes(t);
  const buys = t.fills.filter((r) => r.side === 'buy').sort((a, b) => a.timestamp - b.timestamp);
  const depth = t.scenario === 'delay' ? 1n : 2n;
  const reviews = checks.flatMap<{ check: Check; at: number }>((check) =>
    check === 'purchase' ? buys.map((r) => ({ check, at: r.timestamp + HOUR })) : [{ check, at: end - check * HOUR }]
  );
  return reviews.flatMap(({ check, at }) => {
    assert(at <= end);
    const state = visibleState(t, at);
    const signed = t.events.filter((e) => e.at < at);
    const unsettled = signed.length - [...t.fills, ...t.failed].filter((r) => r.timestamp < at).length;
    assert(unsettled === 0 || unsettled === 1);
    const pending = !!unsettled;
    if (!state.held && !pending) return [];
    const buy = state.held ? buys.findLast((r) => r.timestamp < at) : undefined;
    assert(!state.held || buy);
    const remainingMs = end - at,
      ageMs = buy ? at - buy.timestamp : 0;
    const eligible = !!buy && !state.partial && !pending && remainingMs > 0;
    let forecast: ReturnType<typeof monitorRisk> | null = null;
    if (eligible) {
      const i = m.timestamps.indexOf(at);
      assert(i >= 502 && m.timestamps[i - 502] === at - 502 * HOUR);
      assert(state.held === units(buy!.output));
      forecast = monitorRisk(
        { ...state, principal: units(buy!.input), fee, sellRate, remainingMs, ageMs },
        m.xorReserves.slice(i - 502, i + 1),
        m.tokenReserves.slice(i - 502, i + 1),
        depth
      );
    }
    return [
      {
        arm: t.arm,
        scenario: t.scenario,
        panel: t.panel,
        start: t.startMs,
        phase: t.phase,
        check,
        at,
        buyAt: buy?.timestamp ?? null,
        hoursLeft: remainingMs / HOUR,
        ageHours: ageMs / HOUR,
        pending,
        partial: state.partial,
        cutoff: at === end,
        heldDai: xor(state.held),
        basisXor: xor(state.basis),
        availableXor: xor(state.available),
        priorMisses: state.misses,
        forecast,
        observed: buy ? observedLot(t, at, end, state, !!session.pending) : null,
        sessionUnsold: units(t.heldDai) > 0n,
      },
    ];
  });
}
type Row = ReturnType<typeof monitorAccount>[number];
type Graded = Row & { forecast: NonNullable<Row['forecast']>; observed: NonNullable<Row['observed']> };

/** Use one vote per reviewed lot and separately one vote per UTC hour. Keep actual
 * exclusions visible, including their eventual unsold balances, outside the grades.
 */
export function gradeMonitor(rows: Row[]) {
  const held = rows.filter((r) => r.observed);
  const graded = rows.filter((r): r is Graded => !!r.forecast && !!r.observed);
  const excluded = held.filter((r) => !r.forecast);
  const byHour = Map.groupBy(graded, (r) => r.at);
  const grade = (groups: Graded[][]) => {
    if (!groups.length) return null;
    const mean = (f: (r: Graded) => number) =>
      groups.reduce((s, g) => s + g.reduce((v, r) => v + f(r), 0) / g.length, 0) / groups.length;
    const value = (f: (r: Graded) => bigint) =>
      xor(groups.reduce((s, g) => s + g.reduce((v, r) => v + f(r), 0n) / BigInt(g.length), 0n) / BigInt(groups.length));
    const score = (key: 'openProbability' | 'noProfitProbability') => ({
      predicted: mean((r) => r.forecast[key]),
      brier: mean((r) => (r.forecast[key] - Number(r.observed.open)) ** 2),
    });
    const cash = (key: 'cashXor' | 'debitXor') => ({
      predicted: value((r) => units(r.forecast[key])),
      observed: value((r) => units(r.observed[key])),
      absoluteError: value((r) => {
        const d = units(r.forecast[key]) - units(r.observed[key]);
        return d < 0n ? -d : d;
      }),
    });
    return {
      observed: mean((r) => Number(r.observed.open)),
      terminal: score('openProbability'),
      absenceOfProfit: score('noProfitProbability'),
      cashXor: cash('cashXor'),
      debitXor: cash('debitXor'),
      predictedHours: mean((r) => r.forecast.stats.meanMs / HOUR),
      observedHours: mean((r) => r.observed.exposureHours),
    };
  };
  const totals = (sample: Row[]) => ({
    lots: sample.length,
    unclosed: sample.filter((r) => r.observed!.open).length,
    losses: sample.filter((r) => r.observed!.loss).length,
    pendingAtExpiry: sample.filter((r) => r.observed!.pending).length,
    cashXor: xor(sample.reduce((s, r) => s + units(r.observed!.cashXor), 0n)),
    debitXor: xor(sample.reduce((s, r) => s + units(r.observed!.debitXor), 0n)),
  });
  return {
    held: totals(held),
    excluded: {
      ...totals(excluded),
      pendingSale: excluded.filter((r) => r.pending).length,
      partial: excluded.filter((r) => r.partial).length,
      cutoff: excluded.filter((r) => r.cutoff).length,
    },
    pendingBuy: rows.filter((r) => r.pending && !r.observed).length,
    calibrated: totals(graded),
    starts: new Set(graded.map((r) => r.start)).size,
    hours: byHour.size,
    buyHours: new Set(graded.map((r) => r.buyAt)).size,
    pathCounts: [...new Set(graded.map((r) => r.forecast.paths))].sort((a, b) => a - b),
    expectedUnclosed: graded.reduce((s, r) => s + r.forecast.openProbability, 0),
    expectedDebitXor: xor(graded.reduce((s, r) => s + units(r.forecast.debitXor), 0n)),
    perLot: grade(graded.map((r) => [r])),
    perHour: grade([...byHour.values()]),
  };
}

/** Use the two pinned historical panels and only delayed full and half-depth sale traces. */
export function horizonMonitor(root: string) {
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const costs = smartTenForwardObservation().fees;
  const fee = units(costs.sellNetworkFeeXor),
    rate = units(costs.sellSwapFeePercent);
  const rows: Row[] = [];
  const summary = arms.flatMap((arm) => {
    const data: Trace[] = JSON.parse(horizonFiles(root, arm).fills);
    return scenarios.flatMap((scenario) => {
      const cohort = data.filter((t) => t.scenario === scenario);
      assert(cohort.length === 117 && cohort.filter((t) => !t.phase).length === 10);
      assert.equal(new Set(cohort.map((t) => t.startMs)).size, cohort.length);
      const sample = cohort.flatMap((t) => {
        assert(t.arm === arm && (t.panel === 'older' || t.panel === 'recent'));
        const m = panels[t.panel],
          first = m.timestamps.indexOf(t.startMs);
        assert(first >= 502 && first + HOURS <= m.timestamps.length);
        return monitorAccount(t, m, fee, rate);
      });
      rows.push(...sample);
      return [false, true].flatMap((daily) =>
        checks.map((check) => {
          const eligible = sample.filter((r) => r.check === check && (daily || !r.phase));
          return { arm, scenario, daily, check, accepted: daily ? 117 : 10, ...gradeMonitor(eligible) };
        })
      );
    });
  });
  return { summary, rows };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored study directory');
  process.stdout.write(JSON.stringify(horizonMonitor(process.argv[2]), null, 2) + '\n');
}
