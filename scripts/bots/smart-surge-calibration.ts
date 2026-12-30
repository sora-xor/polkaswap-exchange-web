/**
 * Post-score only. Run node --import tsx scripts/bots/smart-surge-calibration.ts > calibration.json
 * on the pinned development snapshot. Each eligible hourly close is one hypothetical 1 XOR bid.
 * Overlapping histories are descriptive. No triggers, session weights, sales or account returns.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import type { QuantMarket } from '@/features/bot-trading/quant-loop';
import { openingCap } from './smart-bid-access';
import { quotedCredit } from './smart-cadence-audit';
import type { CapacityCosts } from './smart-execution-capacity';
import { smartIntrahour } from './smart-intrahour';
import { surgeAccess } from './smart-surge-model';
import { HOUR, HOURS, panelDigest, PRIOR, units } from './smart-validation-replay';
import { bidAccess } from './smart-window-model';
import { comparisonPanels, smartNineForwardObservation, smartTenForwardObservation } from './super-smart-compare';

const INPUT = 10n ** 18n;
const SLIP = 50n;
const RATE = 10n ** 20n;
const CONSTANT = 5000;
const MIN_SUPPORT = 3;
type Market = Pick<QuantMarket, 'timestamps' | 'xorReserves' | 'tokenReserves' | 'closeUnits'>;
type Pools = ReturnType<typeof smartIntrahour>['pools'];
const DELAYS = [15, 30, 45, 60] as const;
type Clock = { pools: Pools; delayMinutes: (typeof DELAYS)[number] };
type Row = {
  at: number;
  hourBps: number;
  surgeExamples: number;
  bidExamples: number;
  surge: number | null;
  stress: number | null;
  bidAccess: number | null;
  result: 'fill' | 'stale' | 'excess';
  unchangedBook: boolean;
};

/** Forecast from the trailing window first, then label from the next completed book in this panel. */
function inspect(m: Market, costs: CapacityCosts, clock?: Clock) {
  const { timestamps, xorReserves: xs, tokenReserves: ts, closeUnits } = m;
  const n = timestamps.length;
  assert(n > PRIOR + 1 && [xs, ts, closeUnits].every((v) => v.length === n));
  assert(costs.buyRate >= 0n && costs.buyRate < RATE && costs.slip * 10000n === RATE * SLIP);
  for (let i = 0; i < n; i++) {
    assert(Number.isSafeInteger(timestamps[i]) && (!i || timestamps[i] - timestamps[i - 1] === HOUR));
    assert(xs[i] > 1n && ts[i] > 1n && closeUnits[i] === (xs[i] * 10n ** 36n) / ts[i]);
    const anchor = clock?.pools.get(timestamps[i]);
    if (anchor) assert.deepEqual(anchor, [xs[i], ts[i]], 'Quarter books disagree with the hourly panel');
  }
  const net = (INPUT * (RATE - costs.buyRate)) / RATE;
  const rows: Row[] = [];
  const skipped = { impact: 0, dust: 0, lot: 0 };
  const estimateMs = clock ? clock.delayMinutes * 60_000 : HOUR;
  let incomplete = 0;
  for (let i = PRIOR; i + 1 < n; i++) {
    const at = timestamps[i];
    if (clock && (!clock.pools.has(at) || DELAYS.some((lag) => !clock.pools.has(at + lag * 60_000)))) {
      incomplete++;
      continue;
    }
    const x = xs[i],
      t = ts[i];
    if (19n * net > x) {
      skipped.impact++;
      continue;
    }
    const minimum = quotedCredit('buy', INPUT, x, t, costs.buyRate, SLIP);
    if (!minimum) {
      skipped.dust++;
      continue;
    }
    const lotCap = openingCap(closeUnits[i]);
    if (quotedCredit('buy', INPUT, x, t, costs.buyRate, 0n) > lotCap) {
      skipped.lot++;
      continue;
    }
    const terms = {
      x,
      t,
      costs,
      lotCap,
      ceiling: INPUT,
      maximum: INPUT,
      available: units('2'),
      limitBps: 500n,
      opening: true,
      gain: 0n,
      remainingMs: HOURS * HOUR,
    };
    const args = [
      INPUT,
      minimum,
      terms,
      xs.slice(i - PRIOR, i + 1),
      ts.slice(i - PRIOR, i + 1),
      HOUR,
      estimateMs,
    ] as const;
    const { stats } = surgeAccess(...args);
    const bid = bidAccess(...args);
    assert.equal(stats.rapid, Math.abs(stats.hourBps) > 50);
    assert.equal(stats.fillBps === null, !stats.examples);
    assert.equal(stats.stressBps === null, !stats.examples);
    // Retain the original signed minimum and lot cap. A receipt does not have a new impact gate.
    const [receiptX, receiptT] = clock ? clock.pools.get(at + estimateMs)! : [xs[i + 1], ts[i + 1]];
    const received = quotedCredit('buy', INPUT, receiptX, receiptT, costs.buyRate, SLIP);
    rows.push({
      at,
      hourBps: stats.hourBps,
      surgeExamples: stats.examples,
      bidExamples: bid.examples,
      surge: stats.fillBps,
      stress: stats.stressBps,
      bidAccess: bid.examples ? Number((10000n * bid.fill) / (bid.fill + bid.missed)) : null,
      result: received < minimum ? 'stale' : received > lotCap ? 'excess' : 'fill',
      unchangedBook: x === receiptX && t === receiptT,
    });
  }
  const opportunities = n - PRIOR - 1;
  assert.equal(rows.length + incomplete + skipped.impact + skipped.dust + skipped.lot, opportunities);
  return { opportunities, incomplete, skipped, rows };
}

/** Sum integer basis point errors before normalizing into probability units. */
function errors(rows: Row[], model: 'surge' | 'stress' | 'bidAccess' | 'constant') {
  let n = 0,
    fills = 0,
    forecast = 0,
    absolute = 0,
    squared = 0;
  for (const row of rows) {
    const p = model === 'constant' ? CONSTANT : row[model];
    if (p === null) continue;
    assert(Number.isSafeInteger(p) && p >= 0 && p <= 10000);
    const y = Number(row.result === 'fill');
    const error = p - y * 10000;
    n++;
    fills += y;
    forecast += p;
    absolute += Math.abs(error);
    squared += error * error;
  }
  assert(Number.isSafeInteger(squared));
  return {
    n,
    abstained: rows.length - n,
    fills,
    observed: n ? fills / n : null,
    forecast: n ? forecast / (n * 10000) : null,
    bias: n ? (forecast - fills * 10000) / (n * 10000) : null,
    mae: n ? absolute / (n * 10000) : null,
    brier: n ? squared / (n * 1e8) : null,
  };
}

/** Identical denominators for all comparisons. The best constant is an ex-post Brier bound only. */
function matched(rows: Row[]) {
  const constant = errors(rows, 'constant');
  const { n, fills } = constant;
  return {
    n,
    surge: errors(rows, 'surge'),
    stress: errors(rows, 'stress'),
    bidAccess: errors(rows, 'bidAccess'),
    constant,
    hindsightConstantBrier: n ? (fills * (n - fills)) / (n * n) : null,
  };
}

/** Distinguish no forecast from limited historical support below the Surge trading threshold. */
function group(rows: Row[]) {
  const paired = rows.filter((r) => r.surge !== null && r.bidAccess !== null);
  const support = (key: 'surgeExamples' | 'bidExamples') => ({
    none: rows.filter((r) => !r[key]).length,
    oneOrTwo: rows.filter((r) => r[key] > 0 && r[key] < MIN_SUPPORT).length,
    threeOrMore: rows.filter((r) => r[key] >= MIN_SUPPORT).length,
  });
  return {
    n: rows.length,
    fills: rows.filter((r) => r.result === 'fill').length,
    stale: rows.filter((r) => r.result === 'stale').length,
    excess: rows.filter((r) => r.result === 'excess').length,
    unchangedBook: rows.filter((r) => r.unchangedBook).length,
    support: { surge: support('surgeExamples'), bidAccess: support('bidExamples') },
    surge: errors(rows, 'surge'),
    stress: errors(rows, 'stress'),
    bidAccess: errors(rows, 'bidAccess'),
    matched: matched(paired),
    matchedSurgeThree: matched(paired.filter((r) => r.surgeExamples >= MIN_SUPPORT)),
  };
}

/** Rapid signs follow protected DAI received per XOR, using the model's integer symmetric change. */
function groups(rows: Row[]) {
  return {
    all: group(rows),
    ordinary: group(rows.filter((r) => Math.abs(r.hourBps) <= 50)),
    rapid: group(rows.filter((r) => Math.abs(r.hourBps) > 50)),
    rapidUp: group(rows.filter((r) => r.hourBps > 50)),
    rapidDown: group(rows.filter((r) => r.hourBps < -50)),
  };
}

/** Build forecasts separately so neither a label nor the 502-hour history crosses an archive boundary. */
export function calibrateSurge(panels: { older: Market; recent: Market }, costs: CapacityCosts) {
  const older = inspect(panels.older, costs);
  const recent = inspect(panels.recent, costs);
  const summarize = ({ opportunities, skipped, rows }: ReturnType<typeof inspect>) => ({
    opportunities,
    skipped,
    groups: groups(rows),
  });
  return {
    inputXor: '1',
    delayHours: 1,
    priorHours: PRIOR,
    slippageBps: Number(SLIP),
    impactBps: 500,
    constantBps: CONSTANT,
    minimumSurgeExamples: MIN_SUPPORT,
    older: summarize(older),
    recent: summarize(recent),
    pooled: { groups: groups([...older.rows, ...recent.rows]) },
  };
}

/** Keep the same signed close and history at every delay. Only the known clock and its receipt vary. */
export function calibrateSurgeClocks(recent: Market, costs: CapacityCosts, pools: Pools) {
  const samples = DELAYS.map((delayMinutes) => inspect(recent, costs, { pools, delayMinutes }));
  const { opportunities, incomplete, skipped, rows: hourly } = samples.at(-1)!;
  const clocks = samples.map(({ rows }, index) => {
    assert.equal(rows.length, hourly.length);
    const vs60 = { bothFill: 0, onlyEarlier: 0, onlyHour: 0, bothMiss: 0 };
    for (const [i, row] of rows.entries()) {
      const hour = hourly[i];
      assert.equal(row.at, hour.at);
      assert.equal(row.hourBps, hour.hourBps);
      assert.equal(row.surgeExamples, hour.surgeExamples);
      assert.equal(row.bidExamples, hour.bidExamples);
      const fill = row.result === 'fill',
        later = hour.result === 'fill';
      if (fill && later) vs60.bothFill++;
      else if (fill) vs60.onlyEarlier++;
      else if (later) vs60.onlyHour++;
      else vs60.bothMiss++;
    }
    return { delayMinutes: DELAYS[index], groups: groups(rows), vs60 };
  });
  // Inclusion is sampled at one instant. An earlier miss need not persist to the hour.
  const paths = hourly.map((r, i) => ({
    rapid: Math.abs(r.hourBps) > 50,
    pattern: samples.map((s) => (s.rows[i].result === 'fill' ? 'F' : 'M')).join(''),
  }));
  const summarize = (subset: typeof paths) => ({
    count: subset.length,
    alwaysFilled: subset.filter((p) => !p.pattern.includes('M')).length,
    alwaysMissed: subset.filter((p) => !p.pattern.includes('F')).length,
    lostFill: subset.filter((p) => p.pattern.includes('FM')).length,
    regainedFill: subset.filter((p) => p.pattern.includes('MF')).length,
    patterns: Object.fromEntries([...Map.groupBy(subset, (p) => p.pattern)].map(([k, v]) => [k, v.length])),
  });
  const survival = {
    all: summarize(paths),
    rapid: summarize(paths.filter((p) => p.rapid)),
    ordinary: summarize(paths.filter((p) => !p.rapid)),
  };
  return { panel: 'recent', opportunities, incomplete, skipped, clocks, survival };
}

/** Extend the pinned quarter series only through the last completed development hour. */
function quarterPools(last: Parameters<typeof smartIntrahour>[1]) {
  const pins = {
    Timing: '340df6f801e5778c5ebde574da1c77f94d1f1cd932d979453106f21a0004a0bb',
    Six: '4dd1a3cb56bff811dedc3a28c3028a8ccc6599160823f4aa9121877a2a5ed3d3',
    Eight: 'ef32baefc0793fc74c5adc9f57ee4b97edd0abbb7dec6d01be2b4ebc888a6152',
  };
  const extra = Object.entries(pins).map(([name, digest]) => {
    const raw = readFileSync('tests/fixtures/bot-trading/xorDaiSmart' + name + '20261216.json');
    assert.equal(createHash('sha256').update(raw).digest('hex'), digest);
    return JSON.parse(raw.toString('utf8')).quarter as typeof last;
  });
  return smartIntrahour(15, ...extra, smartNineForwardObservation().quarter, last).pools;
}

/** Fixed development panels and original costs only. No command-line data sources. */
export function surgeCalibration() {
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const { fees: rates, quarter } = smartTenForwardObservation();
  const costs = {
    buyRate: units(rates.swapFeePercent),
    sellRate: units(rates.sellSwapFeePercent),
    buyFee: units(rates.networkFeeXor),
    sellFee: units(rates.sellNetworkFeeXor),
    slip: units('0.5'),
  };
  const intrahour = calibrateSurgeClocks(panels.recent, costs, quarterPools(quarter));
  assert(intrahour.opportunities > intrahour.incomplete, 'No complete development quarter books');
  return { ...calibrateSurge(panels, costs), intrahour };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  console.log(JSON.stringify(surgeCalibration(), null, 2));
}
