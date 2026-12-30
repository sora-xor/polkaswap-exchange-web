/**
 * Independent post-score audit of submitted slices and whole sales. Run
 * node --import tsx scripts/bots/smart-unwind-partials.ts STUDY_DIRECTORY > STUDY_DIRECTORY/partials.json
 *
 * For each submitted slice, price the entire then-remaining lot against the very
 * same quote and receipt pools. The whole-sale alternative checks impact and
 * signed execution only. It does not assume the strategy would have signed, or
 * simulate later decisions if it failed. Never sum overlapping alternatives.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import early from '../../tests/fixtures/bot-trading/xorDaiSmartTiming20261216.json';
import middle from '../../tests/fixtures/bot-trading/xorDaiSmartSix20261216.json';
import fourth from '../../tests/fixtures/bot-trading/xorDaiSmartEight20261216.json';
import { codec } from '@/features/bot-trading/amounts';
import type { saleEpisodes } from './smart-retry-audit';
import { smartIntrahour } from './smart-intrahour';
import { HOUR, HOURS, panelDigest, units, xor } from './smart-validation-replay';
import { comparisonPanels, smartNineForwardObservation, smartTenForwardObservation } from './super-smart-compare';

const RATE = 10n ** 20n;
const arms = ['screen', 'split', 'unwind'] as const;
const main = ['direct', 'delay', 'delayHalf'];
const stresses = [...main, 'half', 'quarter', 'thin', 'fees', 'failure', 'delayHeadroom', 'mixed'];
type Trace = Parameters<typeof saleEpisodes>[0] & {
  decisions: {
    at: number;
    action: string;
    admitted?: boolean;
    unwind?: { reason: string; input?: string; first?: string; last?: string; surplus?: string };
  }[];
};
type Costs = { buyFee: bigint; sellFee: bigint; buyRate: bigint; sellRate: bigint };
type Pool = { x: bigint; t: bigint };
type Outcome = 'filled' | 'slippage' | 'failed' | 'pending';
type ReadPool = (at: number) => Pool;
const utc = (ms: number) => new Date(ms).toISOString();

/** Independent schedule reconstruction. Mixed delays alternate by UTC date, not grant age. */
function schedule(scenario: string, at: number) {
  const match = /^quote(0|15|30|45)lag(0|15|30|45|60)$/.exec(scenario);
  assert(match || stresses.includes(scenario), 'Unknown execution scenario');
  const minute = HOUR / 60;
  assert(at % HOUR === Number(match?.[1] ?? 0) * minute, 'Mismatched signing minute');
  const delayed = scenario.startsWith('delay') || (scenario === 'mixed' && Math.floor(at / (24 * HOUR)) % 2 === 0);
  const depth =
    scenario === 'delayHalf' || scenario === 'half'
      ? 50n
      : scenario === 'quarter'
        ? 25n
        : scenario === 'thin'
          ? 14n
          : 100n;
  return {
    depth,
    receipt: at + (match ? Number(match[2]) * minute : delayed ? HOUR : 0),
    haircut: scenario === 'delayHeadroom' ? 25n : 50n,
  };
}

/** Apply depth before placing all previously sold DAI on this observed book, once. */
function depleted(pool: Pool, depth: bigint, sold: bigint) {
  const x = (pool.x * depth) / 100n,
    t = (pool.t * depth) / 100n;
  assert(x > 0n && t > 0n && sold >= 0n);
  return { x: (x * t) / (t + sold), t: t + sold };
}

/** Round pool charges on input for buys and on output for sales. A failed transaction pays only the network. */
function quote({ x, t }: Pool, buy: boolean, input: bigint, rate: bigint, bps: bigint) {
  assert(x > 0n && t > 0n && input > 0n && rate >= 0n && rate < RATE);
  const keep = (n: bigint) => (n * (RATE - rate)) / RATE;
  const paid = buy ? keep(input) : input;
  const gross = (paid * (buy ? t : x)) / ((buy ? x : t) + paid);
  const net = buy ? gross : keep(gross);
  return { out: (net * (10000n - bps)) / 10000n, poolFee: buy ? input - paid : gross - net };
}

/** Value a counterfactual sale. An impact-blocked quote cannot spend a fee or earn proceeds. */
function sale(
  input: bigint,
  book: Pool,
  inclusion: Pool | undefined,
  rate: bigint,
  haircut: bigint,
  fee: bigint,
  forced: boolean
) {
  const minimum = quote(book, false, input, rate, 50n).out;
  const receipt = inclusion && quote(inclusion, false, input, rate, haircut).out;
  const impactAllowed = 19n * input <= book.t;
  const status: Outcome =
    receipt === undefined ? 'pending' : forced ? 'failed' : receipt < minimum ? 'slippage' : 'filled';
  return {
    minimumXor: xor(minimum),
    receiptQuoteXor: receipt === undefined ? null : xor(receipt),
    impactAllowed,
    status: impactAllowed ? status : ('blocked' as const),
    cashXor: !impactAllowed || status === 'pending' ? null : xor((status === 'filled' ? receipt! : 0n) - fee),
  };
}

/** Match every order and receipt in chronological order. Failed partial orders have
 * no partial flag, so recover their identity from pre-submission DAI inventory.
 */
export function auditSlices(trace: Trace, costs: Costs, read: ReadPool) {
  const { arm, scenario, startMs, phase } = trace;
  const last = startMs + (HOURS - 1) * HOUR;
  const orders = trace.events.filter((e) => e.action === 'submit');
  const receipts = [...trace.fills, ...trace.failed].sort((a, b) => a.timestamp - b.timestamp);
  assert(orders.length === receipts.length || orders.length === receipts.length + 1, 'Unmatched submission');
  const partials: {
    at: number;
    receiptAt: number | null;
    soldBeforeDai: string;
    heldDai: string;
    inputDai: string;
    feeXor: string;
    paidFeeXor: string;
    poolFeeXor: string;
    actual: ReturnType<typeof sale>;
    whole: ReturnType<typeof sale>;
    cashBeforeXor: string;
    sameBookSplitCashXor: string | null;
    sameBookDeltaXor: string | null;
  }[] = [];
  let held = 0n,
    original = 0n,
    cash = 0n,
    network = 0n,
    poolFees = 0n;
  let sales = 0,
    failedSales = 0,
    buys = 0;
  for (const [i, e] of orders.entries()) {
    const buy = e.side === 'buy';
    const input = codec(e.input),
      fee = codec(e.fee),
      signed = codec(e.minimum);
    assert(
      Number.isSafeInteger(e.at) && e.at >= startMs && e.at <= last && (!i || e.at > receipts[i - 1].timestamp),
      'Overlapping or out-of-grant order'
    );
    assert(
      input > 0n && signed > 0n && fee > 0n && (buy ? held === 0n : e.side === 'sell' && input <= held),
      'Invalid inventory'
    );
    const base = buy ? costs.buyFee : costs.sellFee;
    assert.equal(fee, scenario === 'fees' && e.at > startMs ? (5n * base + 3n) / 4n : base, 'Unexpected network fee');
    assert(network + fee <= units('2'), 'Exhausted fee budget');
    const { depth, receipt, haircut } = schedule(scenario, e.at);
    const pool = (at: number) => (buy ? read(at) : depleted(read(at), depth, original - held));
    const book = pool(e.at);
    const inclusion = receipt <= last ? pool(receipt) : undefined;
    const rate = buy ? costs.buyRate : costs.sellRate;
    assert.equal(quote(book, buy, input, rate, 50n).out, signed, 'Signed minimum changed');
    const projected = inclusion && quote(inclusion, buy, input, rate, haircut);
    const forced = !buy && scenario === 'failure' && !sales;
    const r = receipts[i];
    if (!buy) {
      sales++;
      assert(19n * input <= book.t, 'Sale exceeded 5% impact');
      if (input < held) {
        const actual = sale(input, book, inclusion, rate, haircut, fee, forced);
        const whole = sale(held, book, inclusion, rate, haircut, fee, forced);
        assert.equal(buys, 1, 'Only the first purchase may be split');
        // Isolate the incremental fee and rounding at the current price from the
        // later market move. A third required leg invalidates a two-leg comparison.
        const rest = depleted(book, 100n, input);
        const lastOut = quote(rest, false, held - input, rate, 50n).out;
        const splitNet = signed + lastOut - 2n * fee;
        const canFinish = 19n * (held - input) <= rest.t;
        const decision = trace.decisions.find((d) => d.at === e.at && d.action === 'advance' && d.unwind);
        if (decision) {
          const plan = decision.unwind!;
          assert(whole.impactAllowed && decision.admitted && plan.reason === 'split');
          assert.equal(input, (55n * held) / 100n);
          assert.deepEqual(
            [plan.input, plan.first, plan.last, plan.surplus],
            [input, signed, lastOut, cash + splitNet].map(String),
            'Inconsistent split projection'
          );
        }
        partials.push({
          at: e.at,
          receiptAt: r?.timestamp ?? null,
          soldBeforeDai: xor(original - held),
          heldDai: xor(held),
          inputDai: xor(input),
          feeXor: xor(fee),
          paidFeeXor: r ? xor(fee) : '0',
          poolFeeXor: actual.status === 'filled' ? xor(projected!.poolFee) : '0',
          actual,
          whole,
          cashBeforeXor: xor(cash),
          sameBookSplitCashXor: canFinish ? xor(splitNet) : null,
          sameBookDeltaXor: canFinish && whole.impactAllowed ? xor(splitNet - units(whole.minimumXor) + fee) : null,
        });
      }
    }
    if (!r) {
      assert(!projected, 'Missing receipt');
      continue;
    }
    assert(projected && r.side === e.side && r.quotedAt === e.at && r.timestamp === receipt, 'Unmatched receipt');
    assert.equal(units(r.fee), fee, 'Receipt fee mismatch');
    network += fee;
    cash -= fee;
    if ('reason' in r) {
      assert.equal(r.reason, forced ? 'failed' : 'slippage');
      assert(forced || projected.out < signed, 'Viable sale classified as stale');
      if (!buy) failedSales++;
      continue;
    }
    assert(!forced && projected.out >= signed, 'Unfillable signature');
    assert.equal(units(r.input), input, 'Receipt input mismatch');
    assert.equal(units(r.output), projected.out, 'Receipt output mismatch');
    assert.equal(units(r.swapFeeXor!), projected.poolFee, 'Pool fee mismatch');
    poolFees += projected.poolFee;
    if (buy) {
      buys++;
      held = original = projected.out;
      cash -= input;
    } else {
      held -= input;
      cash += projected.out;
      assert.equal(!!r.partial, held > 0n, 'Incorrect partial flag');
    }
  }
  assert.equal(held, units(trace.heldDai), 'Terminal DAI mismatch');
  const evaluations = trace.decisions
    .filter((d) => d.action === 'advance' && d.unwind)
    .map((d) => {
      assert(d.unwind?.reason && typeof d.unwind.reason === 'string');
      return { at: d.at, reason: d.unwind.reason };
    });
  const attempts = partials.map((p) => {
    const stop = trace.fills.find((r) => r.side === 'sell' && !r.partial && r.timestamp >= p.at);
    // Compare cash through this lot's closure or expiry, excluding later independent purchases.
    const remaining = receipts.filter((r) => r.timestamp >= p.at && (!stop || r.timestamp <= stop.timestamp));
    const actualNet = remaining.reduce((sum, r) => sum - units(r.fee) + ('reason' in r ? 0n : units(r.output)), 0n);
    const alternative = p.whole.status === 'filled' ? p.whole.cashXor : null;
    return {
      arm,
      scenario,
      phase,
      startMs,
      ...p,
      closedAt: stop?.timestamp ?? null,
      netThroughCloseOrExpiryXor: xor(actualNet),
      lotCashXor: xor(units(p.cashBeforeXor) + actualNet),
      deltaVsWholeFillXor: alternative === null ? null : xor(actualNet - units(alternative)),
    };
  });
  return {
    arm,
    scenario,
    startMs,
    phase,
    buys,
    sales,
    failedSales,
    evaluations,
    attempts,
    network,
    poolFees,
    cash,
    pending: orders.length !== receipts.length,
    held,
  };
}
type Session = ReturnType<typeof auditSlices>;

/** Include empty groups so zero submissions are distinguishable from unlogged grants. */
export function sliceSummary(rows: Session[]) {
  const parts = rows.flatMap((r) => r.attempts);
  const evaluations = rows.flatMap((r) => r.evaluations);
  const reasons = [...new Set(evaluations.map((e) => e.reason))].sort();
  const shares = parts.filter((p) => p.whole.impactAllowed);
  const deltas = shares.flatMap((p) => (p.deltaVsWholeFillXor === null ? [] : [units(p.deltaVsWholeFillXor)]));
  return {
    accounts: rows.length,
    purchases: rows.reduce((n, r) => n + r.buys, 0),
    salesSubmitted: rows.reduce((n, r) => n + r.sales, 0),
    failedSales: rows.reduce((n, r) => n + r.failedSales, 0),
    evaluations: evaluations.length,
    evaluationHours: new Set(evaluations.map((e) => e.at)).size,
    reasons: Object.fromEntries(
      reasons.map((reason) => [reason, evaluations.filter((e) => e.reason === reason).length])
    ),
    attempted: parts.length,
    accountCount: rows.filter((r) => r.attempts.length).length,
    quoteHours: new Set(parts.map((p) => p.at)).size,
    filled: parts.filter((p) => p.actual.status === 'filled').length,
    stale: parts.filter((p) => p.actual.status === 'slippage').length,
    forced: parts.filter((p) => p.actual.status === 'failed').length,
    pending: parts.filter((p) => p.actual.status === 'pending').length,
    paidNetworkXor: xor(parts.reduce((s, p) => s + units(p.paidFeeXor), 0n)),
    poolFeesXor: xor(parts.reduce((s, p) => s + units(p.poolFeeXor), 0n)),
    blockedWhole: parts.length - shares.length,
    impactFitsWhole: shares.length,
    wholeFills: shares.filter((p) => p.whole.status === 'filled').length,
    moreCashByCloseOrExpiry: deltas.filter((d) => d > 0n).length,
    lessCashByCloseOrExpiry: deltas.filter((d) => d < 0n).length,
    equalCashByCloseOrExpiry: deltas.filter((d) => d === 0n).length,
    onlySliceFills: shares.filter((p) => p.actual.status === 'filled' && p.whole.status === 'slippage').length,
    onlyWholeFills: shares.filter((p) => p.actual.status === 'slippage' && p.whole.status === 'filled').length,
    bothStale: shares.filter((p) => p.actual.status === 'slippage' && p.whole.status === 'slippage').length,
    endsOpen: rows.filter((r) => r.attempts.length && r.held > 0n).length,
  };
}

/** Bind each recorded trace to its scored start and exact terminal economics.
 * Only the main scenarios have daily traces. Other stresses trace phase zero.
 */
export function checkSliceGrants(
  arm: (typeof arms)[number],
  csv: string,
  traces: Trace[],
  costs: Costs,
  read: ReadPool
) {
  const candidates = new Map<string, string[]>();
  for (const line of csv.trimEnd().split('\n').slice(1)) {
    const fields = line.split(',');
    const [start, panel, phase, scenario, label, review] = fields;
    if (label === 'control') continue;
    assert(label === arm && fields.length === 15, 'Invalid grant');
    if (
      review !== 'accepted' ||
      !(main.includes(scenario) || (phase === '0' && (stresses.includes(scenario) || scenario.startsWith('quote'))))
    )
      continue;
    const key = [start, panel, phase, scenario].join();
    assert(!candidates.has(key), 'Duplicate grant');
    candidates.set(key, fields);
  }
  const sessions = traces.map((t) => {
    const key = [utc(t.startMs), t.panel, t.phase, t.scenario].join();
    const row = candidates.get(key);
    assert(t.arm === arm && row, 'Wrong arm, missing grant or duplicate trace');
    candidates.delete(key);
    const s = auditSlices(t, costs, read);
    assert.equal(row[6], xor(s.cash), 'Spendable XOR mismatch');
    assert.equal(row[8], xor(s.network + s.poolFees), 'Fee mismatch');
    assert.equal(row[10], String(t.fills.length));
    assert.deepEqual(row.slice(12), [String(s.held > 0n), String(t.failed.length), String(s.pending)]);
    return s;
  });
  assert.equal(candidates.size, 0, 'Missing signed order record');
  return sessions;
}

/** Reconstruct all archived close and intrahour books within the two frozen development panels. */
export function partialAudit(root: string) {
  const { older, recent } = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const end = Date.UTC(2026, 11, 16, 6);
  assert.equal(recent.timestamps.at(-1), end);
  const books = new Map<number, Pool>();
  for (const market of [older, recent])
    market.timestamps.forEach((at, i) => books.set(at, { x: market.xorReserves[i], t: market.tokenReserves[i] }));
  const { fees, quarter } = smartTenForwardObservation();
  const intrahour = smartIntrahour(
    15,
    early.quarter,
    middle.quarter,
    fourth.quarter,
    smartNineForwardObservation().quarter,
    quarter
  );
  for (let at = recent.timestamps.at(-HOURS)!; at <= end; at += HOUR / 4) {
    const pair = intrahour.pools.get(at);
    assert(pair);
    if (at % HOUR) books.set(at, { x: pair[0], t: pair[1] });
  }
  const costs = {
    buyFee: units(fees.networkFeeXor),
    sellFee: units(fees.sellNetworkFeeXor),
    buyRate: units(fees.swapFeePercent),
    sellRate: units(fees.sellSwapFeePercent),
  };
  const read = (at: number) => {
    const pool = books.get(at);
    assert(pool, 'Missing development quote');
    return pool;
  };
  return arms.map((arm) => {
    const csv = readFileSync(join(root, arm, 'grants.csv'), 'utf8');
    const traces: Trace[] = JSON.parse(readFileSync(join(root, arm, 'fills.json'), 'utf8'));
    const sessions = checkSliceGrants(arm, csv, traces, costs, read);
    const scenarios = [...new Set(sessions.map((s) => s.scenario))].sort();
    const summary = scenarios.flatMap((scenario) =>
      (main.includes(scenario) ? [false, true] : [false]).map((daily) => {
        const rows = sessions.filter((s) => s.scenario === scenario && (daily || !s.phase));
        if (main.includes(scenario)) assert.equal(rows.length, daily ? 117 : 10);
        return { scenario, daily, ...sliceSummary(rows) };
      })
    );
    assert(main.every((name) => scenarios.includes(name)));
    return { arm, checkedGrants: sessions.length, summary, attempts: sessions.flatMap((r) => r.attempts) };
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected the directory containing all three scored modes');
  process.stdout.write(JSON.stringify(partialAudit(process.argv[2]), null, 2) + '\n');
}
