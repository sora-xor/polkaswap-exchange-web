/**
 * Offline product comparison. From the repository root, run
 * node .yarn/releases/yarn-4.18.1.cjs tsx scripts/bots/super-smart-compare.ts [--quick] [--curve|--orbit|--smart|--smart-next|--smart-depth|--smart-delay|--smart-six|--smart-seven|--smart-eight|--smart-nine|--smart-ten] > comparison.csv
 * Optional --cost=ordinary|higher and --days=7|14 each select complete cohorts for parallel runs.
 * Concatenate the partitions in cost then duration order, retaining only the first header.
 *
 * Each start resets a 10 XOR account. Daily (--quick) or hourly overlapping windows are sensitivity
 * checks, not independent investments. The fixed cohorts align with quant-round-trip.spec.ts.
 * --curve compares Guarded with Curve. --orbit compares Curve with Orbit. Both move only
 * the latest endpoint from 12 to 13 UTC using the same pinned warmup page.
 * --smart compares Orbit and Smart v2 through 15:00 UTC on 15 December 2026.
 * --smart-next compares Smart v2 and v3 through 00:00 UTC on 16 December 2026.
 * Its matched5 cohort applies the same ordinary ceiling, capped at 5%, to both versions.
 * --smart-depth compares Smart v3 and v4 through 01:00 UTC, including lower realized slippage and exit shocks.
 * --smart-delay compares Smart v4 and v5 on the same 01:00 UTC panels and costs.
 * --smart-six compares Smart v5 and v6 through 03:00 UTC with the same fees as smart-timing.ts.
 * --smart-seven reuses the same 03:00 UTC data and fees to compare Smart v6 and v7.
 * --smart-eight compares Smart v7 and v8 through 04:00 UTC with that hour's directional fees.
 * --smart-nine compares Smart v8 and v9 on the same 04:00 UTC panels and fees.
 * --smart-ten compares Smart v9 and v10 through 05:00 UTC, including quote5Exit14 at 14% sale depth.
 * The quote5 rows also require both directions of the initial maximum-size quote to pass 5%.
 * Keep the broader rows to show sensitivity to market states unavailable at live launch.
 * Each Smart study rolls the six-week panel, uses its own observed directional fees and
 * repeats the final start separately for inspection.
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
import type { BotAsset } from '@/features/bot-trading/types';
import { DAI, ETH, PSWAP, VAL, XOR, XST, XSTUSD } from '@/lib/substrate/sdk/assets/consts';
import fees from '../../tests/fixtures/bot-trading/mainnetFees20260914.json';
import september from '../../tests/fixtures/bot-trading/xorDaiExtension20260920.json';
import capture from '../../tests/fixtures/bot-trading/xorDaiHourly20261214.json';
import midnight from '../../tests/fixtures/bot-trading/xorDaiExtension20261215.json';
import first from '../../tests/fixtures/bot-trading/xorDaiNextHour20261215.json';
import early from '../../tests/fixtures/bot-trading/xorDaiRebound20261215.json';
import advance from '../../tests/fixtures/bot-trading/xorDaiSmartSix20261216.json';
import fourth from '../../tests/fixtures/bot-trading/xorDaiSmartEight20261216.json';

const HOUR = 3600000;
const WEEK = 168;
const UNIT = 10n ** 18n;
const units = (n: string) => BigInt(toCodec(n, 18));
const decimal = (v: bigint) => (v < 0n ? '-' : '') + fromCodec(String(v < 0n ? -v : v), 18);
const original = ['super-smart-pulse', 'super-smart-guarded'] as const;
const curve = ['super-smart-guarded', 'super-smart-curve'] as const;
const orbit = ['super-smart-curve', 'super-smart-orbit'] as const;
const smart = ['super-smart-orbit', 'smart-v2'] as const;
const smartNext = ['smart-v2', 'smart-v3'] as const;
const smartDepth = ['smart-v3', 'smart-v4'] as const;
/** The first policy sets the matched impact limit in both hourly and intrahour studies. */
export const smartDelay = ['smart-v4', 'smart-v5'] as const;
export const smartSix = ['smart-v5', 'smart-v6'] as const;
export const smartSeven = ['smart-v6', 'smart-v7'] as const;
export const smartEight = ['smart-v7', 'smart-v8'] as const;
export const smartNine = ['smart-v8', 'smart-v9'] as const;
export const smartTen = ['smart-v9', 'smart-v10'] as const;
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

/** Apply the live completed-hour checks to a pinned offline page. */
function parseHourlyPage(bytes: Buffer, assets: BotAsset[], startAt: number, endAt: number) {
  type Page = { pageInfo: { hasNextPage: boolean }; edges: { node: IndexedPoolHistoryRow }[] };
  const { data, errors }: { data: Record<string, Page>; errors?: unknown } = JSON.parse(bytes.toString('utf8'));
  assert(data && !errors);
  const pages = new Map(
    assets.map(({ address, symbol }) => {
      const page = data[symbol];
      assert.equal(page.pageInfo.hasNextPage, false);
      return [address, page.edges.map(({ node }) => node)];
    })
  );
  return parseIndexedQuantRows(pages, assets, {
    startAt,
    endAt,
    genesisHash: capture.genesisHash,
    denominator: capture.denominator,
  });
}

/** Pin the final warmup page from the Guarded receipt. No scored forward observations are read. */
export function guardedClose(bytes: Buffer, startAt: number) {
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    'dc01dbb313255f02221bd8b4c109886c1dac101327ce1137996ed7236153b518',
    'Unexpected Guarded warmup page'
  );
  return parseHourlyPage(bytes, [capture.xor, capture.asset], startAt, startAt + HOUR)[0];
}

/** Bind the nine new closes to the 15 UTC fixture and reproduce the compact rows from all seven aliases. */
export function smartNextCloses(bytes: Buffer, previous: Hour) {
  const fixture = load<{ sourceSHA256: string; previousBlock: string; rows: Omit<Hour, 'previousBlock'>[] }>(
    'tests/fixtures/bot-trading/xorDaiSmart20261216.json'
  );
  assert.equal(fixture.sourceSHA256, 'a20189b5cfd50c3a39e9df8b7e07a7755224faacc1f8c1dc1538bd0634d6e361');
  assert.equal(createHash('sha256').update(bytes).digest('hex'), fixture.sourceSHA256, 'Unexpected Smart hourly page');
  assert.equal(fixture.previousBlock, previous.blockHash);
  const assets = [XOR, VAL, PSWAP, DAI, ETH, XSTUSD, XST];
  const rows = parseHourlyPage(bytes, assets, previous.timestamp, Date.UTC(2026, 11, 16));
  assert.equal(rows.length, 9);
  assert(rows[0].blockHeight > previous.blockHeight);
  const projected = rows.map(({ timestamp, blockHeight, blockHash, pools }) => ({
    timestamp,
    blockHeight,
    blockHash,
    pair: pools[DAI.address],
  }));
  assert.deepEqual(projected, fixture.rows);
  return projected;
}

const hourlyPins = [
  {
    hour: 1,
    study: 'smart-depth',
    fixture: 'Forward',
    fixtureSHA256: 'badfeef56e2feadedb234e198b323f341623ead82639fa45684fb962cdcd5469',
    sha256: 'b8c21cd97632e3ad7de630b178fafb6c549b1dffc79ec32e9940d4d228e53f75',
  },
  {
    hour: 2,
    study: 'smart-timing',
    fixture: 'Timing',
    fixtureSHA256: '340df6f801e5778c5ebde574da1c77f94d1f1cd932d979453106f21a0004a0bb',
    sha256: '6db70bccaf7efe921891d02fdd688229c7888bf8b541b2f9173ad4af4b8deb7d',
  },
  {
    hour: 3,
    study: 'smart-six',
    fixture: 'Six',
    fixtureSHA256: '4dd1a3cb56bff811dedc3a28c3028a8ccc6599160823f4aa9121877a2a5ed3d3',
    sha256: 'f64b86188cc0d34d99c399d7afca4e59223b8a49dfd4e997201bc9d8363c7685',
  },
  {
    hour: 4,
    study: 'smart-eight',
    fixture: 'Eight',
    fixtureSHA256: 'ef32baefc0793fc74c5adc9f57ee4b97edd0abbb7dec6d01be2b4ebc888a6152',
    sha256: '25f6436b463fb07155b5cee7917fd17267eb6663fd39d60f0259e2adedb27ab7',
  },
  {
    hour: 5,
    study: 'smart-nine-forward',
    source: 'smart-nine',
    fixture: 'Nine',
    fixtureSHA256: 'b6cf8050ebbb89d15015c0703c5020eed636834344e06ca23cd11d280f9c9995',
    sha256: '8de1c4fe9a7f52ce92abaf4447e0ad94df47e054dca4a203951cee6bfd2f1167',
  },
  {
    hour: 6,
    study: 'smart-ten-forward',
    source: 'smart-ten',
    fixture: 'Ten',
    fixtureSHA256: 'fa20db4be9168ed909514d9b5cb7f789b2f4264888bde70040bd5c6f617c4c11',
    sha256: 'b257d3cd3f74c076a9892334cb890f5ee4c1c8613abb5d7596a7be2f94817094',
  },
] as const;

/** Bind the compact capture to its exact fee record, block evidence and source digest. */
function pinnedObservation(pin: (typeof hourlyPins)[number]) {
  const raw = readFileSync(`tests/fixtures/bot-trading/xorDaiSmart${pin.fixture}20261216.json`);
  assert.equal(createHash('sha256').update(raw).digest('hex'), pin.fixtureSHA256);
  const fixture: Omit<typeof fourth, 'quarter'> & { quarter?: typeof fourth.quarter } = JSON.parse(
    raw.toString('utf8')
  );
  assert.equal(fixture.sourceSHA256, pin.sha256);
  return fixture;
}

/** The 05 UTC observation is the v9 forward endpoint and the last hour of the v10 baseline. */
export function smartNineForwardObservation() {
  const { quarter, ...observation } = pinnedObservation(hourlyPins[4]);
  assert(quarter);
  return { ...observation, quarter };
}

/** Only the explicit v10 forward study reads the 06 UTC fees and intermediate reserves. */
export function smartTenForwardObservation() {
  const { quarter, ...observation } = pinnedObservation(hourlyPins[5]);
  assert(quarter);
  return { ...observation, quarter };
}

/** Verify each additional close against the original seven-asset page. */
export function smartDepthClose(
  bytes: Buffer,
  previous: Omit<Hour, 'previousBlock'>,
  hour: (typeof hourlyPins)[number]['hour'] = 1
) {
  const pin = hourlyPins[hour - 1];
  const fixture = pinnedObservation(pin);
  assert.equal(previous.timestamp + HOUR, Date.UTC(2026, 11, 16, hour));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), fixture.sourceSHA256, 'Unexpected Smart depth page');
  assert.equal(fixture.previousBlock, previous.blockHash);
  const hours = parseHourlyPage(
    bytes,
    [XOR, VAL, PSWAP, DAI, ETH, XSTUSD, XST],
    previous.timestamp,
    Date.UTC(2026, 11, 16, hour)
  );
  assert.equal(hours.length, 1);
  const { timestamp, blockHash, blockHeight, pools } = hours[0];
  assert(blockHeight > previous.blockHeight);
  const { close } = fixture;
  assert.deepEqual(
    [timestamp, blockHash, blockHeight, pools[DAI.address]],
    [close.timestamp, close.blockHash, close.blockHeight, close.pair]
  );
  return close;
}

/** Keep prior studies pinned. A new Smart study can roll the recent six weeks forward. */
export function comparisonPanels(
  includeGuardedClose: boolean | 'smart' | 'smart-next' | (typeof hourlyPins)[number]['study'] = false
) {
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
  const rolling = typeof includeGuardedClose === 'string';
  if (rolling) {
    const { inspectedHour } = load<{
      inspectedHour: {
        timestamp: number;
        denominator: string;
        blockHash: string;
        blockHeight: number;
        pools: Record<string, string[]>;
      };
    }>('docs/reports/bots-xor-dai-super-smart-orbit-forward.json');
    const next = load<Hour>('tests/fixtures/bot-trading/xorDaiSmart20261215.json');
    assert.equal(inspectedHour.timestamp, endAt + HOUR);
    assert.equal(inspectedHour.denominator, denominator);
    assert.equal(next.previousBlock, inspectedHour.blockHash);
    assert.equal(next.timestamp, endAt + 2 * HOUR);
    assert(next.blockHeight > inspectedHour.blockHeight);
    pairs.push(inspectedHour.pools[asset.address], next.pair);
    endAt = next.timestamp;
    if (includeGuardedClose !== 'smart') {
      const hours = smartNextCloses(readFileSync('docs/reports/bots-smart-2026-12-16-hourly.json'), next);
      for (const hour of hours) pairs.push(hour.pair);
      let last: Omit<Hour, 'previousBlock'> = hours.at(-1)!;
      if (includeGuardedClose !== 'smart-next') {
        for (const pin of hourlyPins) {
          const source = 'source' in pin ? pin.source : pin.study;
          last = smartDepthClose(readFileSync(`docs/reports/bots-${source}-hour.json`), last, pin.hour);
          pairs.push(last.pair);
          if (pin.study === includeGuardedClose) break;
        }
      }
      endAt = last.timestamp;
    }
  }
  const latest = parse(rows(capture.startAt, pairs).slice(-6 * WEEK), endAt, 6 * WEEK);
  return { older, recent: rolling ? latest : recent, latest };
}

/** Same-state maximum order and its pre-slippage reverse. Impact is rounded up to basis points. */
export function reviewLimit(
  market: QuantMarket,
  at: number,
  priorImpact: string,
  maximum: bigint,
  maximumQuote: 5n | 20n = 20n
) {
  const swap = createPracticeSwap(
    { inputPool: null, outputPool: market },
    { ...ordinary, slippagePercent: '0' },
    false
  );
  const buy = swap(at, 'buy', maximum);
  if (!buy.output) return null;
  const sell = swap(at, 'sell', buy.output);
  if (!sell.output || units(buy.impactPercent) > maximumQuote * UNIT || units(sell.impactPercent) > maximumQuote * UNIT)
    return null;
  return BigInt(quantImpactCeilingFrom([priorImpact, buy.impactPercent, sell.impactPercent]));
}

/** A sale of only part of the position pays fees but leaves the original purchase open. */
function settledTrips(r: QuantReplay): number {
  return r.fills.reduce((count, fill) => count + Number(fill.side === 'sell' && !fill.partial), 0);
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
  private paired = { higherCash: 0, lowerCash: 0, moreTrips: 0, fewerTrips: 0, higherDD: 0, lowerDD: 0 };

  /** A loss belongs to the entry fill hour, even if other overlapping windows sold it later. */
  add(r: QuantReplay, control?: QuantReplay) {
    assert.equal(r.fills.length, r.trades);
    const last = r.fills.at(-1);
    const held = last?.side === 'buy' || last?.partial === true;
    assert.equal(held, r.xorBalance !== undefined);
    const cash = units(r.xorBalance ?? r.equity.at(-1)!.value) - 10n * UNIT;
    const dd = units(r.drawdownPercent);
    if (control) {
      const net = units(control.xorBalance ?? control.equity.at(-1)!.value) - 10n * UNIT;
      const risk = units(control.drawdownPercent);
      this.paired.higherCash += Number(cash > net);
      this.paired.lowerCash += Number(cash < net);
      const extra = settledTrips(r) - settledTrips(control);
      this.paired.moreTrips += Number(extra > 0);
      this.paired.fewerTrips += Number(extra < 0);
      this.paired.higherDD += Number(dd > risk);
      this.paired.lowerDD += Number(dd < risk);
    }
    this.sessions++;
    this.net += cash;
    this.cashLosses += Number(cash < 0n);
    this.drawdown += dd;
    if (dd > this.worst) this.worst = dd;
    this.idle += Number(!r.trades);
    this.held += Number(held);
    for (const [i, fill] of r.fills.entries()) {
      this.fees += units(fill.fee);
      assert(fill.swapFeeXor !== undefined);
      this.poolFees += units(fill.swapFeeXor);
      if (fill.side === 'sell') {
        const previous = r.fills[i - 1];
        const buy = previous?.partial ? r.fills[0] : previous;
        assert.equal(buy?.side, 'buy');
        if (fill.partial || previous.partial) {
          // Only the opening position may be split. It must be the last position in the ledger.
          assert(i <= 3 && (i === 1 || previous.partial));
          assert(r.fills.slice(1).every((part) => part.side === 'sell'));
          const sales = r.fills.slice(1, i + 1);
          assert(sales.every((part) => units(part.input) > 0n));
          const sold = sales.reduce((v, f) => v + units(f.input), 0n);
          if (fill.partial) {
            assert(i <= 2 && sold < units(buy.output));
            assert.equal(fill.roundTripNetXor, undefined);
            continue;
          }
          assert.equal(i + 1, r.trades);
          assert.equal(sold, units(buy.output));
          const net = sales.reduce((v, f) => v + units(f.output) - units(f.fee), 0n);
          assert.equal(fill.roundTripNetXor, decimal(net - units(buy.input) - units(buy.fee)));
        } else assert.equal(buy.output, fill.input);
        assert(fill.roundTripNetXor !== undefined);
        this.trips++;
        if (fill.roundTripNetXor.startsWith('-')) {
          this.losses++;
          this.lostHours.add(buy.timestamp);
        }
      }
    }
  }
  /** Means are truncated towards zero at 18 decimal places. */
  totals(includePaired = false) {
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
      ...(includePaired ? this.paired : {}),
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
  policies:
    | typeof original
    | typeof curve
    | typeof orbit
    | typeof smart
    | typeof smartNext
    | typeof smartDepth
    | typeof smartDelay
    | typeof smartSix
    | typeof smartSeven
    | typeof smartEight
    | typeof smartNine
    | typeof smartTen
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
  // Retain just the current start's control. Aggregated cash can mask regressions in individual starts.
  const screened =
    policies === smartDepth ||
    policies === smartDelay ||
    policies === smartSix ||
    policies === smartSeven ||
    policies === smartEight ||
    policies === smartNine ||
    policies === smartTen;
  const paired = policies === smart || policies === smartNext || screened;
  const controls = new Map<string, QuantReplay>();
  const add = (group: string, index: number, r: QuantReplay) => {
    if (!groups.has(group))
      groups.set(
        group,
        candidates.map(() => new Comparison())
      );
    if (paired && index === 0) controls.set(group, r);
    const control = controls.get(group);
    if (paired) assert(control, 'Missing matched Smart control');
    groups.get(group)![index].add(r, control);
  };
  for (let from = latest ? length - width : 0; from + width <= length; from += step) {
    controls.clear();
    let common: bigint | null = null;
    for (const [k, candidate] of candidates.entries()) {
      const run = (
        impactLimit: bigint,
        lagHours: 1 | 2 = 1,
        pool = market,
        exitDepthPercent = 100n,
        fillSlippageBps?: bigint
      ) =>
        replayQuantCandidate(pool, candidate, from, from + width, costs, prefix, {
          impactLimit,
          conservativeMarks: true,
          lagHours,
          exitDepthPercent,
          fillSlippageBps,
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
      if (policies === smartNext) add('matched5', k, common <= 5n ? reviewed : run(5n));
      const ownReview = own === common ? reviewed : run(own);
      add('own', k, ownReview);
      const admissible = screened && reviewLimit(market, from, past, max, 5n) !== null;
      if (admissible) {
        add('quote5', k, reviewed);
        add('quote5Own', k, ownReview);
        if (policies === smartTen) add('quote5Exit14', k, run(common, 1, market, 14n));
      }
      const stress = (name: string, result: QuantReplay) => {
        add(name, k, result);
        if (admissible) add('quote5' + name[0].toUpperCase() + name.slice(1), k, result);
      };
      stress('lag2', run(common, 2));
      add('half', k, run(common, 1, half));
      stress('exit25', run(common, 1, market, 25n));
      if (screened) {
        stress('exit20', run(common, 1, market, 20n));
        stress('exit20lag2', run(common, 2, market, 20n));
        stress('exit15', run(common, 1, market, 15n));
        stress('betterFill', run(common, 1, market, 100n, 0n));
      }
    }
  }
}

interface Selection {
  curve?: boolean;
  orbit?: boolean;
  smart?: boolean;
  smartNext?: boolean;
  smartDepth?: boolean;
  smartDelay?: boolean;
  smartSix?: boolean;
  smartSeven?: boolean;
  smartEight?: boolean;
  smartNine?: boolean;
  smartTen?: boolean;
  cost?: 'ordinary' | 'higher';
  days?: 7 | 14;
}

/** Refuse ambiguous partitions instead of silently producing a differently sampled report. */
export function comparisonOptions(args: string[]) {
  const options: Selection & { quick?: boolean } = {};
  for (const arg of args) {
    const available =
      !options.smartTen &&
      !options.smartNine &&
      !options.smartEight &&
      !options.smartSeven &&
      !options.smartSix &&
      !options.smartDelay &&
      !options.smartDepth &&
      !options.smartNext &&
      !options.smart &&
      !options.curve &&
      !options.orbit;
    if (arg === '--curve' && available) options.curve = true;
    else if (arg === '--orbit' && available) options.orbit = true;
    else if (arg === '--smart' && available) options.smart = true;
    else if (arg === '--smart-next' && available) options.smartNext = true;
    else if (arg === '--smart-depth' && available) options.smartDepth = true;
    else if (arg === '--smart-delay' && available) options.smartDelay = true;
    else if (arg === '--smart-six' && available) options.smartSix = true;
    else if (arg === '--smart-seven' && available) options.smartSeven = true;
    else if (arg === '--smart-eight' && available) options.smartEight = true;
    else if (arg === '--smart-nine' && available) options.smartNine = true;
    else if (arg === '--smart-ten' && available) options.smartTen = true;
    else if (arg === '--quick' && !options.quick) options.quick = true;
    else if (!options.cost && (arg === '--cost=ordinary' || arg === '--cost=higher'))
      options.cost = arg === '--cost=ordinary' ? 'ordinary' : 'higher';
    else if (!options.days && (arg === '--days=7' || arg === '--days=14')) options.days = arg === '--days=7' ? 7 : 14;
    else
      throw new Error(
        'Expected at most one each of --curve|--orbit|--smart|--smart-next|--smart-depth|--smart-delay|--smart-six|--smart-seven|--smart-eight|--smart-nine|--smart-ten, --quick, --cost=ordinary|higher and --days=7|14'
      );
  }
  return options;
}

/** Each CSV row is one matched cohort. Latest is separate and never extends either rolling sample. */
export function* compareHistory(
  quick = false,
  panels?: ReturnType<typeof comparisonPanels>,
  selection: Selection = {}
) {
  const {
    smartTen: ten,
    smartNine: nine,
    smartEight: eight,
    smartSeven: seven,
    smartSix: six,
    smartDelay: delay,
    smartDepth: depth,
    smartNext: next,
    smart: current,
    orbit: orbital,
    curve: curved,
  } = selection;
  assert(
    [curved, orbital, current, next, depth, delay, six, seven, eight, nine, ten].filter(Boolean).length <= 1,
    'Choose a single comparison'
  );
  const throughFour = eight || nine;
  const latestPair = ten
    ? smartTen
    : nine
      ? smartNine
      : eight
        ? smartEight
        : seven
          ? smartSeven
          : six
            ? smartSix
            : undefined;
  const { older, recent, latest } =
    panels ??
    comparisonPanels(
      ten
        ? 'smart-nine-forward'
        : throughFour
          ? 'smart-eight'
          : latestPair
            ? 'smart-six'
            : delay || depth
              ? 'smart-depth'
              : next
                ? 'smart-next'
                : current
                  ? 'smart'
                  : curved || orbital
    );
  const policies =
    latestPair ??
    (delay
      ? smartDelay
      : depth
        ? smartDepth
        : next
          ? smartNext
          : current
            ? smart
            : orbital
              ? orbit
              : curved
                ? curve
                : original);
  // Keep the higher-cost stress on the same observed pool, with its own network fees and slippage.
  const observed = ten ? smartNineForwardObservation().fees : throughFour ? fourth.fees : advance.fees;
  const schedules = latestPair
    ? {
        ordinary: { ...observed, slippagePercent: ordinary.slippagePercent },
        higher: {
          ...higher,
          swapFeePercent: observed.swapFeePercent,
          sellSwapFeePercent: observed.sellSwapFeePercent,
        },
      }
    : { ordinary, higher };
  const sellSwapFeePercent =
    delay || depth
      ? '0.600000000000000019'
      : next
        ? '0.600000000000000026'
        : current
          ? '0.600000000000000009'
          : undefined;
  for (const [cost, defaults] of Object.entries(schedules)) {
    const rates = sellSwapFeePercent ? { ...defaults, sellSwapFeePercent } : defaults;
    if (selection.cost && cost !== selection.cost) continue;
    for (const days of [7, 14]) {
      if (selection.days && days !== selection.days) continue;
      const groups = new Map<string, Comparison[]>();
      for (const market of [older, recent]) evaluate(market, days * 24, quick ? 24 : 1, rates, groups, false, policies);
      evaluate(latest, days * 24, quick ? 24 : 1, rates, groups, true, policies);
      for (const [scenario, stats] of groups)
        for (const [i, summary] of stats.entries()) {
          const schedule = scenario === 'fixed' || scenario === 'latest' ? scenario : quick ? 'daily' : 'hourly';
          yield {
            cost,
            days,
            schedule,
            scenario,
            policy: policies[i],
            ...summary.totals(current || next || depth || delay || six || seven || throughFour || ten),
          };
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
