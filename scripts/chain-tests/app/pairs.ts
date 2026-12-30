/**
 * Smart's pair rule against a private chain: the app's own review, start, decisions, orders and books, with test money.
 *
 * Usage: `node --import <guard> --import tsx scripts/chain-tests/app/pairs.ts <run> <instance> <pass> <bundle folder>`
 *
 * The bundle must come from `build.ts <folder> pairs`. A bot decides once per completed hour, so a run crosses one or
 * two real hour boundaries and has to start at least ten minutes before the first one.
 *
 * | Run           | What happens                                                                            |
 * | ------------- | --------------------------------------------------------------------------------------- |
 * | `pairs`       | Four bots on one account buy DAI, KUSD, VAL and ETH. The tab is closed and reopened. All |
 * |               | prices recover and every bot sells at the next hour.                                    |
 * | `failed-buy`  | The price moves before the purchase enters a block, so it fails. The bot buys an hour    |
 * |               | later and sells after that.                                                             |
 * | `failed-sale` | The same for the sale.                                                                  |
 * | `waits`       | The price has not recovered after an hour: no order. It recovers later and the bot sells.|
 *
 * As in the other tests, a check that does not hold is a finding: the exit code is 0 when the run was completed and 1
 * when it was aborted. Evidence is never overwritten.
 */
import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

import {
  decidePair,
  pairAverage,
  pairBuy,
  pairPoolAt,
  pairPrice,
  pairSell,
  type PairPool,
} from '../../../src/features/bot-trading/pair-rule';
import { DAI, DEX_ID, ETH, UNIT, XOR } from '../lib/amounts';
import { accountAt, finalized, poolReserves, tokenBalance } from '../lib/blocks';
import { connectLocalChain } from '../lib/connect';
import { Evidence } from '../lib/evidence';
import { buildSwap, include, signOrder, submit } from '../lib/orders';
import { rpcOf } from '../lib/rpc';
import { runFacts } from '../lib/script';
import { asRoot, ensurePool, prepareChain, setBalances, type ChainFixture } from '../lib/setup';
import { holds, type Check } from '../lib/verdict';
import type { BundleManifest } from './build';
import { latestEvent, parseJournal } from './checks';
import { AppClient, servePage } from './client';
import { chainHour, HOUR_S, madeUpHour, PriceHistory, servePrices, type HourClose, type PricedAsset } from './indexer';
import {
  checkAccount,
  checkCalls,
  checkFormula,
  checkHourly,
  checkLedger,
  checkOutcomes,
  checkPrices,
  checkRoundTrip,
  checkSize,
  checkStatuses,
  type ChainOrder,
  type PairBot,
  type PairFill,
  type PairOrder,
} from './pair-checks';
import { startProxy } from './proxy';
import { errorText, type PairLaunch } from './protocol';
import { parseEndpoints } from './runs';
import { ChainTrace } from './trace';

import type { ApiPromise } from '@polkadot/api';

export const PAIR_RUNS = ['pairs', 'failed-buy', 'failed-sale', 'waits'] as const;
export type PairRun = (typeof PAIR_RUNS)[number];

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const VAL = '0x0200040000000000000000000000000000000000000000000000000000000000';
const KUSD = '0x02000c0000000000000000000000000000000000000000000000000000000000';
/** Made-up pools: no price here comes from a market. Each token is 20% below its average when the bots start. */
export const POOLS: Record<string, { address: string; pool: PairPool }> = {
  DAI: { address: DAI, pool: { xor: 120n * UNIT, token: 480n * UNIT } },
  KUSD: { address: KUSD, pool: { xor: 90n * UNIT, token: 360n * UNIT } },
  VAL: { address: VAL, pool: { xor: 150n * UNIT, token: 60_000n * UNIT } },
  ETH: { address: ETH, pool: { xor: 200n * UNIT, token: UNIT / 4n } },
};
/** Hours of history behind the review: 14 days, and the 47 before them that the first average needs. */
const HISTORY_HOURS = 14 * 24 + 47;
/** Least time before the first full hour. Setup and the first orders take three to five minutes. */
const LEAD_MS = 10 * 60_000;
/** How long after a full hour the bots may take. They look again once a minute. */
const PATIENCE_MS = 6 * 60_000;
const HOUR_MS = HOUR_S * 1000;

/** A copy for the evidence, with token amounts written as digits. */
export const plain = (details: Record<string, unknown>): Record<string, unknown> =>
  JSON.parse(
    JSON.stringify(details, (_, value: unknown) => (typeof value === 'bigint' ? value.toString() : value))
  ) as Record<string, unknown>;
/** The text of an error for the evidence, without the folder in which this repository lies. */
export const failureText = (error: unknown, folder = process.cwd()): string =>
  (error instanceof Error ? (error.stack ?? error.message) : String(error)).replaceAll(`${folder}/`, '');
const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
const priced = (symbol: string, address: string): PricedAsset => ({ symbol, address, decimals: 18 });

/** Price of a made-up hour in percent of the start price: about a quarter higher, and the start price in the last one. */
export function madeUpPercent(hoursBefore: number): bigint {
  return hoursBefore === 0 ? 100n : 124n + BigInt(hoursBefore % 3);
}

/** The same pool at `percent` of its price, with unchanged liquidity. */
export const poolAtPercent = (pool: PairPool, percent: bigint): PairPool =>
  percent === 100n ? pool : pairPoolAt(pool, (pairPrice(pool) * percent) / 100n);

/** Input of a pool swap that moves the pool to `price`, and its side. XOR input pays the pool fee first. */
export function moveTo(pool: PairPool, price: bigint): { side: 'buy' | 'sell'; amount: bigint } | null {
  const target = pairPoolAt(pool, price);
  if (target.xor > pool.xor) return { side: 'buy', amount: ((target.xor - pool.xor) * 1000n) / 994n };
  if (target.token > pool.token) return { side: 'sell', amount: target.token - pool.token };
  return null;
}

interface Decoded {
  hash: string;
  call: Omit<ChainOrder, 'hash' | 'height' | 'success' | 'error' | 'fee' | 'filled'>;
}

/** The arguments of a signed swap, read from its bytes and not from the app. */
function decode(api: ApiPromise, hex: string): Decoded {
  const tx = api.registry.createType('Extrinsic', hex);
  const [dexId, input, output, amount, sources, filter] = tx.method.args as unknown as [
    { toNumber(): number },
    { code: { toHex(): string } },
    { code: { toHex(): string } },
    { asWithDesiredInput: { desiredAmountIn: { toBigInt(): bigint }; minAmountOut: { toBigInt(): bigint } } },
    { toString(): string }[],
    { toString(): string },
  ];
  const bounds = amount.asWithDesiredInput;
  return {
    hash: tx.hash.toHex(),
    call: {
      dexId: dexId.toNumber(),
      input: input.code.toHex(),
      output: output.code.toHex(),
      amountIn: bounds.desiredAmountIn.toBigInt(),
      minimumOut: bounds.minAmountOut.toBigInt(),
      sources: [...sources].map(String),
      filter: filter.toString(),
    },
  };
}

/** One run in progress. */
class PairSession {
  readonly started = Date.now();
  readonly checks: Check[] = [];
  readonly steps: Record<string, unknown>[] = [];
  readonly folder: string;
  readonly launches: Record<string, PairLaunch> = {};
  private journal: { size: number; commits: { at: number; bots: PairBot[]; orders: PairOrder[] }[] } = {
    size: -1,
    commits: [],
  };
  app!: AppClient;

  constructor(
    readonly name: PairRun,
    readonly symbols: readonly string[],
    readonly api: ApiPromise,
    readonly fixture: ChainFixture,
    readonly trace: ChainTrace,
    readonly proxy: Awaited<ReturnType<typeof startProxy>>,
    readonly prices: PriceHistory,
    private readonly urls: { page: string; indexer: string },
    private readonly bundle: string,
    scratch: string
  ) {
    this.folder = join(scratch, `${name}-${this.started}`);
    mkdirSync(this.folder, { recursive: true });
  }

  get commits() {
    const file = join(this.folder, 'journal.jsonl');
    const size = statSync(file, { throwIfNoEntry: false })?.size ?? 0;
    if (size !== this.journal.size)
      this.journal = {
        size,
        commits: size ? (parseJournal(readFileSync(file, 'utf8')) as unknown as PairSession['journal']['commits']) : [],
      };
    return this.journal.commits;
  }

  get bots(): PairBot[] {
    return this.commits.at(-1)?.bots ?? [];
  }

  get orders(): PairOrder[] {
    return this.commits.at(-1)?.orders ?? [];
  }

  step(name: string, details: Record<string, unknown> = {}): void {
    const row = {
      step: name,
      at: new Date().toISOString(),
      block: this.trace.height,
      bots: this.bots.map((bot) => ({
        name: bot.name,
        status: bot.status,
        trades: bot.portfolio.trades,
        xor: bot.portfolio.holdings[XOR],
        token: bot.portfolio.holdings[bot.assetOut.address],
        fees: bot.portfolio.feesPaidCodec,
        lastEvent: latestEvent(bot as never)?.message,
      })),
      ...plain(details),
    };
    this.steps.push(row);
    console.log(`${row.at} #${row.block} ${name} ${JSON.stringify(plain(details))}`);
  }

  /** Poll until `probe` answers. A passed deadline is an observation, recorded as a step. */
  async within<T>(label: string, probe: () => T | undefined | false, ms: number): Promise<T | undefined> {
    const end = Date.now() + ms;
    for (;;) {
      if (this.trace.failure) throw new Error(`Chain read failed: ${errorText(this.trace.failure)}`);
      const found = probe();
      if (found) return found;
      if (Date.now() > end) {
        const page = await this.app?.call('snapshot').catch(errorText);
        this.step(`not reached in ${ms / 1000} s: ${label}`, { page });
        return undefined;
      }
      await sleep(250);
    }
  }

  async open(): Promise<void> {
    this.app = new AppClient({
      bundle: join(this.bundle, 'session.mjs'),
      endpoint: this.proxy.url,
      page: this.urls.page,
      indexer: this.urls.indexer,
      ledger: join(this.folder, 'ledger.json'),
      journal: join(this.folder, 'journal.jsonl'),
      log: join(this.folder, 'app.log'),
      pair: this.fixture.trader,
      genesis: this.api.genesisHash.toHex(),
    });
    this.step('app open', { snapshot: await this.app.call('open') });
  }

  async launch(symbol: string): Promise<void> {
    this.launches[symbol] = await this.app.call('launchPair', symbol);
    this.step(`Smart started on XOR/${symbol}`, { review: this.launches[symbol] });
  }

  /** Close the tab without a warning and open the site again. */
  async reload(): Promise<void> {
    await this.app.kill();
    this.step('app process killed');
    await sleep(5_000);
    await this.open();
    const active = async () => (await this.app.call('snapshot')).activeIds.length;
    for (let i = 0; i < 120 && (await active()) < this.symbols.length; i++) await sleep(500);
    this.step('bots after the reload', { active: await active() });
  }

  /** Orders with a final outcome in the ledger, for one token. */
  settled(symbol: string): PairOrder[] {
    const id = this.launches[symbol]?.id;
    return this.orders.filter(({ botId, status }) => botId === id && ['confirmed', 'failed'].includes(status));
  }

  /** Wait until every token has this many finished orders. */
  finished(count: number, label: string, ms = PATIENCE_MS): Promise<true | undefined> {
    return this.within(label, () => this.symbols.every((symbol) => this.settled(symbol).length >= count), ms);
  }

  async pool(symbol: string): Promise<PairPool> {
    const [xor, token] = await poolReserves(this.api, POOLS[symbol].address, (await finalized(rpcOf(this.api))).hash);
    return { xor, token };
  }

  /**
   * Another trader moves a pool to `percent` of its start price. With `quick` the swap only has to be in a block,
   * because an order of the bot is waiting behind it.
   */
  async move(symbol: string, percent: bigint, quick = false): Promise<void> {
    const { address, pool: first } = POOLS[symbol];
    const swap = moveTo(await this.pool(symbol), (pairPrice(first) * percent) / 100n);
    if (!swap) return;
    const [assetIn, assetOut] = swap.side === 'buy' ? [XOR, address] : [address, XOR];
    const { peer } = this.fixture;
    const tx = buildSwap(this.api, {
      assetIn,
      assetOut,
      amount: { exactIn: swap.amount, minOut: 1n },
      sources: ['XYKPool'],
      filter: 'AllowSelected',
    });
    const signed = await signOrder(this.api, tx, peer, { period: 64 });
    if (quick) {
      const sent = await submit(rpcOf(this.api), signed);
      if (sent.refusal || !(await sent.until(['inBlock', 'finalized'], 60_000)))
        throw new Error(`Price move refused: ${sent.refusal?.message ?? 'not in a block'}`);
    } else {
      const { inclusion } = await include(this.api, peer.address, signed);
      if (!inclusion.success) throw new Error(`Price move failed: ${inclusion.error}`);
    }
    this.step(`price of ${symbol} moved to ${percent}% of the start`, { swap: { ...swap, amount: `${swap.amount}` } });
  }

  /** Let the next order fail: the price moves against it after it was signed and before it enters a block. */
  failNext(symbol: string, percent: bigint): void {
    this.proxy.rules.beforeSubmit = async () => {
      this.step('order held back');
      await this.move(symbol, percent, true).catch((error: unknown) =>
        this.step('price did not move', { error: errorText(error) })
      );
      this.step('order passed on');
    };
  }

  /** Wait for the next full hour, read its close from the chain and publish it. */
  async nextHour(): Promise<HourClose> {
    const completedAt = (Math.max(...this.prices.hours.keys()) + HOUR_S) | 0;
    this.step('waiting for the full hour', { until: new Date(completedAt * 1000).toISOString() });
    await sleep(Math.max(0, completedAt * 1000 - Date.now()));
    const tokens = Object.values(POOLS).map(({ address }) => address);
    for (let attempt = 0; ; attempt++) {
      try {
        const hour = await chainHour(this.api, completedAt, tokens);
        this.prices.add(hour);
        this.step('close of the hour published', { hour });
        return hour;
      } catch (error) {
        if (attempt > 30) throw error;
        await sleep(3_000);
      }
    }
  }

  /** The average of the 48 closes that a bot saw at `time`. */
  average(symbol: string, time = Date.now()): bigint | undefined {
    const { address } = POOLS[symbol];
    return pairAverage(
      [...this.prices.hours.values()]
        .filter(({ completedAt }) => completedAt * 1000 <= time)
        .sort((a, b) => a.completedAt - b.completedAt)
        .map(({ pools }) => pairPrice({ xor: BigInt(pools[address][0]), token: BigInt(pools[address][1]) }))
    );
  }

  /** The purchase that the rule wants for the untouched pool, with the fees of the review. */
  expectedOrder(symbol: string): bigint | undefined {
    const { networkFeeXor, sellNetworkFeeXor } = this.launches[symbol];
    const units = (value: string) => {
      const [whole, part = ''] = value.split('.');
      return BigInt(whole) * UNIT + BigInt(part.padEnd(18, '0'));
    };
    const costs = { buyFee: units(networkFeeXor), sellFee: units(sellNetworkFeeXor), slippageBps: 50n };
    const decision = decidePair(POOLS[symbol].pool, this.average(symbol), null, 8n * UNIT, costs);
    return decision?.side === 'buy' ? decision.entry.order : undefined;
  }

  /** Every finalized order of the account with the call that it carried. */
  chainOrders(): ChainOrder[] {
    const calls = new Map(
      this.proxy.rules.submissions.map(({ hex }) => {
        const { hash, call } = decode(this.api, hex);
        return [hash, call] as const;
      })
    );
    return this.trace.blocks.flatMap(({ height, orders }) =>
      orders.map((order) => {
        const call = calls.get(order.hash);
        if (!call) throw new Error(`The account sent ${order.hash}, but not through the app`);
        const [exchange] = order.exchanges ?? [];
        return {
          ...call,
          hash: order.hash,
          height,
          success: order.success,
          ...(order.error ? { error: order.error } : {}),
          fee: (order.fee ?? []).reduce((sum, fee) => sum + BigInt(fee), 0n),
          ...(order.success && exchange
            ? {
                filled: {
                  amountIn: BigInt(exchange.amountIn),
                  amountOut: BigInt(exchange.amountOut),
                  sources: exchange.sources,
                },
              }
            : {}),
        };
      })
    );
  }

  /** Every filled order beside the pool in the block before it. The other trader never uses the same block. */
  async fills(orders: readonly ChainOrder[]): Promise<PairFill[]> {
    const filled = orders.flatMap((order) => (order.filled ? [{ ...order, filled: order.filled }] : []));
    return Promise.all(
      filled.map(async ({ height, input, output, amountIn, filled: { amountOut } }) => {
        const token = input === XOR ? output : input;
        const symbol = Object.keys(POOLS).find((name) => POOLS[name].address === token);
        const [before, block] = [height - 1, height].map((n) => this.trace.blocks.find((row) => row.height === n));
        const average = symbol && block && this.average(symbol, block.at);
        if (!symbol || !before || !average) throw new Error(`No pool or average for the order in block ${height}`);
        const [xor, reserve] = await poolReserves(this.api, token, before.hash);
        const pool = { xor, token: reserve };
        return {
          symbol,
          side: input === XOR ? ('buy' as const) : ('sell' as const),
          predicted: input === XOR ? pairBuy(pool, amountIn) : pairSell(pool, amountIn),
          actual: amountOut,
          price: pairPrice(pool),
          average,
        };
      })
    );
  }

  /** The checks that every run has to pass, whatever happened in it. */
  async judge(outcomes: readonly string[], xorBefore: bigint): Promise<void> {
    // The ledger settles at finality, and so does the trace. A few more blocks show orders that nobody expected.
    const until = this.trace.height + 5;
    await this.within('five more blocks', () => this.trace.height >= until, 120_000);
    const orders = this.chainOrders();
    const { address } = this.fixture.trader;
    const { hash } = await finalized(rpcOf(this.api));
    const after = await accountAt(this.api, address, hash);
    const tokensAfter = Object.fromEntries(
      await Promise.all(
        this.symbols.map(async (symbol) => {
          const token = POOLS[symbol].address;
          return [token, await tokenBalance(this.api, address, token, hash)] as const;
        })
      )
    ) as Record<string, bigint>;
    const ids = this.symbols.map((symbol) => this.launches[symbol].id);
    const statuses = ids.map((id) => {
      const list = this.commits.flatMap(({ bots }) => bots.filter((bot) => bot.id === id).map(({ status }) => status));
      const live = list.slice(Math.max(0, list.indexOf('running')));
      return live.filter((status, index) => status !== live[index - 1]);
    });
    const sentAt = this.proxy.rules.submissions.map(({ at, hex }) => {
      const { hash: sent } = decode(this.api, hex);
      return { botId: this.orders.find(({ txHash }) => txHash === sent)?.botId ?? sent, sentAt: at };
    });
    const fills = await this.fills(orders);
    this.checks.push(
      checkCalls(
        orders,
        XOR,
        this.symbols.map((symbol) => POOLS[symbol].address)
      ),
      checkLedger(orders, this.orders),
      checkHourly(sentAt),
      checkFormula(fills),
      checkPrices(fills),
      checkStatuses(this.symbols, statuses),
      checkAccount(this.bots, XOR, { xorBefore, xorAfter: after.xor, tokensAfter }),
      ...this.symbols.flatMap((symbol) => {
        const token = POOLS[symbol].address;
        const own = orders.filter(({ input, output }) => [input, output].includes(token));
        return [
          checkOutcomes(own, XOR, outcomes),
          checkSize(symbol, own[0], this.firstSizes[symbol]),
          checkRoundTrip(symbol, own, XOR),
        ];
      })
    );
    this.step('final state', {
      account: { xorBefore: `${xorBefore}`, xorAfter: `${after.xor}`, tokens: tokensAfter },
      chainOrders: orders,
      fills,
    });
  }

  readonly firstSizes: Record<string, bigint | undefined> = {};
}

/** The course of each run. Every run ends with the outcomes that its bots should have had. */
const scenarios: Record<PairRun, (run: PairSession) => Promise<string[]>> = {
  async pairs(run) {
    await run.finished(1, 'four purchases');
    await run.reload();
    for (const symbol of run.symbols) await run.move(symbol, 129n);
    await run.nextHour();
    await run.finished(2, 'four sales');
    return ['buy', 'sell'];
  },

  async 'failed-buy'(run) {
    await run.finished(1, 'failed purchase');
    await run.nextHour();
    await run.finished(2, 'purchase in the next hour');
    await run.move('DAI', 129n);
    await run.nextHour();
    await run.finished(3, 'sale');
    return ['buy failed', 'buy', 'sell'];
  },

  async 'failed-sale'(run) {
    await run.finished(1, 'purchase');
    await run.move('DAI', 129n);
    run.failNext('DAI', 126n);
    await run.nextHour();
    await run.finished(2, 'failed sale');
    await run.move('DAI', 130n);
    await run.nextHour();
    await run.finished(3, 'sale in the next hour');
    return ['buy', 'sell failed', 'sell'];
  },

  async waits(run) {
    await run.finished(1, 'purchase');
    await run.move('DAI', 112n);
    await run.nextHour();
    // The bots look within a minute of the new close. Five minutes are enough to see that nothing is sent.
    await sleep(5 * 60_000);
    const { length } = run.proxy.rules.submissions;
    run.checks.push(holds('no order after a close below the average', '1 order so far', `${length}`, length === 1));
    run.step('five minutes after a close below the average');
    await run.reload();
    await run.move('DAI', 129n);
    await run.nextHour();
    await run.finished(2, 'sale');
    return ['buy', 'sell'];
  },
};

const EXPECTED: Record<PairRun, string> = {
  pairs: 'Four purchases of the size that the rule gives, a reload, and four sales of the whole positions with a gain.',
  'failed-buy': 'The failed purchase costs its fee and nothing else. One hour later the bot buys, then sells.',
  'failed-sale':
    'The failed sale costs its fee and keeps the position. One hour later it is sold and pays that fee too.',
  waits: 'No order while the price is below the average. The position survives a reload and is sold later.',
};

/** Prepare the four pools, the fee multiplier and the balances of the trader and the peer. */
async function prepare(api: ApiPromise, bots: number): Promise<ChainFixture> {
  const { DAI: dai, KUSD: kusd, VAL: val, ETH: eth } = POOLS;
  const fixture = await prepareChain(api, { pool: { xor: dai.pool.xor, dai: dai.pool.token }, keepBalances: true });
  const { sudo, trader, peer } = fixture;
  // KUSD is no trading pair of XOR at genesis. The test pallet registers it and creates the pool.
  await asRoot(api, sudo, [
    api.tx.qaTools.xykInitialize(sudo.address, [
      { dexId: DEX_ID, assetA: XOR, assetB: KUSD, price: `${4n * UNIT}`, maybeAssetAReserves: `${kusd.pool.xor}` },
    ]) as never,
  ]);
  for (const { address, pool } of [val, eth])
    await ensurePool(api, sudo, address, { xor: pool.xor, other: pool.token });
  await setBalances(api, sudo, [
    { address: trader.address, asset: XOR, amount: BigInt(10 * bots + 2) * UNIT },
    { address: peer.address, asset: XOR, amount: 1_000n * UNIT },
    ...Object.values(POOLS).flatMap(({ address, pool }) => [
      { address: trader.address, asset: address, amount: 0n },
      { address: peer.address, asset: address, amount: 2n * pool.token },
    ]),
  ]);
  return fixture;
}

/** Perform one run on its own instance. Returns whether it was completed, not whether every check held. */
export async function perform(name: PairRun, instance: number, pass: number, bundle: string): Promise<boolean> {
  const left = HOUR_MS - (Date.now() % HOUR_MS);
  if (left < LEAD_MS) throw new Error(`Only ${Math.floor(left / 60_000)} min to the full hour. Start after it.`);
  const manifest = JSON.parse(readFileSync(join(bundle, 'manifest.json'), 'utf8')) as BundleManifest;
  if (manifest.source !== 'pairs') throw new Error('Build the bundle with `build.ts <folder> pairs`');
  const symbols = name === 'pairs' ? Object.keys(POOLS) : ['DAI'];
  const scratch = process.env.CHAIN_TESTS_APP_HOME;
  if (!scratch) throw new Error('Set CHAIN_TESTS_APP_HOME to a folder for the ledger and the logs');
  const chain = async (command: string) =>
    (await promisify(execFile)(join(ROOT, 'scripts/chain-tests/chain.sh'), [command, String(instance)])).stdout;
  const cleanup: (() => Promise<unknown>)[] = [];
  // A used chain has other prices and pools. `reset` refuses nothing, so an instance that runs is left alone.
  if (/PID/.test(await chain('status'))) throw new Error(`Instance ${instance} is in use`);
  await chain('reset');
  try {
    cleanup.push(() => chain('stop'));
    const endpoints = parseEndpoints(await chain('start'));
    const api = await connectLocalChain(endpoints.validator_ws);
    cleanup.push(() => api.disconnect());
    const file = join(ROOT, 'docs/reports/smart-pairs/chain', `${name}-${pass}.json`);
    const options = { endpoint: endpoints.validator_ws, run: pass, instance, out: file };
    const evidence = new Evidence(file, { ...(await runFacts(api, `pairs-${name}`, options)), app: manifest });
    let failure: unknown;
    let run: PairSession | undefined;
    try {
      const fixture = await prepare(api, symbols.length);
      const { hash } = await finalized(rpcOf(api));
      for (const symbol of Object.keys(POOLS)) {
        const [xor, token] = await poolReserves(api, POOLS[symbol].address, hash);
        const { pool } = POOLS[symbol];
        // The chain buys VAL with collected fees now and then. During setup that spoils the known start.
        if (xor !== pool.xor || token !== pool.token)
          throw new Error(`Pool of ${symbol} changed during setup to ${xor} and ${token}. Start again.`);
      }
      const denominator = String(await (await api.at(hash)).query.denomination.denominator());
      const xor = priced('XOR', XOR);
      const prices = new PriceHistory(
        [xor, ...Object.entries(POOLS).map(([symbol, { address }]) => priced(symbol, address))],
        { genesisHash: api.genesisHash.toHex(), denominator, xor }
      );
      const last = Math.floor(Date.now() / HOUR_MS) * HOUR_S;
      for (let before = HISTORY_HOURS; before >= 0; before--)
        prices.add(
          madeUpHour(
            last - before * HOUR_S,
            1 + 2 * (HISTORY_HOURS - before),
            Object.fromEntries(
              Object.values(POOLS).map(({ address, pool }) => {
                const past = poolAtPercent(pool, madeUpPercent(before));
                return [address, [`${past.xor}`, `${past.token}`]];
              })
            ) as HourClose['pools']
          )
        );
      const trace = await ChainTrace.follow(api, fixture.trader.address);
      cleanup.push(() => trace.close());
      const page = await servePage();
      cleanup.push(() => page.close());
      const indexer = await servePrices(prices);
      cleanup.push(() => indexer.close());
      const proxy = await startProxy({ node: endpoints.validator_ws, cutoff: endpoints.observer_ws });
      cleanup.push(() => proxy.close());
      const urls = { page: page.url, indexer: indexer.url };
      const session = new PairSession(name, symbols, api, fixture, trace, proxy, prices, urls, bundle, scratch);
      run = session;
      cleanup.push(() => session.app?.kill() ?? Promise.resolve());
      const { xor: xorBefore } = await accountAt(api, fixture.trader.address, hash);
      session.step('chain ready', { denominator, madeUpHours: prices.hours.size });
      await session.open();
      if (name === 'failed-buy') session.failNext('DAI', 103n);
      for (const symbol of symbols) {
        await session.launch(symbol);
        session.firstSizes[symbol] = session.expectedOrder(symbol);
      }
      const outcomes = await scenarios[name](session);
      await session.judge(outcomes, xorBefore);
    } catch (error) {
      failure = error;
      run?.step('run failed', { error: errorText(error) });
    }
    const checks = run?.checks ?? [];
    const broken = checks.filter(({ ok }) => !ok);
    evidence.step(name, {
      title: `Smart pairs: ${name}`,
      expected: EXPECTED[name],
      observed: broken.length ? broken.map(({ what, observed }) => `${what}: ${observed}`).join('. ') : 'as expected',
      checks,
      timeline: run?.steps,
      orders: run?.orders,
      hours: run && [...run.prices.hours.values()].filter(({ source }) => source === 'chain'),
      priceRequests: run?.prices.requests.length,
      signatures: run?.proxy.rules.submissions.length,
    });
    evidence.finish(failure === undefined ? undefined : failureText(failure));
    for (const { ok, what, expected, observed } of checks)
      console.log(`${ok ? 'ok  ' : 'DEVIATES'} ${what}: expected ${expected}; observed ${observed}`);
    console.log(`${name} ${pass}: ${failure ? 'aborted' : 'completed'}, ${broken.length} deviations, ${file}`);
    return failure === undefined;
  } finally {
    for (const close of cleanup.reverse())
      await close().catch((error: unknown) => console.error('cleanup:', errorText(error)));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [name, instance, pass, bundle] = process.argv.slice(2);
  if (
    !PAIR_RUNS.includes(name as PairRun) ||
    !/^\d+$/.test(instance ?? '') ||
    !/^[1-9]\d*$/.test(pass ?? '') ||
    !bundle
  ) {
    console.error(`Usage: pairs.ts <${PAIR_RUNS.join('|')}> <instance> <pass> <bundle folder>`);
    process.exit(2);
  }
  perform(name as PairRun, Number(instance), Number(pass), resolve(bundle)).then(
    (completed) => process.exit(completed ? 0 : 1),
    (error: unknown) => {
      console.error(error);
      process.exit(1);
    }
  );
}
