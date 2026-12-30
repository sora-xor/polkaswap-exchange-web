/** Post-score access and calibration check. Uses later books only inside a scored development account.
 * node --import tsx scripts/bots/smart-bid-access.ts <fills.json>
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import type { QuantFailedFill, QuantFill } from '@/features/bot-trading/quant-loop';
import type { bidPlan } from './smart-bid-model';
import type { CadenceEvent } from './smart-cadence-rule';
import { quotedCredit } from './smart-cadence-audit';
import { delayedWindow } from './smart-regime-idle';
import {
  boundedMarket,
  CAPITAL,
  HOUR,
  HOURS,
  panelDigest,
  PRIOR,
  units,
  validationCandidate,
  xor,
} from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';
import { launchReview } from './super-smart-forward';

type Quote = Pick<CadenceEvent, 'at' | 'minimum' | 'input' | 'fee'>;
type Gate = Quote & {
  action: string;
  admitted: boolean;
  decision: 'keep' | 'add' | 'defer';
  incumbent: boolean;
  plan: ReturnType<typeof bidPlan>;
};
type Trace = {
  startMs: number;
  phase: number;
  scenario: string;
  panel: 'older' | 'recent';
  arm: string;
  decisions: Gate[];
  events: CadenceEvent[];
  fills: QuantFill[];
  failed: QuantFailedFill[];
};
type Pool = { x: bigint; t: bigint };
type Review = { buyRate: bigint; lotCap: bigint; impact: bigint; hoursLeft: number };

/** Match the replay's 36-decimal notional and price, then round up to an 18-decimal DAI lot. */
export function openingCap(price36: bigint) {
  assert(price36 > 0n);
  const scale = 10n ** 18n;
  const lot36 = (CAPITAL * scale * 10n ** 36n) / price36;
  return (lot36 + scale - 1n) / scale;
}

/** Independently reprice a signed bid and a hypothetical one-hour recheck. This is a
 * capacity and price comparison. It does not assert a fresh strategy signal would exist.
 */
export function observedAccess(order: Quote, books: readonly Pool[], r: Review) {
  assert(books.length === 3 && r.hoursLeft > 24 && r.lotCap > 0n && r.impact > 0n && r.impact <= 5n);
  const input = BigInt(order.input);
  const quote = ({ x, t }: Pool, slip = 50n) => quotedCredit('buy', input, x, t, r.buyRate, slip);
  const minimum = BigInt(order.minimum),
    one = quote(books[1]),
    two = quote(books[2]);
  assert(minimum > 0n && minimum <= r.lotCap && quote(books[0]) === minimum, 'Wrong signed price');
  const net = (input * (10n ** 20n - r.buyRate)) / 10n ** 20n;
  const recheck =
    r.hoursLeft > 25 &&
    one >= minimum &&
    quote(books[1], 0n) <= r.lotCap &&
    10000n * net <= 85n * r.impact * (books[1].x + net);
  return {
    stale: one < minimum,
    now: one >= minimum && one <= r.lotCap,
    later: recheck && two >= one && two <= r.lotCap,
    lostToStaleness: recheck && two < one,
  };
}

/** Spendable change on the first submission alone. End on a stale buy, the first
 * completed sale, or expiry. A subsequent purchase cannot rescue the first result.
 */
export function firstCash(order: Quote, trace: Pick<Trace, 'fills' | 'failed'>) {
  const records = [...trace.fills, ...trace.failed].sort((a, b) => a.timestamp - b.timestamp);
  const buy = records[0];
  assert(
    buy &&
      buy.side === 'buy' &&
      buy.quotedAt === order.at &&
      buy.timestamp === order.at + HOUR &&
      units(buy.fee) === BigInt(order.fee),
    'Wrong first receipt'
  );
  let cash = -units(buy.fee);
  if ('reason' in buy) {
    assert.equal(buy.reason, 'slippage', 'Unexpected forced buy failure');
    return { cash, stale: true, profit: false, open: false };
  }
  assert(units(buy.input) === BigInt(order.input) && units(buy.output) >= BigInt(order.minimum));
  cash -= units(buy.input);
  let held = units(buy.output);
  for (const r of records.slice(1)) {
    assert(r.side === 'sell');
    cash -= units(r.fee);
    if ('reason' in r) continue;
    held -= units(r.input);
    cash += units(r.output);
    assert(held >= 0n && Boolean(r.partial) === held > 0n);
    if (!held) return { cash, stale: false, profit: cash > 0n, open: false };
  }
  return { cash, stale: false, profit: false, open: true };
}

type Observation = ReturnType<typeof observedAccess> & { gate: Gate; receipt?: ReturnType<typeof firstCash> };
/** No synthetic transaction labels for unsubmitted quotes. Unknown timing gets no probability.
 * Give each distinct hour equal weight in a second Brier score to expose repeated outcomes.
 */
export function accessSummary(rows: readonly Observation[], half: boolean) {
  const labeled = rows.filter((r) => r.receipt);
  const predictions = labeled.flatMap(({ receipt, gate }) => {
    const { plan, at } = gate;
    if (!receipt || plan.status === 'unknown') return [];
    const depth = half ? plan.half : plan.full;
    const mass = plan.pairs.length;
    assert(mass >= 3 && depth.paths > 0);
    const stale = plan.pairs.filter((p) => p.now === 'stale').length / mass;
    const profit = (plan.pairs.filter((p) => p.now === 'fill').length * depth.sold) / (mass * depth.paths);
    return [{ at, stale, profit, receipt }];
  });
  const scores = (key: 'stale' | 'profit') => {
    if (!predictions.length) return null;
    const error = (p: (typeof predictions)[number]) => (p[key] - Number(p.receipt[key])) ** 2;
    const groups = Object.values(Object.groupBy(predictions, (p) => String(p.at)));
    return {
      n: predictions.length,
      hours: groups.length,
      forecast: predictions.reduce((s, p) => s + p[key], 0) / predictions.length,
      observed: predictions.filter((p) => p.receipt[key]).length / predictions.length,
      brier: predictions.reduce((s, p) => s + error(p), 0) / predictions.length,
      hourWeightedBrier:
        groups.reduce((s, g) => s + g!.reduce((a, p) => a + error(p), 0) / g!.length, 0) / groups.length,
    };
  };
  return {
    quotes: rows.length,
    hours: new Set(rows.map((r) => r.gate.at)).size,
    unknown: rows.filter((r) => r.gate.plan.status === 'unknown').length,
    nowOnly: rows.filter((r) => r.now && !r.later).length,
    both: rows.filter((r) => r.now && r.later).length,
    laterOnly: rows.filter((r) => !r.now && r.later).length,
    neither: rows.filter((r) => !r.now && !r.later).length,
    staleRecheck: rows.filter((r) => r.lostToStaleness).length,
    submitted: labeled.length,
    failed: labeled.filter((r) => r.receipt!.stale).length,
    profitable: labeled.filter((r) => r.receipt!.profit).length,
    open: labeled.filter((r) => r.receipt!.open).length,
    firstCashXor: xor(labeled.reduce((s, r) => s + r.receipt!.cash, 0n)),
    stale: scores('stale'),
    profit: scores('profit'),
  };
}

type Alternative = { at: number; now: boolean; later: boolean; exit?: number; nextExit?: number };

/** Count each unfilled account once. Check each unsigned price in isolation at
 * the same principal, with perfect sale timing and no credit for an unsold lot.
 */
export function missedAccess(rows: readonly Alternative[][]) {
  const quotes = rows.flat();
  const possible = quotes.filter((q) => q.exit !== undefined);
  return {
    sessions: rows.length,
    noQuote: rows.filter((g) => !g.length).length,
    noFill: rows.filter((g) => g.length && !g.some((q) => q.now)).length,
    noExit: rows.filter((g) => g.some((q) => q.now) && g.every((q) => q.exit === undefined)).length,
    possible: rows.filter((g) => g.some((q) => q.exit !== undefined)).length,
    possibleAfterRecheck: rows.filter((g) => g.some((q) => q.nextExit !== undefined)).length,
    onlyNow: rows.filter((g) => g.some((q) => q.exit !== undefined) && g.every((q) => q.nextExit === undefined)).length,
    uniqueQuotes: new Set(possible.map((q) => q.at)).size,
    uniqueFirstSales: new Set(possible.map((q) => q.exit)).size,
  };
}

/** Use only verified development panels. Check the actual receipt against the reconstructed book
 * before using it to score the one-hour forecast, separating rejections and changed submissions.
 */
export function assessAccess(file: string) {
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const strategy = validationCandidate('smart-v22');
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  const traces: Trace[] = JSON.parse(readFileSync(file, 'utf8'));
  const reviews = new Map<number, bigint>();
  return ['delay', 'delayHalf'].map((scenario) => {
    const half = scenario === 'delayHalf';
    const sessions = traces.filter((t) => t.scenario === scenario);
    assert.equal(sessions.length, 117);
    assert.equal(new Set(sessions.map((t) => t.startMs)).size, 117);
    const missed: { idle: Alternative[][]; feeOnly: Alternative[][] } = { idle: [], feeOnly: [] };
    const costs = {
      buyRate: units(rates.swapFeePercent),
      sellRate: units(rates.sellSwapFeePercent),
      sellFee: units(rates.sellNetworkFeeXor),
    };
    const decisions = sessions.flatMap((t) => {
      const m = panels[t.panel],
        start = m.timestamps.indexOf(t.startMs);
      assert(t.arm === 'bid' && start >= PRIOR && start + HOURS <= m.timestamps.length);
      if (!reviews.has(t.startMs)) {
        const review = launchReview(boundedMarket(m, start - PRIOR, start + 1), strategy, rates);
        assert(review.impactLimit);
        const limit = BigInt(review.impactLimit);
        reviews.set(t.startMs, limit > 5n ? 5n : limit);
      }
      const impact = reviews.get(t.startMs)!;
      const lotCap = openingCap(m.closeUnits[start]);
      const orders = t.events.filter((e) => e.action === 'submit');
      const gates = t.decisions.filter((d) => d.action === 'opening');
      assert.equal(gates.filter((g) => g.admitted).length, Number(!!orders.length));
      const excluded: Alternative[] = [];
      if (!t.fills.length) missed[orders.length ? 'feeOnly' : 'idle'].push(excluded);
      return gates.map((gate) => {
        const at = start + (gate.at - t.startMs) / HOUR;
        const hoursLeft = start + HOURS - at;
        assert(m.timestamps[at] === gate.at && at >= start && hoursLeft > 24 && gate.plan);
        const books = [0, 1, 2].map((i) => ({ x: m.xorReserves[at + i], t: m.tokenReserves[at + i] }));
        const prices = observedAccess(gate, books, { hoursLeft, impact, lotCap, buyRate: units(rates.swapFeePercent) });
        if (!gate.admitted) {
          if (!t.fills.length) {
            const remaining = Array.from({ length: hoursLeft }, (_, i) => ({
              x: m.xorReserves[at + i],
              t: m.tokenReserves[at + i],
            }));
            const sale = (lag: 0 | 1) => {
              const minimum = String(
                quotedCredit('buy', BigInt(gate.input), books[lag].x, books[lag].t, costs.buyRate, 50n)
              );
              const path = delayedWindow({ ...gate, minimum }, remaining.slice(lag), half ? 2n : 1n, costs);
              return path.status === 'possible' ? gate.at + (lag + path.receipt) * HOUR : undefined;
            };
            excluded.push({
              at: gate.at,
              now: prices.now,
              later: prices.later,
              exit: prices.now ? sale(0) : undefined,
              nextExit: prices.later ? sale(1) : undefined,
            });
          }
          return { gate, ...prices };
        }
        const order = orders[0];
        assert(
          order.side === 'buy' &&
            order.at === gate.at &&
            order.input === gate.input &&
            order.minimum === gate.minimum &&
            order.fee === gate.fee,
          'Unmatched first order'
        );
        const receipt = firstCash(gate, t);
        assert.equal(receipt.stale, prices.stale);
        if (!receipt.stale) {
          const filled = t.fills.find((f) => f.quotedAt === gate.at);
          assert(filled && filled.side === 'buy');
          assert.equal(
            units(filled.output),
            quotedCredit('buy', BigInt(gate.input), books[1].x, books[1].t, units(rates.swapFeePercent), 50n)
          );
          assert.equal(prices.now, units(filled.output) <= lotCap);
        }
        return { gate, ...prices, receipt };
      });
    });
    const by = (key: (o: Observation) => string) =>
      Object.fromEntries(
        Object.entries(Object.groupBy(decisions, key)).map(([k, group]) => [k, accessSummary(group!, half)])
      );
    return {
      scenario,
      all: accessSummary(decisions, half),
      unsigned: { idle: missedAccess(missed.idle), feeOnly: missedAccess(missed.feeOnly) },
      action: by(({ gate: g }) => (g.decision === 'keep' ? (g.admitted ? 'retained' : 'rejected') : g.decision)),
      state: by(({ gate }) => gate.plan.signal.state),
    };
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3);
  process.stdout.write(JSON.stringify(assessAccess(process.argv[2]), null, 2) + '\n');
}
