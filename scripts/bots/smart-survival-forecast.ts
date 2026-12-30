/** Post-score calibration only. Rebuild forecasts from past books and prior receipts,
 * then grade submit and wait on the same one-hour inclusion book without changing cash.
 * Run smart-survival-forecast.ts STUDY after replay.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { quotedCredit } from './smart-cadence-audit';
import { forecastMs, settledClock, type ContinuationEvent } from './smart-continuation-rule';
import type { withSurvivalLedger } from './smart-survival-ledger';
import { survivalQuote } from './smart-survival-rule';
import { MODES, type SurvivalMode } from './smart-survival-validation';
import { HOUR, HOURS, PRIOR, panelDigest, units, xor } from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';

type Study = Parameters<Parameters<typeof withSurvivalLedger>[0]>[1];
type Trace = ReturnType<Study>['traces'][number];
type Order = ContinuationEvent & { survival?: ReturnType<typeof survivalQuote> };
type Arm = SurvivalMode | 'screen';
type Books = ReturnType<typeof comparisonPanels>['older'];
type Label = {
  at: number;
  survived: boolean;
  predictedBps: number;
  delayedBps: number;
  unconditionalBps: number;
  wait: boolean;
};

/** Average each market hour separately to prevent overlapping grants from dominating the score.
 * Probabilities and Brier scores are dimensionless. This is a descriptive diagnostic.
 */
export function calibration(rows: readonly Label[]) {
  const groups = new Map<number, Label[]>();
  for (const r of rows) {
    assert(
      Number.isSafeInteger(r.at) &&
        [r.predictedBps, r.delayedBps, r.unconditionalBps].every((p) => Number.isSafeInteger(p) && p >= 0 && p <= 10000)
    );
    const group = groups.get(r.at) ?? [];
    group.push(r);
    groups.set(r.at, group);
  }
  const mean = (a: readonly number[]) => a.reduce((n, v) => n + v, 0) / a.length;
  const stats = (samples: Label[][]) => {
    if (!samples.length) return null;
    const average = (f: (r: Label) => number) => mean(samples.map((hour) => mean(hour.map(f))));
    const brier = (field: 'predictedBps' | 'delayedBps' | 'unconditionalBps') =>
      average((r) => (r[field] / 10000 - Number(r.survived)) ** 2);
    return {
      forecast: average((r) => r.predictedBps / 10000),
      observed: average((r) => Number(r.survived)),
      brier: brier('predictedBps'),
      oneHourOnly: average((r) => r.delayedBps / 10000),
      oneHourBrier: brier('delayedBps'),
      unconditionalBrier: brier('unconditionalBps'),
      evenOddsBrier: 0.25,
    };
  };
  const held = rows.filter((r) => r.wait);
  return {
    quotes: rows.length,
    quoteHours: groups.size,
    stale: rows.filter((r) => !r.survived).length,
    waits: held.length,
    waitHours: new Set(held.map((r) => r.at)).size,
    skippedStale: held.filter((r) => !r.survived).length,
    skippedFill: held.filter((r) => r.survived).length,
    submittedStale: rows.filter((r) => !r.wait && !r.survived).length,
    perQuote: stats(rows.map((r) => [r])),
    perHour: stats([...groups.values()]),
  };
}

/** Check every recorded forecast against a reconstruction with no access to the inclusion book.
 * For Screen, replay the shadow recommendation on the unchanged opportunity set.
 */
function reconstruct(arm: Arm, t: Trace, e: Order, m: Books, rate: bigint, previousWait: boolean) {
  const i = m.timestamps.indexOf(e.at);
  assert(i >= PRIOR && e.at >= t.startMs && e.at < t.startMs + (HOURS - 6) * HOUR);
  const xs = m.xorReserves.slice(i - 502, i + 1),
    ts = m.tokenReserves.slice(i - 502, i + 1);
  const depth = t.scenario === 'delayHalf' ? 2n : 1n;
  const x = xs[502] / depth,
    y = ts[502] / depth;
  const receipts = [...t.fills, ...t.failed]
    .filter((r) => r.timestamp < e.at)
    .sort((a, b) => a.timestamp - b.timestamp);
  const buy = receipts.findLast((r) => r.side === 'buy' && !('reason' in r));
  assert(buy && 'input' in buy && units(buy.output) === BigInt(e.input));
  const spent = receipts.reduce((s, r) => s + units(r.fee), 0n);
  const basis = receipts
    .filter((r) => r.timestamp >= buy.timestamp)
    .reduce((s, r) => s + units(r.fee), units(buy.input));
  let clock: ReturnType<typeof settledClock> | undefined;
  for (const r of receipts) {
    assert(r.quotedAt !== undefined);
    clock = settledClock(clock, r.quotedAt, r.timestamp);
  }
  assert(clock && clock.count === e.settled && clock.lastMs === e.lagMs && clock.lastMs === HOUR);
  const lagMs = forecastMs(clock, e.at);
  assert.equal(e.forecastMs, lagMs);
  assert(e.originalTarget);
  const q = {
    x,
    t: y,
    held: BigInt(e.input),
    fee: BigInt(e.fee),
    minimum: BigInt(e.minimum),
    target: BigInt(e.originalTarget),
    basis,
    available: units('2') - spent,
    sellRate: rate,
    lagMs,
  };
  const forecast = survivalQuote(arm === 'screen' ? 'survival' : arm, q, xs, ts, previousWait);
  assert(forecast.surviveBps !== null);
  if (arm !== 'screen') {
    assert.deepEqual(e.survival, forecast);
    assert.equal(e.action, forecast.wait ? 'wait' : 'submit');
  } else assert.equal(e.action, 'submit');
  // A control uses the very same lot, execution mixture and all 476 potential next-hour moves.
  let stale = 0;
  for (let j = 24; j < 500; j++) {
    const out = quotedCredit('sell', q.held, (x * xs[j + 1]) / xs[j], (y * ts[j + 1]) / ts[j], rate, 50n);
    if (out < q.minimum) stale++;
  }
  const mass = 476n * BigInt(HOUR);
  const unconditionalBps = Number(((mass - BigInt(stale) * BigInt(lagMs)) * 10000n) / mass);
  return { i, depth, predictedBps: forecast.surviveBps, unconditionalBps, forecast };
}

/** Reveal the future book only after locking the forecast. Check every actual receipt,
 * and forbid a paid failure, fee or fill on an unsigned wait.
 */
function label(arm: Arm, t: Trace, m: Books, rate: bigint) {
  const events = t.events as Order[];
  let lastWait: number | undefined;
  return events.flatMap((e) => {
    if (!e.score) {
      assert(!e.survival && e.action === 'submit');
      return [];
    }
    assert(e.side === 'sell');
    const { i, depth, forecast, predictedBps, unconditionalBps } = reconstruct(
      arm,
      t,
      e,
      m,
      rate,
      lastWait === e.at - HOUR
    );
    if (e.action === 'wait') lastWait = e.at;
    assert.equal(m.timestamps[i + 1], e.at + HOUR);
    const credit = quotedCredit(
      'sell',
      BigInt(e.input),
      m.xorReserves[i + 1] / depth,
      m.tokenReserves[i + 1] / depth,
      rate,
      50n
    );
    const survived = credit >= BigInt(e.minimum);
    const actual = [...t.fills, ...t.failed].filter((r) => r.quotedAt === e.at);
    assert.equal(actual.length, Number(e.action === 'submit'));
    for (const r of actual) {
      assert(r.side === 'sell' && r.timestamp === e.at + HOUR && units(r.fee) === BigInt(e.fee));
      if ('reason' in r) assert(r.reason === 'slippage' && !survived);
      else assert(survived && units(r.output) === credit);
    }
    return [
      {
        phase: t.phase,
        startMs: t.startMs,
        at: e.at,
        quoteUtc: new Date(e.at).toISOString(),
        predictedBps,
        // Ex-post decomposition of lag estimation versus reserve dynamics. Never passed to the policy.
        delayedBps: Math.floor((10000 * (forecast.paths - forecast.stale)) / forecast.paths),
        lagMs: forecast.lagMs,
        unconditionalBps,
        survived,
        wait: e.action === 'wait',
        forced: forecast.previousWait,
        signedXor: xor(BigInt(e.minimum)),
        receiptXor: xor(credit),
        rate: forecast.rate,
        cost: forecast.cost,
        combined: forecast.combined,
        expectedSavingXor: xor(BigInt(forecast.expectedSaving)),
        trimmedSavingXor: xor(BigInt(forecast.trimmedSaving)),
      },
    ];
  });
}

/** Use the original Screen decisions to compare forecasts without selection by the new rule. */
export function survivalForecast(dir?: string) {
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const rate = units(smartTenForwardObservation().fees.sellSwapFeePercent);
  const arms: readonly Arm[] = dir === undefined ? ['screen'] : ['screen', ...MODES];
  return arms.flatMap((arm) => {
    const bytes = readFileSync(join(arm === 'screen' ? 'docs/reports/smart-unwind' : dir!, arm, 'fills.json'));
    if (arm === 'screen')
      assert.equal(
        createHash('sha256').update(bytes).digest('hex'),
        'b1cfbdacae4588fc257c0de787b09fe20444ab1bbad750ecdb307aaf0ec7218d'
      );
    const traces: Trace[] = JSON.parse(bytes.toString('utf8'));
    assert(traces.length === 441 && traces.every((t) => t.arm === arm));
    return ['delay', 'delayHalf'].map((scenario) => {
      const sessions = traces.filter((t) => t.scenario === scenario);
      assert(sessions.length === 117 && new Set(sessions.map((t) => t.startMs)).size === 117);
      const rows = sessions.flatMap((t) => {
        assert(t.panel === 'older' || t.panel === 'recent');
        return label(arm, t, panels[t.panel], rate);
      });
      return { arm, scenario, disjoint: calibration(rows.filter((r) => !r.phase)), daily: calibration(rows), rows };
    });
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored development study');
  process.stdout.write(JSON.stringify(survivalForecast(process.argv[2]), null, 2) + '\n');
}
