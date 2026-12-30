/** Post-score only. Run node --import tsx scripts/bots/smart-shock-sales.ts STUDY > sales.json.
 * Check signed sell terms through the frozen Refresh receipt audit. Never feed labels back into a policy.
 */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { quotedCredit } from './smart-cadence-audit';
import { saleGroup, saleRows } from './smart-refresh-sales';
import { shockFiles } from './smart-shock-attribution';
import { shockForecast } from './smart-shock-model';
import { HOUR, PRIOR, panelDigest, units } from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';

const arms = ['screen', 'refresh', 'shockEntry', 'shockRisk', 'shock'] as const;
const scenarios = ['delay', 'delayHalf'] as const;
type Trace = Parameters<typeof saleRows>[0];

/** Reconstruct only the signed prefix. Earlier partial fills deplete the visible pool after the depth haircut. */
export function shockSaleRows(...args: Parameters<typeof saleRows>) {
  const [trace, m, costs] = args;
  const { rows, pending } = saleRows(...args);
  const sales = trace.events.filter((e) => e.action === 'submit' && e.side === 'sell');
  assert.equal(sales.length, rows.length + pending);
  const depth = trace.scenario === 'delayHalf' ? 2n : 1n;
  let sold = 0n;
  const forecasts = rows.map((row, j) => {
    const order = sales[j];
    assert.equal(order.at, row.at);
    if (row.kind === 'first') sold = 0n;
    const i = m.timestamps.indexOf(order.at);
    assert(i >= PRIOR);
    const xs: bigint[] = [],
      ts: bigint[] = [];
    for (let k = i - PRIOR; k <= i; k++) {
      const x = m.xorReserves[k] / depth,
        t = m.tokenReserves[k] / depth;
      xs.push((x * t) / (t + sold));
      ts.push(t + sold);
    }
    const input = BigInt(order.input),
      minimum = BigInt(order.minimum);
    const quote = (x: bigint, t: bigint) => quotedCredit('sell', input, x, t, costs.rate, 50n);
    assert.equal(quote(xs[PRIOR], ts[PRIOR]), minimum);
    const { stats } = shockForecast(xs, ts, xs[PRIOR], ts[PRIOR], HOUR, HOUR, quote, minimum);
    assert.equal(stats.excess, 0, 'A sale has no lot ceiling on XOR received');
    if (row.fill) sold += input;
    const regime = stats.extreme ? (stats.hourBps > 0 ? 'extremeUp' : 'extremeDown') : stats.echo ? 'echo' : 'ordinary';
    return {
      ...row,
      regime,
      rapid: stats.rapid,
      shockExamples: stats.examples,
      shockUpdates: stats.updates,
      shock: { update: stats.updateBps, adverse: stats.adverseBps, fill: stats.fillBps },
    };
  });
  return { rows: forecasts, pending };
}
type Row = ReturnType<typeof shockSaleRows>['rows'][number];

/** Evaluate both models on identical orders with the same per-order and equal-hour weights. */
export function shockSaleGroup(rows: Row[]) {
  const prior = saleGroup(rows);
  const current = saleGroup(
    rows.map((r) => ({ ...r, refresh: r.shock, examples: r.shockExamples, updates: r.shockUpdates }))
  );
  return {
    ...prior,
    refreshNoExamples: prior.noExamples,
    refreshNoUpdates: prior.noUpdates,
    noExamples: current.noExamples,
    noUpdates: current.noUpdates,
    update: { ...prior.update, shock: current.update.refresh },
    adverse: { ...prior.adverse, shock: current.adverse.refresh, shockAll: current.adverse.refreshAll },
    fill: { ...prior.fill, shock: current.fill.refresh },
  };
}

/** Match the delayed development roster and both schedules against the scored grant rows. */
export function shockSales(root: string) {
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const rates = smartTenForwardObservation().fees;
  const costs = { fee: units(rates.sellNetworkFeeXor), rate: units(rates.sellSwapFeePercent) };
  return arms.flatMap((arm) => {
    const { csv, fills } = shockFiles(root, arm);
    const traces: Trace[] = JSON.parse(fills);
    const grants = csv
      .trimEnd()
      .split('\n')
      .slice(1)
      .map((s) => s.split(','));
    return scenarios.flatMap((scenario) => {
      const sample = traces.filter((t) => t.scenario === scenario);
      const roster = new Map(
        grants.filter((r) => r[3] === scenario && r[4] === arm && r[5] === 'accepted').map((r) => [Date.parse(r[0]), r])
      );
      assert.equal(roster.size, 117);
      const reviewed = sample.map((t) => {
        const grant = roster.get(t.startMs);
        assert(
          t.arm === arm &&
            (t.panel === 'older' || t.panel === 'recent') &&
            grant &&
            grant[1] === t.panel &&
            grant[2] === String(t.phase)
        );
        assert.equal(Number(grant[13]), t.failed.length);
        assert.equal(Number(grant[10]), t.fills.length);
        roster.delete(t.startMs);
        return { ...shockSaleRows(t, panels[t.panel], costs), phase: t.phase };
      });
      assert.equal(roster.size, 0);
      return [true, false].map((daily) => {
        const starts = reviewed.filter((t) => daily || t.phase === 0);
        assert.equal(starts.length, daily ? 117 : 10);
        const rows = starts.flatMap((t) => t.rows);
        const pending = starts.reduce((s, t) => s + t.pending, 0);
        const group = (k: Row['kind']) => shockSaleGroup(rows.filter((r) => r.kind === k));
        const regime = (name: Row['regime']) => shockSaleGroup(rows.filter((r) => r.regime === name));
        return {
          arm,
          scenario,
          daily,
          starts: starts.length,
          submitted: rows.length + pending,
          pending,
          all: shockSaleGroup(rows),
          first: group('first'),
          retry: group('retry'),
          continuation: group('continuation'),
          ordinary: regime('ordinary'),
          extremeUp: regime('extremeUp'),
          extremeDown: regime('extremeDown'),
          echo: regime('echo'),
          rapid: shockSaleGroup(rows.filter((r) => r.rapid)),
        };
      });
    });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored folder');
  console.log(JSON.stringify(shockSales(process.argv[2]), null, 2));
}
