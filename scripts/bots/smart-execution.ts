/**
 * Historical execution experiment only. Run from the repository root with Node 26.
 * node --import tsx scripts/bots/smart-execution.ts NEW_DIRECTORY
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { replayQuantCandidate, type QuantProductionClock, type QuantReplay } from '@/features/bot-trading/quant-loop';
import { toCodec } from '@/features/bot-trading/amounts';
import early from '../../tests/fixtures/bot-trading/xorDaiSmartTiming20261216.json';
import middle from '../../tests/fixtures/bot-trading/xorDaiSmartSix20261216.json';
import fourth from '../../tests/fixtures/bot-trading/xorDaiSmartEight20261216.json';
import { executionSources, withExecutionLedger, type ResearchReplay } from './smart-execution-ledger';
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
  units,
  validationCandidate,
  xor,
  type Result,
} from './smart-validation-replay';
import { comparisonPanels, smartNineForwardObservation, smartTenForwardObservation } from './super-smart-compare';
import { higherGrantFees, launchReview, outcome } from './super-smart-forward';

const arms = ['control', 'reserve', 'exit', 'combined', 'recovery'] as const;
type ExecutionArm = (typeof arms)[number];
const specs = ['direct', 'delay', 'half', 'quarter', 'thin', 'delayHalf', 'fees', 'failure', 'delayHeadroom'] as const;
const study = 'docs/reports/smart-validation-v22/';
const depthNames = Array.from({ length: 91 }, (_, i) => 'depth' + (i + 10));
const minutes = [0, 15, 30, 45] as const;
const clocks = minutes.flatMap((m) =>
  ([...minutes, 60] as const).map((lag) => ({ m, lag, name: 'quote' + m + 'lag' + lag }))
);

interface RecordRow {
  panel: string;
  startMs: number;
  phase: number;
  review: string;
  scenario: string;
  results: Partial<Record<ExecutionArm, Result>>;
}

/** Reconcile all paid fees, including failed attempts, without crediting open DAI to cash. */
export function executionResult(replay: QuantReplay): Result {
  const data = outcome(replay);
  const paid = replay.fills.reduce((s, f) => s + units(f.fee), 0n);
  const failed = (replay.failedFills ?? []).reduce((s, f) => s + units(f.fee), 0n);
  assert.equal(paid + failed, units(data.networkFeesXor));
  assert.equal(failed, units(replay.failedFeesXor ?? '0'));
  assert.equal(replay.failedSwaps ?? 0, replay.failedFills?.length ?? 0);
  assert(paid + failed <= units('2'));
  return {
    cash: units(data.cashChangeXor),
    marked: units(data.markedChangeXor),
    drawdown: BigInt(toCodec(data.drawdownPercent, 2)),
    fees: paid + failed + units(data.poolFeesXor),
    fills: data.fills,
    losses: data.losingTrips,
    unsold: data.heldDai !== '0',
    pending: !!replay.pendingSwap,
    failures: replay.failedSwaps ?? 0,
  };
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
  return { panels: { older, recent }, rates, pools, quarterSha256: hash.digest('hex'), hourly: prior.panels };
}

/** Each arm triggers the failure at its own first eligible sale, never another policy's date. */
function collect(run: ResearchReplay, data: ReturnType<typeof history>) {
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
      const byClose = higherGrantFees(window.timestamps.slice(PRIOR), rates);
      const record = (
        scenario: string,
        depth: number,
        clock: Partial<QuantProductionClock> = {},
        haircut = 50n,
        attribution = false
      ) => {
        const row: RecordRow = { panel, startMs, phase, review, scenario, results: {} };
        for (const arm of arms) {
          if (!attribution && (arm === 'reserve' || arm === 'exit')) continue;
          if (check.rejection !== undefined) {
            row.results[arm] = CASH;
            continue;
          }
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
          const replay =
            arm === 'control'
              ? replayQuantCandidate(window, strategy, PRIOR, last, rates, undefined, options)
              : run(window, strategy, PRIOR, last, rates, undefined, { ...options, executionArm: arm });
          if (primary && attribution && arm === 'control') {
            assert.deepEqual(
              run(window, strategy, PRIOR, last, rates, undefined, { ...options, executionArm: 'control' }),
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
          if (primary && attribution && (arm === 'control' || arm === 'combined' || arm === 'recovery')) {
            traces.push({
              panel,
              startMs,
              scenario,
              arm,
              fills: replay.fills,
              failed: replay.failedFills,
              heldDai: outcome(replay).heldDai,
            });
          }
          row.results[arm] = executionResult(replay);
        }
        rows.push(row);
        local.set(scenario, row);
      };
      record('direct', 100, {}, 50n, true);
      record('delay', 100, { inclusionMinutes: 60 }, 50n, true);
      record('half', 50, {}, 50n, true);
      record('quarter', 25, {}, 50n, true);
      record('fees', 100, { byClose }, 50n, true);
      record('thin', 14, {}, 50n, true);
      record('delayHalf', 50, { inclusionMinutes: 60 }, 50n, true);
      record('failure', 100, {}, 50n, true);
      record('delayHeadroom', 100, { inclusionMinutes: 60 }, 25n, true);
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

/** Align the same policy pair, including refusals, on a single scenario. */
function pairs(rows: RecordRow[], scenario: string, arm: ExecutionArm = 'combined'): ExecutionRow[] {
  return rows
    .filter((r) => r.scenario === scenario)
    .map(({ panel, startMs, phase, review, results }) => {
      const baseline = results.control,
        candidate = results[arm];
      assert(baseline && candidate);
      return { panel, startMs, phase, review, baseline, candidate };
    });
}

/** Compare baseline rows to the unmodified previous experiment before accepting a result. */
function verifyControl(rows: RecordRow[]) {
  const expected = readFileSync(study + 'grants.csv', 'utf8')
    .trim()
    .split('\n')
    .filter((l) => l.includes(',smart-v22,'));
  const actual = rows
    .filter((r) => !r.phase && ['direct', 'delay', 'half', 'fees', 'thin', 'failure'].includes(r.scenario))
    .map((r) => {
      const v = r.results.control!;
      return [
        new Date(r.startMs).toISOString(),
        r.panel,
        'smart-v22',
        r.scenario,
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
      ].join(',');
    });
  assert.equal(actual.length, 84);
  assert.deepEqual(actual, expected);
}

/** Preserve exact grant deltas, including every ablation, for independent audit. */
function exportRows(rows: RecordRow[]) {
  const lines = [
    'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending',
  ];
  for (const r of rows)
    for (const [arm, v] of Object.entries(r.results)) {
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
function summarize(rows: RecordRow[], arm: 'combined' | 'recovery') {
  const compare = (group: RecordRow[], name: string) => pairs(group, name, arm);
  const primary = rows.filter((r) => r.phase === 0);
  const daily = compare(rows, 'direct');
  const test = pairs(primary, 'direct').slice(-4);
  assert.equal(daily.length, 177);
  assert.equal(pairs(primary, 'direct').length, 14);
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
          reserveOnly: executionMetrics(pairs(primary, s, 'reserve')),
          exitOnly: executionMetrics(pairs(primary, s, 'exit')),
          bootstrap: executionBootstrap(subset),
          alignments: Array.from(
            { length: 14 },
            (_, phase) => executionMetrics(all.filter((r) => r.phase === phase)).delta
          ),
        },
      ];
    })
  );
  const depth = depthNames.map((s, i) => ({ depth: i + 10, ...executionMetrics(compare(primary, s)) }));
  const worst = (side: 'baseline' | 'candidate') => Math.max(...depth.map((d) => d[side].worstDrawdownBps));
  const { direct } = report;
  const net = (name: string, key: 'cash' | 'marked', count = 14) =>
    compare(primary, name)
      .slice(-count)
      .reduce((sum, r) => sum + r.candidate[key] - r.baseline[key], 0n);
  const criteria = {
    directCash: net('direct', 'cash') >= 0n,
    outerCash: net('direct', 'cash', 4) >= 0n,
    directLoss: (['cashLoss', 'markedLoss', 'losingTrips', 'open'] as const).every(
      (k) => direct.primary.candidate[k] <= direct.primary.baseline[k]
    ),
    lowerWorst: worst('candidate') < worst('baseline'),
    delay: net('delay', 'cash') > 0n && net('delay', 'marked') > 0n,
    thin: net('thin', 'cash') > 0n && net('thin', 'marked') > 0n,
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
export function executionStudy(dir: string) {
  const files = executionSources();
  const data = history();
  mkdirSync(dir);
  const { rows, traces } = withExecutionLedger((run) => collect(run, data));
  verifyControl(rows);
  const results = summarize(rows, 'recovery');
  const initial = summarize(rows, 'combined');
  assert.deepEqual(executionSources(), files);
  const { rates, quarterSha256, hourly } = data;
  writeFileSync(
    join(dir, 'summary.json'),
    JSON.stringify({ files, rates, hourly, quarterSha256, ...results }, null, 2) + '\n',
    { flag: 'wx' }
  );
  writeFileSync(join(dir, 'initial.json'), JSON.stringify(initial, null, 2) + '\n', { flag: 'wx' });
  writeFileSync(join(dir, 'grants.csv'), exportRows(rows), { flag: 'wx' });
  writeFileSync(join(dir, 'fills.json'), JSON.stringify(traces, null, 2) + '\n', { flag: 'wx' });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected a new output directory');
  executionStudy(process.argv[2]);
}
