/** Post-score only. Evaluate signed and unsigned proposals independently on both delayed development panels.
 * Run smart-joint-forecast.ts STUDY after the three ledgers. Never feed these labels into admission.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { BidObservation } from '@/features/bot-trading/latency/observation';
import { firstCash, openingCap } from './smart-bid-access';
import type { CapacityCosts } from './smart-execution-capacity';
import { bidRisk } from './smart-latency-rule';
import { priceUnsigned } from './smart-window-forecast';
import { HOUR, HOURS, PRIOR, panelDigest, units, xor } from './smart-validation-replay';
import { bidAccess, windowDepth } from './smart-window-model';
import { jointOrigins, jointPath } from './smart-joint-model';
import { jointOpening } from './smart-joint-rule';
import { MODES, type JointMode } from './smart-joint-validation';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';

type Score = Extract<ReturnType<typeof jointOpening>, { joint: unknown }>['joint'];
type Proposal = Parameters<typeof jointOpening>[1] & { joint?: Score };
type Trace = Parameters<typeof firstCash>[1] & {
  startMs: number;
  phase: number;
  arm: string;
  scenario: string;
  panel: 'older' | 'recent';
  history: BidObservation[];
  decisions: Proposal[];
  events: { at: number; action: string; side: string }[];
};
type Market = ReturnType<typeof comparisonPanels>['older'];
/** Replay with current and past information only. A narrower ceiling equal to the reviewed amount is sufficient. */
function predict(t: Trace, d: Proposal, m: Market, costs: CapacityCosts, mode: JointMode) {
  const i = m.timestamps.indexOf(d.at),
    start = m.timestamps.indexOf(t.startMs);
  assert(start >= PRIOR && i >= start && i < start + HOURS - 24 && start + HOURS <= m.timestamps.length);
  const input = BigInt(d.input);
  const cap = openingCap(m.closeUnits[start]);
  const terms = {
    x: m.xorReserves[i],
    t: m.tokenReserves[i],
    costs,
    ceiling: input,
    maximum: input,
    lotCap: cap,
    available: units('2'),
    limitBps: 500n,
    opening: true,
    gain: 0n,
    remainingMs: t.startMs + HOURS * HOUR - d.at,
  };
  assert.equal(bidRisk(d.at, t.history).estimateMs, d.estimateMs);
  const xs = m.xorReserves.slice(i - 502, i + 1),
    ts = m.tokenReserves.slice(i - 502, i + 1);
  const admitted = d.joint ? d.joint.veto || (d.admitted && !d.joint.add) : d.admitted;
  const proposal = jointOpening(mode, { ...d, admitted }, xs, ts, terms, t.startMs);
  assert('joint' in proposal && proposal.joint);
  return { i, start, terms, xs, ts, admitted: proposal.admitted, forecast: proposal.joint };
}

/** On exactly the same delayed paths, price a guaranteed-minimum lot whether or not the
 * bid would have settled. Pairing the outcomes then isolates the dependence effect.
 * Finally replace the minimum with the actual purchased lot, as the frozen policy does.
 */
export function floorComparison(d: Proposal, p: ReturnType<typeof predict>, depth: 1n | 2n) {
  const { terms, xs, ts, forecast } = p;
  const q = { input: BigInt(d.input), minimum: BigInt(d.minimum), elapsedMs: d.elapsedMs, estimateMs: d.estimateMs };
  assert.equal(q.estimateMs, HOUR);
  const offsets = jointOrigins(q, xs, ts, terms);
  let bought = 0,
    recovered = 0,
    both = 0;
  for (const i of offsets) {
    const book = (h: number) => ({ x: (terms.x * xs[i + h]) / xs[i], t: (terms.t * ts[i + h]) / ts[i] });
    const fill = jointPath(q, terms, book, depth, 1).filled;
    // Replace only the purchase book, to make this reference lot exactly the signed minimum.
    const sold = jointPath(q, terms, (h) => (h === 1 ? terms : book(h)), depth, 1).cash > 0n;
    if (fill) bought++;
    if (sold) recovered++;
    if (fill && sold) both++;
  }
  const n = offsets.length;
  assert.equal(n, forecast.paths);
  assert.equal(Math.floor((10000 * bought) / n), forecast.full.fillBps);
  return { productBps: Math.floor((10000 * bought * recovered) / (n * n)), pairedBps: Math.floor((10000 * both) / n) };
}

type Observation = {
  at: number;
  start: number;
  phase: number;
  filled: boolean;
  won: boolean;
  paths: number;
  conditional: number | null;
  windowConditional: number;
  barrier: 'access' | 'sale' | 'cash' | 'concentration' | 'qualified';
  jointFill: number;
  separateFill: number;
  joint: number;
  separate: number;
  product: number;
  paired: number;
  actualXor: string;
  expectedXor: string;
  signal: boolean;
  possible: boolean | null;
  idle: boolean;
  signed: boolean;
};
/** Compare all forecasts at the same basis point precision. Use each quote once, then
 * give each distinct signing hour equal total weight. Cash remains in integer base units.
 */
export function gradeJoint(rows: readonly Observation[]) {
  const hours = Map.groupBy(rows, (r) => r.at);
  const filled = rows.filter((r) => r.filled);
  const grade = (groups: Observation[][]) => {
    if (!groups.length) return null;
    const mean = (fn: (r: Observation) => number, sample = groups) =>
      sample.reduce((s, g) => s + g.reduce((x, r) => x + fn(r), 0) / g.length, 0) / sample.length;
    const labeled = groups
      .map((group) => group.filter((r) => r.filled && r.conditional !== null))
      .filter((g) => g.length);
    const conditional = (key: 'conditional' | 'windowConditional') =>
      labeled.length
        ? {
            predicted: mean((r) => r[key]! / 10000, labeled),
            observed: mean((r) => Number(r.won), labeled),
            brier: mean((r) => (r[key]! / 10000 - Number(r.won)) ** 2, labeled),
          }
        : null;
    const cash = (key: 'expectedXor' | 'actualXor') =>
      xor(
        groups.reduce((s, g) => s + g.reduce((x, r) => x + units(r[key]), 0n) / BigInt(g.length), 0n) /
          BigInt(groups.length)
      );
    const score = (
      key: 'jointFill' | 'separateFill' | 'joint' | 'separate' | 'product' | 'paired',
      outcome: 'filled' | 'won'
    ) => ({
      predicted: mean((r) => r[key] / 10000),
      observed: mean((r) => Number(r[outcome])),
      brier: mean((r) => (r[key] / 10000 - Number(r[outcome])) ** 2),
    });
    return {
      fill: { joint: score('jointFill', 'filled'), window: score('separateFill', 'filled') },
      saleGivenFill: { joint: conditional('conditional'), window: conditional('windowConditional') },
      success: {
        window: score('separate', 'won'),
        product: score('product', 'won'),
        paired: score('paired', 'won'),
        joint: score('joint', 'won'),
      },
      expectedXor: cash('expectedXor'),
      actualXor: cash('actualXor'),
    };
  };
  return {
    quotes: rows.length,
    starts: new Set(rows.map((r) => r.start)).size,
    hours: hours.size,
    filled: filled.length,
    saleRate: filled.length ? filled.filter((r) => r.won).length / filled.length : null,
    missingConditional: filled.filter((r) => r.conditional === null).length,
    barriers: Object.fromEntries([...Map.groupBy(rows, (r) => r.barrier)].map(([k, v]) => [k, v.length])),
    won: rows.filter((r) => r.won).length,
    possible: rows.filter((r) => r.possible === true).length,
    perQuote: grade(rows.map((r) => [r])),
    perHour: grade([...hours.values()]),
  };
}

/** Only retrospective labels see the later development books. Signed examples end at the
 * first receipt failure or the first bought lot's complete sale or expiry.
 */
export function auditJoint(root: string) {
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
  const read = (arm: 'screen' | JointMode) => {
    const bytes = readFileSync(join(arm === 'screen' ? 'docs/reports/smart-unwind' : root, arm, 'fills.json'));
    if (arm === 'screen')
      assert.equal(
        createHash('sha256').update(bytes).digest('hex'),
        'b1cfbdacae4588fc257c0de787b09fe20444ab1bbad750ecdb307aaf0ec7218d'
      );
    const rows: Trace[] = JSON.parse(bytes.toString('utf8'));
    assert(rows.length === 441 && rows.every((t) => t.arm === arm));
    return rows.filter((t) => t.scenario === 'delay' || t.scenario === 'delayHalf');
  };
  const screen = read('screen');
  const original = ['delay', 'delayHalf'].map((scenario) => {
    const depth = scenario === 'delay' ? 1n : 2n;
    const originalTraces = screen.filter((t) => t.scenario === scenario);
    assert.equal(originalTraces.length, 117);
    const rows: Observation[] = originalTraces.flatMap((t) => {
      const m = panels[t.panel];
      return t.decisions
        .filter((d) => d.action === 'opening' && (!t.events.length || d.at <= t.events[0].at))
        .map((d) => {
          assert(!d.joint && d.timing);
          const p = predict(t, d, m, costs, 'joint'),
            { terms, forecast, xs, ts, start, i } = p;
          const estimate = depth === 1n ? forecast.full : forecast.half;
          const access = bidAccess(BigInt(d.input), BigInt(d.minimum), terms, xs, ts, d.elapsedMs, d.estimateMs);
          const v = windowDepth(
            {
              held: BigInt(d.minimum),
              cost: BigInt(d.input) + costs.buyFee,
              fee: costs.sellFee,
              available: terms.available - costs.buyFee,
              sellRate: costs.sellRate,
              remainingMs: terms.remainingMs,
            },
            xs,
            ts,
            depth,
            access,
            costs.buyFee
          );
          const separateFill = Number((10000n * access.fill) / (access.fill + access.missed));
          const separate = Number(
            (10000n * access.fill * BigInt(v.sold)) / ((access.fill + access.missed) * BigInt(v.paths))
          );
          const { productBps, pairedBps } = floorComparison(d, p, depth);
          const checks = [forecast.full, forecast.half];
          const barrier: Observation['barrier'] =
            estimate.fillBps <= 5000
              ? 'access'
              : checks.some((x) => x.winBps <= 5000)
                ? 'sale'
                : checks.some((x) => BigInt(x.cash) <= 0n)
                  ? 'cash'
                  : checks.some((x) => !x.strong)
                    ? 'concentration'
                    : 'qualified';
          const basis = {
            barrier,
            paths: forecast.paths,
            conditional: estimate.conditionalBps,
            windowConditional: Math.floor((10000 * v.sold) / v.paths),
            at: d.at,
            start: t.startMs,
            phase: t.phase,
            signed: d.admitted,
            idle: !t.events.length,
            signal: forecast.add || forecast.veto,
            jointFill: estimate.fillBps,
            joint: estimate.winBps,
            separateFill,
            separate,
            product: productBps,
            paired: pairedBps,
            expectedXor: xor(BigInt(estimate.cash)),
          };
          if (d.admitted) {
            const observed = firstCash(d, t);
            return {
              ...basis,
              filled: !observed.stale,
              won: observed.profit,
              possible: null,
              actualXor: xor(observed.cash),
            };
          }
          const books = Array.from({ length: start + HOURS - i }, (_, j) => ({
            x: m.xorReserves[i + j],
            t: m.tokenReserves[i + j],
          }));
          const label = priceUnsigned(d, books, depth, costs, terms.lotCap);
          return {
            ...basis,
            filled: label.status !== 'stale',
            won: units(label.early) > 0n,
            possible: label.status === 'possible',
            actualXor: label.early,
          };
        });
    });
    assert.equal(rows.filter((r) => r.signed).length, originalTraces.filter((t) => t.events.length).length);
    const summary = (sample: Observation[]) => {
      const signed = sample.filter((r) => r.signed),
        unsigned = sample.filter((r) => !r.signed),
        idle = unsigned.filter((r) => r.idle);
      return {
        signed: gradeJoint(signed),
        unsigned: gradeJoint(unsigned),
        idle: gradeJoint(idle),
        vetoed: gradeJoint(signed.filter((r) => r.signal)),
        added: gradeJoint(unsigned.filter((r) => r.signal)),
        idleSignals: gradeJoint(idle.filter((r) => r.signal)),
        idleWins: gradeJoint(idle.filter((r) => r.won)),
      };
    };
    return { scenario, disjoint: summary(rows.filter((r) => !r.phase)), daily: summary(rows), rows };
  });
  const checked = MODES.map((arm) => {
    const data = read(arm);
    let tested = 0,
      adds = 0,
      vetoes = 0;
    for (const t of data) {
      assert(t.events.every((e) => e.action === 'submit'));
      const decisions = t.decisions.filter(
        (d) => d.action === 'opening' && (!t.events.length || d.at <= t.events[0].at)
      );
      assert.equal(decisions.filter((d) => d.admitted).length, Number(t.events.length > 0));
      for (const d of decisions) {
        assert(d.joint);
        const p = predict(t, d, panels[t.panel], costs, arm);
        assert.deepEqual(d.joint, p.forecast);
        assert.equal(p.admitted, d.admitted);
        if (d.admitted)
          assert.partialDeepStrictEqual(t.events[0], {
            side: 'buy',
            at: d.at,
            input: d.input,
            minimum: d.minimum,
            fee: d.fee,
          });
        tested++;
        if (d.joint.add) adds++;
        if (d.joint.veto) vetoes++;
      }
    }
    return { arm, tested, adds, vetoes };
  });
  return { original, checked };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2]);
  process.stdout.write(JSON.stringify(auditJoint(process.argv[2]), null, 2) + '\n');
}
