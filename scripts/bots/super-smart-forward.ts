/** Offline, preregistered SORA v2 XOR/DAI study. See docs/bots-super-smart-forward.md. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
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
  parseQuantArchive,
  replayQuantCandidate,
  type QuantCandidate,
  type QuantReplay,
} from '@/features/bot-trading/quant-loop';
import { defaultStudioState, studioCandidate } from '@/features/bot-trading/quant-studio';
import { isDynamicPolicy } from '@/features/bot-trading/quote-target';
import { DAI, XOR } from '@/lib/substrate/sdk/assets/consts';
import observed from '../../tests/fixtures/bot-trading/mainnetFees20260914.json';
import inspected from '../../tests/fixtures/bot-trading/xorDaiSuperPulse20261215.json';

const HOUR = 3_600_000;
const WEEK = 168;
const WARMUP = WEEK - 1;
const HOURS = 4 * WEEK;
const guardedHour = 'docs/reports/bots-xor-dai-super-smart-guarded-hour.json';
const orbitHour = 'docs/reports/bots-xor-dai-super-smart-orbit-hour.json';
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
} as const;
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

/** Resolve both policies against the same order size and Studio signal, independently of future defaults. */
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

/** Exclude the hour in progress at freeze. Only subsequent full hours can generate observations. */
function plan(frozenAt: number, study: unknown) {
  const trial = Object.values(trials).find(({ id }) => id === study);
  assert(trial, 'Unknown forward study');
  const anchors = trial.pages.map(inspectedClose);
  const anchor = anchors.at(-1);
  const lastInspectedAt = anchor?.row.timestamp ?? inspected.timestamp;
  assert(
    Number.isSafeInteger(frozenAt) && frozenAt >= lastInspectedAt && frozenAt <= Date.now(),
    'Invalid freeze time'
  );
  const cutoff = Math.ceil(frozenAt / HOUR) * HOUR;
  const firstWarmupClose = cutoff - (WARMUP - 1) * HOUR;
  // Keep the entire original warmup when it overlaps. Validate preceding evidence
  // without sending those extra hours to the strategy.
  const firstEvidenceClose =
    anchor && lastInspectedAt >= firstWarmupClose ? anchors[0].row.timestamp - (WARMUP - 1) * HOUR : firstWarmupClose;
  const ordinary = {
    networkFeeXor: observed.networkFeeXor,
    sellNetworkFeeXor: observed.sellNetworkFeeXor,
    slippagePercent: '0.5',
    swapFeePercent: '0.6',
    sellSwapFeePercent: '0.6',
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
    windowHours: [WEEK, 2 * WEEK],
    candidates: trial.policies.map(candidate),
    costs: { ordinary, higher },
    scenarios: [
      { lagHours: 1, exitDepthPercent: 100 },
      { lagHours: 2, exitDepthPercent: 100 },
      { lagHours: 1, exitDepthPercent: 50 },
    ] as const,
    capital: QUANT_CAPITAL_XOR,
    feeBudget: QUANT_FEE_BUDGET_XOR,
    impactCeilingPercent: MAX_IMPACT_CEILING,
    assets: PAIR,
    genesisHash: observed.genesisHash,
    denominator: observed.denominator,
    files: {
      ...Object.fromEntries(inputs.map((file) => [file, sha(readFileSync(file))])),
      ...Object.fromEntries(anchors.map(({ path, source }) => [path, source])),
      ...(anchor && { 'package.json': sha(readFileSync('package.json')) }),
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
  const precedingHours = Math.min(hours, (frozen.firstWarmupClose - firstClose) / HOUR);
  const nextClose = firstClose + hours * HOUR;
  const lastAvailable = Math.min(frozen.lastScoredClose, Math.floor(Date.now() / HOUR) * HOUR, nextClose + 99 * HOUR);
  return {
    firstScoredClose: new Date(frozen.firstScoredClose).toISOString(),
    lastScoredClose: new Date(frozen.lastScoredClose).toISOString(),
    ...(frozen.inspectedHour && { precedingHours }),
    warmupHours: Math.min(WARMUP, hours - precedingHours),
    scoredHoursAvailable: Math.max(0, hours - precedingHours - WARMUP),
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
function outcome(result: QuantReplay) {
  const last = result.fills.at(-1);
  const sales = result.fills.filter((fill) => fill.side === 'sell');
  const marked = result.equity.at(-1)!.value;
  const cash = result.xorBalance ?? marked;
  const net = (value: string) => BigInt(toCodec(value, 18)) - BigInt(toCodec(QUANT_CAPITAL_XOR, 18));
  const decimal = (units: bigint) => (units < 0n ? '-' : '') + fromCodec(String(units < 0n ? -units : units), 18);
  const held = last?.side === 'buy' ? last : undefined;
  const mark = result.equity.at(-1)!.liquidation;
  assert.equal(!!held, result.xorBalance !== undefined, 'Missing terminal cash balance');
  assert.equal(!!held, !!mark, 'Inconsistent terminal inventory mark');
  if (held) assert.equal(mark!.heldDaiCodec, toCodec(held.output, DAI.decimals));
  const settled = net(cash) + (held ? BigInt(toCodec(held.input, 18)) + BigInt(toCodec(held.fee, 18)) : 0n);
  return {
    cashXor: cash,
    cashChangeXor: decimal(net(cash)),
    settledChangeXor: decimal(settled),
    heldDai: held?.output ?? '0',
    openPrincipalXor: held?.input ?? '0',
    terminalMark: mark?.status ?? 'flat',
    markedChangeXor: decimal(net(marked)),
    cashLoss: net(cash) < 0n,
    markedLoss: net(marked) < 0n,
    drawdownPercent: result.drawdownPercent,
    fills: result.trades,
    roundTrips: sales.length,
    losingTrips: sales.filter((fill) => fill.roundTripNetXor?.startsWith('-')).length,
    declinedQuotes: result.skippedQuotes,
    networkFeesXor: decimal(result.fills.reduce((sum, fill) => sum + BigInt(toCodec(fill.fee, 18)), 0n)),
    poolFeesXor: decimal(
      result.fills.reduce((sum, fill) => {
        assert(fill.swapFeeXor !== undefined, 'Missing pool fee');
        return sum + BigInt(toCodec(fill.swapFeeXor, 18));
      }, 0n)
    ),
  };
}

/** Reset cash and fees in every window. No later observation is passed to the replay. */
function compare(frozen: Plan, rows: IndexedQuantRow[]) {
  const metadata = Object.fromEntries(PAIR.map(({ address, symbol, decimals }) => [address, { symbol, decimals }]));
  return frozen.windowHours.flatMap((hours) =>
    Array.from({ length: HOURS / hours }, (_, index) => {
      const start = index * hours;
      const slice = rows.slice(start, start + WARMUP + hours);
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
      return {
        hours,
        firstClose: market.timestamps[WARMUP],
        lastClose: market.timestamps.at(-1)!,
        outcomes: Object.entries(frozen.costs).flatMap(([cost, rates]) =>
          frozen.scenarios.flatMap(({ lagHours, exitDepthPercent }) =>
            frozen.candidates.map((strategy) => ({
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
            }))
          )
        ),
      };
    })
  );
}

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
  assert.equal(panel.length, WARMUP + HOURS, 'Incomplete replay interval');
  return { ...receipt, windows: compare(frozen, panel) };
}

/** CLI takes existing files in chronological order. No URLs, providers or trading authority. */
export function forwardCommand([command, path, digest, ...args]: string[]) {
  if (command === 'freeze' && path && !digest) return freezeForward(path);
  if (command === 'freeze-curve' && path && !digest) return freezeForward(path, 'curve');
  if (command === 'freeze-orbit' && path && !digest) return freezeForward(path, 'orbit');
  if (command === 'check' && path && digest) return checkForward(path, digest, args);
  if (command === 'score' && path && digest && args.length > 1)
    return checkForward(path, digest, args.slice(1), args[0]);
  throw new Error(
    'Expected freeze FILE, freeze-curve FILE, freeze-orbit FILE, check FILE HASH [PAGE ...], or score FILE HASH EVIDENCE_HASH PAGE ...'
  );
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  console.log(JSON.stringify(forwardCommand(process.argv.slice(2)), null, 2));
}
