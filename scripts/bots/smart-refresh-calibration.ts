/**
 * Post-score only. Run node --import tsx scripts/bots/smart-refresh-calibration.ts > calibration.json
 * on the pinned development snapshot. Each eligible close is a hypothetical 1 XOR bid.
 * A changed book is an endpoint comparison. Intervening trades and reversals are unobserved.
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
import { refreshAccess } from './smart-refresh-model';
import { surgeAccess } from './smart-surge-model';
import { HOUR, HOURS, panelDigest, PRIOR, units } from './smart-validation-replay';
import { bidAccess } from './smart-window-model';
import { comparisonPanels, smartNineForwardObservation, smartTenForwardObservation } from './super-smart-compare';

const INPUT = 10n ** 18n;
const DELAYS = [15, 30, 45, 60] as const;
type Market = Pick<QuantMarket, 'timestamps' | 'xorReserves' | 'tokenReserves' | 'closeUnits'>;
type Pools = ReturnType<typeof smartIntrahour>['pools'];

/** Unconditional trailing frequencies. A flat training window has no conditional adverse estimate. */
function baseline(changes: number, misses: number, minutes: number) {
  assert(misses >= 0 && misses <= changes && changes <= PRIOR);
  const total = PRIOR * 60;
  return {
    update: Math.floor((10000 * changes * minutes) / total),
    adverse: changes ? Math.floor((10000 * misses) / changes) : null,
    fill: Math.floor((10000 * (total - misses * minutes)) / total),
  };
}

/** Score one signed hourly book against the observed reserves at the specified lag. */
function observe(
  args: Parameters<typeof refreshAccess>,
  receipt: readonly [bigint, bigint],
  constant: ReturnType<typeof baseline>
) {
  const [input, minimum, { x, t, costs, lotCap }] = args;
  const { stats } = refreshAccess(...args);
  const { stats: surge } = surgeAccess(...args);
  const bid = bidAccess(...args);
  assert.equal(stats.hourBps, surge.hourBps);
  assert.equal(stats.rapid, Math.abs(stats.hourBps) > 50);
  assert(stats.days <= stats.updates && stats.updates <= stats.examples && stats.stale + stats.excess <= stats.updates);
  assert.equal(surge.fillBps === null, !surge.examples);
  const credit = quotedCredit('buy', input, receipt[0], receipt[1], costs.buyRate, 50n);
  const update = x !== receipt[0] || t !== receipt[1];
  const adverse = credit < minimum || credit > lotCap;
  assert(!adverse || update);
  return {
    update,
    adverse,
    fill: !adverse,
    excess: credit > lotCap,
    hourBps: stats.hourBps,
    examples: stats.examples,
    updates: stats.updates,
    days: stats.days,
    refresh: { update: stats.updateBps, adverse: stats.adverseBps, fill: stats.fillBps },
    surge: surge.fillBps,
    bidAccess: bid.examples ? Number((10000n * bid.fill) / (bid.fill + bid.missed)) : null,
    constant,
  };
}
type Row = ReturnType<typeof observe>;

/** Errors in probability units. Bias is forecast minus observed frequency. */
function score(rows: Row[], outcome: 'fill' | 'update' | 'adverse', probability: (r: Row) => number) {
  const n = rows.length;
  let events = 0,
    forecast = 0,
    squared = 0;
  for (const row of rows) {
    const p = probability(row),
      y = Number(row[outcome]);
    assert(Number.isSafeInteger(p) && p >= 0 && p <= 10000);
    events += y;
    forecast += p;
    squared += (p - 10000 * y) ** 2;
  }
  assert(Number.isSafeInteger(squared));
  return {
    n,
    observed: n ? events / n : null,
    forecast: n ? forecast / (10000 * n) : null,
    bias: n ? (forecast - 10000 * events) / (10000 * n) : null,
    brier: n ? squared / (1e8 * n) : null,
  };
}

/** Only actual updates enter adverse calibration. The earlier policies forecast combined fills only. */
function group(rows: Row[]) {
  const changed = rows.filter((r) => r.update);
  const adverse = changed.filter((r) => r.constant.adverse !== null);
  const matched = rows.filter((r) => r.examples > 0 && r.surge !== null && r.bidAccess !== null);
  const zeroExamples = rows.filter((r) => !r.examples);
  const zeroUpdates = rows.filter((r) => !r.updates);
  const fill = (sample: Row[]) => ({
    n: sample.length,
    refresh: score(sample, 'fill', (r) => r.refresh.fill),
    constant: score(sample, 'fill', (r) => r.constant.fill),
  });
  const comparison = (sample: Row[]) => ({
    ...fill(sample),
    surge: score(sample, 'fill', (r) => r.surge!),
    bidAccess: score(sample, 'fill', (r) => r.bidAccess!),
  });
  return {
    n: rows.length,
    fills: rows.filter((r) => r.fill).length,
    unchangedBook: rows.length - changed.length,
    stale: rows.filter((r) => r.adverse && !r.excess).length,
    excess: rows.filter((r) => r.excess).length,
    zeroSupport: {
      refresh: fill(zeroExamples),
      noUpdates: fill(zeroUpdates),
      surge: rows.filter((r) => r.surge === null).length,
      bidAccess: rows.filter((r) => r.bidAccess === null).length,
    },
    update: {
      refresh: score(rows, 'update', (r) => r.refresh.update),
      constant: score(rows, 'update', (r) => r.constant.update),
    },
    adverse: {
      updated: changed.length,
      constantAbstained: changed.length - adverse.length,
      refreshAll: score(changed, 'adverse', (r) => r.refresh.adverse),
      refresh: score(adverse, 'adverse', (r) => r.refresh.adverse),
      constant: score(adverse, 'adverse', (r) => r.constant.adverse!),
    },
    fill: fill(rows),
    matched: comparison(matched),
    matchedRefreshThree: comparison(matched.filter((r) => r.days >= 3)),
  };
}

/** Positive rapid moves buy more DAI per XOR at the fixed protected size. */
function groups(rows: Row[]) {
  return {
    all: group(rows),
    ordinary: group(rows.filter((r) => Math.abs(r.hourBps) <= 50)),
    rapid: group(rows.filter((r) => Math.abs(r.hourBps) > 50)),
    rapidUp: group(rows.filter((r) => r.hourBps > 50)),
    rapidDown: group(rows.filter((r) => r.hourBps < -50)),
  };
}

/** Count all 502 trailing transitions using each origin's own bid and cap, independent of signing gates. */
function inspect(m: Market, costs: CapacityCosts, pools?: Pools) {
  const { timestamps, xorReserves: xs, tokenReserves: ts, closeUnits } = m;
  const n = timestamps.length;
  assert(n > PRIOR + 1 && [xs, ts, closeUnits].every((v) => v.length === n));
  const rate = 10n ** 20n;
  assert(costs.buyRate >= 0n && costs.buyRate < rate && costs.slip === rate / 200n);
  const net = (INPUT * (rate - costs.buyRate)) / rate;
  const clocks = DELAYS.map((delayMinutes) => ({ delayMinutes, rows: [] as Row[] }));
  const rows: Row[] = [];
  const weeks = new Map<number, Row[]>();
  const skipped = { impact: 0, dust: 0, lot: 0 };
  const cumulative = [{ changes: 0, misses: 0 }];
  let previous = 0n,
    cap = 0n,
    incomplete = 0;
  for (let i = 0; i < n; i++) {
    const x = xs[i],
      t = ts[i],
      at = timestamps[i];
    assert(Number.isSafeInteger(at) && (!i || at - timestamps[i - 1] === HOUR));
    assert(x > 1n && t > 1n && closeUnits[i] === (x * 10n ** 36n) / t);
    const anchor = pools?.get(at);
    if (anchor) assert.deepEqual(anchor, [x, t], 'Quarter books disagree with hourly panel');
    const minimum = quotedCredit('buy', INPUT, x, t, costs.buyRate, 50n);
    if (i)
      cumulative.push({
        changes: cumulative[i - 1].changes + Number(x !== xs[i - 1] || t !== ts[i - 1]),
        misses: cumulative[i - 1].misses + Number(minimum < previous || minimum > cap),
      });
    previous = minimum;
    cap = openingCap(closeUnits[i]);
    if (i < PRIOR || i + 1 === n) continue;
    if (19n * net > x) {
      skipped.impact++;
      continue;
    }
    if (!minimum) {
      skipped.dust++;
      continue;
    }
    if (quotedCredit('buy', INPUT, x, t, costs.buyRate, 0n) > cap) {
      skipped.lot++;
      continue;
    }
    const changes = cumulative[i].changes - cumulative[i - PRIOR].changes;
    const misses = cumulative[i].misses - cumulative[i - PRIOR].misses;
    const terms = {
      x,
      t,
      costs,
      lotCap: cap,
      ceiling: INPUT,
      maximum: INPUT,
      available: units('2'),
      limitBps: 500n,
      opening: true,
      gain: 0n,
      remainingMs: HOURS * HOUR,
    };
    const history = [INPUT, minimum, terms, xs.slice(i - PRIOR, i + 1), ts.slice(i - PRIOR, i + 1), HOUR] as const;
    const hourly = observe([...history, HOUR], [xs[i + 1], ts[i + 1]], baseline(changes, misses, 60));
    rows.push(hourly);
    const week = Math.floor((i - PRIOR) / (7 * 24));
    const sample = weeks.get(week) ?? [];
    sample.push(hourly);
    weeks.set(week, sample);
    if (!pools) continue;
    if (!anchor || DELAYS.some((d) => !pools.has(at + d * 60000))) {
      incomplete++;
      continue;
    }
    for (const { delayMinutes: d, rows: sample } of clocks) {
      const row =
        d === 60 ? hourly : observe([...history, d * 60000], pools.get(at + d * 60000)!, baseline(changes, misses, d));
      assert.equal(row.hourBps, hourly.hourBps);
      assert.equal(row.examples, hourly.examples);
      sample.push(row);
    }
  }
  const opportunities = n - PRIOR - 1;
  assert.equal(rows.length + skipped.impact + skipped.dust + skipped.lot, opportunities);
  if (pools) for (const c of clocks) assert.equal(c.rows.length + incomplete, rows.length);
  // Complete disjoint weeks, anchored at the first eligible panel hour. Report
  // partial or skipped windows separately and never use these errors as inputs.
  const weekly = [...weeks].map(([week, sample]) => {
    const { update, adverse, matched } = group(sample);
    return { week, n: sample.length, complete: sample.length === 7 * 24, update, adverse, matched };
  });
  return { rows, clocks, incomplete, summary: { opportunities, skipped, groups: groups(rows), weekly } };
}

/** No forecasts or trailing labels cross panel boundaries. Quarter comparisons are paired by construction. */
export function calibrateRefresh(panels: { older: Market; recent: Market }, costs: CapacityCosts, pools: Pools) {
  const older = inspect(panels.older, costs);
  const recent = inspect(panels.recent, costs, pools);
  return {
    inputXor: '1',
    priorHours: PRIOR,
    delayHours: 1,
    slippageBps: 50,
    impactBps: 500,
    older: older.summary,
    recent: recent.summary,
    pooled: { groups: groups([...older.rows, ...recent.rows]) },
    intrahour: {
      panel: 'recent',
      eligible: recent.rows.length,
      incomplete: recent.incomplete,
      clocks: recent.clocks.map(({ delayMinutes, rows }) => ({ delayMinutes, groups: groups(rows) })),
    },
  };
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
export function refreshCalibration() {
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
  const report = calibrateRefresh(panels, costs, quarterPools(quarter));
  assert(report.intrahour.eligible > report.intrahour.incomplete, 'No complete development quarter books');
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  console.log(JSON.stringify(refreshCalibration(), null, 2));
}
