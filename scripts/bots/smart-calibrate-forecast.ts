/** Post-score only. Run smart-calibrate-forecast.ts STUDY > STUDY/forecast.json.
 * Verify the decision on the original Screen prefix before joining its two forks.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { openingCap } from './smart-bid-access';
import { calibrateFiles } from './smart-calibrate-attribution';
import { screenExamples } from './smart-calibrate-model';
import { calibrateOpening } from './smart-calibrate-rule';
import { MODES } from './smart-calibrate-validation';
import { bidRisk } from './smart-latency-rule';
import type { splitAudit } from './smart-split-forecast';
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

type Decision = ReturnType<typeof calibrateOpening>;
type Trace = {
  panel: 'older' | 'recent';
  scenario: 'delay' | 'delayHalf';
  phase: number;
  arm: string;
  startMs: number;
  decisions: Decision[];
  history: NonNullable<Parameters<typeof bidRisk>[1]>;
};
type Target = { at: number; observed: boolean; split: number; calibrated: number; next?: number; history?: number };

/** Brier loss uses probabilities only. Regroup after selecting a calibration band. */
export function firstScores(data: readonly Target[], bands = true) {
  for (const r of data) {
    assert(Number.isSafeInteger(r.at) && typeof r.observed === 'boolean');
    for (const p of [r.split, r.calibrated, r.next ?? 0, r.history ?? 0])
      assert(Number.isInteger(p) && p >= 0 && p <= 10000);
  }
  const score = (rows: readonly Target[]) => {
    const groups = Array.from(Map.groupBy(rows, (r) => r.at).values());
    const grade = (sample: Target[][]) => {
      if (!sample.length) return null;
      const average = (field: (r: Target) => number) =>
        sample.reduce((s, g) => s + g.reduce((v, r) => v + field(r), 0) / g.length, 0) / sample.length;
      const model = (key: 'split' | 'calibrated' | 'next' | 'history') => {
        if (rows.every((r) => r[key] === undefined)) return null;
        assert(rows.every((r) => r[key] !== undefined));
        return {
          mean: average((r) => r[key]! / 10000),
          brier: average((r) => (r[key]! / 10000 - Number(r.observed)) ** 2),
        };
      };
      return {
        observed: average((r) => Number(r.observed)),
        next: model('next'),
        history: model('history'),
        split: model('split'),
        calibrated: model('calibrated'),
      };
    };
    return { starts: rows.length, hours: groups.length, perStart: grade(rows.map((r) => [r])), perHour: grade(groups) };
  };
  return {
    ...score(data),
    bands: bands
      ? [0, 2500, 5000, 7500].map((low) => ({
          low,
          ...score(data.filter((r) => r.calibrated >= low && (low === 7500 || r.calibrated < low + 2500))),
        }))
      : [],
  };
}

/** Each scheduled start gets at most one forecast. Exact net cash includes
 * failed sales and unliquidated purchases in both original fork ledgers.
 */
export function firstAudit(root: string) {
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
  const key = (t: Trace) => [t.scenario, t.startMs].join();
  const read = (arm: 'screen' | (typeof MODES)[number]) => {
    const all: Trace[] = JSON.parse(calibrateFiles(root, arm).fills);
    assert(all.length === 441 && all.every((t) => t.arm === arm));
    const delayed = all.filter((t) => t.scenario === 'delay' || t.scenario === 'delayHalf');
    const map = new Map(delayed.map((t) => [key(t), t]));
    assert.equal(map.size, 234);
    return map;
  };
  const controls = read('screen');
  const trials = MODES.map((mode) => ({ mode, traces: read(mode) }));
  const original: ReturnType<typeof splitAudit> = JSON.parse(
    readFileSync('docs/reports/smart-split/forecast.json', 'utf8')
  );
  const labels = new Map(original.rows.map((r) => [[r.scenario, r.start, r.at].join(), r]));
  const first = new Map(screenExamples().map((r) => [[r.scenario, r.start].join(), r.at]));
  const rows = Array.from(controls.values()).flatMap((t) => {
    const { panel, startMs: start, scenario, phase } = t;
    const d = t.decisions.find((x) => x.action === 'opening');
    if (!d || d.at >= start + (HOURS - 24) * HOUR) {
      assert(!first.has(key(t)));
      return [];
    }
    const { at } = d;
    assert.equal(at, first.get(key(t)));
    assert(first.delete(key(t)));
    const source = panels[panel],
      j = source.timestamps.indexOf(start),
      i = source.timestamps.indexOf(at);
    assert(j >= PRIOR && i >= j && j + HOURS <= source.timestamps.length);
    assert.equal(bidRisk(at, t.history).estimateMs, d.estimateMs);
    assert.equal(d.estimateMs, HOUR);
    const review = launchReview(boundedMarket(source, j - PRIOR, j + 1), strategy, rates);
    assert.equal(review.rejection, undefined);
    const terms = {
      costs,
      x: source.xorReserves[i],
      t: source.tokenReserves[i],
      remainingMs: start + HOURS * HOUR - at,
      available: units('2'),
      ceiling: BigInt(d.input),
      maximum: units(strategy.amount),
      lotCap: openingCap(source.closeUnits[j]),
      opening: true,
      gain: 0n,
      limitBps: 100n * BigInt(review.impactLimit),
    };
    const xs = source.xorReserves.slice(i - PRIOR, i + 1),
      ts = source.tokenReserves.slice(i - PRIOR, i + 1);
    const choice = calibrateOpening('calibrate', d, xs, ts, terms);
    assert('calibrate' in choice);
    const m = choice.calibrate;
    // Earlier interventions can alter the next approval's observed history and size.
    // Verify those decisions at their own size, keeping the scoring forks fixed to Screen.
    const resized = trials.flatMap(({ mode, traces }) => {
      const trial = traces.get(key(t));
      assert(trial && trial.phase === phase && trial.panel === panel);
      const actual = trial.decisions.find((x) => x.action === 'opening');
      assert(actual && 'calibrate' in actual && actual.at === at);
      assert.equal(bidRisk(at, trial.history).estimateMs, actual.estimateMs);
      const { calibrate, ...offer } = actual;
      const check = calibrateOpening(mode, { ...offer, admitted: calibrate.original }, xs, ts, {
        ...terms,
        ceiling: BigInt(offer.input),
      });
      assert('calibrate' in check);
      assert.deepEqual(check, actual);
      if (offer.input !== d.input) {
        assert(mode !== 'calibrateSale' && !isDeepStrictEqual(t.history, trial.history));
        return [{ mode, screenInput: d.input, actualInput: offer.input, add: calibrate.add, veto: calibrate.veto }];
      }
      assert.equal(offer.minimum, d.minimum);
      const expected = mode === 'calibrateSale' ? { ...m, mode, add: false, veto: false } : { ...m, mode };
      assert.deepEqual(calibrate, expected);
      assert.equal(actual.admitted, mode === 'calibrateSale' ? d.admitted : choice.admitted);
      return [];
    });
    const c = scenario === 'delay' ? m.full : m.half;
    assert.equal(c.cutoff, start - (PRIOR + 24) * HOUR);
    assert(c.through === null || c.through <= c.cutoff);
    const r = labels.get([scenario, start, at].join());
    assert(r && r.phase === phase && r.panel === panel && r.fee === d.fee);
    assert.equal(d.admitted, r.kind === 'signed');
    assert.equal(m.raw.nowFill, r.splitNow);
    assert.equal(m.raw.laterFill, r.split.fillBps);
    assert.equal(m.raw.sign, 10000 - r.split.unsignedBps);
    assert.equal(r.later.outcome === 'idle', r.bidAt === null);
    assert.equal(r.later.outcome === 'stale', r.bidAt !== null && r.fillAt !== r.bidAt + HOUR);
    const filled = (s: string) => s !== 'stale' && s !== 'idle';
    const target = (observed: boolean, split: number, calibrated: number, next?: number, history?: number) => ({
      at,
      observed,
      split,
      calibrated,
      next,
      history,
    });
    const change = units(r.now.actualXor) - units(r.later.actualXor);
    return [
      {
        scenario,
        panel,
        phase,
        start,
        at,
        kind: r.kind,
        resized,
        add: m.add,
        veto: m.veto,
        estimate: c,
        now: r.now,
        later: r.later,
        edgeXor: xor(change),
        splitEdgeXor: r.predicted,
        calibratedEdgeXor: xor(BigInt(c.delta)),
        nowFill: target(filled(r.now.outcome), r.splitNow, c.nowFill, r.nextNow),
        nowWin: target(r.now.outcome === 'won', scenario === 'delay' ? m.raw.fullWin : m.raw.halfWin, c.nowWin),
        sign: target(r.bidAt !== null, m.raw.sign, c.sign, 10000 - r.next.unsignedBps, 10000 - r.history.unsignedBps),
        laterFill: target(filled(r.later.outcome), m.raw.laterFill, c.laterFill, r.next.fillBps, r.history.fillBps),
        paidMiss: target(
          r.later.outcome === 'stale',
          r.split.staleBps,
          c.sign - c.laterFill,
          r.next.staleBps,
          r.history.staleBps
        ),
      },
    ];
  });
  assert(!first.size && rows.length === 232);
  const group = (g: typeof rows, bands = false) => {
    const sum = (v: (r: (typeof rows)[number]) => bigint) => xor(g.reduce((a, r) => a + v(r), 0n));
    const error = (a: bigint) => (a < 0n ? -a : a);
    return {
      nowFill: firstScores(
        g.map((r) => r.nowFill),
        bands
      ),
      nowWin: firstScores(
        g.map((r) => r.nowWin),
        bands
      ),
      sign: firstScores(
        g.map((r) => r.sign),
        bands
      ),
      laterFill: firstScores(
        g.map((r) => r.laterFill),
        bands
      ),
      paidMiss: firstScores(
        g.map((r) => r.paidMiss),
        bands
      ),
      netEdgeXor: sum((r) => units(r.edgeXor)),
      splitErrorXor: sum((r) => error(units(r.splitEdgeXor) - units(r.edgeXor))),
      calibratedErrorXor: sum((r) => error(units(r.calibratedEdgeXor) - units(r.edgeXor))),
      changedCashXor: sum((r) => (r.add ? units(r.edgeXor) : r.veto ? -units(r.edgeXor) : 0n)),
    };
  };
  const summary = ['delay', 'delayHalf'].flatMap((scenario) =>
    [false, true].map((daily) => {
      const g = rows.filter((r) => r.scenario === scenario && (daily || !r.phase));
      return {
        scenario,
        daily,
        all: group(g, true),
        cold: group(g.filter((r) => !r.estimate.blocks)),
        supported: group(g.filter((r) => r.estimate.blocks)),
        signed: group(g.filter((r) => r.kind === 'signed')),
        rejected: group(g.filter((r) => r.kind !== 'signed')),
        add: group(g.filter((r) => r.add)),
        veto: group(g.filter((r) => r.veto)),
      };
    })
  );
  return { summary, rows };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2]);
  process.stdout.write(JSON.stringify(firstAudit(process.argv[2]), null, 2) + '\n');
}
