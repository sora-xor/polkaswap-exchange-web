/** Post-score only. Run smart-split-forecast.ts STUDY > STUDY/forecast.json.
 * Freeze the account prefix before attaching any realized decisions or outcomes.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { openingCap } from './smart-bid-access';
import { gradeDefer } from './smart-defer-forecast';
import { settleBid } from './smart-defer-model';
import { bidRisk } from './smart-latency-rule';
import type { nextAudit } from './smart-next-forecast';
import type { historicalAudit } from './smart-next-history';
import { nextForecast } from './smart-next-model';
import { signingModel } from './smart-split-access';
import { splitFiles } from './smart-split-attribution';
import { gradeSplit, splitWindows, type SplitForecast } from './smart-split-grade';
import { splitSources } from './smart-split-ledger';
import { splitOpening } from './smart-split-rule';
import {
  boundedMarket,
  HOUR,
  HOURS,
  PRIOR,
  panelDigest,
  units,
  validationCandidate,
  xor,
} from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';
import { launchReview } from './super-smart-forward';

type Offer = Parameters<typeof splitOpening>[1];
type Trace = {
  panel: 'older' | 'recent';
  scenario: 'delay' | 'delayHalf';
  phase: number;
  arm: string;
  startMs: number;
  events: { at: number }[];
  decisions: Offer[];
  history: NonNullable<Parameters<typeof bidRisk>[1]>;
};
type Forecast = Omit<SplitForecast, 'conditionalBps'>;

/** Recover the exact counts from the prior equal-weight delayed paths. Refuse
 * ambiguous or mixed clocks. The history benchmark uses one expiry when cold.
 */
export function countedForecast(f: Forecast, count: number): SplitForecast {
  assert(Number.isInteger(count) && count > 0 && count < 10000);
  const recover = (bps: number) => {
    assert(Number.isInteger(bps) && bps >= 0 && bps <= 10000);
    const n = Math.ceil((count * bps) / 10000);
    assert.equal(Math.floor((n * 10000) / count), bps);
    return n;
  };
  const signed = count - recover(f.unsignedBps),
    filled = recover(f.fillBps);
  assert.equal(filled + recover(f.staleBps), signed);
  return { ...f, conditionalBps: signed ? Math.floor((filled * 10000) / signed) : null };
}

type Immediate = { at: number; now: { outcome: string }; nextNow: number; splitNow: number };
/** Every sign-now alternative is signed by construction. This checks conditional
 * coverage even on offers the live decision rule would have declined.
 */
export function immediateScore(rows: readonly Immediate[], equalHours: boolean) {
  if (!rows.length) return null;
  const groups = equalHours ? [...Map.groupBy(rows, (r) => r.at).values()] : rows.map((r) => [r]);
  const mean = (fn: (r: Immediate) => number) =>
    groups.reduce((s, g) => s + g.reduce((v, r) => v + fn(r), 0) / g.length, 0) / groups.length;
  const filled = (r: Immediate) => Number(r.now.outcome !== 'stale');
  assert(
    rows.every(
      (r) =>
        r.now.outcome !== 'idle' && [r.splitNow, r.nextNow].every((p) => Number.isInteger(p) && p >= 0 && p <= 10000)
    )
  );
  const model = (k: 'nextNow' | 'splitNow') => ({
    mean: mean((r) => r[k] / 10000),
    brier: mean((r) => (r[k] / 10000 - filled(r)) ** 2),
  });
  return { observed: mean(filled), next: model('nextNow'), split: model('splitNow') };
}

/** Rebuild the Split and Next forecasts on each original Screen decision.
 * Archived alternatives cover a forced bid now versus a single skip followed
 * by ordinary Screen. The first later signature may have a paid miss.
 */
export function splitAudit(root: string) {
  splitSources();
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  const costs = {
    buyFee: units(rates.networkFeeXor),
    sellFee: units(rates.sellNetworkFeeXor),
    buyRate: units(rates.swapFeePercent),
    sellRate: units(rates.sellSwapFeePercent),
    slip: 5n * 10n ** 17n,
  };
  const strategy = validationCandidate('smart-v22');
  const key = (scenario: string, start: number, at: number) => [scenario, start, at].join();
  const archive = 'docs/reports/smart-next/';
  const prior: ReturnType<typeof nextAudit> = JSON.parse(readFileSync(archive + 'forecast.json', 'utf8'));
  const benchmark: ReturnType<typeof historicalAudit> = JSON.parse(readFileSync(archive + 'history.json', 'utf8'));
  const labels = new Map(prior.rows.map((r) => [key(r.scenario, r.start, r.at), r]));
  const history = new Map(benchmark.rows.map((r) => [key(r.scenario, r.start, r.at), r]));
  const clocks = ['delay', 'delayHalf'];
  const traces = (arm: 'screen' | 'splitBoth') => {
    const all: Trace[] = JSON.parse(splitFiles(root, arm).fills);
    assert(all.length === 441 && all.every((t) => t.arm === arm));
    const delayed = all.filter((t) => clocks.includes(t.scenario));
    for (const s of clocks) assert.equal(delayed.filter((t) => t.scenario === s).length, 117);
    return delayed;
  };
  const scored = traces('splitBoth');
  let matched = 0;
  const rows = traces('screen').flatMap((t) => {
    const { startMs: start, panel, scenario, phase } = t;
    const source = panels[panel],
      j = source.timestamps.indexOf(start);
    assert(j >= PRIOR && j + HOURS <= source.timestamps.length);
    const review = launchReview(boundedMarket(source, j - PRIOR, j + 1), strategy, rates);
    assert.equal(review.rejection, undefined);
    const candidate = scored.find((c) => c.startMs === start && c.scenario === scenario)!;
    assert(candidate.phase === phase && candidate.panel === panel);
    const first = t.events[0];
    return t.decisions.flatMap((d) => {
      if (d.action !== 'opening' || (first && d.at > first.at)) return [];
      const { at, estimateMs, elapsedMs } = d;
      const i = source.timestamps.indexOf(at);
      assert(i >= j && i < j + HOURS - 24 && elapsedMs === HOUR && estimateMs === HOUR);
      assert.equal(d.admitted, first?.at === at);
      assert.equal(estimateMs, bidRisk(at, t.history).estimateMs);
      const xs = source.xorReserves.slice(i - PRIOR, i + 1),
        ts = source.tokenReserves.slice(i - PRIOR, i + 1);
      const input = BigInt(d.input),
        horizon = start + HOURS * HOUR - at;
      const terms = {
        costs,
        x: xs[PRIOR],
        t: ts[PRIOR],
        remainingMs: horizon,
        available: units('2'),
        ceiling: input,
        maximum: units(strategy.amount),
        lotCap: openingCap(source.closeUnits[j]),
        opening: true,
        gain: 0n,
        limitBps: 100n * BigInt(review.impactLimit),
      };
      const q = {
        input,
        minimum: BigInt(d.minimum),
        floor: BigInt(d.floor),
        estimateMs,
        elapsedMs,
        watching: d.timing.action === 'watch',
        admitted: d.admitted,
        target: BigInt(d.target!),
      };
      const choice = splitOpening('splitBoth', d, xs, ts, terms);
      assert('split' in choice);
      const { split } = choice;
      const previous = nextForecast(q, xs, ts, terms);
      const check = candidate.decisions.find((c) => c.action === 'opening' && c.at === at);
      const same =
        !!check &&
        'split' in check &&
        isDeepStrictEqual(candidate.history, t.history) &&
        d.input === check.input &&
        d.minimum === check.minimum &&
        (check.split as typeof split).original === d.admitted;
      if (same) {
        assert.deepEqual(check.split, split);
        matched++;
      }
      // Only the post-score audit can use the following labels or realized books.
      const id = key(scenario, start, at),
        saved = labels.get(id),
        base = history.get(id);
      assert(saved && base && saved.panel === panel && saved.phase === phase && saved.horizon === horizon);
      assert.equal(saved.fee, d.fee);
      assert.equal(saved.kind === 'signed', d.admitted);
      assert.deepEqual(saved.next, previous.later);
      assert.equal(saved.paths, previous.paths);
      assert.equal(split.paths, previous.paths);
      assert.equal(saved.bidAt, saved.later.at);
      assert(base.through === null || base.through + 24 * HOUR <= start);
      assert(labels.delete(id) && history.delete(id));
      const book = (h: number) => {
        assert(i + h < j + HOURS);
        return { x: source.xorReserves[i + h], t: source.tokenReserves[i + h] };
      };
      const proxySign = signingModel(q, xs, ts, terms)(book);
      const depth = scenario === 'delay' ? 1n : 2n;
      const proxy = settleBid(q, terms, book, proxySign, 1, depth);
      const value = depth === 1n ? split.full : split.half;
      assert.equal(value.later.signedBps, Math.floor((10000 * split.signedPaths) / split.paths));
      return [
        {
          scenario,
          panel,
          phase,
          start,
          at,
          horizon,
          kind: saved.kind,
          bidAt: saved.bidAt,
          fillAt: saved.fillAt,
          now: saved.now,
          later: saved.later,
          fee: saved.fee,
          matched: same,
          paths: split.paths,
          signedPaths: split.signedPaths,
          unsupported: split.unsupported,
          next: countedForecast(previous.later, previous.paths),
          split: split.later,
          history: countedForecast(base.forecast, base.eligible || 1),
          nextNow: previous.now.fillBps,
          splitNow: split.now.fillBps,
          add: split.add,
          veto: split.veto,
          priorAdd: saved.add,
          predicted: xor(BigInt(value.delta)),
          beforeFees: xor(BigInt(value.beforeFailedSaleFees)),
          proxyNow: saved.proxyNow,
          proxyLater: xor(proxy.cash),
          proxySign,
          priorSign: saved.proxySign,
        },
      ];
    });
  });
  assert(!labels.size && !history.size && matched > 0 && rows.length === 2872);
  const summary = clocks.flatMap((scenario) =>
    [false, true].map((daily) => {
      const selected = rows.filter((r) => r.scenario === scenario && (daily || !r.phase));
      assert.equal(selected.length, daily ? 1436 : 98);
      const first = Array.from(Map.groupBy(selected, (r) => r.start).values(), (g) =>
        g.reduce((a, b) => (a.at < b.at ? a : b))
      );
      const group = (g: typeof rows) => {
        const historyComparison = gradeSplit(g.map((r) => ({ ...r, next: r.history })));
        const exact = (r: (typeof g)[number], h: number | null) => h !== null && r.at + h * HOUR === r.bidAt;
        return {
          ...gradeSplit(g),
          windows: splitWindows(g),
          historyPerHour: historyComparison.perHour,
          historyPerProposal: historyComparison.perProposal,
          immediate: { perHour: immediateScore(g, true), perProposal: immediateScore(g, false) },
          cash: gradeDefer(g),
          confirmed: g.filter((r) => r.proxySign !== null).length,
          exact: g.filter((r) => exact(r, r.proxySign)).length,
          oldConfirmed: g.filter((r) => r.priorSign !== null).length,
          oldExact: g.filter((r) => exact(r, r.priorSign)).length,
        };
      };
      return {
        scenario,
        daily,
        all: group(selected),
        first: group(first),
        idle: group(selected.filter((r) => r.kind === 'idle')),
        earlier: group(selected.filter((r) => r.kind === 'earlier')),
        signed: group(selected.filter((r) => r.kind === 'signed')),
        rejected: group(selected.filter((r) => r.kind !== 'signed')),
        add: group(selected.filter((r) => r.add)),
        veto: group(selected.filter((r) => r.veto)),
        prior: group(selected.filter((r) => r.priorAdd)),
        older: group(selected.filter((r) => r.panel === 'older')),
        recent: group(selected.filter((r) => r.panel === 'recent')),
      };
    })
  );
  return { matched, summary, rows };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2]);
  process.stdout.write(JSON.stringify(splitAudit(process.argv[2]), null, 2) + '\n');
}
