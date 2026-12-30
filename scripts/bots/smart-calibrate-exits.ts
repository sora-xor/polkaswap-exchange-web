/**
 * Post-score only. Rebuild eligible one-hour sale forecasts before reading the inclusion book.
 * Run node --import tsx scripts/bots/smart-calibrate-exits.ts STUDY > STUDY/exits.json.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { quotedCredit } from './smart-cadence-audit';
import { calibrateSale } from './smart-calibrate-sale';
import { MODES, type CalibrateMode } from './smart-calibrate-validation';
import { forecastMs, settledClock, type ContinuationEvent } from './smart-continuation-rule';
import { saleEpisodes } from './smart-retry-audit';
import { HOUR, HOURS, PRIOR, panelDigest, units, xor } from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';

type Event = ContinuationEvent & { calibration?: ReturnType<typeof calibrateSale> };
type Trace = Omit<Parameters<typeof saleEpisodes>[0], 'events'> & { events: Event[] };
type Books = ReturnType<typeof comparisonPanels>['older'];
type Label = {
  at: number;
  priorBps: number;
  fillBps: number;
  wait: boolean;
  survived: boolean;
  feeXor: string;
};

/** A held quote has a hypothetical outcome only. Its avoided fee is a gross
 * one-attempt saving. The actual fees of later attempts are counted separately.
 */
export function scoreCalibratedSales(rows: readonly Label[]) {
  for (const r of rows) {
    assert(Number.isSafeInteger(r.at) && units(r.feeXor) > 0n);
    assert([r.priorBps, r.fillBps].every((x) => Number.isInteger(x) && x >= 0 && x <= 10000));
  }
  const byHour = [...Map.groupBy(rows, (r) => r.at).values()];
  const grade = (groups: Label[][]) => {
    if (!groups.length) return null;
    const mean = (value: (r: Label) => number) =>
      groups.reduce((s, g) => s + g.reduce((x, r) => x + value(r), 0) / g.length, 0) / groups.length;
    const brier = (key: 'priorBps' | 'fillBps') => mean((r) => (r[key] / 10000 - Number(r.survived)) ** 2);
    const observed = mean((r) => Number(r.survived));
    return {
      observed,
      prior: mean((r) => r.priorBps / 10000),
      calibrated: mean((r) => r.fillBps / 10000),
      priorBrier: brier('priorBps'),
      calibratedBrier: brier('fillBps'),
      noFillBrier: observed,
      certainFillBrier: 1 - observed,
    };
  };
  const saved = rows.filter((r) => r.wait && !r.survived);
  return {
    quotes: rows.length,
    quoteHours: byHour.length,
    submittedFill: rows.filter((r) => !r.wait && r.survived).length,
    submittedStale: rows.filter((r) => !r.wait && !r.survived).length,
    skippedFill: rows.filter((r) => r.wait && r.survived).length,
    skippedStale: saved.length,
    avoidedMissFeesXor: xor(saved.reduce((s, r) => s + units(r.feeXor), 0n)),
    perQuote: grade(rows.map((r) => [r])),
    perHour: grade(byHour),
  };
}

/** Follow the held lot until its final sale receipt or expiry, including protected
 * exits and any subsequent failed fees. Never include a later purchase cycle.
 */
export function saleAfterWait(t: Pick<Trace, 'startMs' | 'fills' | 'failed'>, at: number, basis: bigint, held: bigint) {
  const end = t.startMs + HOURS * HOUR;
  assert(t.startMs < at && at < end && held > 0n && basis > 0n);
  const later = [...t.fills, ...t.failed].filter((r) => r.timestamp > at).sort((a, b) => a.timestamp - b.timestamp);
  let cash = -basis,
    failures = 0,
    missed = 0n,
    close: number | null = null;
  for (const r of later) {
    assert(
      r.side === 'sell' &&
        r.quotedAt !== undefined &&
        r.quotedAt > at &&
        r.timestamp === r.quotedAt + HOUR &&
        r.timestamp < end
    );
    const fee = units(r.fee);
    cash -= fee;
    if ('reason' in r) {
      failures++;
      missed += fee;
      continue;
    }
    cash += units(r.output);
    held -= units(r.input);
    assert(held >= 0n && !!r.partial === held > 0n);
    if (!held) {
      close = r.timestamp;
      break;
    }
  }
  return {
    close,
    hoursToCloseOrExpiry: ((close ?? end) - at) / HOUR,
    failures,
    failedFeesXor: xor(missed),
    cashXor: xor(cash),
    heldDai: xor(held),
  };
}

/** Reconstruct a forecast only on the visible prefix. The ledger's continuation
 * score identifies unprotected exits before the extra fee and whole-lot guards.
 */
function labelSales(t: Trace, mode: CalibrateMode, m: Books, rate: bigint, fee: bigint) {
  saleEpisodes(t);
  const end = t.startMs + HOURS * HOUR;
  const depth = t.scenario === 'delayHalf' ? 2n : 1n;
  const receipts = [...t.fills, ...t.failed].sort((a, b) => a.timestamp - b.timestamp);
  let previousWait = false;
  return t.events.flatMap((e) => {
    if (e.side === 'buy') previousWait = false;
    if (!e.score) {
      assert(!e.calibration && e.action === 'submit', 'Unscored sale was changed');
      return [];
    }
    assert(e.side === 'sell' && e.originalTarget && e.at < end - 6 * HOUR);
    const before = receipts.filter((r) => r.timestamp < e.at);
    const buy = before.findLast((r) => r.side === 'buy' && !('reason' in r));
    assert(buy && 'input' in buy);
    const held = units(buy.output);
    const available = units('2') - before.reduce((s, r) => s + units(r.fee), 0n);
    if (held !== BigInt(e.input) || BigInt(e.fee) !== fee || fee <= 0n || available < 2n * fee) {
      assert(!e.calibration && e.action === 'submit', 'Changed protected sale');
      return [];
    }
    const priorClose = before.findLast((r) => r.side === 'sell' && !('reason' in r));
    assert(!priorClose || priorClose.timestamp < buy.timestamp);
    const lot = before.filter((r) => !priorClose || r.timestamp > priorClose.timestamp);
    const basis = lot.reduce((s, r) => s + units(r.fee), units(buy.input));
    const minimum = BigInt(e.minimum);
    assert(minimum > basis + fee && e.calibration, 'Missing eligible sale forecast');
    let clock: ReturnType<typeof settledClock> | undefined;
    for (const r of before) {
      assert(r.quotedAt !== undefined);
      clock = settledClock(clock, r.quotedAt, r.timestamp);
    }
    assert(clock && clock.count === e.settled && clock.lastMs === e.lagMs && clock.lastMs === HOUR);
    const lagMs = forecastMs(clock, e.at);
    assert.equal(e.forecastMs, lagMs);
    const i = m.timestamps.indexOf(e.at);
    assert(i >= PRIOR && e.at >= t.startMs);
    const xs = m.xorReserves.slice(i - PRIOR, i + 1);
    const ts = m.tokenReserves.slice(i - PRIOR, i + 1);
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
    const forecast = calibrateSale(mode, q, xs, ts, previousWait);
    assert.deepEqual(e.calibration, forecast, 'Sale forecast changed');
    const { fillBps, priorBps, wait } = forecast;
    assert(fillBps !== null && priorBps !== null);
    assert.equal(e.action, wait ? 'wait' : 'submit');
    if (wait) {
      assert(!previousWait && mode !== 'calibrateEntry');
      previousWait = true;
    }

    // Value the exact same quote on the inclusion book irrespective of the action.
    assert.equal(m.timestamps[i + 1], e.at + HOUR);
    const credit = quotedCredit('sell', held, m.xorReserves[i + 1] / depth, m.tokenReserves[i + 1] / depth, rate, 50n);
    const survived = credit >= minimum;
    const actual = receipts.filter((r) => r.quotedAt === e.at);
    assert.equal(actual.length, Number(!wait), 'Unexpected receipt count');
    for (const r of actual) {
      assert(r.side === 'sell' && r.timestamp === e.at + HOUR && units(r.fee) === fee);
      if ('reason' in r) assert(!survived && r.reason === 'slippage');
      else assert(survived && units(r.output) === credit && units(r.input) === held);
    }
    return [
      {
        startMs: t.startMs,
        phase: t.phase,
        at: e.at,
        quoteUtc: new Date(e.at).toISOString(),
        buyAt: buy.timestamp,
        retry: lot.some((r) => r.side === 'sell' && 'reason' in r),
        lagMs,
        priorBps,
        fillBps,
        wait,
        previousWait: forecast.previousWait,
        survived,
        feeXor: xor(fee),
        minimumXor: xor(minimum),
        creditXor: xor(credit),
        skippedNetXor: wait && survived ? xor(credit - fee - basis) : null,
        recovery: wait ? saleAfterWait(t, e.at, basis, held) : null,
      },
    ];
  });
}

type Sale = ReturnType<typeof labelSales>[number];

/** Count each deferred lot once. Only a skipped fill has a known alternative
 * closing value. Predicting subsequent retries after a skipped miss would
 * require replaying an entirely different account history.
 */
function summarize(rows: Sale[], events: number) {
  const waits = rows.filter((r) => r.wait);
  assert.equal(new Set(waits.map((r) => [r.startMs, r.buyAt].join())).size, waits.length);
  const outcomes = (group: Sale[]) => {
    const lots = group.map((r) => r.recovery!);
    const closed = lots.filter((l) => l.close !== null);
    const sum = (field: 'cashXor' | 'failedFeesXor') => xor(lots.reduce((s, l) => s + units(l[field]), 0n));
    return {
      lots: lots.length,
      sold: closed.length,
      profitable: closed.filter((l) => units(l.cashXor) > 0n).length,
      open: lots.length - closed.length,
      laterMisses: lots.reduce((s, l) => s + l.failures, 0),
      laterMissFeesXor: sum('failedFeesXor'),
      cashXor: sum('cashXor'),
      meanHoursToCloseOrExpiry: lots.length ? lots.reduce((s, l) => s + l.hoursToCloseOrExpiry, 0) / lots.length : null,
    };
  };
  const wins = waits.filter((r) => r.survived);
  const skipped = outcomes(wins);
  const foregone = wins.reduce((s, r) => s + units(r.skippedNetXor!), 0n);
  const bands = (key: 'priorBps' | 'fillBps') =>
    [0, 2500, 5000, 7500].map((lower) => ({
      lower,
      ...scoreCalibratedSales(rows.filter((r) => r[key] >= lower && (lower === 7500 || r[key] < lower + 2500))),
    }));
  return {
    saleEvents: events,
    excluded: events - rows.length,
    all: scoreCalibratedSales(rows),
    first: scoreCalibratedSales(rows.filter((r) => !r.retry)),
    retry: scoreCalibratedSales(rows.filter((r) => r.retry)),
    submitted: scoreCalibratedSales(rows.filter((r) => !r.wait)),
    waits: scoreCalibratedSales(waits),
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

/** Keep every mode and sale depth separate. The disjoint calendar is a subset of the daily starts. */
export function calibrateExits(root: string) {
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const costs = smartTenForwardObservation().fees;
  const rate = units(costs.sellSwapFeePercent),
    fee = units(costs.sellNetworkFeeXor);
  return MODES.flatMap((arm) => {
    const traces: Trace[] = JSON.parse(readFileSync(join(root, arm, 'fills.json'), 'utf8'));
    assert(traces.length === 441 && traces.every((t) => t.arm === arm));
    return ['delay', 'delayHalf'].map((scenario) => {
      const accounts = traces.filter((t) => t.scenario === scenario);
      assert(accounts.length === 117 && new Set(accounts.map((t) => t.startMs)).size === 117);
      assert.equal(accounts.filter((t) => t.phase === 0).length, 10);
      const rows = accounts.flatMap((t) => {
        assert(t.panel === 'older' || t.panel === 'recent');
        return labelSales(t, arm, panels[t.panel], rate, fee);
      });
      const summary = (daily: boolean) => {
        const events = accounts
          .filter((t) => daily || !t.phase)
          .flatMap((t) => t.events.filter((e) => e.side === 'sell'));
        return summarize(
          rows.filter((r) => daily || !r.phase),
          events.length
        );
      };
      return { arm, scenario, disjoint: summary(false), daily: summary(true), rows };
    });
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected a scored development directory');
  console.log(JSON.stringify(calibrateExits(process.argv[2]), null, 2));
}
