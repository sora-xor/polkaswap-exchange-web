/** Post-score calibration. Only the frozen development panels and original single-bid
 * labels are inputs. Run smart-refresh-forecast.ts STUDY > STUDY/forecast.json.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { openingCap } from './smart-bid-access';
import { refreshFiles } from './smart-refresh-attribution';
import { refreshOpening } from './smart-refresh-rule';
import { MODES, type RefreshMode } from './smart-refresh-validation';
import { bidRisk } from './smart-latency-rule';
import { addedReceipt, type reboundEntry } from './smart-rebound-entry';
import { HOUR, HOURS, panelDigest, PRIOR, units } from './smart-validation-replay';
import { surgeAccess } from './smart-surge-model';
import { refreshAccess } from './smart-refresh-model';
import { trailingBid } from './smart-patience-rule';
import { bidAccess } from './smart-window-model';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';

type Offer = Parameters<typeof refreshOpening>[1];
type Signal = Extract<ReturnType<typeof refreshOpening>, { refresh: unknown }>['refresh'];
type Trace = Parameters<typeof addedReceipt>[1] & {
  startMs: number;
  scenario: string;
  phase: number;
  panel: 'older' | 'recent';
  arm: string;
  events: { at: number }[];
  decisions: (Offer & { refresh?: Signal; surge?: { original: boolean; add: boolean } })[];
  history: Parameters<typeof bidRisk>[1];
};
type Proposal = ReturnType<typeof reboundEntry>['rows'][number];

type Observation = {
  at: number;
  start: number;
  outcome: Proposal['outcome'];
  actualXor: string;
  examples: number;
  days: number;
  updated: boolean;
  updateBps: number;
  adverseBps: number;
  surgeBps: number | null;
  windowExamples: number;
  fillBps: number | null;
  stressBps: number | null;
  windowBps: number;
};

/** Grade only paired forecasts. Preserve every unsupported outcome and report
 * both decision-weighted and equally weighted distinct quote hours. */
export function gradeRefresh(rows: readonly Observation[]) {
  const filled = (r: Observation) => Number(r.outcome !== 'stale');
  const supported = rows.filter((r) => r.examples > 0 && r.windowExamples > 0 && r.surgeBps !== null);
  const score = (bins: Observation[][]) => {
    if (!bins.length) return null;
    const mean = (fn: (r: Observation) => number) =>
      bins.reduce((n, g) => n + g.reduce((s, r) => s + fn(r), 0) / g.length, 0) / bins.length;
    const metric = (key: 'surgeBps' | 'windowBps' | 'fillBps' | 'stressBps') => {
      const prob = (r: Observation) => {
        const value = r[key];
        assert(value !== null && Number.isInteger(value) && value >= 0 && value <= 10000);
        return value / 10000;
      };
      return { predicted: mean(prob), brier: mean((r) => (prob(r) - filled(r)) ** 2) };
    };
    return {
      observed: mean(filled),
      window: metric('windowBps'),
      surge: metric('surgeBps'),
      refresh: metric('fillBps'),
      stress: metric('stressBps'),
    };
  };
  // Each reserve change enters conditional scoring once per observation.
  const component = (sample: readonly Observation[], conditional: boolean) => {
    const bins = [...Map.groupBy(sample, (r) => r.at).values()];
    const scoreBins = (groups: Observation[][]) => {
      if (!groups.length) return null;
      const mean = (fn: (r: Observation) => number) =>
        groups.reduce((n, g) => n + g.reduce((s, r) => s + fn(r), 0) / g.length, 0) / groups.length;
      const rate = (r: Observation) => (conditional ? r.adverseBps : r.updateBps) / 10000;
      const observed = (r: Observation) => Number(conditional ? r.outcome === 'stale' : r.updated);
      return { forecast: mean(rate), observed: mean(observed), brier: mean((r) => (rate(r) - observed(r)) ** 2) };
    };
    return {
      n: sample.length,
      hours: bins.length,
      perBid: scoreBins(sample.map((r) => [r])),
      perHour: scoreBins(bins),
    };
  };
  assert(rows.every((r) => r.updated || r.outcome !== 'stale'));
  const groups = Map.groupBy(supported, (r) => r.at);
  const count = (items: readonly Observation[]) => ({
    bids: items.length,
    hours: new Set(items.map((r) => r.at)).size,
    starts: new Set(items.map((r) => r.start)).size,
    filled: items.filter(filled).length,
    stale: items.filter((r) => !filled(r)).length,
    won: items.filter((r) => r.outcome === 'won').length,
    open: items.filter((r) => r.outcome === 'open').length,
    lost: items.filter((r) => r.outcome === 'lost').length,
  });
  return {
    ...count(rows),
    supported: count(supported),
    eligible: count(rows.filter((r) => r.days >= 3)),
    update: component(rows, false),
    adverse: component(
      rows.filter((r) => r.updated),
      true
    ),
    perBid: score(supported.map((r) => [r])),
    perHour: score([...groups.values()]),
  };
}

/** Reconstruct each signal first, then attach the archived Screen outcomes. The quote
 * timestamp and already settled lag history determine the decision, never the label.
 */
export function refreshForecast(root: string) {
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const rates = smartTenForwardObservation().fees;
  const costs = {
    buyFee: units(rates.networkFeeXor),
    sellFee: units(rates.sellNetworkFeeXor),
    buyRate: units(rates.swapFeePercent),
    sellRate: units(rates.sellSwapFeePercent),
    slip: 5n * 10n ** 17n,
  };
  const delayed = ['delay', 'delayHalf'];
  const key = (t: string, start: number, at: number) => [t, start, at].join();
  const bytes = readFileSync('docs/reports/smart-rebound/entry.json');
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    '78735ed580b147914f0c36f23d68289abef0d616d4e5105ef0a1f500507e2d2c'
  );
  const archive: ReturnType<typeof reboundEntry> = JSON.parse(bytes.toString('utf8'));
  const labels = new Map(archive.rows.map((r) => [key(r.scenario, r.start, r.at), r]));
  assert.equal(labels.size, archive.rows.length);
  const traces = (arm: 'screen' | 'surge' | RefreshMode) => {
    const rows: Trace[] = JSON.parse(refreshFiles(root, arm).fills);
    assert(rows.length === 441 && rows.every((r) => r.arm === arm));
    const result = rows.filter((t) => delayed.includes(t.scenario));
    for (const s of delayed) assert.equal(result.filter((t) => t.scenario === s).length, 117);
    return result;
  };
  const decision = (t: Trace, d: Offer, mode: RefreshMode) => {
    const market = panels[t.panel],
      i = market.timestamps.indexOf(d.at),
      j = market.timestamps.indexOf(t.startMs);
    assert(j >= PRIOR && i >= j && i < j + HOURS - 24 && d.elapsedMs === HOUR);
    assert.equal(bidRisk(d.at, t.history).estimateMs, d.estimateMs);
    const xs = market.xorReserves.slice(i - PRIOR, i + 1),
      ts = market.tokenReserves.slice(i - PRIOR, i + 1);
    const input = BigInt(d.input),
      remainingMs = t.startMs + HOURS * HOUR - d.at;
    const terms = {
      costs,
      x: xs[PRIOR],
      t: ts[PRIOR],
      remainingMs,
      available: units('2'),
      ceiling: input,
      maximum: input,
      lotCap: openingCap(market.closeUnits[j]),
      opening: true,
      gain: 0n,
      limitBps: 500n,
    };
    const result = refreshOpening(mode, d, xs, ts, terms);
    assert('refresh' in result);

    const window = bidAccess(input, BigInt(d.minimum), terms, xs, ts, d.elapsedMs, d.estimateMs);
    const { full, half, ...access } = result.refresh;
    const args = [input, BigInt(d.minimum), terms, xs, ts, d.elapsedMs, d.estimateMs] as const;
    const prior = surgeAccess(...args);
    const { stress } = refreshAccess(...args);
    const majority = stress.fill > stress.missed;
    const gate = d.admitted
      ? 'signed'
      : d.timing.fast
        ? 'fast'
        : access.days < 3
          ? 'sparse'
          : !majority
            ? 'access'
            : !full?.strong || !half?.strong
              ? 'terminal'
              : 'eligible';
    if (mode === 'refresh') assert.equal(access.add, gate === 'eligible');
    return {
      result,
      projected: {
        ...access,
        gate,
        majority,
        start: t.startMs,
        scenario: t.scenario,
        phase: t.phase,
        at: d.at,
        timing: d.timing.state,
        surgeBps: prior.stats.fillBps,
        estimateMs: d.estimateMs,
        windowExamples: window.examples,
        windowBps: Number((10000n * window.fill) / (window.fill + window.missed)),
        fullPass: full?.strong ?? null,
        halfPass: half?.strong ?? null,
      },
    };
  };
  // Receipt data is joined only after rebuilding the actual decision.
  const label = (t: Trace, d: Offer, outcome: Proposal['outcome']) => {
    const m = panels[t.panel],
      i = m.timestamps.indexOf(d.at);
    assert(i >= PRIOR && m.timestamps[i + 1] === d.at + HOUR);
    const x = m.xorReserves[i + 1],
      token = m.tokenReserves[i + 1];
    const updated = x !== m.xorReserves[i] || token !== m.tokenReserves[i];
    const received = trailingBid(BigInt(d.input), x, token, costs);
    const excess = received > openingCap(m.closeUnits[m.timestamps.indexOf(t.startMs)]);
    assert.equal(outcome === 'stale', excess || received < BigInt(d.minimum));
    return { updated, excess };
  };
  const rows = traces('screen').flatMap((t) => {
    const order = t.events[0];
    const proposals = t.decisions.filter((d) => d.action === 'opening' && (!order || d.at === order.at));
    if (order) assert.equal(proposals.length, 1);
    return proposals.map((d) => {
      assert(!d.refresh && !!d.admitted === !!order);
      const { projected } = decision(t, d, 'refresh');
      const id = key(t.scenario, t.startMs, d.at),
        r = labels.get(id);
      assert(r && labels.delete(id) && r.phase === t.phase && r.panel === t.panel && !!order === (r.gate === 'signed'));
      assert.equal(projected.windowBps, r.fillBps);
      if (order) {
        const actual = addedReceipt(d, t);
        assert.deepEqual([actual.outcome, actual.actualXor, actual.closeAt], [r.outcome, r.actualXor, r.closeAt]);
      }
      return {
        ...projected,
        ...label(t, d, r.outcome),
        arm: t.arm,
        signed: !!order,
        added: false,
        outcome: r.outcome,
        actualXor: r.actualXor,
      };
    });
  });
  assert.equal(labels.size, 0);
  const checked = (['surge', ...MODES] as const).map((arm) => {
    let tested = 0,
      adds = 0,
      vetoes = 0;
    for (const t of traces(arm)) {
      const order = t.events[0];
      let first = 0;
      for (const d of t.decisions) {
        if (d.action !== 'opening') continue;
        const original = d.refresh?.original ?? d.surge?.original;
        const signed = !!order && order.at === d.at;
        if (original === undefined) {
          assert(!signed);
          continue;
        }
        if (arm === 'surge' && !signed) continue;
        const { result, projected } = decision(t, { ...d, admitted: original }, arm === 'surge' ? 'refresh' : arm);
        const added = !!(d.refresh?.add ?? d.surge?.add);
        if (arm !== 'surge') {
          assert.deepEqual(result.refresh, d.refresh);
          assert.equal(result.admitted, d.admitted);
        }
        tested++;
        adds += Number(added);
        vetoes += Number(!!d.refresh?.veto);
        if (!signed) continue;
        first++;
        const { outcome, actualXor } = addedReceipt(d, t);
        rows.push({ ...projected, ...label(t, d, outcome), arm, signed, added, outcome, actualXor });
      }
      assert.equal(first, Number(!!order));
    }
    return { arm, tested, adds, vetoes };
  });
  const summary = delayed.flatMap((scenario) =>
    [false, true].map((daily) => {
      const cohort = rows.filter((r) => r.scenario === scenario && (daily || !r.phase));
      const summarize = (sample: typeof cohort) => ({
        all: gradeRefresh(sample),
        rapid: gradeRefresh(sample.filter((r) => r.rapid)),
        quiet: gradeRefresh(sample.filter((r) => !r.rapid)),
        sufficient: gradeRefresh(sample.filter((r) => r.days >= 3)),
        stressPass: gradeRefresh(sample.filter((r) => r.days >= 3 && r.majority)),
        wouldAdd: gradeRefresh(sample.filter((r) => r.add)),
        wouldVeto: gradeRefresh(sample.filter((r) => r.veto)),
      });
      return {
        scenario,
        daily,
        idleByGate: Object.fromEntries(
          [
            ...Map.groupBy(
              cohort.filter((r) => !r.signed),
              (r) => r.gate
            ),
          ].map(([gate, sample]) => [gate, gradeRefresh(sample)])
        ),
        priorByHour: [
          ...Map.groupBy(
            cohort.filter((r) => r.arm === 'surge' && r.added),
            (r) => r.at
          ),
        ]
          .sort(([a], [b]) => a - b)
          .map(([at, sample]) => ({
            at: new Date(at).toISOString(),
            ...gradeRefresh(sample),
            rapid: sample.filter((r) => r.rapid).length,
            gates: [...new Set(sample.map((r) => r.gate))],
          })),
        addedByHour: [
          ...Map.groupBy(
            cohort.filter((r) => r.arm === 'refresh' && r.added),
            (r) => r.at
          ),
        ]
          .sort(([a], [b]) => a - b)
          .map(([at, sample]) => ({
            at: new Date(at).toISOString(),
            states: [...new Set(sample.map((r) => r.state))],
            ...gradeRefresh(sample),
          })),
        idle: summarize(cohort.filter((r) => !r.signed)),
        signed: summarize(cohort.filter((r) => r.signed && r.arm === 'screen')),
        priorAdds: summarize(cohort.filter((r) => r.arm === 'surge' && r.added)),
        refreshAdds: summarize(cohort.filter((r) => r.arm === 'refresh' && r.added)),
        refresh: summarize(cohort.filter((r) => r.arm === 'refresh')),
      };
    })
  );
  return { summary, checked, rows };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2]);
  process.stdout.write(JSON.stringify(refreshForecast(process.argv[2]), null, 2) + '\n');
}
