/**
 * Offline product comparison. From the repository root, run
 * node .yarn/releases/yarn-4.18.1.cjs tsx scripts/bots/super-smart-compare.ts [--quick] [--curve|--orbit] > comparison.csv
 * Optional --cost=ordinary|higher and --days=7|14 each select complete cohorts for parallel runs.
 * Concatenate the partitions in cost then duration order, retaining only the first header.
 *
 * Each start resets a 10 XOR account. Daily (--quick) or hourly overlapping windows are sensitivity
 * checks, not independent investments. The fixed cohorts align with quant-round-trip.spec.ts.
 * --curve compares Guarded with Curve. --orbit compares Curve with Orbit. Both move only
 * the latest endpoint from 12 to 13 UTC using the same pinned warmup page.
 * The first policy's review sets both policies' ceilings under delay and depth shocks. The own-review
 * rows instead reproduce each policy's separate approval under normal depth and one-hour execution.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { fromCodec, toCodec } from '@/features/bot-trading/amounts';
import { parseIndexedQuantRows, type IndexedPoolHistoryRow } from '@/features/bot-trading/pool-history';
import { quantImpactCeilingFrom } from '@/features/bot-trading/quant-deploy';
import {
  parseQuantArchive,
  prefixSums,
  replayQuantCandidate,
  type QuantCandidate,
  type QuantMarket,
  type QuantReplay,
  type QuantReplayCosts,
} from '@/features/bot-trading/quant-loop';
import { createPracticeSwap } from '@/features/bot-trading/quant-practice-route';
import { studioCandidate } from '@/features/bot-trading/quant-studio';
import { DAI, XOR } from '@/lib/substrate/sdk/assets/consts';
import fees from '../../tests/fixtures/bot-trading/mainnetFees20260914.json';
import september from '../../tests/fixtures/bot-trading/xorDaiExtension20260920.json';
import capture from '../../tests/fixtures/bot-trading/xorDaiHourly20261214.json';
import midnight from '../../tests/fixtures/bot-trading/xorDaiExtension20261215.json';
import first from '../../tests/fixtures/bot-trading/xorDaiNextHour20261215.json';
import early from '../../tests/fixtures/bot-trading/xorDaiRebound20261215.json';

const HOUR = 3600000;
const WEEK = 168;
const UNIT = 10n ** 18n;
const units = (n: string) => BigInt(toCodec(n, 18));
const decimal = (v: bigint) => (v < 0n ? '-' : '') + fromCodec(String(v < 0n ? -v : v), 18);
const original = ['super-smart-pulse', 'super-smart-guarded'] as const;
const curve = ['super-smart-guarded', 'super-smart-curve'] as const;
const orbit = ['super-smart-curve', 'super-smart-orbit'] as const;
const ordinary = {
  networkFeeXor: fees.networkFeeXor,
  sellNetworkFeeXor: fees.sellNetworkFeeXor,
  swapFeePercent: '0.6',
  slippagePercent: '0.5',
};
const higher = {
  ...ordinary,
  networkFeeXor: '0.125025765737134158',
  sellNetworkFeeXor: '0.125025765737134158',
  slippagePercent: '1',
};
interface Hour {
  timestamp: number;
  previousBlock: string;
  blockHeight: number;
  blockHash: string;
  pair: string[];
}
const load = <T>(file: string): T => JSON.parse(readFileSync(file, 'utf8'));

/** Pin the final warmup page from the Guarded receipt. No scored forward observations are read. */
export function guardedClose(bytes: Buffer, startAt: number) {
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    'dc01dbb313255f02221bd8b4c109886c1dac101327ce1137996ed7236153b518',
    'Unexpected Guarded warmup page'
  );
  type Page = { pageInfo: { hasNextPage: boolean }; edges: { node: IndexedPoolHistoryRow }[] };
  const { data, errors }: { data: Record<string, Page>; errors?: unknown } = JSON.parse(bytes.toString('utf8'));
  assert(data && !errors);
  const pair = [capture.xor, capture.asset];
  const pages = new Map(
    pair.map(({ address, symbol }) => {
      const page = data[symbol];
      assert.equal(page.pageInfo.hasNextPage, false);
      return [address, page.edges.map(({ node }) => node)];
    })
  );
  const [hour] = parseIndexedQuantRows(pages, pair, {
    startAt,
    endAt: startAt + HOUR,
    genesisHash: capture.genesisHash,
    denominator: capture.denominator,
  });
  return hour;
}

/** Keep the September and November panels disjoint. Extend only the dedicated latest replay. */
export function comparisonPanels(includeGuardedClose = false) {
  const raw = load<{ genesisHash: string; rows: unknown[] }>('public/bot-history/sora-mainnet-hourly-2026-03-01.json');
  const { xor, asset, denominator, genesisHash } = capture;
  assert.equal(asset.address, DAI.address);
  assert.equal(xor.address, XOR.address);
  assert.equal(genesisHash, raw.genesisHash);
  assert.equal(genesisHash, fees.genesisHash);
  const assets = [xor, asset];
  const metadata = Object.fromEntries(assets.map(({ address, symbol, decimals }) => [address, { symbol, decimals }]));
  const rows = (start: number, pairs: string[][]) =>
    pairs.map((pair, i) => ({ timestamp: start + i * HOUR, denominator, metadata, pools: { [asset.address]: pair } }));
  const parse = (observations: unknown[], generatedAt: number, n: number) => {
    const archive = parseQuantArchive({ ...raw, assets, rows: observations, generatedAt });
    assert.equal(archive.endAt, generatedAt);
    assert.equal(archive.hours, n);
    assert.equal(archive.markets[0].asset.address, DAI.address);
    return archive.markets[0];
  };
  const older = parse([...raw.rows, ...rows(september.startAt, september.pairs)], september.endAt, 29 * WEEK);
  const pairs = capture.runs.flatMap(([count, x, t]) =>
    Array.from({ length: Number(count) }, () => [String(x), String(t)])
  );
  const recent = parse(rows(capture.startAt, pairs), capture.endAt, 6 * WEEK);
  assert.equal(midnight.endAt, capture.endAt + midnight.pairs.length * HOUR);
  assert.equal(midnight.previousBlock, capture.lastBlock);
  assert.equal(midnight.startAt, capture.endAt + HOUR);
  assert.equal(first.previousBlock, midnight.lastBlock);
  assert.equal(first.endAt, midnight.endAt + HOUR);
  assert.equal(early.previousBlock, first.lastBlock);
  pairs.push(...midnight.pairs, first.pair);
  for (const item of early.rows) {
    assert.equal(item.timestamp, capture.startAt + pairs.length * HOUR);
    pairs.push(item.pair);
  }
  let previous = early.rows.at(-1)!;
  for (const id of [
    'Recovery',
    'Super',
    'SuperNext',
    'SuperEvents',
    'SuperSize',
    'SuperRisk',
    'SuperEdge',
    'SuperPulse',
  ]) {
    const item = load<Hour>(`tests/fixtures/bot-trading/xorDai${id}20261215.json`);
    assert.equal(item.previousBlock, previous.blockHash);
    assert.equal(item.timestamp, previous.timestamp + HOUR);
    assert(item.blockHeight > previous.blockHeight);
    pairs.push(item.pair);
    previous = item;
  }
  let endAt = previous.timestamp;
  if (includeGuardedClose) {
    const hour = guardedClose(readFileSync('docs/reports/bots-xor-dai-super-smart-guarded-hour.json'), endAt);
    assert(hour.blockHeight > previous.blockHeight && hour.blockHash !== previous.blockHash);
    pairs.push(hour.pools[DAI.address]);
    endAt = hour.timestamp;
  }
  const latest = parse(rows(capture.startAt, pairs).slice(-6 * WEEK), endAt, 6 * WEEK);
  return { older, recent, latest };
}

/** Same-state maximum order and its pre-slippage reverse. Impact is rounded up to basis points. */
export function reviewLimit(market: QuantMarket, at: number, priorImpact: string, maximum: bigint) {
  const swap = createPracticeSwap(
    { inputPool: null, outputPool: market },
    { ...ordinary, slippagePercent: '0' },
    false
  );
  const buy = swap(at, 'buy', maximum);
  if (!buy.output) return null;
  const sell = swap(at, 'sell', buy.output);
  if (!sell.output || units(buy.impactPercent) > 20n * UNIT || units(sell.impactPercent) > 20n * UNIT) return null;
  return BigInt(quantImpactCeilingFrom([priorImpact, buy.impactPercent, sell.impactPercent]));
}

/** Accumulate exact settled trades and spendable cash. Unsold inventory never contributes to cash. */
export class Comparison {
  private sessions = 0;
  private idle = 0;
  private held = 0;
  private trips = 0;
  private losses = 0;
  private cashLosses = 0;
  private net = 0n;
  private fees = 0n;
  private poolFees = 0n;
  private drawdown = 0n;
  private worst = 0n;
  private lostHours = new Set<number>();

  /** A loss belongs to the entry fill hour, even if other overlapping windows sold it later. */
  add(r: QuantReplay) {
    assert.equal(r.fills.length, r.trades);
    assert.equal(r.trades % 2 === 1, r.xorBalance !== undefined);
    const cash = units(r.xorBalance ?? r.equity.at(-1)!.value) - 10n * UNIT;
    const dd = units(r.drawdownPercent);
    this.sessions++;
    this.net += cash;
    this.cashLosses += Number(cash < 0n);
    this.drawdown += dd;
    if (dd > this.worst) this.worst = dd;
    this.idle += Number(!r.trades);
    this.held += r.trades % 2;
    for (const [i, fill] of r.fills.entries()) {
      this.fees += units(fill.fee);
      assert(fill.swapFeeXor !== undefined);
      this.poolFees += units(fill.swapFeeXor);
      if (fill.side === 'sell') {
        this.trips++;
        const buy = r.fills[i - 1];
        assert.equal(buy?.side, 'buy');
        assert.equal(buy.output, fill.input);
        if (fill.roundTripNetXor!.startsWith('-')) {
          this.losses++;
          this.lostHours.add(buy.timestamp);
        }
      }
    }
  }
  /** Means are truncated towards zero at 18 decimal places. */
  totals() {
    const n = BigInt(this.sessions);
    assert(n > 0n);
    return {
      sessions: this.sessions,
      meanCashChangeXor: decimal(this.net / n),
      sumCashChangeXor: decimal(this.net),
      meanDDPct: decimal(this.drawdown / n),
      maxDDPct: decimal(this.worst),
      unsold: this.held,
      idle: this.idle,
      cashLosses: this.cashLosses,
      trips: this.trips,
      losingTrips: this.losses,
      distinctLosingBuyHours: this.lostHours.size,
      feesXor: decimal(this.fees),
      poolFeesXor: decimal(this.poolFees),
    };
  }
}

/** Cache each market's exact indicator tape. A reviewed prior ends at the first signal inclusive. */
function evaluate(
  market: QuantMarket,
  width: number,
  step: number,
  costs: QuantReplayCosts,
  groups: Map<string, Comparison[]>,
  latest: boolean,
  policies: typeof original | typeof curve | typeof orbit
) {
  const prefix = prefixSums(market);
  const half = {
    ...market,
    xorReserves: market.xorReserves.map((x) => x / 2n),
    tokenReserves: market.tokenReserves.map((t) => t / 2n),
  };
  const base = studioCandidate({ recipe: 'super-smart-flex', values: { amount: 2, window: 168, ceiling: 50 } });
  assert.equal(base.amount, '3');
  const candidates: QuantCandidate[] = policies.map((quotePolicy) => ({ ...base, quotePolicy }));
  const length = market.timestamps.length;
  const max = units(base.amount);
  const broad = candidates.map(() => new Map<number, string>());
  const add = (group: string, index: number, r: QuantReplay) => {
    if (!groups.has(group))
      groups.set(
        group,
        candidates.map(() => new Comparison())
      );
    groups.get(group)![index].add(r);
  };
  for (let from = latest ? length - width : 0; from + width <= length; from += step) {
    let common: bigint | null = null;
    for (const [k, candidate] of candidates.entries()) {
      const run = (impactLimit: bigint, lagHours: 1 | 2 = 1, pool = market, exitDepthPercent = 100n) =>
        replayQuantCandidate(pool, candidate, from, from + width, costs, prefix, {
          impactLimit,
          conservativeMarks: true,
          lagHours,
          exitDepthPercent,
        });
      const wide = run(20n);
      if (latest) {
        add('latest', k, wide);
        continue;
      }
      add('wide', k, wide);
      if ((length - from) % width === 0) add('fixed', k, wide);
      broad[k].set(from, wide.maxImpactPercent);
      const prior = from + 1 - width;
      if (prior < 0) continue;
      const past =
        broad[k].get(prior) ?? replayQuantCandidate(market, candidate, prior, from + 1, costs, prefix).maxImpactPercent;
      const own = reviewLimit(market, from, past, max);
      if (!k) common = own;
      if (!own || !common) continue;
      const reviewed = common === 20n ? wide : run(common);
      add('reviewed', k, reviewed);
      add('own', k, own === common ? reviewed : run(own));
      add('lag2', k, run(common, 2));
      add('half', k, run(common, 1, half));
      add('exit25', k, run(common, 1, market, 25n));
    }
  }
}

interface Selection {
  curve?: boolean;
  orbit?: boolean;
  cost?: 'ordinary' | 'higher';
  days?: 7 | 14;
}

/** Refuse ambiguous partitions instead of silently producing a differently sampled report. */
export function comparisonOptions(args: string[]) {
  const options: Selection & { quick?: boolean } = {};
  for (const arg of args) {
    if (arg === '--curve' && !options.curve && !options.orbit) options.curve = true;
    else if (arg === '--orbit' && !options.orbit && !options.curve) options.orbit = true;
    else if (arg === '--quick' && !options.quick) options.quick = true;
    else if (!options.cost && (arg === '--cost=ordinary' || arg === '--cost=higher'))
      options.cost = arg === '--cost=ordinary' ? 'ordinary' : 'higher';
    else if (!options.days && (arg === '--days=7' || arg === '--days=14')) options.days = arg === '--days=7' ? 7 : 14;
    else
      throw new Error('Expected at most one each of --curve|--orbit, --quick, --cost=ordinary|higher and --days=7|14');
  }
  return options;
}

/** Each CSV row is one matched cohort. Latest is separate and never extends either rolling sample. */
export function* compareHistory(
  quick = false,
  panels?: ReturnType<typeof comparisonPanels>,
  selection: Selection = {}
) {
  assert(!(selection.curve && selection.orbit), 'Choose a single comparison');
  const { older, recent, latest } = panels ?? comparisonPanels(selection.curve || selection.orbit);
  const policies = selection.orbit ? orbit : selection.curve ? curve : original;
  for (const [cost, rates] of Object.entries({ ordinary, higher })) {
    if (selection.cost && cost !== selection.cost) continue;
    for (const days of [7, 14]) {
      if (selection.days && days !== selection.days) continue;
      const groups = new Map<string, Comparison[]>();
      for (const market of [older, recent, latest])
        evaluate(market, days * 24, quick ? 24 : 1, rates, groups, market === latest, policies);
      for (const [scenario, stats] of groups)
        for (const [i, summary] of stats.entries()) {
          const schedule = scenario === 'fixed' || scenario === 'latest' ? scenario : quick ? 'daily' : 'hourly';
          yield { cost, days, schedule, scenario, policy: policies[i], ...summary.totals() };
        }
    }
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const { quick, ...selection } = comparisonOptions(process.argv.slice(2));
  let header = false;
  for (const row of compareHistory(quick, undefined, selection)) {
    if (!header) console.log(Object.keys(row).join(','));
    header = true;
    console.log(Object.values(row).join(','));
  }
}
