/**
 * Historical Smart cadence comparison only. Run from the repository root with Node 26.
 * node --import tsx scripts/bots/smart-cadence-study.ts NEW_DIRECTORY
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  replayQuantCandidate,
  type QuantDecisionStress,
  type QuantProductionClock,
} from '@/features/bot-trading/quant-loop';
import early from '../../tests/fixtures/bot-trading/xorDaiSmartTiming20261216.json';
import middle from '../../tests/fixtures/bot-trading/xorDaiSmartSix20261216.json';
import fourth from '../../tests/fixtures/bot-trading/xorDaiSmartEight20261216.json';
import { cadenceSources, withCadenceLedger, type CadenceReplay } from './smart-cadence-ledger';
import type { CadenceEvent } from './smart-cadence-rule';
import { verifyCapacityControls } from './smart-capacity-study';
import { executionResult } from './smart-execution';
import { executionBootstrap, executionMetrics, type ExecutionRow } from './smart-execution-metrics';
import { smartIntrahour } from './smart-intrahour';
import { trainingRows } from './smart-validation-folds';
import {
  boundedMarket,
  calendar,
  CASH,
  HOURS,
  HOUR,
  panelDigest,
  PRIOR,
  validationCandidate,
  xor,
} from './smart-validation-replay';
import { comparisonPanels, smartNineForwardObservation, smartTenForwardObservation } from './super-smart-compare';
import { higherGrantFees, launchReview, outcome } from './super-smart-forward';

const arms = ['control', 'cadence'] as const;
type ExecutionArm = (typeof arms)[number];
const specs = [
  'direct',
  'delay',
  'half',
  'quarter',
  'thin',
  'delayHalf',
  'fees',
  'failure',
  'delayHeadroom',
  'mixed',
] as const;
const labels = new Set<string>(specs);
const study = 'docs/reports/smart-execution/';
const depthNames = Array.from({ length: 91 }, (_, i) => 'depth' + (i + 10));
const minutes = [0, 15, 30, 45] as const;
const clocks = minutes.flatMap((m) =>
  ([...minutes, 60] as const).map((lag) => ({ m, lag, name: 'quote' + m + 'lag' + lag }))
);

interface RecordRow extends ExecutionRow {
  scenario: string;
}

/** Historical panels stop at the last matched quarter-hour observation in the v22 comparison. */
function history() {
  const { older, recent } = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const end = Date.UTC(2026, 11, 16, 6);
  assert.equal(recent.timestamps.at(-1), end);
  const observed = smartTenForwardObservation();
  const rates = { ...observed.fees, slippagePercent: '0.5' };
  const prior = JSON.parse(readFileSync(study + 'summary.json', 'utf8'));
  assert.deepEqual(rates, prior.rates);
  const intrahour = smartIntrahour(
    15,
    early.quarter,
    middle.quarter,
    fourth.quarter,
    smartNineForwardObservation().quarter,
    observed.quarter
  );
  const start = recent.timestamps.at(-HOURS)!;
  const pools = new Map([...intrahour.pools].filter(([t]) => t >= start && t <= end));
  for (let t = start; t <= end; t += HOUR / 4) assert(pools.has(t), 'Missing timing observation');
  const hash = createHash('sha256');
  for (const [t, [x, y]] of pools) hash.update([t, x, y].join(',') + '\n');
  const quarterSha256 = hash.digest('hex');
  assert.equal(quarterSha256, prior.quarterSha256, 'Historical timing observations changed');
  return { panels: { older, recent }, rates, pools, quarterSha256, hourly: prior.hourly };
}

/** Stress the same decision close identically across overlapping grants, independent of past fills. */
export function mixedCadence(timestamps: readonly number[]) {
  const byClose = new Map<number, QuantDecisionStress>();
  for (const close of timestamps) {
    assert(Number.isSafeInteger(close) && close >= 0 && close % HOUR === 0);
    const evenDay = Math.floor(close / (24 * HOUR)) % 2 === 0;
    byClose.set(close, { inclusionMinutes: evenDay ? 60 : 0 });
  }
  return byClose;
}

/** Each arm triggers the failure at its own first eligible sale, never another policy's date. */
function collect(run: CadenceReplay, data: ReturnType<typeof history>) {
  const rows: RecordRow[] = [];
  const { panels, rates, pools } = data;
  const strategy = validationCandidate('smart-v22');
  const traces: unknown[] = [];
  for (const [panel, market] of Object.entries(panels)) {
    for (const { index, phase } of calendar(market)) {
      const startMs = market.timestamps[index];
      const primary = phase === 0;
      const prior = boundedMarket(market, index - PRIOR, index + 1);
      const window = boundedMarket(market, index - PRIOR, index + HOURS);
      const check = launchReview(prior, strategy, rates);
      const review = check.rejection ?? 'accepted';
      const local = new Map<string, RecordRow>();
      const firstSale = new Map<ExecutionArm, number | undefined>();
      const closes = window.timestamps.slice(PRIOR);
      const record = (scenario: string, depth: number, clock: Partial<QuantProductionClock> = {}, haircut = 50n) => {
        const trace = primary && labels.has(scenario);
        // Observe only the candidate’s primary labeled grants. Timing and depth sweeps stay uninstrumented.
        const simulate = (arm: ExecutionArm) => {
          if (check.rejection !== undefined) return CASH;
          const cadence = arm === 'cadence';
          const events: CadenceEvent[] | undefined = cadence && trace ? [] : undefined;
          const production: QuantProductionClock = { grantHours: HOURS, quoteMinute: 0, ...clock };
          if (scenario === 'failure') {
            assert(firstSale.has(arm));
            const at = firstSale.get(arm);
            if (at !== undefined) production.byClose = new Map([[at, { failed: true }]]);
          }
          const options = {
            production,
            exitDepthPercent: BigInt(depth),
            impactLimit: BigInt(check.impactLimit),
            conservativeMarks: true,
            fillSlippageBps: haircut,
          };
          const last = PRIOR + HOURS;
          const replay = cadence
            ? run(window, strategy, PRIOR, last, rates, undefined, {
                ...options,
                cadence,
                ...(events && { observeCadence: (event: CadenceEvent) => events.push(event) }),
              })
            : replayQuantCandidate(window, strategy, PRIOR, last, rates, undefined, options);
          if (trace && !cadence) {
            assert.deepEqual(
              run(window, strategy, PRIOR, last, rates, undefined, { ...options, cadence: false }),
              replay,
              'Control ledger mismatch'
            );
          }
          if (scenario === 'direct') firstSale.set(arm, replay.fills.find((f) => f.side === 'sell')?.decisionAt);
          if (scenario === 'failure' && firstSale.get(arm) !== undefined)
            assert(
              replay.failedFills?.some(
                (f) => f.side === 'sell' && f.reason === 'failed' && f.decisionAt === firstSale.get(arm)
              )
            );
          if (trace) {
            traces.push({
              panel,
              startMs,
              scenario,
              arm,
              events,
              fills: replay.fills,
              failed: replay.failedFills,
              heldDai: outcome(replay).heldDai,
            });
          }
          return executionResult(replay);
        };
        const row = {
          panel,
          startMs,
          phase,
          review,
          scenario,
          baseline: simulate('control'),
          candidate: simulate('cadence'),
        };
        rows.push(row);
        local.set(scenario, row);
      };
      record('direct', 100);
      record('delay', 100, { inclusionMinutes: 60 });
      record('half', 50);
      record('quarter', 25);
      record('fees', 100, { byClose: higherGrantFees(closes, rates) });
      record('thin', 14);
      record('delayHalf', 50, { inclusionMinutes: 60 });
      record('failure', 100);
      record('delayHeadroom', 100, { inclusionMinutes: 60 }, 25n);
      record('mixed', 100, { byClose: mixedCadence(closes) });
      if (primary) {
        for (const [i, scenario] of depthNames.entries()) {
          const depth = i + 10;
          const already = ({ 14: 'thin', 25: 'quarter', 50: 'half', 100: 'direct' } as Record<number, string>)[depth];
          if (already) rows.push({ ...local.get(already)!, scenario });
          else record(scenario, depth);
        }
        if (panel === 'recent')
          for (const { m, lag, name } of clocks) {
            record(name, 100, { pools, quoteMinute: m, inclusionMinutes: lag });
          }
      }
    }
  }
  return { rows, traces };
}

const header =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';

/** Preserve the original grant order and exact XOR units for paired comparisons. */
function exportRows(rows: RecordRow[]) {
  const lines = [header];
  for (const r of rows)
    for (const arm of arms) {
      const v = arm === 'control' ? r.baseline : r.candidate;
      lines.push(
        [
          new Date(r.startMs).toISOString(),
          r.panel,
          r.phase,
          r.scenario,
          arm,
          r.review,
          xor(v.cash),
          xor(v.marked),
          xor(v.fees),
          v.drawdown,
          v.fills,
          v.losses,
          v.unsold,
          v.failures,
          v.pending,
        ].join(',')
      );
    }
  return lines.join('\n') + '\n';
}

/** Audit chronological boundaries without fitting or selecting a candidate on the exposed archive. */
function summarize(rows: RecordRow[]) {
  const compare = (group: RecordRow[], name: string) => group.filter((r) => r.scenario === name);
  const primary = rows.filter((r) => r.phase === 0);
  const daily = compare(rows, 'direct');
  const test = compare(primary, 'direct').slice(-4);
  assert.equal(daily.length, 177);
  assert.equal(compare(primary, 'direct').length, 14);
  assert.deepEqual(
    compare(rows, 'mixed').map((r) => r.startMs),
    daily.map((r) => r.startMs)
  );
  const grants = daily.map(({ panel, phase, startMs }) => ({ panel, phase, startMs, reviews: [] }));
  const accepted = new Set(daily.filter((r) => r.review === 'accepted').map((r) => r.startMs));
  const folds = test.map((r) => {
    const eligible = trainingRows(grants, [{ ...r, reviews: [] }], true);
    return {
      test: new Date(r.startMs).toISOString(),
      eligible: eligible.length,
      accepted: eligible.filter((g) => accepted.has(g.startMs)).length,
      lastExclusive: new Date(eligible.at(-1)!.startMs + HOURS * HOUR).toISOString(),
    };
  });
  const report = Object.fromEntries(
    specs.map((s) => {
      const all = compare(rows, s);
      const subset = compare(primary, s);
      return [
        s,
        {
          primary: executionMetrics(subset),
          daily: executionMetrics(all),
          outer: executionMetrics(subset.slice(-4)),
          recent: executionMetrics(subset.slice(-1)),
          bootstrap: executionBootstrap(subset),
          alignments: Array.from(
            { length: 14 },
            (_, phase) => executionMetrics(all.filter((r) => r.phase === phase)).delta
          ),
        },
      ] as const;
    })
  );
  const depth = depthNames.map((s, i) => ({ depth: i + 10, ...executionMetrics(compare(primary, s)) }));
  const worst = (side: 'baseline' | 'candidate') => Math.max(...depth.map((d) => d[side].worstDrawdownBps));
  const { direct } = report;
  const net = (name: string, key: 'cash' | 'marked', count = 14) =>
    compare(primary, name)
      .slice(-count)
      .reduce((sum, r) => sum + r.candidate[key] - r.baseline[key], 0n);
  // Paired totals compare means exactly without first rounding their XOR values.
  const stress = (name: 'delay' | 'delayHalf' | 'delayHeadroom' | 'mixed') => {
    const { candidate, baseline } = report[name].primary;
    const cash = net(name, 'cash');
    const marked = net(name, 'marked');
    if (name === 'delayHeadroom' || name === 'mixed')
      return candidate.failed <= baseline.failed && cash >= 0n && marked >= 0n;
    return (
      candidate.failed < baseline.failed &&
      cash > 0n &&
      marked > 0n &&
      candidate.open <= baseline.open &&
      candidate.worstDrawdownBps < baseline.worstDrawdownBps
    );
  };
  const criteria = {
    directCash: net('direct', 'cash') >= 0n,
    outerCash: net('direct', 'cash', 4) >= 0n,
    directLoss: (['cashLoss', 'markedLoss', 'losingTrips', 'open'] as const).every(
      (k) => direct.primary.candidate[k] <= direct.primary.baseline[k]
    ),
    delay: stress('delay'),
    delayHalf: stress('delayHalf'),
    delayHeadroom: stress('delayHeadroom'),
    mixed: stress('mixed'),
    depth: worst('candidate') <= worst('baseline'),
  };
  return {
    criteria,
    broadImprovement: Object.values(criteria).every(Boolean),
    folds,
    scenarios: report,
    depth,
    timing: clocks.map(({ m, lag, name }) => ({ minute: m, delay: lag, ...executionMetrics(compare(primary, name)) })),
  };
}

/** Run the frozen historical experiment. Only complete checked results are written to a new directory. */
export function cadenceStudy(dir: string) {
  const files = cadenceSources();
  mkdirSync(dir);
  const data = history();
  const { rows, traces } = withCadenceLedger((run) => collect(run, data));
  const csv = exportRows(rows);
  // Only the mixed schedule has no pre-existing v22 control. Retain all its rows in the exported CSV.
  verifyCapacityControls(
    csv
      .split('\n')
      .filter((line) => line.split(',')[3] !== 'mixed')
      .join('\n')
  );
  const results = summarize(rows);
  assert.deepEqual(cadenceSources(), files);
  const { rates, quarterSha256, hourly } = data;
  writeFileSync(
    join(dir, 'summary.json'),
    JSON.stringify({ files, rates, hourly, quarterSha256, ...results }, null, 2) + '\n',
    { flag: 'wx' }
  );
  writeFileSync(join(dir, 'grants.csv'), csv, { flag: 'wx' });
  writeFileSync(join(dir, 'fills.json'), JSON.stringify(traces, null, 2) + '\n', { flag: 'wx' });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected a new output directory');
  cadenceStudy(process.argv[2]);
}
