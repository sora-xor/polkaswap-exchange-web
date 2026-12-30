/** Post-score calibration. Only the frozen development panels and original single-bid
 * labels are inputs. Run smart-surge-forecast.ts STUDY > STUDY/forecast.json.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { openingCap } from './smart-bid-access';
import { surgeFiles } from './smart-surge-attribution';
import { surgeOpening } from './smart-surge-rule';
import { MODES, type SurgeMode } from './smart-surge-validation';
import { bidRisk } from './smart-latency-rule';
import { addedReceipt, type reboundEntry } from './smart-rebound-entry';
import { HOUR, HOURS, panelDigest, PRIOR, units } from './smart-validation-replay';
import { bidAccess } from './smart-window-model';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';

type Offer = Parameters<typeof surgeOpening>[1];
type Signal = Extract<ReturnType<typeof surgeOpening>, { surge: unknown }>['surge'];
type Trace = Parameters<typeof addedReceipt>[1] & {
  startMs: number;
  scenario: string;
  phase: number;
  panel: 'older' | 'recent';
  arm: string;
  events: { at: number }[];
  decisions: (Offer & { surge?: Signal; horizon?: { original: boolean; add: boolean } })[];
  history: Parameters<typeof bidRisk>[1];
};
type Proposal = ReturnType<typeof reboundEntry>['rows'][number];

type Observation = {
  at: number;
  start: number;
  outcome: Proposal['outcome'];
  actualXor: string;
  examples: number;
  fillBps: number | null;
  stressBps: number | null;
  windowBps: number;
};

/** Grade only paired forecasts. Preserve every unsupported outcome and report
 * both decision-weighted and equally weighted distinct quote hours. */
export function gradeSurge(rows: readonly Observation[]) {
  const filled = (r: Observation) => Number(r.outcome !== 'stale');
  const supported = rows.filter((r) => r.examples > 0);
  const score = (bins: Observation[][]) => {
    if (!bins.length) return null;
    const mean = (fn: (r: Observation) => number) =>
      bins.reduce((n, g) => n + g.reduce((s, r) => s + fn(r), 0) / g.length, 0) / bins.length;
    const metric = (key: 'windowBps' | 'fillBps' | 'stressBps') => {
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
      surge: metric('fillBps'),
      stress: metric('stressBps'),
    };
  };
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
    eligible: count(rows.filter((r) => r.examples >= 3)),
    perBid: score(supported.map((r) => [r])),
    perHour: score([...groups.values()]),
  };
}

/** Reconstruct each signal first, then attach the archived Screen outcomes. The quote
 * timestamp and already settled lag history determine the decision, never the label.
 */
export function surgeForecast(root: string) {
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
  const traces = (arm: 'screen' | 'horizon' | SurgeMode) => {
    const rows: Trace[] = JSON.parse(surgeFiles(root, arm).fills);
    assert(rows.length === 441 && rows.every((r) => r.arm === arm));
    const result = rows.filter((t) => delayed.includes(t.scenario));
    for (const s of delayed) assert.equal(result.filter((t) => t.scenario === s).length, 117);
    return result;
  };
  const decision = (t: Trace, d: Offer, mode: SurgeMode) => {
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
    const result = surgeOpening(mode, d, xs, ts, terms);
    assert('surge' in result);

    const window = bidAccess(input, BigInt(d.minimum), terms, xs, ts, d.elapsedMs, d.estimateMs);
    const { full, half, ...access } = result.surge;
    // Decide the majority from exact counts. A displayed 50.00% can conceal a strict majority.
    const losses = access.stale + access.excess + access.flatMiss + access.noUpdate + 1;
    const majority = access.examples > 0 && 2 * losses * d.estimateMs < (access.examples + 1) * HOUR;
    const gate = d.admitted
      ? 'signed'
      : d.timing.fast
        ? 'fast'
        : access.examples < 3
          ? 'sparse'
          : !majority
            ? 'access'
            : !full?.strong || !half?.strong
              ? 'terminal'
              : 'eligible';
    if (mode === 'surge') assert.equal(access.add, gate === 'eligible');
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
        state: d.timing.state,
        estimateMs: d.estimateMs,
        windowExamples: window.examples,
        windowBps: Number((10000n * window.fill) / (window.fill + window.missed)),
        fullPass: full?.strong ?? null,
        halfPass: half?.strong ?? null,
      },
    };
  };
  const rows = traces('screen').flatMap((t) => {
    const order = t.events[0];
    const proposals = t.decisions.filter((d) => d.action === 'opening' && (!order || d.at === order.at));
    if (order) assert.equal(proposals.length, 1);
    return proposals.map((d) => {
      assert(!d.surge && !!d.admitted === !!order);
      const { projected } = decision(t, d, 'surge');
      const id = key(t.scenario, t.startMs, d.at),
        r = labels.get(id);
      assert(r && labels.delete(id) && r.phase === t.phase && r.panel === t.panel && !!order === (r.gate === 'signed'));
      assert.equal(projected.windowBps, r.fillBps);
      if (order) {
        const actual = addedReceipt(d, t);
        assert.deepEqual([actual.outcome, actual.actualXor, actual.closeAt], [r.outcome, r.actualXor, r.closeAt]);
      }
      return { ...projected, arm: t.arm, signed: !!order, added: false, outcome: r.outcome, actualXor: r.actualXor };
    });
  });
  assert.equal(labels.size, 0);
  const checked = (['horizon', ...MODES] as const).map((arm) => {
    let tested = 0,
      adds = 0,
      vetoes = 0;
    for (const t of traces(arm)) {
      const order = t.events[0];
      let first = 0;
      for (const d of t.decisions) {
        if (d.action !== 'opening') continue;
        const original = d.surge?.original ?? d.horizon?.original;
        const signed = !!order && order.at === d.at;
        if (original === undefined) {
          assert(!signed);
          continue;
        }
        if (arm === 'horizon' && !signed) continue;
        const { result, projected } = decision(t, { ...d, admitted: original }, arm === 'horizon' ? 'surge' : arm);
        const added = !!(d.surge?.add ?? d.horizon?.add);
        if (arm !== 'horizon') {
          assert.deepEqual(result.surge, d.surge);
          assert.equal(result.admitted, d.admitted);
        }
        tested++;
        adds += Number(added);
        vetoes += Number(!!d.surge?.veto);
        if (!signed) continue;
        first++;
        const { outcome, actualXor } = addedReceipt(d, t);
        rows.push({ ...projected, arm, signed, added, outcome, actualXor });
      }
      assert.equal(first, Number(!!order));
    }
    return { arm, tested, adds, vetoes };
  });
  const summary = delayed.flatMap((scenario) =>
    [false, true].map((daily) => {
      const cohort = rows.filter((r) => r.scenario === scenario && (daily || !r.phase));
      const summarize = (sample: typeof cohort) => ({
        all: gradeSurge(sample),
        rapid: gradeSurge(sample.filter((r) => r.rapid)),
        quiet: gradeSurge(sample.filter((r) => !r.rapid)),
        sufficient: gradeSurge(sample.filter((r) => r.examples >= 3)),
        stressPass: gradeSurge(sample.filter((r) => r.examples >= 3 && r.majority)),
        wouldAdd: gradeSurge(sample.filter((r) => r.add)),
        wouldVeto: gradeSurge(sample.filter((r) => r.veto)),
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
          ].map(([gate, sample]) => [gate, gradeSurge(sample)])
        ),
        priorByHour: [
          ...Map.groupBy(
            cohort.filter((r) => r.arm === 'horizon' && r.added),
            (r) => r.at
          ),
        ]
          .sort(([a], [b]) => a - b)
          .map(([at, sample]) => ({
            at: new Date(at).toISOString(),
            ...gradeSurge(sample),
            rapid: sample.filter((r) => r.rapid).length,
            gates: [...new Set(sample.map((r) => r.gate))],
          })),
        idle: summarize(cohort.filter((r) => !r.signed)),
        signed: summarize(cohort.filter((r) => r.signed && r.arm === 'screen')),
        priorAdds: summarize(cohort.filter((r) => r.arm === 'horizon' && r.added)),
        surgeAdds: summarize(cohort.filter((r) => r.arm === 'surge' && r.added)),
        surge: summarize(cohort.filter((r) => r.arm === 'surge')),
      };
    })
  );
  return { summary, checked, rows };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2]);
  process.stdout.write(JSON.stringify(surgeForecast(process.argv[2]), null, 2) + '\n');
}
