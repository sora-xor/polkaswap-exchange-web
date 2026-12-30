/**
 * Post-score only. Reprice original Screen proposals before joining their settlement labels.
 * The idle quotes are separate single-bid forks. Never add their balances or transfer their history.
 * node --import tsx scripts/bots/smart-rebound-entry.ts STUDY > STUDY/entry.json
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { firstCash, openingCap } from './smart-bid-access';
import type { CapacityCosts } from './smart-execution-capacity';
import { expiryBook } from './smart-expiry-model';
import { smartIntrahour } from './smart-intrahour';
import type { jointForks } from './smart-joint-forks';
import { GrantHistory } from './smart-latency-history';
import { bidRisk } from './smart-latency-rule';
import { trailingBid } from './smart-patience-rule';
import { reboundFiles } from './smart-rebound-attribution';
import { recoveryDepth } from './smart-rebound-model';
import { reboundOpening } from './smart-rebound-rule';
import { MODES, type ReboundMode } from './smart-rebound-validation';
import { entryState } from './smart-recheck-rule';
import { HOUR, HOURS, PRIOR, panelDigest, units, xor } from './smart-validation-replay';
import { bidAccess } from './smart-window-model';
import { comparisonPanels, smartNineForwardObservation, smartTenForwardObservation } from './super-smart-compare';

type Forecast = Extract<ReturnType<typeof reboundOpening>, { rebound: unknown }>['rebound'];
type Offer = Parameters<typeof reboundOpening>[1] & { rebound?: Forecast };
type Quote = Parameters<typeof firstCash>[0];
type Trace = Parameters<typeof firstCash>[1] & {
  arm: string;
  scenario: string;
  panel: 'older' | 'recent';
  startMs: number;
  phase: number;
  history: ReturnType<GrantHistory['open']>['history'];
  decisions: Offer[];
  events: (Quote & { action: string; side: string })[];
};
type Fork = ReturnType<typeof jointForks>['rows'][number];
const delayed = ['delay', 'delayHalf'] as const;
const main = ['direct', ...delayed];
const key = (scenario: string, start: number, at?: number) => [scenario, start, at].join();

/** Reconstruct the development book used at each signing time. Off-hour quotes use the
 * verified intermediate pool only at that instant. The historical paths stay hourly.
 */
function development() {
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  assert.equal(panels.recent.timestamps.at(-1), Date.UTC(2026, 11, 16, 6));
  const { fees, quarter } = smartTenForwardObservation();
  const extra = ['Timing', 'Six', 'Eight'].map(
    (name) =>
      JSON.parse(readFileSync('tests/fixtures/bot-trading/xorDaiSmart' + name + '20261216.json', 'utf8')).quarter
  );
  const { pools } = smartIntrahour(15, ...extra, smartNineForwardObservation().quarter, quarter);
  const costs: CapacityCosts = {
    buyFee: units(fees.networkFeeXor),
    sellFee: units(fees.sellNetworkFeeXor),
    buyRate: units(fees.swapFeePercent),
    sellRate: units(fees.sellSwapFeePercent),
    slip: 5n * 10n ** 17n,
  };
  return { panels, pools, costs };
}

/** No receipt, outcome, scenario depth or later book enters the opening calculation. */
function visible(t: Pick<Trace, 'panel' | 'startMs' | 'history'>, d: Offer, data: ReturnType<typeof development>) {
  const m = data.panels[t.panel],
    offset = d.at % HOUR;
  const i = m.timestamps.indexOf(d.at - offset),
    start = m.timestamps.indexOf(t.startMs);
  assert(start >= PRIOR && i >= start && i < start + HOURS - 24);
  const xs = m.xorReserves.slice(i - PRIOR, i + 1),
    ts = m.tokenReserves.slice(i - PRIOR, i + 1);
  const current = offset ? data.pools.get(d.at) : [xs[PRIOR], ts[PRIOR]];
  assert(current && d.elapsedMs === (offset || HOUR));
  const [x, tokens] = current;
  const { costs } = data,
    input = BigInt(d.input),
    prior = offset ? PRIOR : PRIOR - 1;
  const lotCap = openingCap(m.closeUnits[start]);
  assert.equal(trailingBid(input, x, tokens, costs), BigInt(d.minimum), 'Wrong opening minimum');
  assert.equal(trailingBid(input, xs[prior], ts[prior], costs), BigInt(d.prior), 'Wrong comparison quote');
  assert.equal(trailingBid(input, xs[prior - 1], ts[prior - 1], costs), BigInt(d.earlier));
  assert.equal(d.timing.state, entryState(d, costs.slip));
  assert.equal(bidRisk(d.at, t.history).estimateMs, d.estimateMs);
  assert(BigInt(d.fee) === costs.buyFee && BigInt(d.minimum) <= lotCap && input <= BigInt(d.limit!));
  const terms = {
    x,
    t: tokens,
    costs,
    available: units('2'),
    ceiling: input,
    maximum: input,
    lotCap,
    opening: true,
    gain: 0n,
    limitBps: 500n,
    remainingMs: t.startMs + HOURS * HOUR - d.at,
  };
  return { xs, ts, terms };
}

/** Identify the first unmet gate. Both exit depths must qualify even on the full-depth calendar. */
export function entryGate(state: string, falling: boolean, score?: Forecast) {
  if (!['quiet', 'pause'].includes(state)) return 'state';
  if (falling) return 'falling';
  assert(score, 'Missing eligible forecast');
  if (!score.examples) return 'examples';
  if (!score.add && score.fillBps <= 5000) return 'access';
  const checks = [score.full, score.half];
  if (checks.some((d) => BigInt(d.cash) < 0n)) return 'cash';
  if (checks.some((d) => 2 * d.stressSold <= d.paths)) return 'forced';
  if (checks.some((d) => d.days < 2)) return 'days';
  // Stored cash and access are truncated. The actual decision uses the integer numerators.
  return score.add ? 'signal' : 'cash';
}

/** Price the original delayed Screen support, including skipped gates and signed positions.
 * Shadow forecasts on ineligible quotes never change the predeclared decision.
 */
function originalPrediction(t: Trace, d: Offer, data: ReturnType<typeof development>) {
  const { xs, ts, terms } = visible(t, d, data);
  const choice = reboundOpening('rebound', d, xs, ts, terms);
  const score = 'rebound' in choice ? choice.rebound : undefined;
  const held = BigInt(d.minimum),
    input = BigInt(d.input);
  const gate = d.admitted ? 'signed' : entryGate(d.timing.state, held < BigInt(d.prior), score);
  assert.equal(gate === 'signal', !!score?.add);
  const access = bidAccess(input, held, terms, xs, ts, d.elapsedMs, d.estimateMs);
  const { buyFee, sellFee, sellRate } = terms.costs;
  const position = {
    held,
    cost: input + buyFee,
    fee: sellFee,
    available: terms.available - buyFee,
    sellRate,
    remainingMs: terms.remainingMs,
  };
  const depth = t.scenario === 'delay' ? 1n : 2n;
  const estimate = recoveryDepth(expiryBook(position, xs, ts, depth), position, access, buyFee);
  const fillBps = Number((10000n * access.fill) / (access.fill + access.missed));
  if (score) {
    assert.equal(score.fillBps, fillBps);
    assert.deepEqual(depth === 1n ? score.full : score.half, estimate);
  }
  return { gate, signal: gate === 'signal', evaluated: !!score, state: d.timing.state, fillBps, estimate };
}

/** The first stale bid loses its fee even when a replacement wins. A sale recovery must
 * close the same lot after a paid sale miss. Open inventory stays debited through expiry.
 */
export function addedReceipt(q: Quote, t: Parameters<typeof firstCash>[1]) {
  const ordered = [...t.fills, ...t.failed].sort((a, b) => a.timestamp - b.timestamp);
  const buy = ordered[0];
  assert(buy && buy.side === 'buy' && buy.quotedAt === q.at && units(buy.fee) === BigInt(q.fee));
  assert(buy.timestamp >= q.at && buy.timestamp <= q.at + HOUR);
  const stale = 'reason' in buy;
  const close = t.fills.find((r) => r.side === 'sell' && !r.partial);
  const failedSales: number[] = [];
  let cash = -units(buy.fee),
    held = 0n;
  if (!stale) {
    assert(units(buy.input) === BigInt(q.input) && units(buy.output) >= BigInt(q.minimum));
    held = units(buy.output);
    cash -= units(buy.input);
    for (const r of ordered.slice(1)) {
      assert.equal(r.side, 'sell');
      cash -= units(r.fee);
      if ('reason' in r) {
        if (units(r.fee) > 0n) failedSales.push(r.timestamp);
        continue;
      }
      held -= units(r.input);
      cash += units(r.output);
      assert(held >= 0n && !!r.partial === held > 0n);
      if (!held) break;
    }
    assert.equal(held === 0n, !!close);
    if (close) assert.equal(cash, units(close.roundTripNetXor!));
  }
  const open = held > 0n,
    profit = !open && cash > 0n;
  if (buy.timestamp === q.at + HOUR) assert.deepEqual(firstCash(q, t), { cash, stale, profit, open });
  const outcome = stale ? 'stale' : open ? 'open' : profit ? 'won' : cash < 0n ? 'lost' : 'flat';
  return {
    outcome,
    actualXor: xor(cash),
    bidReceipt: buy.timestamp,
    closeAt: stale ? null : (close?.timestamp ?? null),
    failedSales: failedSales.length,
    failedAt: failedSales,
    staleThenWon: stale && !!close && units(close.roundTripNetXor!) > 0n,
  };
}

type Label = Pick<Fork, 'outcome' | 'actualXor' | 'closeAt' | 'failedSales'> & {
  bidReceipt: number;
  staleThenWon: boolean;
};
type Result = Label & { start: number; at: number };
type Row = Result & ReturnType<typeof originalPrediction> & { scenario: string; phase: number; panel: string };

/** Quote-level counts and distinct wall-clock hours. Never add overlapping single-bid cash. */
export function entryResults(rows: readonly Result[]) {
  const unique = (times: number[]) => new Set(times.map((at) => Math.floor(at / HOUR))).size;
  const count = (status: string) => rows.filter((r) => r.outcome === status).length;
  const wins = rows.filter((r) => r.outcome === 'won');
  const failed = rows.filter((r) => r.failedSales > 0);
  const recovered = failed.filter((r) => r.outcome === 'won');
  const receipts = (items: readonly Result[]) => unique(items.flatMap((r) => (r.closeAt === null ? [] : [r.closeAt])));
  return {
    quotes: rows.length,
    starts: new Set(rows.map((r) => r.start)).size,
    quoteHours: unique(rows.map((r) => r.at)),
    bidReceiptHours: unique(rows.map((r) => r.bidReceipt)),
    stale: count('stale'),
    filled: rows.length - count('stale'),
    saleReceiptHours: receipts(rows),
    won: wins.length,
    wonStarts: new Set(wins.map((r) => r.start)).size,
    wonHours: receipts(wins),
    lost: count('lost'),
    flat: count('flat'),
    open: count('open'),
    failedSales: failed.reduce((s, r) => s + r.failedSales, 0),
    failedSaleLots: failed.length,
    profitableRecoveries: recovered.length,
    recoveryReceiptHours: receipts(recovered),
    staleThenWon: rows.filter((r) => r.staleThenWon).length,
  };
}

/** Use every projected path, including no-sale paths. Natural recovery is conditional
 * on historical failures, while forced recovery uses every origin as the denominator.
 */
function projection(rows: readonly Row[]) {
  const sum = (k: 'paths' | 'sold' | 'failed' | 'recovered' | 'stressSold' | 'attempts') =>
    rows.reduce((n, r) => n + r.estimate[k], 0);
  const mean = (k: 'cash' | 'stressCash') =>
    rows.length ? xor(rows.reduce((n, r) => n + BigInt(r.estimate[k]), 0n) / BigInt(rows.length)) : null;
  const paths = sum('paths'),
    failed = sum('failed'),
    recovered = sum('recovered'),
    forced = sum('stressSold');
  return {
    paths,
    naturalSold: sum('sold'),
    failedPaths: failed,
    failedAttempts: sum('attempts'),
    naturalRecovered: recovered,
    naturalRate: failed ? recovered / failed : null,
    forcedRecovered: forced,
    forcedRate: paths ? forced / paths : null,
    meanCashXor: mean('cash'),
    meanForcedCashXor: mean('stressCash'),
    observed: entryResults(rows),
  };
}

/** Select just the earliest positive signal per idle start. Later alternatives are
 * diagnostics only, including the case where an initial stale bid masks a later win.
 */
export function entryCoverage(rows: readonly Row[]) {
  const groups = Map.groupBy(rows, (r) => r.start);
  const first: Row[] = [],
    later: Row[] = [];
  let earlierWins = 0,
    laterWins = 0,
    staleThenLaterWin = 0;
  for (const group of groups.values()) {
    const ordered = group.sort((a, b) => a.at - b.at);
    assert.equal(new Set(ordered.map((r) => r.at)).size, ordered.length);
    const [head, ...tail] = ordered.filter((r) => r.signal);
    if (!head) continue;
    first.push(head);
    later.push(...tail);
    if (ordered.some((r) => r.at < head.at && r.outcome === 'won')) earlierWins++;
    if (ordered.some((r) => r.at > head.at && r.outcome === 'won')) {
      laterWins++;
      if (head.outcome === 'stale') staleThenLaterWin++;
    }
  }
  return {
    all: projection(rows),
    signals: projection(rows.filter((r) => r.signal)),
    firstSignal: projection(first),
    laterSignals: projection(later),
    earlierWins,
    laterWins,
    staleThenLaterWin,
    byGate: Object.fromEntries([...Map.groupBy(rows, (r) => r.gate)].map(([g, s]) => [g, entryResults(s)])),
  };
}

/** Original inactive grants are paired by exact quote. Actual signed Screen positions
 * form a separate reference and can never be counted as new coverage.
 */
function originals(traces: Trace[], data: ReturnType<typeof development>) {
  const bytes = readFileSync('docs/reports/smart-joint/forks.json');
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    '2032eb10636550f0dd8ba1eea15891ee74bbb12ed336b0fe31df766d8d2aaaa4'
  );
  const forks: ReturnType<typeof jointForks> = JSON.parse(bytes.toString('utf8'));
  const index = new Map(forks.rows.map((r) => [key(r.scenario, r.start, r.at), r]));
  assert.equal(index.size, forks.rows.length);
  const rows: Row[] = [];
  for (const scenario of delayed) {
    const sample = traces.filter((t) => t.scenario === scenario);
    assert.equal(sample.length, 117);
    for (const t of sample) {
      const first = t.events[0];
      const offers = t.decisions.filter((d) => d.action === 'opening' && (!first || d.at === first.at));
      if (first) assert.equal(offers.length, 1);
      for (const d of offers) {
        assert(!d.rebound && !!d.admitted === !!first);
        const prediction = originalPrediction(t, d, data);
        const base = { scenario, panel: t.panel, start: t.startMs, phase: t.phase, at: d.at, ...prediction };
        if (first) {
          assert.partialDeepStrictEqual(first, {
            side: 'buy',
            action: 'submit',
            input: d.input,
            minimum: d.minimum,
            fee: d.fee,
          });
          rows.push({ ...base, ...addedReceipt(d, t) });
          continue;
        }
        const id = key(scenario, t.startMs, d.at),
          fork = index.get(id);
        assert(fork && index.delete(id), 'Missing idle fork');
        assert.deepEqual(
          [t.phase, t.panel, d.input, d.minimum, d.fee],
          [fork.phase, fork.panel, fork.input, fork.minimum, fork.fee]
        );
        const { outcome, actualXor, closeAt, failedSales } = fork;
        rows.push({ ...base, outcome, actualXor, closeAt, failedSales, bidReceipt: d.at + HOUR, staleThenWon: false });
      }
    }
  }
  assert(!index.size, 'Unmatched fork');
  const summary = delayed.flatMap((scenario) =>
    [false, true].map((daily) => {
      const approvals = traces.filter((t) => t.scenario === scenario && (daily || !t.phase));
      assert.equal(approvals.length, daily ? 117 : 10);
      const idle = approvals.filter((t) => !t.events.length).length;
      const sample = rows.filter((r) => r.scenario === scenario && (daily || !r.phase));
      const signed = projection(sample.filter((r) => r.gate === 'signed'));
      const coverage = entryCoverage(sample.filter((r) => r.gate !== 'signed'));
      assert.equal(signed.observed.quotes + idle, approvals.length);
      return {
        scenario,
        daily,
        approvals: approvals.length,
        idle,
        noProposal: idle - coverage.all.observed.starts,
        signed,
        ...coverage,
      };
    })
  );
  return { summary, rows };
}

/** Recover the pre-overlay Screen admission from the original action. Recompute every
 * recorded extra opening from the quote prefix, never the inclusion or sale book.
 */
function checkedArm(root: string, arm: ReboundMode, screen: Trace[], data: ReturnType<typeof development>) {
  const traces: Trace[] = JSON.parse(reboundFiles(root, arm).fills);
  assert.equal(traces.length, screen.length);
  const prior = new Map(screen.map((t) => [key(t.scenario, t.startMs), t]));
  const histories = new GrantHistory();
  const additions: (Quote &
    ReturnType<typeof addedReceipt> & {
      arm: ReboundMode;
      scenario: string;
      panel: string;
      phase: number;
      start: number;
      screenAt: number | null;
      timing: 'extra' | 'earlier' | 'same' | 'later';
      matched: boolean;
      sameHistory: boolean;
      forecast: Forecast;
    })[] = [];
  let proposals = 0,
    evaluated = 0;
  for (const t of traces.sort((a, b) => a.startMs - b.startMs)) {
    const { scenario, panel, phase, startMs: start } = t;
    const id = key(scenario, start),
      original = prior.get(id);
    assert(t.arm === arm && original && prior.delete(id) && original.panel === panel && original.phase === phase);
    const state = histories.open(panel, phase, scenario, start);
    assert.deepEqual(t.history, state.history, 'Changed opening history');
    const order = t.events[0];
    for (const d of t.decisions) {
      if (d.action !== 'opening' || !d.timing || (order && d.at > order.at)) {
        assert(!d.rebound, 'Misplaced opening forecast');
        continue;
      }
      proposals++;
      const { xs, ts, terms } = visible(t, d, data);
      const { rebound, ...offer } = d;
      const action = 'unwind' in offer ? offer.unwind.decision : undefined;
      const admitted = action === 'retain' || action === 'advance';
      const decision = reboundOpening(arm, { ...offer, admitted }, xs, ts, terms);
      assert.equal(d.admitted, decision.admitted, 'Changed opening decision');
      assert.deepEqual(rebound, 'rebound' in decision ? decision.rebound : undefined, 'Changed visible forecast');
      if (!rebound) continue;
      evaluated++;
      if (!rebound.add) continue;
      assert(!admitted && order && d.admitted);
      assert.partialDeepStrictEqual(order, {
        side: 'buy',
        action: 'submit',
        at: d.at,
        input: d.input,
        minimum: d.minimum,
        fee: d.fee,
      });
      const first = original.events[0];
      const screenAt = first?.at ?? null;
      const timing = screenAt === null ? 'extra' : d.at < screenAt ? 'earlier' : d.at === screenAt ? 'same' : 'later';
      const matched = original.decisions.some(
        (q) =>
          q.action === 'opening' &&
          !q.admitted &&
          q.at === d.at &&
          q.input === d.input &&
          q.fee === d.fee &&
          q.minimum === d.minimum
      );
      additions.push({
        arm,
        scenario,
        panel,
        phase,
        start,
        at: d.at,
        screenAt,
        timing,
        matched,
        sameHistory: isDeepStrictEqual(original.history, t.history),
        input: d.input,
        minimum: d.minimum,
        fee: d.fee,
        forecast: rebound,
        ...addedReceipt(d, t),
      });
    }
    state.close({ fills: t.fills, failedFills: t.failed });
  }
  assert(!prior.size);
  const summary = main.flatMap((scenario) =>
    [false, true].map((daily) => {
      const sample = additions.filter((r) => r.scenario === scenario && (daily || !r.phase));
      const extra = sample.filter((r) => r.timing === 'extra');
      return {
        scenario,
        daily,
        ...entryResults(sample),
        extra: entryResults(extra),
        earlier: sample.filter((r) => r.timing === 'earlier').length,
        later: sample.filter((r) => r.timing === 'later').length,
        same: sample.filter((r) => r.timing === 'same').length,
        failureHours: new Set(sample.flatMap((r) => r.failedAt)).size,
        byTiming: Object.fromEntries([...Map.groupBy(sample, (r) => r.timing)].map(([k, v]) => [k, entryResults(v)])),
      };
    })
  );
  return { arm, traces: traces.length, proposals, evaluated, added: additions.length, summary, additions };
}

/** Produce diagnostics from stored ledgers without running a strategy or modifying its inputs. */
export function reboundEntry(root: string) {
  const data = development();
  const screen: Trace[] = JSON.parse(reboundFiles(root, 'screen').fills);
  assert(screen.length === 441 && screen.every((t) => t.arm === 'screen'));
  return { ...originals(screen, data), checked: MODES.map((arm) => checkedArm(root, arm, screen, data)) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected a scored study directory');
  process.stdout.write(JSON.stringify(reboundEntry(process.argv[2]), null, 2) + '\n');
}
