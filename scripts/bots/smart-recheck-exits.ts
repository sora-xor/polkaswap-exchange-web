/** Post-score only. Test whether a delayed purchase ever offered a profitable delayed whole sale.
 * Run with node --import tsx scripts/bots/smart-recheck-exits.ts STUDY_DIRECTORY.
 */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { firstCash } from './smart-bid-access';
import { delayedWindow } from './smart-regime-idle';
import type { recheckEntry } from './smart-recheck-rule';
import { HOUR, HOURS, panelDigest, units, xor } from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';

type Decision = ReturnType<typeof recheckEntry>['opening'];
type Trace = Parameters<typeof firstCash>[1] & {
  panel: 'older' | 'recent';
  startMs: number;
  scenario: string;
  arm: string;
  decisions: Decision[];
  events: { action: string }[];
};
type Status = ReturnType<typeof delayedWindow>['status'];

/** Count each idle account once, reporting the furthest feasible stage among unsigned bids. */
export function bestExit(paths: readonly Status[]) {
  return (['possible', 'reversed', 'belowCost', 'stale'] as const).find((s) => paths.includes(s)) ?? 'absent';
}

/** Keep first-cycle realizations separate from perfect timing. For idle starts, audit only
 * quotes that actually created an unsigned watch. No price outside the original grant is eligible.
 */
export function recheckExits(dir: string) {
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const rates = smartTenForwardObservation().fees;
  const costs = {
    buyRate: units(rates.swapFeePercent),
    sellRate: units(rates.sellSwapFeePercent),
    sellFee: units(rates.sellNetworkFeeXor),
  };
  const traces: Trace[] = JSON.parse(readFileSync(join(dir, 'recheck', 'fills.json'), 'utf8'));
  const wait: Trace[] = JSON.parse(readFileSync('docs/reports/smart-wait/fills.json', 'utf8'));
  return ['delay', 'delayHalf'].map((scenario) => {
    const sessions = traces.filter((t) => t.scenario === scenario);
    assert.equal(sessions.length, 117);
    assert.equal(new Set(sessions.map((t) => t.startMs)).size, 117);
    const rows = sessions.map((t) => {
      const m = panels[t.panel],
        start = m.timestamps.indexOf(t.startMs);
      assert(t.arm === 'recheck' && start >= 0 && start + HOURS <= m.timestamps.length);
      const prior = wait.find((r) => r.startMs === t.startMs && r.scenario === scenario);
      assert(prior && prior.arm === 'wait' && prior.panel === t.panel);
      const waitIdle = !prior.events.some((e) => e.action === 'submit');
      const signed = t.decisions.filter((d) => d.action === 'opening' && d.admitted);
      assert.equal(signed.length, Number(t.events.some((e) => e.action === 'submit')));
      const [first] = signed;
      const quotes = first
        ? [first]
        : t.decisions.filter((d) => d.action === 'opening' && d.timing?.action === 'watch');
      const paths = quotes.map((d) => {
        const at = start + (d.at - t.startMs) / HOUR;
        assert(Number.isInteger(at) && at >= start && at < start + HOURS - 24 && m.timestamps[at] === d.at);
        assert.equal(BigInt(d.fee), units(rates.networkFeeXor));
        const books = Array.from({ length: start + HOURS - at }, (_, i) => ({
          x: m.xorReserves[at + i],
          t: m.tokenReserves[at + i],
        }));
        return delayedWindow(d, books, scenario === 'delay' ? 1n : 2n, costs).status;
      });
      const feasible = bestExit(paths);
      const initial = { startUtc: new Date(t.startMs).toISOString(), waitIdle, feasible, quotes: quotes.length };
      if (!first) return { ...initial, choice: 'idle' as const };
      const cycle = firstCash(first, t);
      assert.equal(cycle.stale, feasible === 'stale');
      const exit = t.fills.find((f) => f.side === 'sell' && !f.partial);
      const failedSales = t.failed.filter(
        (f) => f.side === 'sell' && !cycle.stale && (!exit || f.timestamp < exit.timestamp)
      );
      return {
        ...initial,
        choice: first.timing.action,
        quoteUtc: new Date(first.at).toISOString(),
        profit: cycle.profit,
        open: cycle.open,
        firstCashXor: xor(cycle.cash),
        failedSaleQuotes: failedSales.map((f) => new Date(f.quotedAt!).toISOString()),
      };
    });
    return { scenario, rows };
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2]);
  const dir = process.argv[2];
  writeFileSync(join(dir, 'exits.json'), JSON.stringify(recheckExits(dir), null, 2) + '\n', { flag: 'wx' });
}
