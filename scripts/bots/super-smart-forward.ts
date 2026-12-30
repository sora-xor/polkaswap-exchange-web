/** Offline, preregistered SORA v2 XOR/DAI study. See docs/bots-super-smart-forward.md. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fromCodec, toCodec } from '@/features/bot-trading/amounts';
import {
  parseIndexedQuantRows,
  type IndexedPoolHistoryRow,
  type IndexedQuantRow,
} from '@/features/bot-trading/pool-history';
import {
  MAX_IMPACT_CEILING,
  QUANT_CAPITAL_XOR,
  QUANT_FEE_BUDGET_XOR,
  QUANT_MIN_MEDIAN_XOR_DEPTH,
  parseQuantArchive,
  replayQuantCandidate,
  type QuantCandidate,
  type QuantDecisionStress,
  type QuantMarket,
  type QuantReplay,
  type QuantReplayCosts,
} from '@/features/bot-trading/quant-loop';
import { quantImpactCeilingFrom } from '@/features/bot-trading/quant-deploy';
import { createPracticeSwap } from '@/features/bot-trading/quant-practice-route';
import { defaultStudioState, studioCandidate } from '@/features/bot-trading/quant-studio';
import { isDynamicPolicy } from '@/features/bot-trading/quote-target';
import { DAI, XOR } from '@/lib/substrate/sdk/assets/consts';
import observed from '../../tests/fixtures/bot-trading/mainnetFees20260914.json';
import inspected from '../../tests/fixtures/bot-trading/xorDaiSuperPulse20261215.json';

const HOUR = 3_600_000;
const WEEK = 168;
const WARMUP = WEEK - 1;
const HOURS = 4 * WEEK;
const GRANT = 2 * WEEK;
// The first scored close finishes the 336-hour lookback used to set the review limit.
const LAUNCH_WARMUP = GRANT + WARMUP - 1;
const guardedHour = 'docs/reports/bots-xor-dai-super-smart-guarded-hour.json';
const orbitHour = 'docs/reports/bots-xor-dai-super-smart-orbit-hour.json';
const smartHour = 'docs/reports/bots-smart-v2-hour.json';
const launchHour = 'docs/reports/bots-smart-ten-hour.json';
const launchFixture = 'tests/fixtures/bot-trading/xorDaiSmartTen20261216.json';
/** Use the same three policies for each prospective trial and its historical comparison. */
export const grantPolicies = {
  eleven: ['smart-v9', 'smart-v10', 'smart-v11'],
  twelve: ['smart-v10', 'smart-v11', 'smart-v12'],
  thirteen: ['smart-v11', 'smart-v12', 'smart-v13'],
  fourteen: ['smart-v12', 'smart-v13', 'smart-v14'],
  fifteen: ['smart-v13', 'smart-v14', 'smart-v15'],
  sixteen: ['smart-v14', 'smart-v15', 'smart-v16'],
  seventeen: ['smart-v15', 'smart-v16', 'smart-v17'],
  eighteen: ['smart-v16', 'smart-v17', 'smart-v18'],
  nineteen: ['smart-v17', 'smart-v18', 'smart-v19'],
  twenty: ['smart-v18', 'smart-v19', 'smart-v20'],
  'twenty-one': ['smart-v19', 'smart-v20', 'smart-v21'],
  'twenty-two': ['smart-v20', 'smart-v21', 'smart-v22'],
} as const;
export const grantCohorts = Object.freeze(Object.keys(grantPolicies) as (keyof typeof grantPolicies)[]);

/** Keep the historical and prospective policy lists identical without changing prior cutoffs. */
function launchTrial(name: keyof typeof grantPolicies, inspectedThrough = 0) {
  return {
    id: `sora-v2-xor-dai-smart-${name}-forward-v1`,
    policies: grantPolicies[name],
    pages: [guardedHour, orbitHour, smartHour],
    launch: true,
    inspectedThrough,
  } as const;
}

const historicalCutoff = Date.UTC(2026, 11, 16, 11);
const trials = {
  guarded: {
    id: 'sora-v2-xor-dai-forward-v1',
    policies: ['super-smart-pulse', 'super-smart-guarded'],
    pages: [],
  },
  curve: {
    id: 'sora-v2-xor-dai-curve-forward-v1',
    policies: ['super-smart-guarded', 'super-smart-curve'],
    pages: [guardedHour],
  },
  orbit: {
    id: 'sora-v2-xor-dai-orbit-forward-v1',
    policies: ['super-smart-curve', 'super-smart-orbit'],
    pages: [guardedHour, orbitHour],
  },
  smart: {
    id: 'sora-v2-xor-dai-smart-forward-v1',
    policies: ['super-smart-orbit', 'smart-v2'],
    pages: [guardedHour, orbitHour, smartHour],
  },
  eleven: launchTrial('eleven'),
  twelve: launchTrial('twelve', Date.UTC(2026, 11, 16, 10)),
  thirteen: launchTrial('thirteen', historicalCutoff),
  fourteen: launchTrial('fourteen', historicalCutoff),
  fifteen: launchTrial('fifteen', historicalCutoff),
  sixteen: launchTrial('sixteen', historicalCutoff),
  seventeen: launchTrial('seventeen', historicalCutoff),
  eighteen: launchTrial('eighteen', historicalCutoff),
  nineteen: launchTrial('nineteen', historicalCutoff),
  twenty: launchTrial('twenty', historicalCutoff),
  'twenty-one': launchTrial('twenty-one', historicalCutoff),
  'twenty-two': launchTrial('twenty-two', historicalCutoff),
} as const;
const launchScenarios = [
  { name: 'direct', exitDepthPercent: 100, lagHours: 0 },
  { name: 'delayed-inclusion', exitDepthPercent: 100, lagHours: 1 },
  { name: 'competing-quote', exitDepthPercent: 100, lagHours: 0 },
  { name: 'competing-inclusion', exitDepthPercent: 100, lagHours: 0 },
  { name: 'failed-buy', exitDepthPercent: 100, lagHours: 0 },
  { name: 'failed-sell', exitDepthPercent: 100, lagHours: 0 },
  { name: 'missed-close', exitDepthPercent: 100, lagHours: 0 },
  { name: 'fee-rise', exitDepthPercent: 100, lagHours: 0 },
  ...[50, 25, 15, 14, 13, 10].map(
    (exitDepthPercent) => ({ name: 'thin-exit', exitDepthPercent, lagHours: 0 }) as const
  ),
] as const;
const PAIR = [XOR, DAI].map(({ address, symbol, decimals }) => ({ address, symbol, decimals }));
const sha = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const inputs = [
  'scripts/bots/super-smart-forward.ts',
  'scripts/bots/super-smart-capture.ts',
  ...[
    'quant-loop',
    'quant-studio',
    'strategy-rules',
    'quote-target',
    'guarded-order',
    'liquidation',
    'pool-history',
    'engine',
    'amounts',
    'allocation',
    'types',
  ].map((file) => `src/features/bot-trading/${file}.ts`),
  'src/lib/substrate/sdk/assets/consts.ts',
  'src/lib/substrate/sdk/assets/types.ts',
  'src/lib/substrate/math/index.ts',
  'tests/fixtures/bot-trading/xorDaiSuperPulse20261215.json',
  'tests/fixtures/bot-trading/mainnetFees20260914.json',
  'tsconfig.json',
  'yarn.lock',
];

/** Resolve all policies against the same order size and Studio signal, independently of future defaults. */
function candidate(policy: string): QuantCandidate {
  assert(isDynamicPolicy(policy), `Missing frozen strategy ${policy}`);
  const state = defaultStudioState('super-smart-flex');
  const value = studioCandidate({ ...state, values: { amount: 2, window: WEEK, ceiling: 50 } });
  assert.equal(value.amount, '3');
  return { ...value, quotePolicy: policy };
}

/** Validate each consecutive finalized warmup hour and bind its original response bytes. */
function inspectedClose(path: string, index: number) {
  const { assets, source } = readPage(path);
  const startAt = inspected.timestamp + index * HOUR;
  const [row] = parseIndexedQuantRows(assets, PAIR, {
    startAt,
    endAt: startAt + HOUR,
    genesisHash: observed.genesisHash,
    denominator: observed.denominator,
  });
  return { path, row, source };
}

/** Bind the newest inspected hour and its independent fee observation before the clock can start. */
function launchEvidence(frozenAt: number) {
  const bytes = readFileSync(launchFixture);
  assert.equal(sha(bytes), 'fa20db4be9168ed909514d9b5cb7f789b2f4264888bde70040bd5c6f617c4c11');
  const fixture: typeof import('../../tests/fixtures/bot-trading/xorDaiSmartTen20261216.json') = JSON.parse(
    bytes.toString('utf8')
  );
  const { close, fees } = fixture;
  const anchor = inspectedClose(launchHour, (close.timestamp - inspected.timestamp) / HOUR - 1);
  assert.equal(anchor.source, fixture.sourceSHA256);
  assert.equal(anchor.row.blockHeight, close.blockHeight);
  assert.equal(anchor.row.blockHash, close.blockHash);
  assert.equal(anchor.row.nextBlockHash, close.nextBlockHash);
  assert.deepEqual(anchor.row.pools[DAI.address], close.pair);
  assert.equal(fees.genesisHash, observed.genesisHash);
  assert.equal(fees.denominator, observed.denominator);
  assert.equal(fees.amountIn, '3');
  assert.equal(fees.networkFeeCodec, toCodec(fees.networkFeeXor, XOR.decimals));
  assert.equal(fees.sellNetworkFeeCodec, toCodec(fees.sellNetworkFeeXor, XOR.decimals));
  assert(
    close.nextBlockTime <= Date.parse(fixture.verifiedAt) &&
      Date.parse(fixture.verifiedAt) <= frozenAt &&
      close.nextBlockTime <= fees.finalizedAt &&
      fees.finalizedAt <= fees.queriedAt &&
      fees.queriedAt <= frozenAt,
    'Invalid freeze time for inspected observations'
  );
  return { anchor, fees };
}

/** Exclude the hour in progress at freeze. Only subsequent full hours can generate observations. */
function plan(frozenAt: number, study: unknown) {
  // Running a retained script from a different checkout could hash a different engine from the one it imports.
  assert.equal(realpathSync(inputs[0]), fileURLToPath(import.meta.url), 'Run from the matching source root');
  const trial = Object.values(trials).find(({ id }) => id === study);
  assert(trial, 'Unknown forward study');
  const anchors = trial.pages.map(inspectedClose);
  const launch = 'launch' in trial ? launchEvidence(frozenAt) : undefined;
  if (launch) anchors.push(launch.anchor);
  const anchor = anchors.at(-1);
  // The preceding trial's warmup may already cover closes after the pinned fee observation.
  const lastInspectedAt = Math.max(
    anchor?.row.timestamp ?? inspected.timestamp,
    'inspectedThrough' in trial ? trial.inspectedThrough : 0
  );
  assert(
    Number.isSafeInteger(frozenAt) && frozenAt >= lastInspectedAt && frozenAt <= Date.now(),
    'Invalid freeze time'
  );
  const cutoff = Math.ceil(frozenAt / HOUR) * HOUR;
  const firstWarmupClose = cutoff - ((launch ? LAUNCH_WARMUP : WARMUP) - 1) * HOUR;
  // Keep the entire original warmup when it overlaps. Validate preceding evidence
  // without sending those extra hours to the strategy.
  const firstEvidenceClose =
    !launch && anchor && lastInspectedAt >= firstWarmupClose
      ? anchors[0].row.timestamp - (WARMUP - 1) * HOUR
      : firstWarmupClose;
  const ordinary = {
    networkFeeXor: launch?.fees.networkFeeXor ?? observed.networkFeeXor,
    sellNetworkFeeXor: launch?.fees.sellNetworkFeeXor ?? observed.sellNetworkFeeXor,
    slippagePercent: '0.5',
    swapFeePercent: launch?.fees.swapFeePercent ?? '0.6',
    sellSwapFeePercent: launch?.fees.sellSwapFeePercent ?? (trial === trials.smart ? '0.600000000000000009' : '0.6'),
  };
  const higher = {
    ...ordinary,
    networkFeeXor: '0.125025765737134158',
    sellNetworkFeeXor: '0.125025765737134158',
    slippagePercent: '1',
  };
  return {
    study: trial.id,
    frozenAt,
    lastInspectedAt,
    ...(anchor && { inspectedHour: anchor.row, firstEvidenceClose }),
    ...(anchors.length > 1 && { earlierInspectedHours: anchors.slice(0, -1).map(({ row }) => row) }),
    cutoff,
    firstWarmupClose,
    firstScoredClose: cutoff + HOUR,
    lastScoredClose: cutoff + HOURS * HOUR,
    ...(launch && {
      grantHours: GRANT,
      reviewHours: GRANT,
      feeObservationAt: launch.fees.queriedAt,
      feeBlockHash: launch.fees.blockHash,
      quoteMinute: 0,
    }),
    windowHours: [WEEK, 2 * WEEK],
    candidates: trial.policies.map(candidate),
    costs: { ordinary, higher },
    scenarios: launch
      ? launchScenarios
      : ([
          { lagHours: 1, exitDepthPercent: 100 },
          { lagHours: 2, exitDepthPercent: 100 },
          { lagHours: 1, exitDepthPercent: 50 },
        ] as const),
    capital: QUANT_CAPITAL_XOR,
    feeBudget: QUANT_FEE_BUDGET_XOR,
    impactCeilingPercent: launch ? 5 : MAX_IMPACT_CEILING,
    assets: PAIR,
    genesisHash: observed.genesisHash,
    denominator: observed.denominator,
    files: {
      ...Object.fromEntries(inputs.map((file) => [file, sha(readFileSync(file))])),
      ...Object.fromEntries(anchors.map(({ path, source }) => [path, source])),
      ...(anchor && { 'package.json': sha(readFileSync('package.json')) }),
      ...(launch &&
        Object.fromEntries(
          [
            launchFixture,
            ...[
              'adaptive-entry',
              'crowd-risk',
              'drawdown-budget',
              'frontier-order',
              'impact-budget',
              'liquidity-budget',
              'controller',
              'goalAdmission',
              'goals',
              'live',
              'policy',
              'storage',
              'playground',
              'quant-deploy',
              'quant-practice',
              'quant-practice-paper',
              'quant-practice-route',
              'research',
              'resilient-order',
              'smart-launch',
            ].map((file) => `src/features/bot-trading/${file}.ts`),
          ].map((file) => [file, sha(readFileSync(file))])
        )),
    },
  };
}
type Plan = ReturnType<typeof plan>;

/** Write once. Retain the printed digest separately before making any future observations. */
export function freezeForward(path: string, trial: keyof typeof trials = 'guarded') {
  const manifest = plan(Date.now(), trials[trial].id);
  const bytes = JSON.stringify(manifest, null, 2) + '\n';
  writeFileSync(path, bytes, { flag: 'wx' });
  return { manifestSha256: sha(bytes), ...progress(manifest, 0) };
}

/** Provide exact bounds for the next local page, never requesting the unfinished hour. */
function progress(frozen: Plan, hours: number) {
  const firstClose = frozen.firstEvidenceClose ?? frozen.firstWarmupClose;
  const warmup = (frozen.firstScoredClose - frozen.firstWarmupClose) / HOUR;
  const precedingHours = Math.min(hours, (frozen.firstWarmupClose - firstClose) / HOUR);
  const nextClose = firstClose + hours * HOUR;
  const lastAvailable = Math.min(frozen.lastScoredClose, Math.floor(Date.now() / HOUR) * HOUR, nextClose + 99 * HOUR);
  return {
    firstScoredClose: new Date(frozen.firstScoredClose).toISOString(),
    lastScoredClose: new Date(frozen.lastScoredClose).toISOString(),
    ...(frozen.inspectedHour && { precedingHours }),
    warmupHours: Math.min(warmup, hours - precedingHours),
    scoredHoursAvailable: Math.max(0, hours - precedingHours - warmup),
    missingHours: (frozen.lastScoredClose - nextClose) / HOUR + 1,
    nextPageSeconds:
      lastAvailable < nextClose
        ? null
        : {
            greaterThanOrEqualTo: (nextClose - HOUR) / 1000,
            lessThanOrEqualTo: lastAvailable / 1000 - 1,
          },
  };
}

type Snapshot = IndexedPoolHistoryRow & { closeEvidence: { nextTimestamp: number } };
type Page = { pageInfo: { hasNextPage: boolean }; edges: { node: Snapshot }[] };

/** Read a complete local Pi response and bind its hash to the original byte sequence. */
function readPage(path: string) {
  const file = statSync(path);
  assert(file.isFile() && file.size <= 8 * 1024 * 1024, 'Expected a local snapshot page');
  const bytes = readFileSync(path);
  const { data, errors }: { data: Record<string, Page>; errors?: unknown } = JSON.parse(bytes.toString('utf8'));
  assert(data && !errors, 'GraphQL errors or missing data');
  const assets = new Map(
    PAIR.map(({ symbol, address }) => {
      const page = data[symbol];
      assert(
        page?.pageInfo?.hasNextPage === false && Array.isArray(page.edges),
        `Missing or incomplete ${symbol} page`
      );
      return [address, page.edges.map(({ node }) => node)];
    })
  );
  return { assets, source: sha(bytes) };
}

/** Retain the unaltered Pi GraphQL envelope. Validate pair identity and both sides of every closing block. */
function readPages(frozen: Plan, files: string[]) {
  const rows: IndexedQuantRow[] = [];
  const sources: string[] = [];
  const heights = new Map<string, number>();
  const anchors = new Map<number, IndexedQuantRow>();
  for (const hour of frozen.earlierInspectedHours ?? []) anchors.set(hour.timestamp, hour);
  if (frozen.inspectedHour) anchors.set(frozen.inspectedHour.timestamp, frozen.inspectedHour);
  let nextSecond = 0;
  const firstClose = frozen.firstEvidenceClose ?? frozen.firstWarmupClose;
  assert(files.length <= (frozen.lastScoredClose - firstClose) / HOUR + 1, 'Too many pages');
  for (const path of files) {
    const { assets, source } = readPage(path);
    sources.push(source);
    const base = assets.get(XOR.address)!;
    const startAt = firstClose + (rows.length - 1) * HOUR;
    const endAt = startAt + base.length * HOUR;
    assert(endAt <= frozen.lastScoredClose && endAt <= Date.now(), 'Future or excess hour');
    const page = parseIndexedQuantRows(assets, PAIR, {
      startAt,
      endAt,
      genesisHash: frozen.genesisHash,
      denominator: frozen.denominator,
    });
    for (const [index, row] of page.entries()) {
      const prev = rows.at(-1);
      const closing = Number(base[index].timestamp);
      for (const values of assets.values()) {
        assert.equal(Number(values[index].timestamp), closing, 'Out-of-order observations');
      }
      assert.equal(Math.floor(closing / 3600) * HOUR + HOUR, row.timestamp, 'Out-of-order close');
      assert(closing >= nextSecond && (!prev || row.blockHeight > prev.blockHeight), 'Nonmonotone boundary');
      if (prev && row.blockHeight === prev.blockHeight + 1) {
        assert(row.blockHash === prev.nextBlockHash && closing === nextSecond, 'Broken successor');
      }
      nextSecond = base[index].closeEvidence.nextTimestamp;
      assert(nextSecond * 1000 <= Date.now(), 'Unobserved successor');
      for (const [hash, height] of [
        [row.blockHash, row.blockHeight],
        [row.nextBlockHash, row.blockHeight + 1],
      ] as const) {
        assert(!heights.has(hash) || heights.get(hash) === height, 'Reused block hash');
        heights.set(hash, height);
      }
      if (row.timestamp === inspected.timestamp) {
        assert.equal(row.blockHash, inspected.blockHash, 'Conflicting inspected anchor');
        assert.equal(row.blockHeight, inspected.blockHeight);
        assert.deepEqual(row.pools[DAI.address], inspected.pair);
      }
      const anchor = anchors.get(row.timestamp);
      if (anchor) assert.deepEqual(row, anchor, 'Conflicting inspected anchor');
      rows.push(row);
    }
  }
  return { rows, sources };
}

/** Separate settled gains, spendable XOR and a hypothetical terminal liquidation of DAI. */
export function outcome(result: QuantReplay) {
  const sales = result.fills.filter((fill) => fill.side === 'sell' && !fill.partial);
  const marked = result.equity.at(-1)!.value;
  const cash = result.xorBalance ?? marked;
  const units = (value: string) => BigInt(toCodec(value, XOR.decimals));
  const net = (value: string) => units(value) - units(QUANT_CAPITAL_XOR);
  const decimal = (units: bigint) => (units < 0n ? '-' : '') + fromCodec(String(units < 0n ? -units : units), 18);
  const mark = result.equity.at(-1)!.liquidation;
  // Reconcile independently of the equity mark. Earlier partial proceeds affect cash,
  // but their cycle remains open until the last DAI is sold. Debit failed fees once.
  const failed = units(result.failedFeesXor ?? '0');
  let fees = failed;
  let cashDelta = -failed;
  let dai = 0n;
  let openPrincipal = 0n;
  let openDelta = 0n;
  for (const fill of result.fills) {
    const buying = fill.side === 'buy';
    const fee = units(fill.fee);
    const delta = (buying ? -units(fill.input) : units(fill.output)) - fee;
    fees += fee;
    cashDelta += delta;
    if (buying) {
      assert.equal(dai, 0n);
      openPrincipal = units(fill.input);
      dai = BigInt(toCodec(fill.output, DAI.decimals));
    } else {
      dai -= BigInt(toCodec(fill.input, DAI.decimals));
      assert(dai >= 0n && dai > 0n === !!fill.partial);
    }
    openDelta += delta;
    if (!dai) {
      openDelta = 0n;
      openPrincipal = 0n;
    }
  }
  assert.equal(cashDelta, net(cash), 'Unreconciled cash balance');
  assert.equal(dai > 0n, result.xorBalance !== undefined, 'Missing terminal cash balance');
  assert.equal(dai > 0n, !!mark, 'Inconsistent terminal inventory mark');
  assert.equal(dai.toString(), mark?.heldDaiCodec ?? '0');
  assert.equal(units(marked), units(cash) + BigInt(mark?.creditedXorCodec ?? '0'));
  return {
    cashXor: cash,
    cashChangeXor: decimal(net(cash)),
    settledChangeXor: decimal(cashDelta - openDelta),
    heldDai: fromCodec(dai.toString(), DAI.decimals),
    openPrincipalXor: decimal(openPrincipal),
    terminalMark: mark?.status ?? 'flat',
    markedChangeXor: decimal(net(marked)),
    cashLoss: net(cash) < 0n,
    markedLoss: net(marked) < 0n,
    drawdownPercent: result.drawdownPercent,
    fills: result.trades,
    roundTrips: sales.length,
    losingTrips: sales.filter((fill) => fill.roundTripNetXor?.startsWith('-')).length,
    declinedQuotes: result.skippedQuotes,
    networkFeesXor: decimal(fees),
    poolFeesXor: decimal(
      result.fills.reduce((sum, fill) => {
        assert(fill.swapFeeXor !== undefined, 'Missing pool fee');
        return sum + BigInt(toCodec(fill.swapFeeXor, 18));
      }, 0n)
    ),
  };
}

/** Restrict each replay and launch review to its own observation cutoff, including depth statistics. */
function marketAt(frozen: Plan, slice: IndexedQuantRow[]) {
  const metadata = Object.fromEntries(PAIR.map(({ address, symbol, decimals }) => [address, { symbol, decimals }]));
  const {
    markets: [market],
  } = parseQuantArchive({
    kind: 'sora-pool-reserves-hourly',
    version: 1,
    baseAsset: XOR.address,
    genesisHash: frozen.genesisHash,
    assets: PAIR,
    generatedAt: slice.at(-1)!.timestamp,
    rows: slice.map((row) => ({ ...row, metadata })),
  });
  assert(market && market.asset.address === DAI.address, 'No complete XOR/DAI pool');
  return market;
}

/** Reconstruct the two-way maximum-order review and the individual strategy's 14-day impact history. */
export function launchReview(
  market: QuantMarket,
  strategy: QuantCandidate,
  rates: QuantReplayCosts,
  end = market.timestamps.length
) {
  assert(Number.isSafeInteger(end) && end >= GRANT + WARMUP && end <= market.timestamps.length);
  // Match the live median filter using only the complete review window.
  const depth = market.xorReserves.slice(end - GRANT - WARMUP, end);
  const threshold = BigInt(QUANT_MIN_MEDIAN_XOR_DEPTH) * 10n ** BigInt(XOR.decimals);
  if (depth.filter((x) => x < threshold).length * 2 > depth.length)
    return { rejection: 'insufficient-history-depth' } as const;
  const swap = createPracticeSwap({ inputPool: null, outputPool: market }, { ...rates, slippagePercent: '0' }, false);
  const buy = swap(end - 1, 'buy', BigInt(toCodec(strategy.amount, XOR.decimals)));
  if (!buy.output) return { rejection: 'unavailable-buy' } as const;
  const sell = swap(end - 1, 'sell', buy.output);
  if (!sell.output) return { rejection: 'unavailable-sell' } as const;
  const impacts = [buy.impactPercent, sell.impactPercent];
  if (impacts.some((impact) => BigInt(toCodec(impact, 2)) > 500n))
    return { rejection: 'impact-limit', impacts } as const;
  const prior = replayQuantCandidate(market, strategy, end - GRANT, end, rates);
  const impactLimit = quantImpactCeilingFrom(
    [prior.maxImpactPercent, ...prior.fills.map((fill) => fill.impactPercent), ...impacts],
    undefined,
    strategy.quotePolicy
  );
  return { priorImpactPercent: prior.maxImpactPercent, impacts, impactLimit } as const;
}

/**
 * Reprice network fees from the second close. The review and signal still
 * use the approved schedule. Round the 25% increase up in each direction.
 */
export function higherGrantFees(times: readonly number[], rates: QuantReplayCosts): Map<number, QuantDecisionStress> {
  const raised = (fee: string) => (5n * BigInt(toCodec(fee, XOR.decimals)) + 3n) / 4n;
  const change = {
    feeCodec: raised(rates.networkFeeXor),
    sellFeeCodec: raised(rates.sellNetworkFeeXor ?? rates.networkFeeXor),
  };
  return new Map(times.slice(1).map((at) => [at, change]));
}

/** Score only the observed part of a fresh 14-day grant. Failed orders are chosen by arrival order. */
function launchOutcomes(market: QuantMarket, strategy: QuantCandidate, rates: QuantReplayCosts, impactLimit: string) {
  const run = (scenario: (typeof launchScenarios)[number], forcedAt?: number) =>
    replayQuantCandidate(market, strategy, LAUNCH_WARMUP, market.timestamps.length, rates, undefined, {
      conservativeMarks: true,
      impactLimit: BigInt(impactLimit),
      exitDepthPercent: BigInt(scenario.exitDepthPercent),
      production: {
        grantHours: GRANT,
        quoteMinute: 0,
        inclusionMinutes: scenario.lagHours === 1 ? 60 : 0,
        preQuoteCompetitors: scenario.name === 'competing-quote' ? 1 : 0,
        competitors: scenario.name === 'competing-inclusion' ? 1 : 0,
        ...(scenario.name === 'fee-rise' && {
          byClose: higherGrantFees(market.timestamps.slice(LAUNCH_WARMUP), rates),
        }),
        ...(forcedAt !== undefined && {
          byClose: new Map<number, QuantDecisionStress>([
            [forcedAt, scenario.name === 'missed-close' ? { stale: true } : { failed: true }],
          ]),
        }),
      },
    });
  const direct = run(launchScenarios[0]);
  return launchScenarios.map((scenario) => {
    const { name, lagHours, exitDepthPercent } = scenario;
    const side = name === 'failed-buy' ? 'buy' : name === 'failed-sell' ? 'sell' : undefined;
    // The first eligible fill has the same history up to submission. Replay the rest from the failure.
    const trigger = name === 'missed-close' ? 'buy' : side;
    const first = trigger && direct.fills.find((fill) => fill.side === trigger);
    if (first) assert(first.decisionAt !== undefined);
    const result = name === 'direct' ? direct : run(scenario, first?.decisionAt);
    const failures = result.failedFills ?? [];
    if (first && name === 'missed-close') assert((result.missedCloses ?? 0) > 0);
    if (first && side)
      assert(failures.some((f) => f.decisionAt === first.decisionAt && f.side === side && f.reason === 'failed'));
    assert.equal(failures.length, result.failedSwaps ?? 0);
    assert.equal(
      failures.reduce((sum, f) => sum + BigInt(toCodec(f.fee, XOR.decimals)), 0n),
      BigInt(toCodec(result.failedFeesXor ?? '0', XOR.decimals))
    );
    return {
      scenario: name,
      lagHours,
      exitDepthPercent,
      impactLimit,
      policy: strategy.quotePolicy,
      ...(name === 'missed-close' && { missedAt: first?.decisionAt ?? null }),
      ...(side && { forcedFailureAt: first?.decisionAt ?? null }),
      failedSwaps: failures.length,
      failedFeesXor: result.failedFeesXor ?? '0',
      missedCloses: result.missedCloses ?? 0,
      pendingSwap: result.pendingSwap ?? false,
      ...outcome(result),
    };
  });
}

/** Pair each first-week observation with its own fortnight. A failed review is not an idle bot. */
function compareLaunches(frozen: Plan, rows: IndexedQuantRow[]) {
  return Array.from({ length: HOURS / GRANT }, (_, index) => {
    const start = index * GRANT;
    const prior = marketAt(frozen, rows.slice(start, start + LAUNCH_WARMUP + 1));
    const entries = Object.entries(frozen.costs).flatMap(([cost, rates]) =>
      frozen.candidates.map((strategy) => ({ cost, rates, strategy, review: launchReview(prior, strategy, rates) }))
    );
    return frozen.windowHours.map((hours) => {
      const market = marketAt(frozen, rows.slice(start, start + LAUNCH_WARMUP + hours));
      const firstClose = market.timestamps[LAUNCH_WARMUP];
      return {
        hours,
        firstClose,
        expiresAt: firstClose + GRANT * HOUR,
        lastClose: market.timestamps.at(-1)!,
        reviews: entries.map(({ cost, strategy, review }) => ({ cost, policy: strategy.quotePolicy, ...review })),
        outcomes: entries.flatMap(({ cost, strategy, rates, review }) =>
          review.impactLimit === undefined
            ? []
            : launchOutcomes(market, strategy, rates, review.impactLimit).map((result) => ({ cost, ...result }))
        ),
      };
    });
  }).flat();
}

/** Reset cash and fees in every window. No later observation is passed to the replay. */
function compareLegacy(frozen: Plan, rows: IndexedQuantRow[]) {
  return frozen.windowHours.flatMap((hours) =>
    Array.from({ length: HOURS / hours }, (_, index) => {
      const start = index * hours;
      const slice = rows.slice(start, start + WARMUP + hours);
      const market = marketAt(frozen, slice);
      return {
        hours,
        firstClose: market.timestamps[WARMUP],
        lastClose: market.timestamps.at(-1)!,
        outcomes: Object.entries(frozen.costs).flatMap(([cost, rates]) =>
          frozen.scenarios.flatMap(({ lagHours, exitDepthPercent }) => {
            assert(lagHours === 1 || lagHours === 2);
            return frozen.candidates.map((strategy) => ({
              cost,
              lagHours,
              exitDepthPercent,
              policy: strategy.quotePolicy,
              ...outcome(
                replayQuantCandidate(market, strategy, WARMUP, slice.length, rates, undefined, {
                  lagHours,
                  exitDepthPercent: BigInt(exitDepthPercent),
                  impactLimit: BigInt(frozen.impactCeilingPercent),
                  conservativeMarks: true,
                })
              ),
            }));
          })
        ),
      };
    })
  );
}

type StudyWindow = ReturnType<typeof compareLaunches>[number] | ReturnType<typeof compareLegacy>[number];

/** Check any contiguous prefix. Produce results only for an independently pinned, complete capture. */
export function checkForward(path: string, digest: string, pages: string[], approvedEvidence?: string) {
  const bytes = readFileSync(path);
  assert.equal(sha(bytes), digest, 'Manifest does not match its retained SHA-256');
  const supplied = JSON.parse(bytes.toString('utf8'));
  const frozen = plan(supplied.frozenAt, supplied.study);
  assert.deepEqual(supplied, frozen, 'Frozen study changed. Restore the original files and configuration.');
  const { rows, sources } = readPages(frozen, pages);
  const evidenceSha256 = sha(JSON.stringify({ manifestSha256: digest, sources }));
  const receipt = { manifestSha256: digest, sources, evidenceSha256, ...progress(frozen, rows.length) };
  if (approvedEvidence === undefined) return receipt;
  assert.equal(receipt.missingHours, 0, 'Cannot score a partial panel');
  assert.equal(evidenceSha256, approvedEvidence, 'Capture differs from reviewed evidence');
  const panel = rows.filter((row) => row.timestamp >= frozen.firstWarmupClose);
  assert.equal(
    panel.length,
    (frozen.firstScoredClose - frozen.firstWarmupClose) / HOUR + HOURS,
    'Incomplete replay interval'
  );
  const windows: StudyWindow[] = frozen.grantHours ? compareLaunches(frozen, panel) : compareLegacy(frozen, panel);
  return { ...receipt, windows };
}

/** CLI takes existing files in chronological order. No URLs, providers or trading authority. */
export function forwardCommand([command, path, digest, ...args]: string[]) {
  if (command === 'freeze' && path && !digest) return freezeForward(path);
  if (command === 'freeze-curve' && path && !digest) return freezeForward(path, 'curve');
  if (command === 'freeze-orbit' && path && !digest) return freezeForward(path, 'orbit');
  if (command === 'freeze-smart' && path && !digest) return freezeForward(path, 'smart');
  const cohort = grantCohorts.find((name) => command === 'freeze-smart-' + name);
  if (cohort && path && !digest) return freezeForward(path, cohort);
  if (command === 'check' && path && digest) return checkForward(path, digest, args);
  if (command === 'score' && path && digest && args.length > 1)
    return checkForward(path, digest, args.slice(1), args[0]);
  throw new Error(
    `Expected freeze FILE, freeze-curve FILE, freeze-orbit FILE, freeze-smart FILE, freeze-smart-VERSION FILE (${grantCohorts.join(', ')}), check FILE HASH [PAGE ...], or score FILE HASH EVIDENCE_HASH PAGE ...`
  );
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  console.log(JSON.stringify(forwardCommand(process.argv.slice(2)), null, 2));
}
