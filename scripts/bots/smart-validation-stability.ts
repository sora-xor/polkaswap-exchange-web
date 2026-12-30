/**
 * Offline one-factor sensitivity of the pinned Smart v22 policy. From the project root:
 * node --import tsx scripts/bots/smart-validation-stability.ts > results.json
 *
 * Each start gets its own production review, 10 XOR and 336-hour expiry. The daily
 * windows overlap. The disjoint subset uses every fourteenth date, selected before
 * launch review. Alternate exits scale the sale pool only, keeping the 5% ceiling.
 * No URL, source text, policy, price, threshold or path is accepted on the CLI.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fromCodec, toCodec } from '@/features/bot-trading/amounts';
import { QUANT_CAPITAL_XOR, replayQuantCandidate, type QuantProductionClock } from '@/features/bot-trading/quant-loop';
import { defaultStudioState, STUDIO_SMART_RECIPE, studioCandidate } from '@/features/bot-trading/quant-studio';
import early from '../../tests/fixtures/bot-trading/xorDaiSmartTiming20261216.json';
import middle from '../../tests/fixtures/bot-trading/xorDaiSmartSix20261216.json';
import fourth from '../../tests/fixtures/bot-trading/xorDaiSmartEight20261216.json';
import { smartIntrahour } from './smart-intrahour';
import { comparisonPanels, smartNineForwardObservation, smartTenForwardObservation } from './super-smart-compare';
import { launchReview, outcome } from './super-smart-forward';

const folder = 'src/features/bot-trading';
const files = {
  'frontier-order.ts': 'fa30be2be9d2b3a2a0f45b9f180b2d6af2dc8b2361b615420ce2065c49accee4',
  'resilient-order.ts': '35b8c760ce16c61ae406bd9939e57f2f50fa485ac630a0d2792845e8d45b3d13',
  'quote-target.ts': '2c8ffd8eca482852b8a850f126610126267912e7a2b06dac6f66c2b29ed9d4eb',
};
const hours = 336;
const depths = [100, 43, 14] as const;
const fee = '0.100020612589707326';
const digest = (s: string) => createHash('sha256').update(s).digest('hex');
const units = (value: string) => BigInt(toCodec(value.replace(/^-/, ''), 18)) * (value.startsWith('-') ? -1n : 1n);
const decimal = (n: bigint) => (n < 0n ? '-' : '') + fromCodec((n < 0n ? -n : n).toString(), 18);

/** Shared historical expressions retain their original values for every non-v22 policy. */
const settings = [
  {
    factor: 'cashFloorBps',
    file: 'frontier-order.ts',
    base: 8720,
    small: 1,
    large: 10,
    before: 'const cashBps = usesWideRange(policy)\n    ? 8720n',
    after: "const cashBps = policy === 'smart-v22' ? #n : usesWideRange(policy)\n    ? 8720n",
  },
  {
    factor: 'openingDelayBps',
    file: 'frontier-order.ts',
    base: 250,
    small: 5,
    large: 25,
    before: "policy === 'smart-v22' && opening && regime.delayBps > 250n ? regime.delayBps - 250n : 0n",
    after: "policy === 'smart-v22' && opening && regime.delayBps > #n ? regime.delayBps - #n : 0n",
  },
  {
    factor: 'shockLimitBps',
    file: 'frontier-order.ts',
    base: 478,
    small: 2,
    large: 10,
    before: 'const shockLimit = usesFineGrid(policy) ? 478n',
    after: "const shockLimit = policy === 'smart-v22' ? #n : usesFineGrid(policy) ? 478n",
  },
  {
    factor: 'quietRepeatHours',
    file: 'resilient-order.ts',
    base: 96,
    small: 2,
    large: 12,
    before: "momentum.rebound === 'smart-v22' &&\n    remainingMs > 96 * HOUR",
    after: "momentum.rebound === 'smart-v22' &&\n    remainingMs > # * HOUR",
  },
  {
    factor: 'lowRepeatHours',
    file: 'resilient-order.ts',
    base: 60,
    small: 2,
    large: 12,
    before: "momentum.rebound === 'smart-v22' &&\n    remainingMs > 60 * HOUR",
    after: "momentum.rebound === 'smart-v22' &&\n    remainingMs > # * HOUR",
  },
  {
    factor: 'repeatExitOnsetBps',
    file: 'quote-target.ts',
    base: 400,
    small: 5,
    large: 25,
    before: 'if (impact < 400n || impact > SMART_SALE_LIMIT_BPS) return timed;',
    after: "if (impact < (policy === 'smart-v22' ? #n : 400n) || impact > SMART_SALE_LIMIT_BPS) return timed;",
  },
] as const;

const trials = settings.flatMap(({ factor, base, small, large }) =>
  [-large, -small, small, large].map((delta) => ({ factor, base, delta, value: base + delta }))
);

/** Reject drift, ambiguous locations and arbitrary substitutions before creating a runnable copy. */
export function stabilitySource(index: number, source: string) {
  const trial = trials[index];
  assert(Number.isInteger(index) && trial, 'Unknown stability trial');
  const rule = settings.find((s) => s.factor === trial.factor)!;
  assert.equal(digest(source), files[rule.file], 'Unexpected Smart source digest');
  assert.equal(source.split(rule.before).length, 2, 'Expected exactly one pinned v22 site');
  const revised = source.replace(rule.before, rule.after.replaceAll('#', String(trial.value)));
  assert.notEqual(revised, source);
  return { file: rule.file, revised, ...trial };
}

/** Match launch clocks with smart-depth-sweep, recording rejections before selecting any outcomes. */
function panel() {
  const { older, recent } = comparisonPanels('smart-ten-forward');
  const observed = smartTenForwardObservation();
  const rates = { ...observed.fees, slippagePercent: '0.5' };
  const pools = smartIntrahour(
    15,
    early.quarter,
    middle.quarter,
    fourth.quarter,
    smartNineForwardObservation().quarter,
    observed.quarter
  ).pools;
  const strategy = studioCandidate(defaultStudioState(STUDIO_SMART_RECIPE));
  assert.equal(strategy.quotePolicy, 'smart-v22');
  assert.equal(QUANT_CAPITAL_XOR, '10');
  assert.equal(strategy.amount, '3');
  assert.equal(rates.networkFeeXor, fee);
  assert.equal(rates.sellNetworkFeeXor, fee);
  assert.equal(recent.timestamps.at(-1), Date.parse('2026-12-16T06:00:00Z'));
  assert([...pools.keys()].every((time) => time <= Date.parse('2026-12-16T11:00:00Z')));
  const data = [[older, recent].map((m) => [m.timestamps, m.xorReserves, m.tokenReserves]), [...pools], rates];
  const inputSha256 = digest(JSON.stringify(data, (_, v) => (typeof v === 'bigint' ? v.toString() : v)));
  const rejected: { startUtc: string; reason: string; disjoint: boolean }[] = [];
  const rows: {
    startUtc: string;
    disjoint: boolean;
    limit: string;
    depth: number;
    result: ReturnType<typeof outcome>;
  }[] = [];
  const latest: { minute: number; result: ReturnType<typeof outcome> }[] = [];
  for (const market of [older, recent]) {
    const last = market.timestamps.length - hours;
    for (let start = last; start >= 502; start -= 24) {
      const startUtc = new Date(market.timestamps[start]).toISOString();
      const disjoint = (last - start) % hours === 0;
      const review = launchReview(market, strategy, rates, start + 1);
      if (review.rejection !== undefined) {
        rejected.push({ startUtc, reason: review.rejection, disjoint });
        continue;
      }
      const limit = BigInt(review.impactLimit);
      assert(limit > 0n && limit <= 5n);
      const run = (depth: number, production: QuantProductionClock) => {
        const replay = replayQuantCandidate(market, strategy, start, start + hours, rates, undefined, {
          impactLimit: limit,
          exitDepthPercent: BigInt(depth),
          production,
        });
        const result = outcome(replay);
        assert.equal(units(result.networkFeesXor), BigInt(result.fills) * units(fee));
        assert(replay.fills.every((f) => units(f.impactPercent) <= units('5')));
        return result;
      };
      for (const depth of depths) {
        rows.push({
          startUtc,
          disjoint,
          limit: limit.toString(),
          depth,
          result: run(depth, { grantHours: hours, quoteMinute: 0 }),
        });
      }
      if (market === recent && start === last) {
        for (const minute of [0, 15, 30, 45] as const) {
          latest.push({ minute, result: run(100, { grantHours: hours, quoteMinute: minute, pools }) });
        }
      }
    }
  }
  assert.equal(rows.length / depths.length + rejected.length, 177);
  assert.equal(latest.length, 4);
  return { inputSha256, rejected, rows, latest };
}

type Panel = ReturnType<typeof panel>;

/** Compare only identical admitted starts and sale depths. Keep open inventory out of realized XOR. */
function summarize(control: Panel, sample: Panel) {
  assert.equal(control.inputSha256, sample.inputSha256, 'Historical data changed');
  assert.deepEqual(control.rejected, sample.rejected, 'Eligibility changed');
  assert.equal(control.rows.length, sample.rows.length);
  const groups = ['daily', 'disjoint'].flatMap((cohort) =>
    depths.map((depth) => {
      let accepted = 0,
        changed = 0,
        limitsChanged = 0,
        better = 0,
        worse = 0,
        idle = 0,
        fills = 0,
        losingTrips = 0,
        unsold = 0,
        cashLosses = 0,
        markedLosses = 0;
      let cash = 0n,
        marked = 0n,
        totalDD = 0n,
        maxDD = 0n,
        network = 0n,
        pool = 0n;
      for (const [i, row] of sample.rows.entries()) {
        if (row.depth !== depth || (cohort === 'disjoint' && !row.disjoint)) continue;
        const prior = control.rows[i];
        assert.equal(row.startUtc, prior.startUtc);
        assert.equal(row.depth, prior.depth);
        assert.equal(row.disjoint, prior.disjoint);
        const actual = row.result;
        accepted++;
        if (row.limit !== prior.limit) limitsChanged++;
        if (JSON.stringify(actual) !== JSON.stringify(prior.result)) changed++;
        const net = units(actual.cashChangeXor),
          baseline = units(prior.result.cashChangeXor);
        if (net > baseline) better++;
        if (net < baseline) worse++;
        cash += net;
        marked += units(actual.markedChangeXor);
        network += units(actual.networkFeesXor);
        pool += units(actual.poolFeesXor);
        const dd = units(actual.drawdownPercent);
        totalDD += dd;
        if (dd > maxDD) maxDD = dd;
        if (actual.cashLoss) cashLosses++;
        if (actual.markedLoss) markedLosses++;
        if (!actual.fills) idle++;
        fills += actual.fills;
        losingTrips += actual.losingTrips;
        if (actual.heldDai !== '0') unsold++;
      }
      const count = BigInt(accepted);
      const rejected = sample.rejected.filter((r) => cohort === 'daily' || r.disjoint).length;
      return {
        cohort,
        depth,
        accepted,
        rejected,
        limitsChanged,
        changed,
        better,
        worse,
        idle,
        fills,
        losingTrips,
        unsold,
        cashLosses,
        markedLosses,
        meanCashChangeXor: decimal(cash / count),
        meanMarkedChangeXor: decimal(marked / count),
        meanNetworkFeesXor: decimal(network / count),
        meanPoolFeesXor: decimal(pool / count),
        meanDDPct: decimal(totalDD / count),
        maxDDPct: decimal(maxDD),
      };
    })
  );
  return { groups, latest: sample.latest, rowsSha256: digest(JSON.stringify(sample)) };
}

/** Require exact agreement with the published v22 daily panel before testing any perturbation. */
function validateControl(control: ReturnType<typeof summarize>) {
  const archived = readFileSync('docs/reports/bots-smart-v22-sweep.csv', 'utf8').trim().split('\n');
  for (const r of control.groups.filter((g) => g.cohort === 'daily')) {
    const expected = archived.filter((line) => line.startsWith(r.depth + ',smart-v22,'));
    assert.deepEqual(expected, [
      [
        r.depth,
        'smart-v22',
        r.accepted,
        r.fills,
        r.unsold,
        r.losingTrips,
        r.cashLosses,
        r.meanCashChangeXor,
        r.meanDDPct,
        r.maxDDPct,
      ].join(','),
    ]);
  }
}

/** Use a new TSX process and private directory per arm. No module cache or prior arm can bleed into another. */
function isolated(index: number) {
  const { file } = settings.find((s) => s.factor === trials[index].factor)!;
  const variant = stabilitySource(index, readFileSync(join(folder, file), 'utf8'));
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smart-v22-')));
  try {
    for (const source of readdirSync(folder)) {
      if (source.endsWith('.ts') && source !== file) copyFileSync(join(folder, source), join(dir, source));
    }
    writeFileSync(join(dir, file), variant.revised, { flag: 'wx' });
    const config = join(dir, 'tsconfig.json');
    writeFileSync(
      config,
      JSON.stringify({
        compilerOptions: { baseUrl: dir, paths: { '@/features/bot-trading/*': ['*'], '@/*': [resolve('src/*')] } },
      }),
      { flag: 'wx' }
    );
    const raw = execFileSync(process.execPath, ['--import', 'tsx', fileURLToPath(import.meta.url), '--private-panel'], {
      encoding: 'utf8',
      env: { ...process.env, TSX_TSCONFIG_PATH: config },
      maxBuffer: 2 ** 22,
    });
    return { trial: trials[index], sourceSha256: digest(variant.revised), sample: JSON.parse(raw) as Panel };
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
}

/** Generate every predeclared symmetric perturbation. A subset is available for focused regression tests. */
export function stabilityReport(indices = trials.map((_, i) => i)) {
  assert(
    indices.length &&
      new Set(indices).size === indices.length &&
      indices.every((i) => Number.isInteger(i) && trials[i]),
    'Unknown or repeated trial'
  );
  for (const [file, pin] of Object.entries(files)) {
    assert.equal(digest(readFileSync(join(folder, file), 'utf8')), pin, 'Smart code changed');
  }
  const baseline = panel();
  const control = summarize(baseline, baseline);
  validateControl(control);
  const variants = indices.map((index) => {
    const { trial, sourceSha256, sample } = isolated(index);
    return { ...trial, sourceSha256, ...summarize(baseline, sample) };
  });
  return {
    policy: 'smart-v22',
    capitalXor: QUANT_CAPITAL_XOR,
    hours,
    networkFeeXor: fee,
    slippagePercent: '0.5',
    inputSha256: baseline.inputSha256,
    files,
    control,
    variants,
  };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--private-panel') {
    const loaded = createRequire(import.meta.url).cache;
    const dir = resolve(process.env.TSX_TSCONFIG_PATH!, '..');
    for (const name of Object.keys(files)) assert(loaded[join(dir, name)], 'Missing private module ' + name);
    process.stdout.write(JSON.stringify(panel()));
  } else {
    assert(!args.length, 'No arguments expected');
    process.stdout.write(JSON.stringify(stabilityReport(), null, 2) + '\n');
  }
}
