/**
 * Post-score audit of sale retries on the original delayed development schedules.
 * Run node --import tsx scripts/bots/smart-relapse-exits.ts STUDY > STUDY/exits.json.
 * Append --reference before redirection to score fixed Screen and Next orders without applying waits.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { quotedCredit } from './smart-cadence-audit';
import { saleAfterWait, scoreCalibratedSales } from './smart-calibrate-exits';
import { calibrateSale } from './smart-calibrate-sale';
import { forecastMs, settledClock, type ContinuationEvent } from './smart-continuation-rule';
import { relapseSale } from './smart-relapse-rule';
import { relapseFiles } from './smart-relapse-attribution';
import { MODES, type RelapseMode } from './smart-relapse-validation';
import { saleEpisodes } from './smart-retry-audit';
import { HOUR, HOURS, PRIOR, panelDigest, units, xor } from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';

type Event = ContinuationEvent & { calibration?: ReturnType<typeof relapseSale> };
type Trace = Omit<Parameters<typeof saleEpisodes>[0], 'events'> & { events: Event[] };
type Books = ReturnType<typeof comparisonPanels>['older'];
type History = {
  events: Pick<Event, 'side' | 'action' | 'at' | 'minimum'>[];
  failed: Pick<Trace['failed'][number], 'side' | 'timestamp' | 'quotedAt'>[];
};

/** Every earlier paid miss on this lot is observable, including a protected sale.
 * Exclude failed buys, holds and unconfirmed orders. Never infer a rejected order's output.
 */
export function missedSales(t: History, buyAt: number, at: number) {
  assert(Number.isSafeInteger(buyAt) && Number.isSafeInteger(at) && buyAt < at);
  const misses = t.failed
    .filter((r) => r.side === 'sell' && r.timestamp > buyAt && r.timestamp < at)
    .sort((a, b) => a.timestamp - b.timestamp);
  return misses.map(({ timestamp, quotedAt }, i) => {
    assert(quotedAt !== undefined && Number.isSafeInteger(timestamp) && timestamp === quotedAt + HOUR);
    assert(quotedAt > (i ? misses[i - 1].timestamp : buyAt), 'Overlapping paid sale');
    const orders = t.events.filter((e) => e.at === quotedAt);
    assert.equal(orders.length, 1, 'Unmatched sale failure');
    const [e] = orders;
    assert(e.side === 'sell' && e.action === 'submit' && BigInt(e.minimum) > 0n);
    return { at: timestamp, quotedAt, minimum: BigInt(e.minimum) };
  });
}

/** Score the probability of a second failure alongside its complement. Positive
 * Brier improvement favors Relapse. Each deletion drops a whole quote hour, even
 * when a number of overlapping approvals share its book.
 */
export function retryScores(rows: Parameters<typeof scoreCalibratedSales>[0]) {
  const scores = scoreCalibratedSales(rows);
  const repeat = (s: typeof scores.perHour) =>
    s && {
      ...s,
      observedRepeat: 1 - s.observed,
      priorRepeat: 1 - s.prior,
      calibratedRepeat: 1 - s.calibrated,
      brierImprovement: s.priorBrier - s.calibratedBrier,
    };
  const byHour = Array.from(
    Map.groupBy(rows, (r) => r.at),
    ([at, group]) => {
      const change = group.reduce((s, r) => {
        const actual = r.survived ? 10000 : 0;
        return s + (r.priorBps - actual) ** 2 - (r.fillBps - actual) ** 2;
      }, 0);
      return { at, improvement: change / (group.length * 1e8) };
    }
  );
  const without = (drop: number) =>
    byHour.length > 1
      ? byHour.reduce((s, h) => s + (h.at === drop ? 0 : h.improvement), 0) / (byHour.length - 1)
      : null;
  byHour.sort((a, b) => a.improvement - b.improvement || a.at - b.at);
  const best = byHour.at(-1),
    worst = byHour[0];
  return {
    ...scores,
    perHour: repeat(scores.perHour),
    perQuote: repeat(scores.perQuote),
    stability: {
      improvedHours: byHour.filter((h) => h.improvement > 0).length,
      worseHours: byHour.filter((h) => h.improvement < 0).length,
      tiedHours: byHour.filter((h) => !h.improvement).length,
      bestHour: best?.at ?? null,
      worstHour: worst?.at ?? null,
      withoutBest: best ? without(best.at) : null,
      withoutWorst: worst ? without(worst.at) : null,
    },
  };
}

/** Rebuild the same whole-lot decision using only the approved history and
 * known receipts. An unsigned wait is priced on the next book after scoring.
 */
function labelRetries(t: Trace, mode: RelapseMode, m: Books, rate: bigint, fee: bigint, fixed = false) {
  assert.equal(t.arm, fixed ? (mode === 'relapseScreen' ? 'screen' : 'next') : mode);
  saleEpisodes(t);
  const end = t.startMs + HOURS * HOUR;
  const depth = t.scenario === 'delayHalf' ? 2n : 1n;
  const receipts = [...t.fills, ...t.failed].sort((a, b) => a.timestamp - b.timestamp);
  let initial = 0,
    protectedRetries = 0;
  const rows = t.events.flatMap((e) => {
    if (e.side === 'buy') {
      assert(!e.calibration && e.action === 'submit');
      return [];
    }
    const before = receipts.filter((r) => r.timestamp < e.at);
    const buy = before.findLast((r) => r.side === 'buy' && !('reason' in r));
    assert(buy && 'input' in buy);
    const misses = missedSales(t, buy.timestamp, e.at);
    const held = units(buy.output);
    const available = units('2') - before.reduce((s, r) => s + units(r.fee), 0n);
    if (
      !misses.length ||
      !e.score ||
      e.at >= end - 6 * HOUR ||
      held !== BigInt(e.input) ||
      BigInt(e.fee) !== fee ||
      available < 2n * fee
    ) {
      assert(!e.calibration && e.action === 'submit', 'Unexpected change outside eligible retries');
      if (!misses.length) initial++;
      else protectedRetries++;
      return [];
    }
    assert(
      (fixed ? !e.calibration : !!e.calibration) && e.originalTarget && fee > 0n,
      'Missing eligible retry forecast'
    );
    const priorClose = before.findLast((r) => r.side === 'sell' && !('reason' in r));
    assert(!priorClose || priorClose.timestamp < buy.timestamp);
    const lot = before.filter((r) => !priorClose || r.timestamp > priorClose.timestamp);
    const basis = lot.reduce((s, r) => s + units(r.fee), units(buy.input));
    const minimum = BigInt(e.minimum);
    assert(minimum > basis + fee);
    let clock: ReturnType<typeof settledClock> | undefined;
    for (const r of before) {
      assert(r.quotedAt !== undefined);
      clock = settledClock(clock, r.quotedAt, r.timestamp);
    }
    assert(clock && clock.count === e.settled && clock.lastMs === e.lagMs && clock.lastMs === HOUR);
    const lagMs = forecastMs(clock, e.at);
    assert.equal(lagMs, e.forecastMs);
    const i = m.timestamps.indexOf(e.at);
    assert(i >= PRIOR && e.at >= t.startMs);
    const xs = m.xorReserves.slice(i - PRIOR, i + 1),
      ts = m.tokenReserves.slice(i - PRIOR, i + 1);
    const x = xs[PRIOR] / depth,
      y = ts[PRIOR] / depth;
    assert.equal(quotedCredit('sell', held, x, y, rate, 50n), minimum);
    const q = {
      x,
      t: y,
      held,
      minimum,
      fee,
      available,
      basis,
      target: BigInt(e.originalTarget),
      sellRate: rate,
      lagMs,
    };
    const previousWait = t.events.some((o) => o.at > buy.timestamp && o.at < e.at && o.action === 'wait');
    const model = relapseSale(mode, q, xs, ts, previousWait, misses, e.at);
    if (!fixed) assert.deepEqual(e.calibration, model, 'Retry forecast changed');
    const { fillBps, priorBps, signal } = model;
    const wait = !fixed && model.wait;
    assert.equal(priorBps, calibrateSale('calibrate', q, xs, ts, previousWait).fillBps);
    assert.equal(e.action, wait ? 'wait' : 'submit');
    assert(!wait || (!previousWait && signal));

    const actual = receipts.filter((r) => r.quotedAt === e.at);
    assert.equal(actual.length, Number(!wait));
    const [r] = actual;
    if (r) assert(r.side === 'sell' && r.timestamp === e.at + HOUR && units(r.fee) === fee);
    // A failed swap has no output. Only a held quote needs a hypothetical receipt.
    assert.equal(m.timestamps[i + 1], e.at + HOUR);
    const credit = wait
      ? quotedCredit('sell', held, m.xorReserves[i + 1] / depth, m.tokenReserves[i + 1] / depth, rate, 50n)
      : 'reason' in r
        ? null
        : units(r.output);
    const survived = credit !== null && credit >= minimum;
    if (r && 'reason' in r) assert(r.reason === 'slippage');
    else if (r) assert(survived && units(r.input) === held);
    return [
      {
        startMs: t.startMs,
        phase: t.phase,
        at: e.at,
        quoteUtc: new Date(e.at).toISOString(),
        buyAt: buy.timestamp,
        priorMisses: misses.length,
        lastMissAt: misses.at(-1)!.at,
        priorMinimumXor: xor(misses.at(-1)!.minimum),
        lagMs,
        pairs: model.pairs.indices.length,
        repeats: model.pairs.repeat,
        blocked: model.pairs.blocked,
        impactBps: model.pairs.impactBps,
        discountWeightBps: model.weightBps,
        guaranteedXor: xor(minimum - basis - fee),
        estimatedSavingXor: xor(BigInt(model.edge)),
        risk: model.risk,
        value: model.value,
        supported: model.supported,
        priorBps,
        fillBps,
        signal,
        wait,
        previousWait,
        survived,
        feeXor: xor(fee),
        minimumXor: xor(minimum),
        skippedNetXor: wait && survived ? xor(credit - fee - basis) : null,
        recovery: wait ? saleAfterWait(t, e.at, basis, held) : null,
      },
    ];
  });
  const saleEvents = t.events.filter((e) => e.side === 'sell').length;
  assert.equal(saleEvents, initial + protectedRetries + rows.length);
  return { phase: t.phase, saleEvents, initial, protectedRetries, rows };
}

/** Separate actual follow-up receipts from the single missed fee or closed
 * sale that would have resulted from signing the deferred quote immediately.
 */
function summarize(accounts: ReturnType<typeof labelRetries>[]) {
  const rows = accounts.flatMap((t) => t.rows);
  const waits = rows.filter((r) => r.wait);
  assert.equal(new Set(waits.map((r) => [r.startMs, r.buyAt].join())).size, waits.length);
  const outcomes = (group: typeof rows) => {
    const lots = group.map((r) => r.recovery!);
    const closed = lots.filter((l) => l.close !== null);
    return {
      lots: lots.length,
      sold: closed.length,
      profitable: closed.filter((l) => units(l.cashXor) > 0n).length,
      open: lots.length - closed.length,
      laterMisses: lots.reduce((s, l) => s + l.failures, 0),
      laterMissFeesXor: xor(lots.reduce((s, l) => s + units(l.failedFeesXor), 0n)),
      cashXor: xor(lots.reduce((s, l) => s + units(l.cashXor), 0n)),
      meanHoursToCloseOrExpiry: lots.length ? lots.reduce((s, l) => s + l.hoursToCloseOrExpiry, 0) / lots.length : null,
    };
  };
  const wins = waits.filter((r) => r.survived);
  const skipped = outcomes(wins);
  const foregone = wins.reduce((s, r) => s + units(r.skippedNetXor!), 0n);
  const bands = (key: 'priorBps' | 'fillBps') =>
    [0, 2500, 5000, 7500].map((lower) => ({
      repeatLowerBps: lower,
      ...retryScores(
        rows.filter((r) => {
          const risk = 10000 - r[key];
          return risk >= lower && (lower === 7500 || risk < lower + 2500);
        })
      ),
    }));
  const initial = accounts.reduce((s, t) => s + t.initial, 0);
  const protectedRetries = accounts.reduce((s, t) => s + t.protectedRetries, 0);
  return {
    saleEvents: accounts.reduce((s, t) => s + t.saleEvents, 0),
    excluded: initial + protectedRetries,
    initial,
    protectedRetries,
    all: retryScores(rows),
    firstRetry: retryScores(rows.filter((r) => r.priorMisses === 1)),
    subsequent: retryScores(rows.filter((r) => r.priorMisses > 1)),
    supported: retryScores(rows.filter((r) => r.supported)),
    unsupported: retryScores(rows.filter((r) => !r.supported)),
    beforeWait: retryScores(rows.filter((r) => !r.previousWait)),
    submitted: retryScores(rows.filter((r) => !r.wait)),
    waits: retryScores(waits),
    signal: retryScores(rows.filter((r) => r.signal)),
    bands: { prior: bands('priorBps'), calibrated: bands('fillBps') },
    recovery: {
      all: outcomes(waits),
      skippedStale: outcomes(waits.filter((r) => !r.survived)),
      skippedFill: {
        ...skipped,
        foregoneNetXor: xor(foregone),
        waitMinusSaleXor: xor(units(skipped.cashXor) - foregone),
      },
    },
  };
}

/** Keep delayed sale depths and entry rules separate. The disjoint calendar
 * is the phase-zero subset of all overlapping daily starts in each replay.
 */
export function relapseExits(root: string, fixed = false) {
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const costs = smartTenForwardObservation().fees;
  const rate = units(costs.sellSwapFeePercent),
    fee = units(costs.sellNetworkFeeXor);
  // Fixed quotes isolate forecast error from the candidate's changed selection of later retries.
  return MODES.flatMap((mode) => {
    if (fixed && mode === 'relapseRisk') return [];
    const arm = fixed ? (mode === 'relapseScreen' ? 'screen' : 'next') : mode;
    const traces: Trace[] = JSON.parse(
      fixed ? relapseFiles(root, arm).fills : readFileSync(join(root, arm, 'fills.json'), 'utf8')
    );
    assert(traces.length === 441 && traces.every((t) => t.arm === arm));
    return ['delay', 'delayHalf'].map((scenario) => {
      const selected = traces.filter((t) => t.scenario === scenario);
      assert(selected.length === 117 && new Set(selected.map((t) => t.startMs)).size === 117);
      assert.equal(selected.filter((t) => t.phase === 0).length, 10);
      const accounts = selected.map((t) => {
        assert(t.panel === 'older' || t.panel === 'recent');
        return labelRetries(t, mode, panels[t.panel], rate, fee, fixed);
      });
      return {
        arm,
        scenario,
        disjoint: summarize(accounts.filter((a) => !a.phase)),
        daily: summarize(accounts),
        rows: accounts.flatMap((a) => a.rows),
      };
    });
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(
    (process.argv.length === 3 || (process.argv.length === 4 && process.argv[3] === '--reference')) && process.argv[2],
    'Expected a scored development directory and optional --reference'
  );
  console.log(JSON.stringify(relapseExits(process.argv[2], process.argv[3] === '--reference'), null, 2));
}
