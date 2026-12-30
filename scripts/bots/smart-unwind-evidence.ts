/** Post-score only. Apply the frozen screen to the original signed Recheck bids.
 * Use observed outcomes only after assigning a decision, never label rejected or
 * stale bids as successful exits. CLI argument is the scored study directory.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { firstCash, openingCap } from './smart-bid-access';
import { quotedCredit } from './smart-cadence-audit';
import { bestExit } from './smart-recheck-exits';
import { delayedWindow } from './smart-regime-idle';
import { screenAction } from './smart-unwind-rule';
import { unwindForecast } from './smart-unwind-model';
import { HOUR, HOURS, panelDigest, PRIOR, units, xor } from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';

type Sample = {
  at: number;
  decision: string;
  stale: boolean;
  profit: boolean;
  open: boolean;
  cashXor: string;
  paths: number;
  sold: number;
  recent: boolean;
  recentRetry: boolean;
};
type Opening = Parameters<typeof screenAction>[0] & {
  unwind?: ReturnType<typeof unwindForecast> & { decision: string };
};
type Trace = Parameters<typeof firstCash>[1] & {
  panel: 'older' | 'recent';
  startMs: number;
  scenario: string;
  phase: number;
  arm: string;
  decisions: Opening[];
  events: { action: string; at: number; side: string; input: string; minimum: string; fee: string }[];
};

/** Score profitable completion conditional on a settled purchase. Equal-hour weights
 * limit repetition of identical market moves on overlapping development starts.
 */
export function forecastQuality(rows: Sample[]) {
  const fills = rows.filter((r) => !r.stale);
  const buckets = new Map<number, Sample[]>();
  for (const f of fills) {
    assert(Number.isInteger(f.paths) && f.paths > 0 && Number.isInteger(f.sold) && f.sold >= 0 && f.sold <= f.paths);
    const bucket = buckets.get(f.at) ?? [];
    bucket.push(f);
    buckets.set(f.at, bucket);
  }
  const score = (group: Sample[]) => {
    let estimated = 0,
      observed = 0,
      brier = 0;
    for (const r of group) {
      const p = r.sold / r.paths,
        target = Number(r.profit);
      estimated += p;
      observed += target;
      brier += (p - target) ** 2;
    }
    return { estimated: estimated / group.length, observed: observed / group.length, brier: brier / group.length };
  };
  const groups = [...buckets.values()].map(score);
  const equal = (key: 'estimated' | 'observed' | 'brier') => groups.reduce((n, g) => n + g[key], 0) / groups.length;
  return {
    orders: rows.length,
    stale: rows.length - fills.length,
    settled: fills.length,
    settledHours: buckets.size,
    profitable: fills.filter((r) => r.profit).length,
    open: fills.filter((r) => r.open).length,
    cashXor: xor(rows.reduce((sum, r) => sum + units(r.cashXor), 0n)),
    perStart: fills.length ? score(fills) : null,
    perHour: groups.length
      ? { estimated: equal('estimated'), observed: equal('observed'), brier: equal('brier') }
      : null,
  };
}

/** Check the exact rolling history, signed minimum and original horizon for every
 * archived order. Recheck supplies outcomes for historical bids the new rule vetoes.
 */
export function unwindEvidence(root: string) {
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const r = smartTenForwardObservation().fees;
  const costs = {
    buyFee: units(r.networkFeeXor),
    sellFee: units(r.sellNetworkFeeXor),
    buyRate: units(r.swapFeePercent),
    sellRate: units(r.sellSwapFeePercent),
    slip: 5n * 10n ** 17n,
  };
  return ['recheck', 'screen', 'unwind'].flatMap((arm) => {
    const traces: Trace[] = JSON.parse(
      readFileSync(join(arm === 'recheck' ? 'docs/reports/smart-recheck' : root, arm, 'fills.json'), 'utf8')
    );
    return ['delay', 'delayHalf'].map((scenario) => {
      const sessions = traces.filter((t) => t.scenario === scenario);
      assert.equal(sessions.length, 117);
      assert.equal(new Set(sessions.map((t) => t.startMs)).size, 117);
      const decisions: Record<string, number> = {};
      const idle: {
        startMs: number;
        vetoes: number;
        watches: number;
        vetoOutcome: ReturnType<typeof bestExit>;
        watchOutcome: ReturnType<typeof bestExit>;
      }[] = [];
      const rows = sessions.flatMap((t) => {
        const m = panels[t.panel],
          start = m.timestamps.indexOf(t.startMs);
        assert(t.arm === arm && start >= PRIOR && start + HOURS <= m.timestamps.length);
        const orders = t.events.filter((e) => e.action === 'submit');
        const openings = t.decisions.filter((d) => d.action === 'opening');
        const signed = openings.filter((d) => d.admitted);
        assert.equal(signed.length, Number(orders.length > 0));
        for (const d of openings) if (d.unwind) decisions[d.unwind.decision] = (decisions[d.unwind.decision] ?? 0) + 1;
        if (!signed.length) {
          // Ex post upper bound. Use separate groups so a later watch cannot make a veto
          // look like a missed profit. Each group keeps only its best attainable stage.
          const vetoes = openings.filter((d) => d.unwind?.decision === 'veto');
          const watches = openings.filter((d) => d.timing?.action === 'watch');
          const lotCap = openingCap(m.closeUnits[start]);
          const status = (d: Opening) => {
            const i = start + (d.at - t.startMs) / HOUR;
            assert(i >= start && i < start + HOURS - 24 && m.timestamps[i] === d.at);
            const books = Array.from({ length: start + HOURS - i }, (_, j) => ({
              x: m.xorReserves[i + j],
              t: m.tokenReserves[i + j],
            }));
            const path = delayedWindow(d, books, scenario === 'delay' ? 1n : 2n, costs);
            if (path.status === 'possible') {
              const held = quotedCredit('buy', BigInt(d.input), books[1].x, books[1].t, costs.buyRate, 50n);
              assert(held <= lotCap, 'Profitable exit outside the approved lot');
            }
            return path.status;
          };
          idle.push({
            startMs: t.startMs,
            vetoes: vetoes.length,
            watches: watches.length,
            vetoOutcome: bestExit(vetoes.map(status)),
            watchOutcome: bestExit(watches.map(status)),
          });
          return [];
        }
        const [bid] = signed;
        assert(bid.at === orders[0].at && orders[0].side === 'buy' && BigInt(bid.fee) === costs.buyFee);
        const i = start + (bid.at - t.startMs) / HOUR;
        assert(m.timestamps[i] === bid.at && i >= start && i < start + HOURS - 24);
        const q = BigInt(bid.input);
        const signedMinimum = quotedCredit('buy', q, m.xorReserves[i], m.tokenReserves[i], costs.buyRate, 50n);
        assert.equal(BigInt(bid.minimum), signedMinimum, 'Incorrect minimum at signing');
        for (const field of ['input', 'minimum', 'fee'] as const)
          assert.equal(orders[0][field], bid[field], 'Mismatched signed opening ' + field);
        const f = unwindForecast(
          q,
          BigInt(bid.minimum),
          m.xorReserves.slice(i - 502, i + 1),
          m.tokenReserves.slice(i - 502, i + 1),
          {
            x: m.xorReserves[i],
            t: m.tokenReserves[i],
            costs,
            ceiling: q,
            maximum: q,
            available: units('2'),
            remainingMs: (start + HOURS - i) * HOUR,
            opening: true,
            lotCap: openingCap(m.closeUnits[start]),
            limitBps: 500n,
            gain: 0n,
          }
        );
        const decision = screenAction(
          { ...bid, admitted: bid.timing.action === 'now' || bid.timing.action === 'confirmed' },
          f
        );
        if (arm !== 'recheck') {
          assert.deepEqual(bid.unwind, { decision, ...f });
          assert(decision === 'retain' || decision === 'advance');
        }
        const { cash, profit, open, stale } = firstCash(bid, t);
        const d = scenario === 'delay' ? f.full : f.half;
        return [
          {
            startMs: t.startMs,
            phase: t.phase,
            at: bid.at,
            state: bid.timing.state,
            decision,
            profit,
            open,
            stale,
            cashXor: xor(cash),
            paths: d.ordinary.paths,
            sold: d.ordinary.sold,
            recent: d.recent,
            recentRetry: d.recentRetry,
          },
        ];
      });
      const byAction = Object.fromEntries(
        [...new Set(rows.map((r) => r.decision))]
          .sort()
          .map((action) => [action, forecastQuality(rows.filter((r) => r.decision === action))])
      );
      return {
        arm,
        scenario,
        decisions,
        idle,
        byAction,
        all: forecastQuality(rows),
        primary: forecastQuality(rows.filter((r) => !r.phase)),
        recent: forecastQuality(rows.filter((r) => r.recent)),
        withoutRecent: forecastQuality(rows.filter((r) => !r.recent)),
        rows,
      };
    });
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2]);
  process.stdout.write(JSON.stringify(unwindEvidence(process.argv[2]), null, 2) + '\n');
}
