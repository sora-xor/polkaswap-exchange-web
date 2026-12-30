/** Post-score only. Evaluate previously unsigned proposals independently on both delayed development panels.
 * Run smart-window-forecast.ts STUDY after the three ledgers. Never feed these labels into admission.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { BidObservation } from '@/features/bot-trading/latency/observation';
import { firstCash, openingCap } from './smart-bid-access';
import { quotedCredit } from './smart-cadence-audit';
import type { CapacityCosts } from './smart-execution-capacity';
import { bidRisk } from './smart-latency-rule';
import { delayedWindow } from './smart-regime-idle';
import { HOUR, HOURS, PRIOR, panelDigest, units, xor } from './smart-validation-replay';
import { sellWindow } from './smart-window-model';
import { windowOpening } from './smart-window-rule';
import { MODES, type WindowMode } from './smart-window-validation';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';

type Score = Extract<ReturnType<typeof windowOpening>, { window: unknown }>['window'];
type Proposal = Parameters<typeof windowOpening>[1] & { window?: Score };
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
type Book = { x: bigint; t: bigint };
type Bid = Parameters<typeof delayedWindow>[0];

/** With hindsight, test two fixed whole-lot sale hurdles after this exact hypothetical bid.
 * The optimistic bound separately assumes perfect timing. Neither number is an actual policy return.
 */
export function priceUnsigned(d: Bid, books: Book[], depth: 1n | 2n, costs: CapacityCosts, cap: bigint) {
  assert(books.length >= 4 && books.length <= HOURS && costs.buyFee === BigInt(d.fee) && cap >= BigInt(d.minimum));
  const status = delayedWindow(d, books, depth, costs).status;
  const q = BigInt(d.input);
  const held = quotedCredit('buy', q, books[1].x, books[1].t, costs.buyRate, 50n);
  if (status === 'stale') return { status, early: xor(-costs.buyFee), patient: xor(-costs.buyFee), foregone: '0' };
  const cost = q + costs.buyFee;
  if (held > cap) return { status: 'excess' as const, early: xor(-cost), patient: xor(-cost), foregone: '0' };
  const book = books.map(({ x, t }) => ({
    legal: 19n * held <= t / depth,
    out: quotedCredit('sell', held, x / depth, t / depth, costs.sellRate, 50n),
  }));
  const position = {
    held,
    cost,
    fee: costs.sellFee,
    available: units('2') - costs.buyFee,
    sellRate: costs.sellRate,
    remainingMs: books.length * HOUR,
  };
  const score = (premium: bigint) => sellWindow(book, position, 0, book.length, premium);
  const early = score(0n),
    patient = score(costs.sellFee);
  assert(status === 'possible' || (early.sign === null && patient.sign === null));
  return {
    status,
    early: xor(early.cash),
    patient: xor(patient.cash),
    foregone: xor(patient.cash > early.cash ? patient.cash - early.cash : 0n),
  };
}

/** Replay with current and past information only. A narrower ceiling equal to the reviewed amount is sufficient. */
function predict(t: Trace, d: Proposal, m: Market, costs: CapacityCosts, mode: WindowMode) {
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
  const result = windowOpening(
    mode,
    { ...d, admitted: false },
    m.xorReserves.slice(i - 502, i + 1),
    m.tokenReserves.slice(i - 502, i + 1),
    terms,
    t.startMs
  );
  assert('window' in result && result.window);
  return { i, cap, start, forecast: result.window };
}

type Label = ReturnType<typeof priceUnsigned> & {
  at: number;
  start: number;
  phase: number;
  forecastBps: number;
  predicted: string;
  cost: string;
  signal: boolean;
  basic: boolean;
  adjusted: boolean;
};

/** Report per-order and per-hour errors separately. Repeated start phases do not create independent market moves. */
export function gradeWindows(rows: Label[]) {
  const byHour = Map.groupBy(rows, (r) => r.at);
  const score = (groups: Label[][]) => {
    if (!groups.length) return null;
    const mean = (f: (r: Label) => bigint) =>
      groups.reduce((s, g) => s + g.reduce((x, r) => x + f(r), 0n) / BigInt(g.length), 0n) / BigInt(groups.length);
    return {
      fillBps: Number(mean((r) => BigInt(r.forecastBps))),
      actualFillBps: Number(mean((r) => (['stale', 'excess'].includes(r.status) ? 0n : 10000n))),
      predictedXor: xor(mean((r) => units(r.predicted))),
      earlyXor: xor(mean((r) => units(r.early))),
      patientXor: xor(mean((r) => units(r.patient))),
      estimatedCostXor: xor(mean((r) => units(r.cost))),
      observedCostXor: xor(mean((r) => units(r.foregone))),
    };
  };
  const wins = rows.filter((r) => units(r.early) > 0n);
  return {
    orders: rows.length,
    hours: byHour.size,
    starts: new Set(rows.map((r) => r.start)).size,
    stale: rows.filter((r) => r.status === 'stale').length,
    excess: rows.filter((r) => r.status === 'excess').length,
    attainable: rows.filter((r) => r.status === 'possible').length,
    earlyWins: wins.length,
    patientWins: rows.filter((r) => units(r.patient) > 0n).length,
    betterPatient: rows.filter((r) => units(r.patient) > units(r.early)).length,
    worsePatient: rows.filter((r) => units(r.patient) < units(r.early)).length,
    winningHours: new Set(wins.map((r) => r.at)).size,
    perQuote: score(rows.map((r) => [r])),
    perHour: score([...byHour.values()]),
  };
}

/** Count each idle approval once, even when the same favorable close appears in many forward paths. */
export function classifyIdle(statuses: ReturnType<typeof priceUnsigned>['status'][]) {
  if (!statuses.length) return 'noQuote';
  if (statuses.includes('possible')) return 'possible';
  if (statuses.includes('reversed')) return 'reversed';
  if (statuses.includes('belowCost')) return 'belowCost';
  if (statuses.includes('excess')) return 'excess';
  return 'stale';
}

/** Audit both the unselected Screen set and the actual first submissions under independently maintained histories. */
export function windowForecast(root: string) {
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
  const read = (arm: 'screen' | WindowMode) => {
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
    const idle = screen.filter((t) => t.scenario === scenario && !t.events.length);
    const depth = scenario === 'delay' ? 1n : 2n;
    const grants = idle.map((t) => {
      const m = panels[t.panel],
        start = m.timestamps.indexOf(t.startMs);
      assert(start >= PRIOR && start + HOURS <= m.timestamps.length);
      const rows: Label[] = [];
      const statuses: ReturnType<typeof priceUnsigned>['status'][] = [];
      for (const d of t.decisions.filter((e) => e.action === 'opening')) {
        assert(!d.admitted && d.timing);
        const eligible = d.at >= t.startMs + 24 * HOUR;
        const estimate = eligible ? predict(t, d, m, costs, 'window') : undefined;
        const i = m.timestamps.indexOf(d.at);
        assert(i >= start && i < start + HOURS - 24);
        const books = Array.from({ length: start + HOURS - i }, (_, j) => ({
          x: m.xorReserves[i + j],
          t: m.tokenReserves[i + j],
        }));
        const label = priceUnsigned(d, books, depth, costs, openingCap(m.closeUnits[start]));
        statuses.push(label.status);
        if (!estimate) continue;
        const v = estimate.forecast,
          term = depth === 1n ? v.full : v.half;
        const liquid = v.examples > 0 && v.fillBps >= 5000;
        // Comparison labels must use unrounded access at the strict majority boundary.
        const accepts = (mode: WindowMode) =>
          v.fillBps === 5000
            ? predict(t, d, m, costs, mode).forecast.add
            : liquid && (mode === 'windowEntry' ? v.full.entry && v.half.entry : v.full.exit && v.half.exit);
        rows.push({
          ...label,
          at: d.at,
          start: t.startMs,
          phase: t.phase,
          forecastBps: v.fillBps,
          predicted: xor(BigInt(term.cash)),
          cost: xor(BigInt(term.foregone)),
          signal: v.add,
          basic: accepts('windowEntry'),
          adjusted: accepts('windowExit'),
        });
      }
      return {
        start: t.startMs,
        phase: t.phase,
        quotes: statuses.length,
        all: classifyIdle(statuses),
        eligible: classifyIdle(rows.map((v) => v.status)),
        rows,
      };
    });
    const summary = (sample: typeof grants) => {
      const rows = sample.flatMap((g) => g.rows);
      const counts = (k: 'all' | 'eligible') =>
        Object.fromEntries([...Map.groupBy(sample, (g) => g[k])].map(([key, v]) => [key, v.length]));
      const first = (k: 'signal' | 'basic' | 'adjusted') =>
        gradeWindows(sample.flatMap((g) => g.rows.filter((r) => r[k]).slice(0, 1)));
      return {
        idle: sample.length,
        quotes: sample.reduce((n, t) => n + t.quotes, 0),
        all: counts('all'),
        eligible: counts('eligible'),
        every: gradeWindows(rows),
        firstEntry: first('basic'),
        firstExit: first('adjusted'),
        firstWindow: first('signal'),
      };
    };
    return { scenario, disjoint: summary(grants.filter((t) => !t.phase)), daily: summary(grants), grants };
  });
  const checked = MODES.map((arm) => {
    const data = read(arm);
    let tested = 0;
    const additions = data.flatMap((t) => {
      const m = panels[t.panel];
      return t.decisions.flatMap((d) => {
        if (!d.window) return [];
        assert.equal(d.action, 'opening');
        const { forecast } = predict(t, d, m, costs, arm);
        assert.deepEqual(forecast, d.window);
        assert.equal(d.admitted, forecast.add);
        tested++;
        if (!d.admitted) return [];
        assert.partialDeepStrictEqual(t.events[0], {
          at: d.at,
          side: 'buy',
          action: 'submit',
          minimum: d.minimum,
          input: d.input,
        });
        const receipt = firstCash(d, t);
        const term = t.scenario === 'delay' ? forecast.full : forecast.half;
        return [
          {
            scenario: t.scenario,
            start: t.startMs,
            phase: t.phase,
            at: d.at,
            prior: 'unwind' in d ? d.unwind.decision : d.timing.action,
            forecastBps: forecast.fillBps,
            expectedXor: xor(BigInt(term.cash)),
            estimatedCostXor: xor(BigInt(term.foregone)),
            stale: receipt.stale,
            open: receipt.open,
            profitable: receipt.profit,
            firstCashXor: xor(receipt.cash),
          },
        ];
      });
    });
    return { arm, tested, additions };
  });
  return { original, checked };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2]);
  process.stdout.write(JSON.stringify(windowForecast(process.argv[2]), null, 2) + '\n');
}
