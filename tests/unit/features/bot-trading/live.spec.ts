import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
vi.mock('@polkadot/util-crypto', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@polkadot/util-crypto')>()),
  cryptoWaitReady: async () => true,
  sha256AsU8a: () => new Uint8Array(32),
  blake2AsHex: () => `0x${'1'.repeat(64)}`,
}));
import { of } from 'rxjs';
import { encodeAddress } from '@polkadot/util-crypto';
import { FPNumber } from '@/lib/substrate/math';
import { createPolkaswapAgentApi, type AgentTradingDependencies } from '@/features/agent-trading/service';
import { createBotTradingController } from '@/features/bot-trading/controller';
import { fetchBotMarketSnapshot } from '@/features/bot-trading/market';
import { assertPrepared } from '@/features/bot-trading/policy';
import { assertTradeFunds, remainingFeeReserveCodec, spendableHoldingCodec } from '@/features/bot-trading/allocation';
import {
  createBotLiveExecutor,
  parseBotReceipt,
  type BotLiveExecutor,
  type BotLiveDependencies,
} from '@/features/bot-trading/live';
import {
  assertSmartAllocation,
  cancelLocallyUnbroadcastSubmittedOrder,
  recordGoalProgress,
  reserveOrder,
  saveBotRecord,
  settleOrder,
  type BotStorage,
} from '@/features/bot-trading/storage';
import { executionBot, executionOrder } from './execution-fixtures';
import { smartBuyReceipt, smartCandles, smartExecutionBot } from './smart-execution-fixtures';
import { KUSD, XOR } from '@/lib/substrate/sdk/assets/consts';
import type { BotDefinition, BotOrder } from '@/features/bot-trading/types';
import { fromCodec, toCodec } from '@/features/bot-trading/amounts';
import {
  advanceDiscoveryCampaign,
  assertDiscoveryMarkLedger,
  createDiscoveryCampaign,
  grantDiscoveryCampaign,
  type DiscoveryCampaignMark,
} from '@/features/bot-trading/campaign';

const clone = <T>(item: T): T => JSON.parse(JSON.stringify(item));
const bots: BotLiveExecutor[] = [];
const event = (section: string, method: string, data: unknown[], index = 0) => ({
  phase: { isApplyExtrinsic: true, asApplyExtrinsic: { toNumber: () => index } },
  event: { section, method, data },
});
const receipts = () => [
  event('xorFee', 'FeeWithdrawn', ['cn-account', XOR.address, '100000000000000000']),
  event('liquidityProxy', 'Exchange', [
    'cn-account',
    '0',
    '0xin',
    '0xout',
    '1000000000000000000',
    '2000000000000000000',
  ]),
  event('system', 'ExtrinsicSuccess', []),
];

/** Exercise the actual prepare service against a mocked SDK; envelopes are never hand-built here. */
function agentHarness(network = '0xgenesis', smart?: BotDefinition) {
  const bot = smart ?? executionBot();
  bot.network = network;
  const assets = [bot.assetIn, bot.assetOut, XOR].map((a) => ({
    ...a,
    name: a.symbol,
    type: 'Regular',
    isMintable: true,
    balance: { transferable: '1000000000000000000000' },
  }));
  const settings = {
    nodeIsConnected: true,
    blockNumber: 42,
    isWalletLoaded: true,
    slippageTolerance: '5',
    appConnection: { node: { address: 'wss://example.test' } },
  };
  const wallet = {
    address: bot.account,
    source: 'polkadot-js',
    isLoggedIn: true,
    availableWallets: [],
    assets,
    accountAssetsAddressTable: Object.fromEntries(assets.map((a) => [a.address, a])),
    networkFees: { Swap: '100000000000000000' },
  };
  const smartQuote = {
    buyOutput: '1.6',
    sellOutput: '3.976',
    impact: '-1.00',
    thin: false,
    staged: false,
    saleScale: '1',
  };
  /** Scale both actual and frictionless sale quotes, keeping each observed impact constant. */
  const saleValue = (value: string) => new FPNumber(value).mul(new FPNumber(smartQuote.saleScale)).toString();
  /** Simulate lower impact on small orders and two independent full-size refusals. */
  const saleEvidence = (amount: string) => {
    if (smartQuote.staged && amount === '1.6') return { ideal: '4.544', impact: '-12.50' };
    if (new FPNumber(amount).lt(FPNumber.ONE)) return { ideal: '2.08', impact: '-4.43' };
    return { ideal: '4.32', impact: '-7.97' };
  };
  const quote = {
    isAvailable: true,
    liquiditySources: ['XYKPool'],
    quote: (input: string, output: string, amount: string) => {
      if (smart) {
        const buy = input === XOR.address;
        const ceiling = buy && amount === '3';
        const small = !buy && new FPNumber(amount).lt(FPNumber.ONE);
        const outcome = ceiling
          ? '1.98'
          : buy
            ? smartQuote.buyOutput
            : saleValue(small ? '1.988' : smartQuote.sellOutput);
        const fee = buy
          ? new FPNumber(amount).sub(new FPNumber(amount).mul(new FPNumber('0.994'))).toString()
          : saleValue(small ? '0.012' : '0.024');
        const ideal = smartQuote.thin && !buy ? saleValue(saleEvidence(amount).ideal) : outcome;
        return {
          dexId: 0,
          result: {
            amount: toCodec(outcome, 18),
            amountWithoutImpact: toCodec(ceiling ? '2' : ideal, 18),
            fee: toCodec(fee, 18),
            rewards: [],
            route: [input, output],
            distribution: [[{ market: 'XYKPool', income: amount, outcome, fee, input, output }]],
          },
        };
      }
      return {
        dexId: 0,
        result: {
          amount: '2000000000000000000',
          amountWithoutImpact: '2000000000000000000',
          fee: '0',
          rewards: [],
          route: ['0xin', '0xout'],
          distribution: [],
        },
      };
    },
  };
  const preparePaymentInfo = vi.fn(async (_address: string) => ({
    partialFee: { toString: () => '100000000000000000' },
  }));
  const api = {
    accountPair: { address: bot.account },
    api: {
      genesisHash: bot.network,
      runtimeVersion: { specVersion: 123 },
      tx: { liquidityProxy: { swap: vi.fn(() => ({ paymentInfo: preparePaymentInfo })) } },
    },
    system: { specVersion: 123 },
    formatAddress: (a: string) => a,
    dex: { publicDexes: [{ dexId: 0 }], poolBaseAssetsIds: ['0xin'], baseAssetsIds: ['0xin'] },
    assets: { getAccountAsset: async (a: string) => assets.find((asset) => asset.address === a) },
    swap: {
      update: async () => undefined,
      checkSwap: async () => true,
      getDexesSwapQuoteObservable: () => of(quote),
      getSwapQuoteObservable: () => of(quote),
      getMinMaxValue: (_a: unknown, _b: unknown, _in: string, out: string, _side: boolean, slip: string) =>
        new FPNumber(out).mul(new FPNumber('1').sub(new FPNumber(slip).div(new FPNumber('100')))).toCodecString(),
      getPriceImpact: (input: { address: string }, _output: unknown, amount: string) =>
        smartQuote.thin && input.address !== XOR.address ? saleEvidence(amount).impact : smartQuote.impact,
    },
  };
  const deps = {
    api,
    getSettingsStore: () => settings,
    getWalletStore: () => wallet,
    getAssetsStore: () => ({ assetDataByAddress: (a: string) => assets.find((asset) => asset.address === a) }),
    getWalletProvider: async () => ({}),
    now: () => Date.now(),
    delay: async () => undefined,
  } as unknown as AgentTradingDependencies;
  return { agent: createPolkaswapAgentApi(deps), bot, wallet, settings, preparePaymentInfo, smartQuote, saleValue };
}
function liveHarness(network?: string, smart?: BotDefinition) {
  const { agent, bot, wallet, settings, preparePaymentInfo, smartQuote, saleValue } = agentHarness(network, smart);
  const ledger = { bots: [clone(bot)], orders: [] as BotOrder[] };
  const operations: string[] = [];
  const storage: BotStorage = {
    listBots: vi.fn(async () => clone(ledger.bots)),
    saveGoalProgress: vi.fn(async (id, goal, state) => recordGoalProgress(ledger, id, goal, state)),
    saveBot: vi.fn(async (bot, options) => {
      if (smart) saveBotRecord(ledger, bot, options);
      else ledger.bots = [clone(bot)];
    }),
    deleteBot: vi.fn(),
    listOrders: vi.fn(async () => clone(ledger.orders)),
    allocate: vi.fn(async (b, _balances, reviewed) => {
      if (smart)
        assertSmartAllocation(
          ledger.bots.find((item) => item.id === b.id),
          b,
          reviewed,
          ledger.orders
        );
      ledger.bots = [clone(b)];
    }),
    reserve: vi.fn(async (o, balances) => {
      reserveOrder(ledger, o, balances);
      operations.push('reserve');
    }),
    markSigned: vi.fn(async (id, txHash, signedAtBlock, signedEnvelopeDigest, signedCallHex) => {
      Object.assign(
        ledger.orders.find((o) => o.id === id)!,
        {
          status: 'signed',
          txHash,
          signedAtBlock,
          signedEnvelopeDigest,
          signedCallHex,
        }
      );
      operations.push('persist-hash');
    }),
    markSubmitted: vi.fn(async (id) => {
      ledger.orders.find((o) => o.id === id)!.status = 'submitted';
      operations.push('submitted');
    }),
    settle: vi.fn(async (id, receipt) => {
      settleOrder(ledger, id, receipt);
      operations.push('settle');
    }),
    stopBot: vi.fn(),
  };
  const lock = vi.fn();
  const tx = {
    toHex: () => '0x1234',
    method: { section: 'liquidityProxy', method: 'swap', toHex: () => '0x1234' },
    paymentInfo: vi.fn(async (): Promise<{ partialFee: { toString: () => string } }> => ({
      partialFee: { toString: () => '100000000000000000' },
    })),
    isSigned: true,
    era: { isMortalEra: true, asMortalEra: { period: { toNumber: () => 64 } } },
    signer: { toString: () => bot.account },
    hash: { toHex: () => `0x${'1'.repeat(64)}` },
    send: vi.fn(async (callback) => {
      operations.push('broadcast');
      callback({
        status: { isFinalized: true, asFinalized: { toHex: () => `0x${'2'.repeat(64)}` } },
        txIndex: 0,
        events: receipts(),
      });
      return vi.fn();
    }),
  };
  const sign = vi.fn(async () => {
    operations.push('sign');
    return tx;
  });
  const release = vi.fn();
  const overrides = {
    agent,
    market: smart
      ? vi.fn(fetchBotMarketSnapshot)
      : vi.fn(async () => ({ timestamp: Date.now(), close: '0.5', feeClose: '1', guardedImpactPercent: '1' })),
    history: vi.fn(async () => ({
      candles: smartCandles(Date.now()),
      missing: 0,
      denominationVerified: true,
      identity: { genesisHash: bot.network, denominator: bot.smartDenominator },
    })),
    identity: vi.fn(async () => ({
      key: 'test',
      genesisHash: bot.network,
      currentDenominator: bot.smartDenominator,
      finalizedAt: Date.now(),
      assertCurrent: () => undefined,
    })),
    signer: vi.fn(async () => ({ sign, lock })),
    build: () => tx,
    balances: async () => clone(ledger.bots[0].portfolio.holdings),
    block: vi.fn(async () => 42),
    receipt: vi.fn(async (order, candidate, policy) =>
      candidate
        ? {
            success: true,
            outputCodec: smart
              ? toCodec(
                  order.inputAsset === XOR.address
                    ? '1.6'
                    : saleValue(BigInt(order.inputCodec) < 10n ** 18n ? '1.988' : '3.976'),
                  18
                )
              : '2000000000000000000',
            actualFeeCodec: '100000000000000000',
            finalized: {
              blockHash: candidate,
              blockNumber: 43,
              extrinsicIndex: 0,
              ...((policy === 'smart-v5' ||
                policy === 'smart-v6' ||
                policy === 'smart-v7' ||
                policy === 'smart-v8' ||
                policy === 'smart-v9' ||
                policy === 'smart-v10' ||
                policy === 'smart-v11' ||
                policy === 'smart-v12' ||
                policy === 'smart-v13' ||
                policy === 'smart-v14' ||
                policy === 'smart-v15' ||
                policy === 'smart-v16' ||
                policy === 'smart-v17' ||
                policy === 'smart-v18' ||
                policy === 'smart-v19' ||
                policy === 'smart-v20' ||
                policy === 'smart-v21' ||
                policy === 'smart-v22') &&
              order.inputAsset === XOR.address
                ? { blockTimestamp: Date.now() }
                : {}),
              txHash: order.txHash!,
              signedEnvelopeDigest: order.signedEnvelopeDigest!,
            },
          }
        : null
    ),
    acquire: vi.fn(async () => release),
  } as unknown as BotLiveDependencies;
  const executor = createBotLiveExecutor(storage, agent, overrides);
  bots.push(executor);
  return {
    executor,
    storage,
    ledger,
    operations,
    tx,
    sign,
    lock,
    release,
    overrides,
    agent,
    bot,
    wallet,
    smartQuote,
    settings,
    preparePaymentInfo,
  };
}

/** Run campaign orders against the real ledger reducer with controlled finalized marks. */
function campaignLiveHarness() {
  const network = `0x${'d'.repeat(64)}`;
  const h = liveHarness(network);
  h.wallet.source = 'sora';
  h.bot.status = 'paused';
  h.bot.sessionExpiresAt = 0;
  h.bot.discoveryCampaignId = 'reviewed-campaign';
  h.bot.policy.sessionDurationMs = 14 * 24 * 60 * 60_000;
  h.ledger.bots = [clone(h.bot)];
  const at = Date.now();
  const baseMark: DiscoveryCampaignMark = {
    network,
    blockHash: `0x${'a'.repeat(64)}`,
    blockNumber: 100,
    timestampMs: at - 1000,
    denominator: '1000000000000000000',
    values: {
      [h.bot.id]: {
        currentOutputCodec: '10000000000000000000',
        holdOutputCodec: '10000000000000000000',
        capitalXorCodec: '11000000000000000000',
      },
    },
  };
  const campaign = createDiscoveryCampaign(
    h.bot.discoveryCampaignId,
    h.ledger.bots,
    baseMark,
    '12000000000000000000',
    { [h.bot.id]: '5' },
    at
  );
  Object.assign(h.ledger, { campaigns: [campaign] });
  const nextMark = (currentOutputCodec: string, blockNumber = 101): DiscoveryCampaignMark => ({
    ...baseMark,
    blockHash: `0x${(blockNumber % 2 ? 'b' : 'c').repeat(64)}`,
    blockNumber,
    timestampMs: Date.now(),
    values: {
      [h.bot.id]: {
        currentOutputCodec,
        holdOutputCodec: baseMark.values[h.bot.id].holdOutputCodec,
        capitalXorCodec: '0',
      },
    },
  });
  h.storage.createCampaign = vi.fn();
  h.storage.listCampaigns = vi.fn(async () => [clone(campaign)]);
  h.storage.grantCampaign = vi.fn(async (_id, now) => {
    grantDiscoveryCampaign(campaign, h.ledger.bots, now);
    return clone(campaign);
  });
  h.storage.pauseCampaign = vi.fn(async () => {
    campaign.status = 'paused';
    delete campaign.grant;
    for (const bot of h.ledger.bots) if (bot.status === 'running') bot.status = 'paused';
  });
  h.storage.closeCampaign = vi.fn();
  h.storage.recordCampaignMark = vi.fn(async (_id, mark, portfolios, admissionOrderId) => {
    assertDiscoveryMarkLedger(campaign, h.ledger.bots, h.ledger.orders, mark, portfolios, admissionOrderId);
    advanceDiscoveryCampaign(campaign, h.ledger.bots, mark, h.ledger.orders);
    return clone(campaign);
  });
  vi.mocked(h.storage.allocate).mockImplementation(async (bot) => {
    h.ledger.bots = h.ledger.bots.map((item) => (item.id === bot.id ? clone(bot) : item));
  });
  const campaignMark = vi.fn(async () => nextMark('10000000000000000000'));
  const executor = createBotLiveExecutor(h.storage, h.agent, { ...h.overrides, campaignMark });
  bots.push(executor);
  return { ...h, campaign, campaignMark, executor, nextMark };
}

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  for (const bot of bots.splice(0)) bot.dispose();
});

describe('live Smart end-to-end decision and signing boundaries', () => {
  const buy = { action: 'buy', amount: '1.875', reason: 'bots.rules.entryMatch' } as const;
  const v21Buy = { ...buy, amount: '1.18' } as const;
  const v20Buy = { ...buy, amount: '1.19' } as const;
  const v19Buy = { ...buy, amount: '1.215' } as const;
  const v18Buy = { ...buy, amount: '1.2325' } as const;
  const v17Buy = { ...buy, amount: '1.25' } as const;
  const v16Buy = { ...buy, amount: '1.275' } as const;
  const v15Buy = { ...buy, amount: '1.3' } as const;
  const v14Buy = { ...buy, amount: '1.325' } as const;
  const v13Buy = { ...buy, amount: '1.4' } as const;
  const v12Buy = { ...buy, amount: '1.65' } as const;
  const v10Buy = { ...buy, amount: '2.333333333333333333' } as const;
  const approvedOrders = [
    ['smart-v21', v21Buy],
    ['smart-v22', v21Buy],
    ['smart-v20', v20Buy],
    ['smart-v19', v19Buy],
    ['smart-v18', v18Buy],
    ['smart-v17', v17Buy],
    ['smart-v16', v16Buy],
    ['smart-v15', v15Buy],
    ['smart-v14', v14Buy],
    ['smart-v13', v13Buy],
    ['smart-v12', v12Buy],
    ['smart-v11', buy],
    ['smart-v10', v10Buy],
  ] as const;
  const v8Buy = { ...buy, amount: '2.15' } as const;
  const v7Buy = { ...buy, amount: '2.1' } as const;
  const legacyBuy = { ...buy, amount: '2.35' } as const;
  const at = Date.UTC(2026, 11, 15, 14, 7);
  const HOUR = 3_600_000;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(at);
  });
  afterEach(() => vi.useRealTimers());

  /** Persist the review, then let the controller consume the completed close before handing off. */
  function setup(
    policy?:
      | 'smart-v3'
      | 'smart-v4'
      | 'smart-v5'
      | 'smart-v6'
      | 'smart-v7'
      | 'smart-v8'
      | 'smart-v9'
      | 'smart-v10'
      | 'smart-v11'
      | 'smart-v12'
      | 'smart-v13'
      | 'smart-v14'
      | 'smart-v15'
      | 'smart-v16'
      | 'smart-v17'
      | 'smart-v18'
      | 'smart-v19'
      | 'smart-v20'
      | 'smart-v21'
      | 'smart-v22'
  ) {
    const bot = smartExecutionBot(at);
    if (policy) bot.strategy.quotePolicy = policy;
    bot.status = 'idle';
    bot.sessionExpiresAt = 0;
    const h = liveHarness(bot.network, bot);
    /** Write through the same durable merge used by a controller tick. */
    const consume = () => {
      const current = clone(h.ledger.bots[0]);
      current.state.lastEvaluatedAt = Date.now();
      current.state.lastRuleObservationAt = Math.floor(Date.now() / HOUR) * HOUR;
      current.portfolio.guardPeakCodec ??= current.portfolio.initial[XOR.address];
      saveBotRecord(h.ledger, current);
    };
    const start = async () => {
      await h.executor.authorize(h.bot);
      consume();
    };
    return { ...h, consume, start };
  }

  it.each([
    ['smart-v21', v21Buy.amount, '8.72', '12.596'],
    ['smart-v22', v21Buy.amount, '8.72', '12.596'],
    ['smart-v20', v20Buy.amount, '8.71', '12.586'],
    ['smart-v19', v19Buy.amount, '8.685', '12.561'],
    ['smart-v18', v18Buy.amount, '8.6675', '12.5435'],
    ['smart-v17', v17Buy.amount, '8.65', '12.526'],
    ['smart-v16', v16Buy.amount, '8.625', '12.501'],
    ['smart-v15', v15Buy.amount, '8.6', '12.476'],
    ['smart-v14', v14Buy.amount, '8.575', '12.451'],
    ['smart-v13', v13Buy.amount, '8.5', '12.376'],
    ['smart-v12', v12Buy.amount, '8.25', '12.126'],
    ['smart-v11', buy.amount, '8.025', '11.901'],
    ['smart-v10', v10Buy.amount, '7.566666666666666667', '11.442666666666666667'],
  ] as const)(
    'executes a %s dynamic order, resumes its exact lot and settles the sale through the controller and agent',
    async (policy, amount, afterBuy, afterSale) => {
      const h = policy === 'smart-v22' ? setup() : setup(policy);
      expect(h.bot.strategy.quotePolicy).toBe(policy);
      const template = clone(h.bot);
      const denomination = { genesisHash: template.network, denominator: template.smartDenominator! };
      template.mode = 'paper';
      template.network = 'paper';
      template.account = 'paper';
      delete template.smartDenominator;
      delete template.extendedSession;
      delete template.research;
      const controller = createBotTradingController({
        agent: h.agent,
        storage: h.storage,
        live: h.executor,
        history: h.overrides.history,
        identity: h.overrides.identity,
        market: h.overrides.market,
        ai: vi.fn(),
        now: () => Date.now(),
        isExternal: () => true,
      });
      try {
        await controller.tick();
        const expectedConnection = controller.readConnectionIdentity();
        const draft = await controller.prepareLiveBot(template, h.bot.research!, denomination, {
          sessionDurationMs: template.policy.sessionDurationMs,
        });
        const id = await controller.saveLiveBot(draft);
        expect(h.overrides.signer).not.toHaveBeenCalled();
        await controller.startBot(id, { expectedConnection });
        expect(h.storage.allocate).toHaveBeenCalledWith(expect.objectContaining({ id }), expect.anything(), draft);
        await controller.tick();
        expect(controller.error.value).toBe('');
        expect(h.tx.send).toHaveBeenCalledTimes(1);
        expect(h.operations).toEqual(['reserve', 'sign', 'persist-hash', 'submitted', 'broadcast', 'settle']);
        expect(h.ledger.orders[0]).toMatchObject({
          botId: id,
          status: 'confirmed',
          inputCodec: toCodec(amount, 18),
          finalized: { blockTimestamp: at },
        });
        expect(h.ledger.bots[0].portfolio).toMatchObject({
          openLotPrincipalCodec: toCodec(amount, 18),
          openLotFeeCodec: toCodec('0.1', 18),
          openLotBlockTime: at,
          holdings: { [XOR.address]: toCodec(afterBuy, 18), [h.bot.assetOut.address]: toCodec('1.6', 18) },
        });
        expect(h.ledger.bots[0].equity.at(-1)?.liquidation?.status).toBe('quoted');
        vi.setSystemTime(at + 60_000);
        await controller.tick();
        expect(h.tx.send).toHaveBeenCalledTimes(1);
        const end = h.ledger.bots[0].sessionExpiresAt;
        await controller.pauseBot(id);
        vi.setSystemTime(at + HOUR);
        await controller.tick();
        h.tx.hash.toHex = () => '0x' + '3'.repeat(64);
        await controller.startBot(id, { continueRun: true });
        await controller.tick();
        expect(controller.error.value).toBe('');
        expect(h.tx.send).toHaveBeenCalledTimes(2);
        const closed = h.ledger.bots[0];
        expect(closed.sessionExpiresAt).toBe(end);
        expect(closed.strategy.quotePolicy).toBe(policy);
        expect(closed.portfolio.holdings).toEqual({
          [XOR.address]: toCodec(afterSale, 18),
          [h.bot.assetOut.address]: '0',
        });
        expect(closed.portfolio.feesPaidCodec).toBe(toCodec('0.2', 18));
        expect(closed.portfolio.openLotPrincipalCodec).toBeUndefined();
        expect(closed.portfolio.openLotFeeCodec).toBeUndefined();
        expect(closed.portfolio.openLotBlockTime).toBeUndefined();
        expect(closed.portfolio.guardPeakCodec).toBe(toCodec(afterSale, 18));
      } finally {
        controller.dispose();
      }
    }
  );

  it.each(approvedOrders)(
    '%s never authorizes a second order on a consumed close after resuming',
    async (policy, order) => {
      const h = setup(policy);
      await h.start();
      const saved = h.ledger.bots[0];
      h.executor.stop(h.bot.id);
      saved.status = 'paused';
      await h.executor.authorize(saved, undefined, { endsAt: saved.sessionExpiresAt });
      await expect(h.executor.execute(saved, order)).rejects.toThrow('bots.errors.stale');
      expect(h.sign).not.toHaveBeenCalled();
      expect(h.tx.send).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['smart-v9', '1.777777777777777777'],
    ['smart-v10', '1.875'],
    ['smart-v11', '1.875'],
    ['smart-v12', v12Buy.amount],
    ['smart-v13', v13Buy.amount],
    ['smart-v21', v21Buy.amount],
    ['smart-v22', v21Buy.amount],
    ['smart-v20', v20Buy.amount],
    ['smart-v19', v19Buy.amount],
    ['smart-v18', v18Buy.amount],
    ['smart-v17', v17Buy.amount],
    ['smart-v16', v16Buy.amount],
    ['smart-v15', v15Buy.amount],
    ['smart-v14', v14Buy.amount],
    ['smart-v8', '1.925'],
    ['smart-v7', '2'],
    ['smart-v6', '2.2'],
    ['smart-v5', '2.35'],
  ] as const)(
    'settles the exact %s opening when the stressed estimate needs more than two sales',
    async (policy, amount) => {
      const h = setup(policy);
      vi.mocked(h.overrides.market).mockImplementation(async () => ({
        timestamp: Date.now(),
        close: '2',
        feeClose: '1',
        guardedImpactPercent: '2.35',
      }));
      await h.start();
      await h.executor.execute(h.bot, { ...buy, amount });
      expect(h.tx.send).toHaveBeenCalledTimes(1);
      expect(h.ledger.orders[0]).toMatchObject({ status: 'confirmed', inputCodec: toCodec(amount, 18) });
      expect(h.ledger.bots[0].portfolio.openLotPrincipalCodec).toBe(toCodec(amount, 18));
      h.executor.stop(h.bot.id);
      const saved = h.ledger.bots[0];
      saved.status = 'paused';
      await h.executor.authorize(clone(saved), undefined, { endsAt: saved.sessionExpiresAt });
      expect(h.ledger.bots[0].portfolio.openLotPrincipalCodec).toBe(toCodec(amount, 18));
    }
  );

  it.each([
    ...approvedOrders,
    ['smart-v9', v10Buy],
    ['smart-v8', v8Buy],
    ['smart-v7', v7Buy],
    ['smart-v6', legacyBuy],
    ['smart-v5', legacyBuy],
  ] as const)(
    'keeps a %s purchase pending without block time and restores its age on a later canonical scan',
    async (policy, purchase) => {
      const h = setup(policy);
      await h.start();
      const receipt = vi.mocked(h.overrides.receipt);
      receipt.mockResolvedValueOnce(null);
      await expect(h.executor.execute(h.bot, purchase)).rejects.toThrow('bots.errors.pending');
      expect(receipt).toHaveBeenCalledWith(expect.anything(), '0x' + '2'.repeat(64), policy);
      const order = h.ledger.orders[0];
      expect(order.status).toBe('submitted');
      const finalized = {
        blockHash: '0x' + '2'.repeat(64),
        blockNumber: 43,
        extrinsicIndex: 0,
        txHash: order.txHash!,
        signedEnvelopeDigest: order.signedEnvelopeDigest!,
      };
      const result = { success: true, outputCodec: toCodec('1.6', 18), actualFeeCodec: toCodec('0.1', 18), finalized };
      vi.setSystemTime(at + 19 * HOUR);
      receipt.mockResolvedValueOnce(result);
      await expect(h.executor.reconcile(h.bot)).rejects.toThrow('bots.errors.receipt');
      expect(h.ledger.orders[0].status).toBe('submitted');
      expect(h.ledger.bots[0].portfolio.trades).toBe(0);
      receipt.mockResolvedValueOnce({ ...result, finalized: { ...finalized, blockTimestamp: at } });
      await h.executor.reconcile(h.bot);
      expect(receipt).toHaveBeenLastCalledWith(expect.anything(), undefined, policy);
      expect(h.ledger.orders[0].status).toBe('confirmed');
      const saved = h.ledger.bots[0];
      expect(saved.portfolio.openLotBlockTime).toBe(at);
      expect(saved.state.lastTradeAt).toBe(at + 19 * HOUR);
      saved.status = 'paused';
      await h.executor.authorize(saved, undefined, { endsAt: saved.sessionExpiresAt });
      h.smartQuote.thin = true;
      h.smartQuote.staged = true;
      for (const index of [0, 1, 2]) {
        vi.setSystemTime(at + (20 + index) * HOUR);
        h.tx.hash.toHex = () => '0x' + String(3 + index).repeat(64);
        h.consume();
        const current = h.ledger.bots[0];
        const amount = fromCodec(current.portfolio.holdings[saved.assetOut.address], 18);
        await h.executor.execute(current, { action: 'sell', amount, reason: 'bots.rules.exitMatch' });
        expect(h.ledger.bots[0].portfolio.openLotBlockTime).toBe(index === 2 ? undefined : at);
        expect(h.ledger.bots[0].portfolio.openLotBoughtAt).toBe(index === 2 ? undefined : at);
      }
      expect(h.ledger.bots[0].status).toBe('stopped');
      expect(h.tx.send).toHaveBeenCalledTimes(4);
    }
  );

  it('honors a manual pause written by another tab after automatic resume selected the run', async () => {
    const h = setup();
    await h.start();
    h.executor.stop(h.bot.id);
    const saved = h.ledger.bots[0];
    saved.status = 'paused';
    const interrupted = clone(saved);
    saved.activity.unshift({ id: 'pause', timestamp: at, message: 'bots.events.paused', kind: 'status' });
    await expect(h.executor.authorize(interrupted, undefined, { endsAt: saved.sessionExpiresAt })).rejects.toThrow(
      'bots.errors.session'
    );
    expect(h.overrides.signer).toHaveBeenCalledTimes(1);
  });

  it.each(approvedOrders)(
    '%s prefers the whole sale inside the reviewed exit band and ends the session when flat',
    async (policy, order) => {
      const h = setup(policy);
      await h.start();
      await h.executor.execute(h.bot, order);
      h.smartQuote.impact = '-4.5';
      vi.setSystemTime(at + HOUR);
      h.tx.hash.toHex = () => '0x' + '3'.repeat(64);
      h.consume();
      await h.executor.execute(h.bot, { action: 'sell', amount: '1.6', reason: 'bots.rules.exitMatch' });
      expect(h.ledger.orders[1]).toMatchObject({
        inputCodec: toCodec('1.6', 18),
        status: 'confirmed',
        smartSaleImpactPercent: '4.5',
      });
      expect(h.ledger.orders[1].fullSaleImpactPercent).toBeUndefined();
      expect(h.lock).toHaveBeenCalledTimes(1);
      expect(h.ledger.bots[0]).toMatchObject({
        status: 'stopped',
        portfolio: { stressedExit: true, trades: 2, holdings: { [h.bot.assetOut.address]: '0' } },
      });
    }
  );

  /** Start from a purchased lot and use real hourly signals, executor and ledger reducers with a mocked chain. */
  function stagedController(
    mode: 'paper' | 'live',
    policy: 'smart-v3' | 'smart-v4' | 'smart-v5' | 'smart-v6' | 'smart-v7' | 'smart-v8' | 'smart-v9' | 'smart-v10'
  ) {
    const h = setup(policy);
    const bot = h.ledger.bots[0];
    if (mode === 'paper') {
      bot.mode = 'paper';
      bot.account = 'paper';
      delete bot.smartDenominator;
    }
    bot.status = 'paused';
    bot.sessionExpiresAt = at + 336 * HOUR;
    bot.portfolio = {
      ...bot.portfolio,
      holdings: { [XOR.address]: toCodec('7.55', 18), [bot.assetOut.address]: toCodec('1.6', 18) },
      guardPeakCodec: toCodec('10', 18),
      trades: 1,
      feesPaidCodec: toCodec('0.1', 18),
      openLotPrincipalCodec: toCodec('2.35', 18),
      openLotFeeCodec: toCodec('0.1', 18),
      ...(mode === 'live' &&
      (policy === 'smart-v6' ||
        policy === 'smart-v7' ||
        policy === 'smart-v8' ||
        policy === 'smart-v9' ||
        policy === 'smart-v10')
        ? { openLotBlockTime: at }
        : {}),
    };
    bot.state.lastTradeAt = at;
    h.smartQuote.thin = true;
    const staged = policy !== 'smart-v3';
    h.smartQuote.staged = staged;
    const create = (live: BotLiveExecutor) =>
      createBotTradingController({
        agent: h.agent,
        storage: h.storage,
        live,
        history: h.overrides.history,
        identity: h.overrides.identity,
        market: h.overrides.market,
        ai: vi.fn(),
        now: () => Date.now(),
        isExternal: () => true,
      });
    return {
      h,
      bot,
      staged,
      controller: create(h.executor),
      reload: () => create(createBotLiveExecutor(h.storage, h.agent, h.overrides)),
    };
  }

  /** At this funded dip the previous complete window sizes a repeat at 2 XOR. The current window alone sizes 2.825. */
  function repeatController(
    mode: 'paper' | 'live',
    policy: 'smart-v4' | 'smart-v5' | 'smart-v6' | 'smart-v7' | 'smart-v8' | 'smart-v9' | 'smart-v10'
  ) {
    const run = stagedController(mode, policy);
    const { h, bot } = run;
    h.smartQuote.thin = false;
    bot.portfolio = {
      ...h.bot.portfolio,
      holdings: { [XOR.address]: toCodec('11.1', 18), [bot.assetOut.address]: '0' },
      guardPeakCodec: toCodec('11.1', 18),
      trades: 2,
      feesPaidCodec: toCodec('0.2', 18),
    };
    vi.setSystemTime(at + HOUR);
    const candles = smartCandles(Date.now());
    const close = candles.at(-1)!.timestamp;
    candles.at(-1)!.close = '1.95';
    const short = {
      candles,
      missing: 0,
      denominationVerified: true,
      identity: { genesisHash: bot.network, denominator: h.bot.smartDenominator! },
    };
    const complete = {
      ...short,
      candles: [{ ...candles[0], timestamp: close - 168 * HOUR }, ...candles],
    };
    const history = vi.mocked(h.overrides.history);
    history.mockImplementation(async (_, options) => (options.days === 7 ? short : complete));
    return { ...run, close, history, short, complete };
  }

  it.each([
    ['paper', 'smart-v7', '2'],
    ['paper', 'smart-v8', '2'],
    ['paper', 'smart-v9', '2'],
    ['paper', 'smart-v10', '2'],
    ['live', 'smart-v7', '2'],
    ['live', 'smart-v8', '2'],
    ['live', 'smart-v9', '2'],
    ['live', 'smart-v10', '2'],
    ['paper', 'smart-v6', '2'],
    ['live', 'smart-v6', '2'],
    ['paper', 'smart-v5', '2'],
    ['live', 'smart-v5', '2'],
    ['live', 'smart-v4', '2.825'],
  ] as const)('uses the approved %s %s repeat window and buys exactly %s XOR', async (mode, policy, amount) => {
    const { h, bot, controller, close, history, short } = repeatController(mode, policy);
    try {
      await controller.tick(100);
      await controller.startBot(bot.id, { continueRun: true });
      if (policy !== 'smart-v4') {
        history.mockResolvedValueOnce(short);
        await controller.tick(101);
        expect(controller.error.value).toBe('');
        expect(h.ledger.bots[0].state.lastRuleObservationAt).not.toBe(close);
        expect(h.ledger.bots[0].portfolio.trades).toBe(2);
        expect(h.sign).not.toHaveBeenCalled();
        vi.setSystemTime(Date.now() + 60_000);
      }
      await controller.tick(102);
      expect(controller.error.value).toBe('');
      expect(h.ledger.bots[0].state.lastRuleObservationAt).toBe(close);
      expect(h.ledger.bots[0].portfolio).toMatchObject({ trades: 3, openLotPrincipalCodec: toCodec(amount, 18) });
      if (mode === 'live') {
        expect(history).toHaveBeenLastCalledWith(expect.anything(), {
          ...(policy !== 'smart-v4' ? { startAt: close - 169 * HOUR, endAt: close } : { days: 7 }),
          interval: 'hour',
          basis: 'xor-pool',
        });
        expect(h.ledger.orders[0]).toMatchObject({ inputCodec: toCodec(amount, 18), status: 'confirmed' });
      }
      expect(h.tx.send).toHaveBeenCalledTimes(mode === 'live' ? 1 : 0);
    } finally {
      controller.dispose();
    }
  });

  /** Rising one- and two-day comparisons with sustained support across adjacent closes. */
  function proceedsRepeat(policy: 'smart-v6' | 'smart-v7' | 'smart-v8' | 'smart-v9' | 'smart-v10') {
    const run = repeatController('live', policy);
    const { bot, complete } = run;
    bot.portfolio.guardPeakCodec = bot.portfolio.holdings[XOR.address] = toCodec('12.075', 18);
    for (const [i, candle] of complete.candles.entries()) {
      if (i >= 119) candle.close = i < 145 ? '2' : '2.01';
    }
    return run;
  }

  it.each([
    ['smart-v9', '10.025', '2'],
    ['smart-v10', '10.024999999999999999', '2'],
    ['smart-v10', '10.025', '2.025'],
    ['smart-v10', '10.099999999999999999', '2.025'],
    ['smart-v10', '10.1', '2'],
  ] as const)('settles and restores the %s small repeat at %s XOR cash', async (policy, cash, amount) => {
    const { h, bot, controller, complete } = proceedsRepeat(policy);
    bot.portfolio.guardPeakCodec = bot.portfolio.holdings[XOR.address] = toCodec(cash, 18);
    // A prior high outside the recent half-window leaves the recovered 2.00 to 2.01 plateau eligible.
    complete.candles[2].close = '3';
    try {
      await controller.tick(100);
      await controller.startBot(bot.id, { continueRun: true });
      await controller.tick(101);
      expect(controller.error.value).toBe('');
      expect(h.tx.send).toHaveBeenCalledOnce();
      expect(h.ledger.orders[0]).toMatchObject({ status: 'confirmed', inputCodec: toCodec(amount, 18) });
      await controller.pauseBot(bot.id);
      await controller.startBot(bot.id, { continueRun: true });
      const p = h.ledger.bots[0].portfolio;
      expect(p.openLotPrincipalCodec).toBe(toCodec(amount, 18));
      expect(p.holdings[XOR.address]).toBe(
        String(BigInt(toCodec(cash, 18)) - BigInt(toCodec(amount, 18)) - BigInt(toCodec('0.1', 18)))
      );
    } finally {
      controller.dispose();
    }
  });

  it.each([
    ['smart-v7', '1.875'],
    ['smart-v8', '1.875'],
    ['smart-v9', '1.875'],
    ['smart-v10', '1.875'],
    ['smart-v6', '1.75'],
  ] as const)('buys the exact %s repeat from completed gains after reserving both fees', async (policy, expected) => {
    const { h, bot, controller } = proceedsRepeat(policy);
    try {
      await controller.tick(100);
      await controller.startBot(bot.id, { continueRun: true });
      await controller.tick(101);
      expect(controller.error.value).toBe('');
      expect(h.tx.send).toHaveBeenCalledOnce();
      expect(h.ledger.orders[0]).toMatchObject({ status: 'confirmed', inputCodec: toCodec(expected, 18) });
      expect(h.ledger.bots[0].portfolio).toMatchObject({
        openLotBlockTime: Date.now(),
        openLotPrincipalCodec: toCodec(expected, 18),
        feesPaidCodec: toCodec('0.3', 18),
      });
      await controller.pauseBot(bot.id);
      await controller.startBot(bot.id, { continueRun: true });
      expect(h.ledger.bots[0].portfolio.openLotPrincipalCodec).toBe(toCodec(expected, 18));
    } finally {
      controller.dispose();
    }
  });

  it.each(['smart-v7', 'smart-v8', 'smart-v9', 'smart-v10'] as const)(
    'cancels a signed %s proceeds order when a one-unit fee change would alter its frozen size',
    async (policy) => {
      const { h, bot, controller } = proceedsRepeat(policy);
      try {
        await h.executor.authorize(bot, undefined, { endsAt: bot.sessionExpiresAt });
        h.consume();
        h.sign.mockImplementationOnce(async () => {
          h.tx.paymentInfo.mockResolvedValueOnce({
            partialFee: { toString: () => toCodec('0.099999999999999999', 18) },
          });
          return h.tx;
        });
        await expect(h.executor.execute(bot, { ...buy, amount: '1.875' })).rejects.toThrow('bots.errors.policy');
        expect(h.ledger.orders[0]).toMatchObject({ inputCodec: toCodec('1.875', 18), unbroadcast: true });
        expect(h.ledger.bots[0].portfolio).toEqual(bot.portfolio);
        expect(h.tx.send).not.toHaveBeenCalled();
      } finally {
        controller.dispose();
      }
    }
  );

  /** Five two-hour drops exceed the 25% stress allowance in combination with 4% ceiling impact. */
  function volatileRepeat(
    mode: 'paper' | 'live',
    policy: 'smart-v5' | 'smart-v6' | 'smart-v7' | 'smart-v8' | 'smart-v9' | 'smart-v10'
  ) {
    const run = repeatController(mode, policy);
    const { bot, h, complete } = run;
    bot.portfolio.guardPeakCodec = bot.portfolio.holdings[XOR.address] = toCodec('10.15', 18);
    for (const [i, candle] of complete.candles.entries()) {
      candle.close = i >= 120 && (i % 8 === 4 || i === 168) ? '2' : '3';
    }
    vi.mocked(h.overrides.market).mockImplementation(async () => ({
      timestamp: Date.now(),
      close: '2',
      feeClose: '1',
      guardedImpactPercent: '4',
    }));
    return run;
  }

  it.each([
    ['live', 'smart-v7', '1.95'],
    ['live', 'smart-v8', '1.95'],
    ['live', 'smart-v9', '1.95'],
    ['live', 'smart-v10', '1.95'],
    ['paper', 'smart-v7', '1.95'],
    ['paper', 'smart-v8', '1.95'],
    ['paper', 'smart-v9', '1.95'],
    ['paper', 'smart-v10', '1.95'],
    ['live', 'smart-v6', '1.95'],
    ['paper', 'smart-v6', '1.95'],
    ['live', 'smart-v5', '2'],
    ['paper', 'smart-v5', '2'],
  ] as const)(
    'sizes a volatile %s repeat under %s at exactly %s XOR and restores the same principal',
    async (mode, policy, amount) => {
      const { h, bot, controller, reload } = volatileRepeat(mode, policy);
      try {
        await controller.tick(100);
        await controller.startBot(bot.id, { continueRun: true });
        await controller.tick(101);
        expect(controller.error.value).toBe('');
        const principal = toCodec(amount, 18);
        const saved = h.ledger.bots[0];
        expect(saved.portfolio).toMatchObject({ trades: 3, openLotPrincipalCodec: principal });
        expect(saved.portfolio.openLotBlockTime).toBe(mode === 'live' ? Date.now() : undefined);
        expect(h.tx.send).toHaveBeenCalledTimes(mode === 'live' ? 1 : 0);
        if (mode === 'live') {
          expect(h.ledger.orders[0]).toMatchObject({ inputCodec: principal, status: 'confirmed' });
          expect(h.overrides.market).toHaveBeenCalledTimes(2);
        }
        await controller.pauseBot(bot.id);
        controller.dispose();
        const resumed = reload();
        try {
          await resumed.tick(102);
          await resumed.startBot(bot.id, { continueRun: true });
          await resumed.tick(103);
          expect(resumed.error.value).toBe('');
          expect(h.ledger.bots[0].portfolio).toEqual(saved.portfolio);
          expect(h.tx.send).toHaveBeenCalledTimes(mode === 'live' ? 1 : 0);
        } finally {
          resumed.dispose();
        }
      } finally {
        controller.dispose();
      }
    }
  );

  it.each([
    ['4', '3.99'],
    ['3.99', '4'],
  ] as const)('declines a v6 repeat when refreshed depth crosses from %s to %s percent', async (first, refreshed) => {
    const { h, bot, controller, close } = volatileRepeat('live', 'smart-v6');
    const market = vi.mocked(h.overrides.market);
    const snapshot = { timestamp: Date.now(), close: '2', feeClose: '1' };
    market
      .mockResolvedValueOnce({ ...snapshot, guardedImpactPercent: first })
      .mockResolvedValue({ ...snapshot, guardedImpactPercent: refreshed });
    try {
      await controller.tick(100);
      await controller.startBot(bot.id, { continueRun: true });
      await controller.tick(101);
      expect(market).toHaveBeenCalledTimes(2);
      expect(controller.error.value).toBe('');
      expect(h.ledger.bots[0].state.lastRuleObservationAt).toBe(close);
      vi.setSystemTime(Date.now() + 60_000);
      await controller.tick(102);
      expect(h.ledger.bots[0].portfolio.trades).toBe(2);
      expect(h.storage.reserve).not.toHaveBeenCalled();
      expect(h.sign).not.toHaveBeenCalled();
      expect(h.tx.send).not.toHaveBeenCalled();
    } finally {
      controller.dispose();
    }
  });

  it.each(['live', 'paper'] as const)(
    'rechecks a cached 168-close %s sale history after returning to cash without consuming a repeat',
    async (mode) => {
      const { h, bot, controller } = stagedController(mode, 'smart-v5');
      h.smartQuote.thin = false;
      h.smartQuote.staged = false;
      try {
        vi.setSystemTime(at + HOUR);
        await controller.tick(100);
        await controller.startBot(bot.id, { continueRun: true });
        await controller.tick(101);
        expect(h.ledger.bots[0].portfolio).toMatchObject({ trades: 2, holdings: { [bot.assetOut.address]: '0' } });
        const close = h.ledger.bots[0].state.lastRuleObservationAt;
        vi.mocked(h.overrides.history).mockClear();
        vi.setSystemTime(Date.now() + 60_000);
        await controller.tick(102);
        expect(controller.error.value).toBe('');
        expect(h.overrides.history).toHaveBeenCalledTimes(1);
        expect(h.ledger.bots[0]).toMatchObject({
          status: 'running',
          portfolio: { trades: 2 },
          state: { lastRuleObservationAt: close },
        });
      } finally {
        controller.dispose();
      }
    }
  );

  it.each(['short', 'stale', 'gap', 'missing', 'rollover'])(
    'rejects %s repeat history during independent live revalidation before reserving funds',
    async (failure) => {
      const { h, bot, controller, history, short, complete } = repeatController('live', 'smart-v5');
      try {
        await h.executor.authorize(bot, undefined, { endsAt: bot.sessionExpiresAt });
        h.consume();
        history.mockImplementationOnce(async () => {
          if (failure === 'short') return short;
          if (failure === 'missing') return { ...complete, missing: 1 };
          if (failure === 'stale') for (const c of complete.candles) c.timestamp -= HOUR;
          if (failure === 'gap') complete.candles[0].timestamp -= HOUR;
          if (failure === 'rollover') vi.setSystemTime(Date.now() + HOUR);
          return complete;
        });
        await expect(h.executor.execute(bot, { ...buy, amount: '2' })).rejects.toThrow(
          failure === 'rollover' ? 'bots.errors.stale' : 'bots.errors.history'
        );
        expect(h.storage.reserve).not.toHaveBeenCalled();
        expect(h.sign).not.toHaveBeenCalled();
        expect(h.tx.send).not.toHaveBeenCalled();
      } finally {
        controller.dispose();
      }
    }
  );

  it.each([
    ['live', 'smart-v8', 6, '1.9', true],
    ['paper', 'smart-v8', 6, '1.9', true],
    ['live', 'smart-v8', 6, '1.900000000000000001', false],
    ['paper', 'smart-v8', 6, '1.900000000000000001', false],
    ['live', 'smart-v8', 5, '1.9', false],
    ['live', 'smart-v8', 12, '1.9', false],
    ['live', 'smart-v9', 6, '1.9', true],
    ['live', 'smart-v10', 6, '1.9', true],
    ['paper', 'smart-v9', 6, '1.9', true],
    ['paper', 'smart-v10', 6, '1.9', true],
    ['live', 'smart-v9', 6, '1.900000000000000001', false],
    ['live', 'smart-v10', 6, '1.900000000000000001', false],
    ['live', 'smart-v9', 5, '1.9', false],
    ['live', 'smart-v10', 5, '1.9', false],
    ['live', 'smart-v9', 12, '1.9', false],
    ['live', 'smart-v10', 12, '1.9', false],
  ] as const)(
    'checks the recovered dip for a resumed %s %s opening at age %i and prior close %s',
    async (mode, policy, hours, dip, accepted) => {
      const { h, bot, controller } = stagedController(mode, policy);
      const p = bot.portfolio;
      p.openLotPrincipalCodec = toCodec('1.925', 18);
      p.holdings[XOR.address] = toCodec('7.975', 18);
      if (mode === 'live') h.ledger.orders.push(smartBuyReceipt(bot));
      h.smartQuote.thin = false;
      // The minimum 2.175866 XOR clears both fees but falls below the ordinary 10% hurdle.
      h.smartQuote.saleScale = '0.55';
      vi.mocked(h.overrides.history).mockImplementation(async () => {
        const candles = smartCandles(Date.now());
        candles.at(-6)!.close = dip;
        return {
          candles,
          missing: 0,
          denominationVerified: true,
          identity: { genesisHash: bot.network, denominator: h.bot.smartDenominator! },
        };
      });
      try {
        vi.setSystemTime(at + hours * HOUR);
        await controller.tick(100);
        await controller.startBot(bot.id, { continueRun: true });
        await controller.tick(101);
        expect(controller.error.value).toBe('');
        expect(h.tx.send).toHaveBeenCalledTimes(mode === 'live' && accepted ? 1 : 0);
        const saved = h.ledger.bots[0].portfolio;
        expect(saved.trades).toBe(accepted ? 2 : 1);
        expect(saved.holdings[bot.assetOut.address]).toBe(accepted ? '0' : toCodec('1.6', 18));
        if (accepted) {
          expect(saved.feesPaidCodec).toBe(toCodec('0.2', 18));
          expect(saved.holdings[XOR.address]).toBe(toCodec(mode === 'live' ? '10.0618' : '10.050866', 18));
        }
      } finally {
        controller.dispose();
      }
    }
  );

  it.each([
    ['live', 'smart-v9', '1.925', 24, true],
    ['live', 'smart-v10', '1.925', 24, true],
    ['paper', 'smart-v9', '1.925', 36, true],
    ['paper', 'smart-v10', '1.925', 36, true],
    ['live', 'smart-v9', '1.925', 23, false],
    ['live', 'smart-v10', '1.925', 23, false],
    ['live', 'smart-v9', '1.925', 37, false],
    ['live', 'smart-v10', '1.925', 37, false],
    ['live', 'smart-v9', '1.777777777777777777', 24, false],
    ['live', 'smart-v10', '1.777777777777777777', 24, false],
    ['paper', 'smart-v9', '1.777777777777777777', 24, false],
    ['paper', 'smart-v10', '1.777777777777777777', 24, false],
    ['live', 'smart-v8', '1.925', 24, false],
  ] as const)(
    'checks a resumed %s %s partial on %s XOR at %i hours before signing or crediting proceeds',
    async (mode, policy, amount, hours, accepted) => {
      const { h, bot, controller } = stagedController(mode, policy);
      bot.portfolio.openLotPrincipalCodec = toCodec(amount, 18);
      bot.portfolio.holdings[XOR.address] = String(BigInt(toCodec('9.9', 18)) - BigInt(toCodec(amount, 18)));
      if (mode === 'live') h.ledger.orders.push(smartBuyReceipt(bot));
      // The minimum 0.791224 XOR clears the 77/80 partial threshold and misses the 8/9 ordinary target.
      h.smartQuote.saleScale = '0.4';
      try {
        vi.setSystemTime(at + hours * HOUR);
        await controller.tick(100);
        await controller.startBot(bot.id, { continueRun: true });
        await controller.tick(101);
        expect(controller.error.value).toBe('');
        expect(h.sign).toHaveBeenCalledTimes(mode === 'live' && accepted ? 1 : 0);
        expect(h.tx.send).toHaveBeenCalledTimes(mode === 'live' && accepted ? 1 : 0);
        const saved = h.ledger.bots[0].portfolio;
        expect(saved.trades).toBe(accepted ? 2 : 1);
        expect(saved.openLotPrincipalCodec).toBe(toCodec(amount, 18));
        expect(saved.feesPaidCodec).toBe(toCodec(accepted ? '0.2' : '0.1', 18));
        if (accepted) {
          expect(saved.openLotBoughtAt).toBe(at);
          expect(saved.stressedExit).toBe(true);
          expect(saved.partialSaleOutputCodec).toBe(toCodec(mode === 'live' ? '0.7952' : '0.791224', 18));
          await controller.pauseBot(bot.id);
          await controller.startBot(bot.id, { continueRun: true });
          expect(h.ledger.bots[0].portfolio.openLotPrincipalCodec).toBe(toCodec(amount, 18));
        } else expect(saved.partialSaleOutputCodec).toBeUndefined();
      } finally {
        controller.dispose();
      }
    }
  );

  it.each([
    ['paper', 'smart-v7'],
    ['paper', 'smart-v8'],
    ['paper', 'smart-v9'],
    ['paper', 'smart-v10'],
    ['live', 'smart-v7'],
    ['live', 'smart-v8'],
    ['live', 'smart-v9'],
    ['live', 'smart-v10'],
    ['paper', 'smart-v6'],
    ['live', 'smart-v6'],
    ['paper', 'smart-v5'],
    ['live', 'smart-v5'],
    ['paper', 'smart-v4'],
    ['live', 'smart-v4'],
    ['paper', 'smart-v3'],
    ['live', 'smart-v3'],
  ] as const)(
    'retains actual %s %s sale times on consecutive finalized blocks and resumed closes',
    async (mode, policy) => {
      const { h, bot, staged, controller } = stagedController(mode, policy);
      if (
        mode === 'live' &&
        (policy === 'smart-v7' || policy === 'smart-v8' || policy === 'smart-v9' || policy === 'smart-v10')
      )
        h.ledger.orders.push(smartBuyReceipt(bot));
      const boundary = Math.floor(at / HOUR) * HOUR + 2 * HOUR;
      const saved = () => h.ledger.bots[0];
      try {
        vi.setSystemTime(boundary - 3_000);
        await controller.tick(100);
        await controller.startBot(bot.id, { continueRun: true });
        await controller.tick(101);
        expect(controller.error.value).toBe('');
        expect(saved().portfolio).toMatchObject({ trades: 2, openLotBoughtAt: at });
        expect(saved().state.lastTradeAt).toBe(boundary - 3_000);
        if (
          mode === 'live' &&
          (policy === 'smart-v7' || policy === 'smart-v8' || policy === 'smart-v9' || policy === 'smart-v10')
        ) {
          const previous = clone(saved());
          const renew = (orders: BotOrder[]) => assertSmartAllocation(previous, saved(), clone(previous), orders);
          expect(() => renew(h.ledger.orders)).not.toThrow();
          expect(() => renew(h.ledger.orders.slice(0, 1))).toThrow('bots.errors.receipt');
          for (const field of ['inputCodec', 'outputCodec', 'actualFeeCodec'] as const) {
            const altered = clone(h.ledger.orders);
            altered[1][field] = String(BigInt(altered[1][field]!) - 1n);
            expect(() => renew(altered)).toThrow('bots.errors.receipt');
          }
        }
        h.tx.hash.toHex = () => '0x' + '3'.repeat(64);
        vi.setSystemTime(boundary + 1_000);
        await controller.tick(101);
        await controller.tick(100);
        await controller.tick(102);
        expect(controller.error.value).toBe('');
        expect(saved().portfolio.trades).toBe(2);
        expect(saved().state.lastRuleObservationAt).toBe(boundary - HOUR);
        vi.setSystemTime(boundary + 3_000);
        await controller.tick(103);
        expect(controller.error.value).toBe('');
        expect(saved().portfolio.trades).toBe(3);
        expect(saved().state).toMatchObject({ lastTradeAt: boundary + 3_000, lastRuleObservationAt: boundary });
        if (staged) {
          expect(saved().portfolio.partialSaleOutputCodec).toBe(
            toCodec(mode === 'paper' ? '3.762415130783282025' : '3.976', 18)
          );
          // A pause and fresh grant must retain the second fill and its consumed hour.
          await controller.pauseBot(bot.id);
          vi.setSystemTime(boundary + 15_000);
          await controller.startBot(bot.id, { continueRun: true });
          await controller.tick(104);
          expect(saved().portfolio.trades).toBe(3);
          await controller.pauseBot(bot.id);
          vi.setSystemTime(boundary + HOUR);
          await controller.tick(105);
          await controller.startBot(bot.id, { continueRun: true });
          h.tx.hash.toHex = () => '0x' + '4'.repeat(64);
          await controller.tick(106);
          expect(controller.error.value).toBe('');
        }
        expect(saved()).toMatchObject({
          status: 'stopped',
          portfolio: { trades: staged ? 4 : 3, holdings: { [bot.assetOut.address]: '0' } },
        });
        expect(h.tx.send).toHaveBeenCalledTimes(mode === 'paper' ? 0 : staged ? 3 : 2);
      } finally {
        controller.dispose();
      }
    }
  );

  it.each(['paper', 'live'] as const)(
    'honors the actual %s fill hour on reload with a stale signal marker and waits for the next completed close',
    async (mode) => {
      const { h, bot, controller, reload } = stagedController(mode, 'smart-v4');
      const boundary = Math.floor(at / HOUR) * HOUR + 2 * HOUR;
      const saved = () => h.ledger.bots[0];
      try {
        vi.setSystemTime(boundary - 20_000);
        await controller.tick(100);
        await controller.startBot(bot.id, { continueRun: true });
        await controller.tick(101);
        expect(saved().portfolio.trades).toBe(2);
        await controller.pauseBot(bot.id);
      } finally {
        controller.dispose();
      }
      saved().state.lastRuleObservationAt = boundary - 2 * HOUR;
      const resumed = reload();
      try {
        vi.setSystemTime(boundary - 10_000);
        await resumed.tick(102);
        await resumed.startBot(bot.id, { continueRun: true });
        await resumed.tick(103);
        expect(saved().portfolio.trades).toBe(2);
        expect(saved().state.lastRuleObservationAt).toBe(boundary - HOUR);
        const stale = await h.overrides.history(bot, { days: 7, interval: 'hour' });
        vi.mocked(h.overrides.history).mockResolvedValueOnce(stale);
        vi.setSystemTime(boundary + 1_000);
        await resumed.tick(104);
        expect(saved().portfolio.trades).toBe(2);
        expect(saved().state.lastRuleObservationAt).toBe(boundary - HOUR);
        h.tx.hash.toHex = () => '0x' + '3'.repeat(64);
        vi.setSystemTime(boundary + 61_000);
        await resumed.tick(105);
        expect(resumed.error.value).toBe('');
        expect(saved().portfolio.trades).toBe(3);
        expect(saved().state.lastRuleObservationAt).toBe(boundary);
        expect(h.tx.send).toHaveBeenCalledTimes(mode === 'paper' ? 0 : 2);
      } finally {
        resumed.dispose();
      }
    }
  );

  it.each([false, true])(
    'expires a paper buy at the next close while still rejecting missing fee evidence (%s)',
    async (missingFee) => {
      const { h, bot, controller } = stagedController('paper', 'smart-v4');
      bot.portfolio = clone(h.bot.portfolio);
      bot.state.lastTradeAt = 0;
      const boundary = Math.floor(at / HOUR) * HOUR + 2 * HOUR;
      const plan = h.agent.planSwap.bind(h.agent);
      vi.spyOn(h.agent, 'planSwap').mockImplementation(async (request) => {
        const result = await plan(request);
        if (request.amount !== '2.35' || Date.now() >= boundary) return result;
        vi.setSystemTime(boundary + 1_000);
        return missingFee ? { ...result, fees: [] } : result;
      });
      try {
        vi.setSystemTime(boundary - 10_000);
        await controller.tick(100);
        await controller.startBot(bot.id, { continueRun: true });
        await controller.tick(101);
        expect(Date.now()).toBe(boundary + 1_000);
        expect(controller.error.value).toBe(missingFee ? 'bots.errors.quote' : '');
        expect(h.ledger.bots[0]).toMatchObject({
          status: missingFee ? 'attention' : 'running',
          portfolio: { trades: 0 },
          state: { lastRuleObservationAt: boundary - HOUR, lastTradeAt: 0 },
        });
        await controller.tick(102);
        expect(h.ledger.bots[0].portfolio.trades).toBe(missingFee ? 0 : 1);
        expect(h.tx.send).not.toHaveBeenCalled();
      } finally {
        controller.dispose();
      }
    }
  );

  it.each(['1.6', '0.589473684210526315'])(
    'discards a paper plan when the %s DAI quote crosses the close and leaves the new hour available',
    async (amount) => {
      const { h, bot, controller } = stagedController('paper', 'smart-v4');
      const boundary = Math.floor(at / HOUR) * HOUR + 2 * HOUR;
      const plan = h.agent.planSwap.bind(h.agent);
      vi.spyOn(h.agent, 'planSwap').mockImplementation(async (request) => {
        const result = await plan(request);
        if (request.amount === amount && Date.now() < boundary) vi.setSystemTime(boundary + 1_000);
        return result;
      });
      try {
        vi.setSystemTime(boundary - 10_000);
        await controller.tick(100);
        await controller.startBot(bot.id, { continueRun: true });
        await controller.tick(101);
        expect(Date.now()).toBe(boundary + 1_000);
        expect(controller.error.value).toBe('');
        expect(h.ledger.bots[0]).toMatchObject({
          status: 'running',
          portfolio: { trades: 1 },
          state: { lastRuleObservationAt: boundary - HOUR, lastTradeAt: at },
        });
        await controller.tick(102);
        expect(controller.error.value).toBe('');
        expect(h.ledger.bots[0].portfolio.trades).toBe(2);
        expect(h.ledger.bots[0].state.lastRuleObservationAt).toBe(boundary);
        expect(h.tx.send).not.toHaveBeenCalled();
      } finally {
        controller.dispose();
      }
    }
  );

  it.each(['smart-v3', 'smart-v4'] as const)(
    'settles %s portions on separate closes without a paper signature',
    async (policy) => {
      const { h, bot: paper, staged, controller } = stagedController('paper', policy);
      try {
        vi.setSystemTime(at + HOUR);
        await controller.tick();
        await controller.startBot(paper.id, { continueRun: true });
        await controller.tick();
        expect(controller.error.value).toBe('');
        expect(h.ledger.bots[0].portfolio).toMatchObject({
          stressedExit: true,
          trades: 2,
          partialSaleOutputCodec: toCodec('1.97806', 18),
          holdings: { [paper.assetOut.address]: staged ? '1010526315789473685' : toCodec('0.8', 18) },
        });
        await controller.pauseBot(paper.id);
        vi.setSystemTime(at + 2 * HOUR);
        await controller.tick();
        await controller.startBot(paper.id, { continueRun: true });
        await controller.tick();
        expect(controller.error.value).toBe('');
        if (staged) {
          expect(h.ledger.bots[0].portfolio).toMatchObject({
            trades: 3,
            // The new public quote has no record of the previous 0.589473684210526315 virtual sale.
            partialSaleOutputCodec: toCodec('3.762415130783282025', 18),
            holdings: { [paper.assetOut.address]: '505263157894736843' },
          });
          await controller.pauseBot(paper.id);
          vi.setSystemTime(at + 3 * HOUR);
          await controller.tick();
          await controller.startBot(paper.id, { continueRun: true });
          await controller.tick();
          expect(controller.error.value).toBe('');
        }
        expect(h.ledger.bots[0]).toMatchObject({
          status: 'stopped',
          portfolio: {
            trades: staged ? 4 : 3,
            stressedExit: true,
            feesPaidCodec: toCodec(staged ? '0.4' : '0.3', 18),
            holdings: {
              [XOR.address]: toCodec(staged ? '12.652521841194540035' : '11.30612', 18),
              [paper.assetOut.address]: '0',
            },
          },
        });
        expect(h.overrides.signer).not.toHaveBeenCalled();
        expect(h.ledger.orders).toHaveLength(0);
        await expect(controller.startBot(paper.id)).rejects.toThrow('bots.errors.session');
      } finally {
        controller.dispose();
      }
    }
  );

  it.each([
    ['smart-v7', '0.425', 1, true],
    ['smart-v7', '0.4', 1, false],
    ['smart-v7', '0.425', 7, false],
    ['smart-v8', '0.425', 1, true],
    ['smart-v8', '0.4', 1, false],
    ['smart-v8', '0.425', 7, false],
    ['smart-v9', '0.46', 1, true],
    ['smart-v10', '0.46', 1, true],
    ['smart-v9', '0.45', 1, false],
    ['smart-v10', '0.45', 1, false],
    ['smart-v9', '0.46', 7, false],
    ['smart-v10', '0.46', 7, false],
  ] as const)(
    'checks a %s first partial at price scale %s and age %i before signing',
    async (policy, scale, hours, allowed) => {
      const h = setup(policy);
      const opening = policy === 'smart-v9' || policy === 'smart-v10' ? v10Buy : policy === 'smart-v8' ? v8Buy : v7Buy;
      await h.start();
      await h.executor.execute(h.bot, opening);
      h.smartQuote.thin = h.smartQuote.staged = true;
      h.smartQuote.saleScale = scale;
      vi.setSystemTime(at + hours * HOUR);
      h.tx.hash.toHex = () => '0x' + '3'.repeat(64);
      h.consume();
      await h.executor.execute(h.bot, { action: 'sell', amount: '1.6', reason: 'bots.rules.exitMatch' });
      expect(h.sign).toHaveBeenCalledTimes(allowed ? 2 : 1);
      expect(h.tx.send).toHaveBeenCalledTimes(allowed ? 2 : 1);
      expect(h.ledger.orders).toHaveLength(allowed ? 2 : 1);
      const saved = h.ledger.bots[0];
      expect(saved.portfolio.openLotBlockTime).toBe(at);
      if (allowed) {
        expect(h.ledger.orders[1]).toMatchObject({
          status: 'confirmed',
          inputCodec: toCodec('0.589473684210526315', 18),
          minOutputCodec: toCodec(policy === 'smart-v9' || policy === 'smart-v10' ? '0.9099076' : '0.8406755', 18),
          fullSaleImpactPercent: '12.50',
        });
        expect(saved.portfolio).toMatchObject({
          trades: 2,
          stressedExit: true,
          openLotPrincipalCodec: toCodec(opening.amount, 18),
          partialSaleOutputCodec: toCodec(policy === 'smart-v9' || policy === 'smart-v10' ? '0.91448' : '0.8449', 18),
          partialSaleFeeCodec: toCodec('0.1', 18),
        });
      } else {
        expect(saved.portfolio.trades).toBe(1);
        expect(saved.portfolio.stressedExit).toBeUndefined();
      }
    }
  );

  it('sells half only after a full-size impact breach and exits the remainder on a separate resumed close', async () => {
    const h = setup('smart-v3');
    await h.start();
    await h.executor.execute(h.bot, legacyBuy);
    h.smartQuote.thin = true;
    vi.setSystemTime(at + HOUR);
    h.tx.hash.toHex = () => '0x' + '3'.repeat(64);
    h.consume();
    const sale = { action: 'sell', amount: '1.6', reason: 'bots.rules.exitMatch' } as const;
    const quote = vi.spyOn(h.agent, 'planSwap');
    await h.executor.execute(h.bot, sale);
    expect(quote).toHaveBeenCalledTimes(2);
    expect(quote).toHaveBeenCalledWith(expect.objectContaining({ amount: '1.6' }));
    expect(h.ledger.orders[1]).toMatchObject({
      inputCodec: toCodec('0.8', 18),
      status: 'confirmed',
      smartSaleImpactPercent: '4.43',
      fullSaleImpactPercent: '7.97',
    });
    const partial = h.ledger.bots[0];
    expect(partial.status).toBe('running');
    expect(partial.portfolio).toMatchObject({
      trades: 2,
      stressedExit: true,
      openLotBoughtAt: at,
      openLotDaiCodec: toCodec('1.6', 18),
      partialSaleFeeCodec: toCodec('0.1', 18),
      partialSaleOutputCodec: toCodec('1.988', 18),
      holdings: { [partial.assetOut.address]: toCodec('0.8', 18) },
    });
    h.executor.stop(h.bot.id);
    partial.status = 'paused';
    await h.executor.authorize(partial, undefined, { endsAt: partial.sessionExpiresAt });
    vi.setSystemTime(at + 2 * HOUR);
    h.tx.hash.toHex = () => '0x' + '4'.repeat(64);
    h.consume();
    await h.executor.execute(h.bot, { ...sale, amount: '0.8' });
    expect(quote).toHaveBeenCalledTimes(2);
    expect(h.tx.send).toHaveBeenCalledTimes(3);
    const closed = h.ledger.bots[0];
    expect(closed.status).toBe('stopped');
    expect(closed.portfolio).toMatchObject({
      holdings: { [XOR.address]: toCodec('11.326', 18), [partial.assetOut.address]: '0' },
      feesPaidCodec: toCodec('0.3', 18),
      trades: 3,
      stressedExit: true,
    });
    expect(closed.portfolio.openLotBoughtAt).toBeUndefined();
    expect(closed.portfolio.openLotPrincipalCodec).toBeUndefined();
    expect(h.lock).toHaveBeenCalledTimes(2);
    await expect(h.executor.authorize(closed, undefined, { endsAt: closed.sessionExpiresAt })).rejects.toThrow(
      'session'
    );
  });

  it('cancels a signed half-sale if the full quote recovers while the wallet is open', async () => {
    const h = setup('smart-v3');
    await h.start();
    await h.executor.execute(h.bot, legacyBuy);
    h.smartQuote.thin = true;
    vi.setSystemTime(at + HOUR);
    h.tx.hash.toHex = () => '0x' + '3'.repeat(64);
    h.consume();
    h.sign.mockImplementationOnce(async () => {
      h.smartQuote.thin = false;
      return h.tx;
    });
    await expect(
      h.executor.execute(h.bot, { action: 'sell', amount: '1.6', reason: 'bots.rules.exitMatch' })
    ).rejects.toThrow('bots.errors.stale');
    expect(h.tx.send).toHaveBeenCalledTimes(1);
    expect(h.ledger.orders[1].unbroadcast).toBe(true);
    expect(h.ledger.bots[0].portfolio.stressedExit).toBeUndefined();
    expect(h.ledger.bots[0].portfolio.holdings[h.bot.assetOut.address]).toBe(toCodec('1.6', 18));
  });

  it('requotes the whole remainder before each Smart v4 split and restores the exact odd remainder twice', async () => {
    const h = setup('smart-v4');
    await h.start();
    await h.executor.execute(h.bot, legacyBuy);
    h.smartQuote.thin = true;
    h.smartQuote.staged = true;
    const quote = vi.spyOn(h.agent, 'planSwap');
    const inputs = ['589473684210526315', '505263157894736842', '505263157894736843'];
    for (const [index, input] of inputs.entries()) {
      vi.setSystemTime(at + (index + 1) * HOUR);
      h.tx.hash.toHex = () => '0x' + String(index + 3).repeat(64);
      h.consume();
      const bot = h.ledger.bots[0];
      const amount = fromCodec(bot.portfolio.holdings[bot.assetOut.address], 18);
      await h.executor.execute(bot, { action: 'sell', amount, reason: 'bots.rules.exitMatch' });
      expect(h.ledger.orders[index + 1]).toMatchObject({ inputCodec: input, status: 'confirmed' });
      if (index < 2) {
        const saved = h.ledger.bots[0];
        expect(saved.portfolio).toMatchObject({
          stressedExit: true,
          openLotDaiCodec: toCodec('1.6', 18),
          openLotBoughtAt: at,
          partialSaleInputCodec: inputs[0],
          partialSaleFullImpactPercent: '12.50',
          partialSaleFeeCodec: toCodec(index === 0 ? '0.1' : '0.2', 18),
          partialSaleOutputCodec: toCodec(index === 0 ? '1.988' : '3.976', 18),
        });
        if (index === 1) expect(saved.portfolio.secondSaleFullImpactPercent).toBe('7.97');
        h.executor.stop(bot.id);
        saved.status = 'paused';
        await h.executor.authorize(clone(saved), undefined, { endsAt: saved.sessionExpiresAt });
      }
    }
    expect(quote).toHaveBeenCalledTimes(4);
    expect(h.tx.send).toHaveBeenCalledTimes(4);
    expect(h.lock).toHaveBeenCalledTimes(3);
    expect(h.ledger.bots[0]).toMatchObject({
      status: 'stopped',
      portfolio: {
        stressedExit: true,
        trades: 4,
        holdings: { [XOR.address]: toCodec('13.214', 18), [h.bot.assetOut.address]: '0' },
        feesPaidCodec: toCodec('0.4', 18),
      },
    });
    expect(h.ledger.bots[0].portfolio.partialSaleFullImpactPercent).toBeUndefined();
  });

  it('cancels a signed v4 sale when the fresh full quote would pick a different input above 5%', async () => {
    const h = setup('smart-v4');
    await h.start();
    await h.executor.execute(h.bot, legacyBuy);
    h.smartQuote.thin = true;
    h.smartQuote.staged = true;
    vi.setSystemTime(at + HOUR);
    h.consume();
    h.tx.hash.toHex = () => '0x' + '3'.repeat(64);
    h.sign.mockImplementationOnce(async () => {
      h.smartQuote.staged = false;
      return h.tx;
    });
    await expect(
      h.executor.execute(h.bot, { action: 'sell', amount: '1.6', reason: 'bots.rules.exitMatch' })
    ).rejects.toThrow('bots.errors.stale');
    expect(h.tx.send).toHaveBeenCalledTimes(1);
    expect(h.ledger.orders[1].unbroadcast).toBe(true);
    expect(h.ledger.bots[0].portfolio.stressedExit).toBeUndefined();
  });

  describe.each(approvedOrders)('%s signing checks', (policy, order) => {
    it.each(['wrong size', 'other policy size', 'low output', 'high impact'] as const)(
      'consumes the signal without reserving, signing or retrying a %s buy',
      async (scenario) => {
        const h = setup(policy);
        await h.start();
        if (scenario === 'low output') h.smartQuote.buyOutput = '0.01';
        if (scenario === 'high impact') h.smartQuote.impact = '-2.500000000000000001';
        await h.executor.execute(
          h.bot,
          scenario === 'wrong size'
            ? { ...order, amount: '2' }
            : scenario === 'other policy size'
              ? policy === 'smart-v11'
                ? v10Buy
                : buy
              : order
        );
        expect(h.ledger.bots[0].status).toBe('running');
        expect(h.storage.reserve).not.toHaveBeenCalled();
        expect(h.sign).not.toHaveBeenCalled();
        expect(h.tx.send).not.toHaveBeenCalled();
        await expect(h.executor.execute(h.bot, order)).rejects.toThrow('bots.errors.stale');
      }
    );

    it('refuses a drifted grant and expired fee review before unlocking', async () => {
      const h = setup(policy);
      await expect(h.executor.authorize({ ...h.bot, smartDenominator: '1' })).rejects.toThrow('bots.errors.session');
      vi.setSystemTime(at + 300_000);
      await expect(h.executor.authorize(h.bot)).rejects.toThrow('bots.errors.stale');
      expect(h.overrides.signer).not.toHaveBeenCalled();
    });

    it('drops the grant if the wallet prompt outlasts the reviewed fee', async () => {
      const h = setup(policy);
      const signer = vi.mocked(h.overrides.signer).getMockImplementation()!;
      vi.mocked(h.overrides.signer).mockImplementationOnce(async (...args) => {
        vi.setSystemTime(at + 300_000);
        return signer(...args);
      });
      await expect(h.executor.authorize(h.bot)).rejects.toThrow('bots.errors.stale');
      expect(h.storage.allocate).not.toHaveBeenCalled();
      expect(h.lock).toHaveBeenCalled();
      expect(h.sign).not.toHaveBeenCalled();
    });

    it('keeps the final twelve hours for exits even on a matching buy signal', async () => {
      const h = setup(policy);
      await h.start();
      vi.setSystemTime(h.ledger.bots[0].sessionExpiresAt - 12 * HOUR);
      h.consume();
      await h.executor.execute(h.bot, order);
      expect(h.ledger.bots[0].status).toBe('running');
      expect(h.storage.reserve).not.toHaveBeenCalled();
      expect(h.sign).not.toHaveBeenCalled();
    });

    it('rechecks the finalized denomination even if the wallet remains connected', async () => {
      const h = setup(policy);
      await h.start();
      vi.mocked(h.overrides.identity).mockResolvedValue({
        key: 'changed',
        genesisHash: h.bot.network,
        currentDenominator: '7',
        finalizedAt: at,
        assertCurrent: () => undefined,
      });
      await expect(h.executor.execute(h.bot, order)).rejects.toThrow('bots.errors.denomination');
      expect(h.sign).not.toHaveBeenCalled();
      expect(h.tx.send).not.toHaveBeenCalled();
      expect(h.ledger.orders[0].unbroadcast).toBe(true);
    });

    it('withholds a signed order when the durable peak changes while the wallet is prompting', async () => {
      const h = setup(policy);
      await h.start();
      h.sign.mockImplementationOnce(async () => {
        h.ledger.bots[0].portfolio.guardPeakCodec = toCodec('12', 18);
        return h.tx;
      });
      await expect(h.executor.execute(h.bot, order)).rejects.toThrow('bots.errors.stale');
      expect(h.ledger.orders[0].unbroadcast).toBe(true);
      expect(h.tx.send).not.toHaveBeenCalled();
    });

    it('rechecks price impact on a refreshed quote before broadcasting a signed buy', async () => {
      const h = setup(policy);
      await h.start();
      h.sign.mockImplementationOnce(async () => {
        h.smartQuote.impact = '-2.51';
        return h.tx;
      });
      await expect(h.executor.execute(h.bot, order)).rejects.toThrow('bots.errors.policy');
      expect(h.ledger.orders[0].unbroadcast).toBe(true);
      expect(h.tx.send).not.toHaveBeenCalled();
    });

    it('cancels an unsent signature if the finalized provider changes during the submission write', async () => {
      const h = setup(policy);
      await h.start();
      let changed = false;
      const identity = vi.mocked(h.overrides.identity).getMockImplementation()!;
      vi.mocked(h.overrides.identity).mockImplementation(async () => ({
        ...(await identity()),
        assertCurrent: () => {
          if (changed) throw new Error('bots.errors.stale');
        },
      }));
      h.storage.cancelUnbroadcastSubmitted = vi.fn(async (id) => cancelLocallyUnbroadcastSubmittedOrder(h.ledger, id));
      vi.mocked(h.storage.markSubmitted).mockImplementationOnce(async (id) => {
        h.ledger.orders.find((item) => item.id === id)!.status = 'submitted';
        changed = true;
      });
      await expect(h.executor.execute(h.bot, order)).rejects.toThrow('bots.errors.stale');
      expect(h.ledger.orders[0].unbroadcast).toBe(true);
      expect(h.tx.send).not.toHaveBeenCalled();
    });

    it('will not sign a caller proposal without fresh pool evidence matching the stored close', async () => {
      const h = setup(policy);
      await h.start();
      vi.mocked(h.overrides.history).mockResolvedValueOnce({
        candles: smartCandles(at).slice(1),
        missing: 1,
        denominationVerified: true,
        identity: { genesisHash: h.bot.network, denominator: h.bot.smartDenominator! },
      });
      await expect(h.executor.execute(h.bot, order)).rejects.toThrow('bots.errors.history');
      expect(h.sign).not.toHaveBeenCalled();
      expect(h.storage.reserve).not.toHaveBeenCalled();
    });
  });
});

describe('scoped live execution', () => {
  it('reserves and accounts for the exact prepared fee when the cached generic fee is too low', async () => {
    const h = liveHarness();
    h.wallet.networkFees.Swap = '1';
    await h.executor.authorize(h.bot, 'password');
    await h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: 'signal' });
    expect(h.preparePaymentInfo).toHaveBeenCalledWith(h.bot.account);
    expect(h.tx.paymentInfo).toHaveBeenCalledWith(h.bot.account);
    expect(h.tx.paymentInfo).toHaveBeenCalledTimes(2);
    expect(h.storage.reserve).toHaveBeenCalledWith(
      expect.objectContaining({ feeCodec: '100000000000000000' }),
      expect.any(Object)
    );
    expect(h.tx.send).toHaveBeenCalledOnce();
    expect(h.ledger.bots[0].portfolio.feesPaidCodec).toBe('100000000000000000');
  });
  it.each(['over ceiling', 'zero'] as const)('does not broadcast when the signed fee is %s', async (caseName) => {
    const h = liveHarness();
    await h.executor.authorize(h.bot, 'password');
    h.tx.paymentInfo
      .mockResolvedValueOnce({ partialFee: { toString: () => '100000000000000000' } })
      .mockResolvedValueOnce({ partialFee: { toString: () => (caseName === 'zero' ? '0' : '1100000000000000000') } });
    await expect(h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: 'signal' })).rejects.toThrow(
      'bots.errors.feeBudget'
    );
    expect(h.tx.paymentInfo).toHaveBeenCalledTimes(2);
    expect(h.tx.send).not.toHaveBeenCalled();
    expect(h.ledger.orders[0].status).toBe('failed');
    expect(h.ledger.orders[0].unbroadcast).toBe(true);
    expect(h.ledger.bots[0].portfolio.feesPaidCodec).toBe('0');
  });
  it('prices the signed envelope rather than trusting the cheaper prepared call', async () => {
    const h = liveHarness();
    await h.executor.authorize(h.bot, 'password');
    const signedPaymentInfo = vi.fn(async () => ({ partialFee: { toString: () => '1100000000000000000' } }));
    const signedSend = vi.fn();
    const signed = { ...h.tx, toHex: () => '0x123456', paymentInfo: signedPaymentInfo, send: signedSend };
    h.sign.mockResolvedValueOnce(signed);
    await expect(h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: 'signal' })).rejects.toThrow(
      'bots.errors.feeBudget'
    );
    expect(h.tx.paymentInfo).toHaveBeenCalledOnce();
    expect(signedPaymentInfo).toHaveBeenCalledOnce();
    expect(signedSend).not.toHaveBeenCalled();
    expect(h.ledger.orders[0].unbroadcast).toBe(true);
  });
  it('rechecks the session after an awaited signed-fee estimate', async () => {
    const h = liveHarness();
    await h.executor.authorize(h.bot, 'password');
    h.tx.paymentInfo
      .mockResolvedValueOnce({ partialFee: { toString: () => '100000000000000000' } })
      .mockImplementationOnce(async () => {
        h.settings.blockNumber = 1_000;
        return { partialFee: { toString: () => '100000000000000000' } };
      });
    await expect(h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: 'signal' })).rejects.toThrow();
    expect(h.tx.send).not.toHaveBeenCalled();
    expect(h.ledger.orders[0].unbroadcast).toBe(true);
  });

  /** 110 peak and 5% drawdown leave a 104.5 floor, independently of the opening 100 value. */
  function withDrawdown(h: ReturnType<typeof liveHarness>, input = '103.6') {
    h.bot.portfolio.holdings['0xin'] = toCodec(input, 18);
    h.bot.portfolio.initial = clone(h.bot.portfolio.holdings);
    h.bot.goal = {
      title: 'Grow the allocation',
      targetReturnPercent: '20',
      maxLossPercent: '5',
      durationMs: 3_600_000,
      lossMetric: 'drawdown',
    };
    const latest = new FPNumber(input, 36).add(new FPNumber('1', 36)).toString();
    h.bot.goalState = {
      startedAt: Date.now(),
      baselineValue: '100',
      peakValue: '110',
      lastValue: latest,
      returnPercent: new FPNumber(latest, 36).sub(new FPNumber('100', 36)).toString(),
      outcome: 'active',
    };
  }

  it.each(['103.6', '103.65'])(
    'rejects projected loss at or below the floor before reserving or signing (%s)',
    async (input) => {
      const h = liveHarness();
      withDrawdown(h, input);
      const portfolio = clone(h.bot.portfolio);
      await h.executor.authorize(h.bot, 'password');
      await expect(h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: 'signal' })).rejects.toThrow(
        'bots.errors.goalTradeCost'
      );
      expect(h.storage.reserve).not.toHaveBeenCalled();
      expect(h.sign).not.toHaveBeenCalled();
      expect(h.tx.send).not.toHaveBeenCalled();
      expect(h.ledger.bots[0].portfolio).toEqual(portfolio);
      expect(h.ledger.bots[0].goalState).toEqual(h.bot.goalState);
    }
  );

  it('admits a representable unit above the floor and retains finalized receipt accounting', async () => {
    const h = liveHarness();
    withDrawdown(h, '103.650000000000000001');
    await h.executor.authorize(h.bot, 'password');
    await h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: 'signal' });
    expect(h.tx.send).toHaveBeenCalledOnce();
    expect(h.ledger.bots[0].portfolio).toMatchObject({ trades: 1, feesPaidCodec: '100000000000000000' });
    expect(h.ledger.bots[0].portfolio.holdings['0xout']).toBe('2000000000000000000');
    expect(h.overrides.market).toHaveBeenCalledTimes(2);
  });

  it('rejects unaffordable failure fees even when successful minimum output would increase value', async () => {
    const h = liveHarness();
    withDrawdown(h);
    vi.mocked(h.overrides.market).mockImplementation(async () => ({
      timestamp: Date.now(),
      close: '2',
      feeClose: '1',
    }));
    await h.executor.authorize(h.bot, 'password');
    await expect(h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: 'signal' })).rejects.toThrow(
      'bots.errors.goalTradeCost'
    );
    expect(h.storage.reserve).not.toHaveBeenCalled();
    expect(h.sign).not.toHaveBeenCalled();
  });

  it.each(['before-sign', 'wallet-prompt', 'before-broadcast'])(
    'rejects a higher durable peak during %s without broadcasting or charging fees',
    async (phase) => {
      const h = liveHarness();
      withDrawdown(h, '103.8');
      await h.executor.authorize(h.bot, 'password');
      const portfolio = clone(h.ledger.bots[0].portfolio);
      const increasePeak = () => {
        h.ledger.bots[0].goalState!.peakValue = '110.2';
      };
      if (phase === 'before-sign')
        vi.mocked(h.overrides.block).mockImplementationOnce(async () => {
          increasePeak();
          return 42;
        });
      if (phase === 'wallet-prompt')
        h.sign.mockImplementationOnce(async () => {
          increasePeak();
          return h.tx;
        });
      if (phase === 'before-broadcast')
        vi.mocked(h.storage.markSubmitted).mockImplementationOnce(async () => {
          increasePeak();
        });
      await expect(h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: 'signal' })).rejects.toThrow(
        'bots.errors.goalTradeCost'
      );
      expect(h.sign).toHaveBeenCalledTimes(phase === 'before-sign' ? 0 : 1);
      expect(h.tx.send).not.toHaveBeenCalled();
      expect(h.ledger.bots[0].portfolio).toEqual(portfolio);
      expect(h.ledger.bots[0].goalState).toMatchObject({ peakValue: '110.2', outcome: 'active', lastValue: '104.8' });
      expect(h.ledger.orders[0].status).toBe('failed');
    }
  );

  it('persists a real market loss during a wallet prompt without inventing a trade', async () => {
    const h = liveHarness();
    withDrawdown(h, '103.8');
    await h.executor.authorize(h.bot, 'password');
    h.sign.mockImplementationOnce(async () => {
      vi.mocked(h.overrides.market).mockImplementation(async () => ({
        timestamp: Date.now(),
        close: '0.5',
        feeClose: '0.5',
      }));
      return h.tx;
    });
    await expect(h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: 'signal' })).rejects.toThrow(
      'bots.errors.goalComplete'
    );
    expect(h.tx.send).not.toHaveBeenCalled();
    expect(h.ledger.bots[0]).toMatchObject({
      status: 'paused',
      goalState: { outcome: 'loss', lastValue: '104.3', peakValue: '110' },
    });
    expect(h.ledger.bots[0].portfolio).toEqual(h.bot.portfolio);
  });

  it('rejects stale admission prices before reservation', async () => {
    const h = liveHarness();
    withDrawdown(h, '103.8');
    vi.mocked(h.overrides.market).mockImplementation(async () => ({
      timestamp: Date.now() - 5_000,
      close: '0.5',
      feeClose: '1',
    }));
    await h.executor.authorize(h.bot, 'password');
    await expect(h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: 'signal' })).rejects.toThrow(
      'bots.errors.stale'
    );
    expect(h.storage.reserve).not.toHaveBeenCalled();
    expect(h.sign).not.toHaveBeenCalled();
  });

  it.each([undefined, 'baseline'] as const)(
    'preserves legacy %s goals without additional market admission calls',
    async (lossMetric) => {
      const h = liveHarness();
      withDrawdown(h);
      h.bot.goal!.lossMetric = lossMetric;
      delete h.bot.goalState!.peakValue;
      await h.executor.authorize(h.bot, 'password');
      await h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: 'signal' });
      expect(h.overrides.market).not.toHaveBeenCalled();
      expect(h.tx.send).toHaveBeenCalledOnce();
    }
  );

  it.each([
    ['before-sign', 'time'],
    ['before-sign', 'block'],
    ['before-broadcast', 'time'],
    ['before-broadcast', 'block'],
  ])('rechecks prepared %s validity after a fresh admission observation crosses its %s limit', async (phase, limit) => {
    const h = liveHarness();
    withDrawdown(h, '103.8');
    let now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    let observations = 0;
    vi.mocked(h.overrides.market).mockImplementation(async () => {
      if (++observations === (phase === 'before-sign' ? 1 : 2)) {
        if (limit === 'time') now += 31_000;
        else h.settings.blockNumber += 10_000;
      }
      return { timestamp: now, close: '0.5', feeClose: '1' };
    });
    try {
      await h.executor.authorize(h.bot, 'password');
      await expect(h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: 'signal' })).rejects.toThrow(
        'bots.errors.intent'
      );
      expect(h.sign).toHaveBeenCalledTimes(phase === 'before-sign' ? 0 : 1);
      expect(h.tx.send).not.toHaveBeenCalled();
      expect(h.ledger.bots[0].portfolio).toEqual(h.bot.portfolio);
    } finally {
      clock.mockRestore();
    }
  });

  it('previews exact available funds minus other active bot budgets without a signer or allocation', async () => {
    const h = liveHarness();
    const other = clone(h.bot);
    other.id = 'other-bot';
    other.status = 'paused';
    other.portfolio.holdings[h.bot.assetIn.address] = '1000000000000000001';
    h.ledger.bots.push(other);
    const budget = await h.executor.previewAllocation(h.bot);
    const input = budget.assets.find((item) => item.asset.address === h.bot.assetIn.address)!;
    expect(input.requiredCodec).toBe(h.bot.portfolio.holdings[h.bot.assetIn.address]);
    expect(input.availableCodec).toBe((BigInt(input.requiredCodec) - 1000000000000000001n).toString());
    expect(budget.sufficient).toBe(false);
    expect(h.overrides.signer).not.toHaveBeenCalled();
    expect(h.overrides.acquire).not.toHaveBeenCalled();
    expect(h.storage.allocate).not.toHaveBeenCalled();
    other.status = 'stopped';
    expect((await h.executor.previewAllocation(h.bot)).sufficient).toBe(true);
  });

  it('accepts actual prepareSwap envelopes including normalized percentage strings, and rejects tampering', async () => {
    const { agent, bot } = agentHarness();
    const proposal = { action: 'buy' as const, amount: '1', reason: 'signal' };
    const prepared = await agent.prepareSwap({
      assetIn: { address: '0xin' },
      assetOut: { address: '0xout' },
      amount: '1',
      slippageTolerance: '5.0',
    });
    await expect(assertPrepared(bot, proposal, prepared, agent.status())).resolves.toBeUndefined();
    const changed = clone(prepared);
    changed.envelope.call.args.assetOut = 'attacker';
    await expect(assertPrepared(bot, proposal, changed, agent.status())).rejects.toThrow('bots.errors.intent');
    const transfer = clone(prepared);
    transfer.envelope.call.sdkCall = 'api.assets.simpleTransfer';
    await expect(assertPrepared(bot, proposal, transfer, agent.status())).rejects.toThrow('bots.errors.intent');
  });
  it('persists the signed hash before any broadcast, then credits actual finalized proceeds', async () => {
    const h = liveHarness();
    await h.executor.authorize(h.bot, 'password');
    await h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: 'signal' });
    expect(h.operations).toEqual(['reserve', 'sign', 'persist-hash', 'submitted', 'broadcast', 'settle']);
    expect(h.ledger.bots[0].portfolio.holdings['0xout']).toBe('2000000000000000000');
    expect(h.ledger.orders[0].status).toBe('confirmed');
  });
  it('rejects a sale of the output XOR fee reserve before quote preparation, signing, or broadcast', async () => {
    const h = liveHarness();
    h.bot.assetOut = XOR;
    h.bot.policy.maxTradeCodec[XOR.address] = h.bot.policy.feeBudgetCodec;
    const prepare = vi.spyOn(h.agent, 'prepareSwap');
    await h.executor.authorize(h.bot, 'password');
    await expect(h.executor.execute(h.bot, { action: 'sell', amount: '0.1', reason: 'signal' })).rejects.toThrow(
      'bots.errors.balance'
    );
    expect(prepare).not.toHaveBeenCalled();
    expect(h.sign).not.toHaveBeenCalled();
    expect(h.tx.send).not.toHaveBeenCalled();
    expect(h.ledger.orders).toEqual([]);
  });
  it('rechecks the current protected reserve after a wallet signing prompt and before broadcast', async () => {
    const h = liveHarness();
    await h.executor.authorize(h.bot, 'password');
    h.sign.mockImplementationOnce(async () => {
      h.ledger.bots[0].portfolio.holdings[XOR.address] = '50000000000000000';
      return h.tx;
    });
    await expect(h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: 'signal' })).rejects.toThrow(
      'bots.errors.balance'
    );
    expect(h.sign).toHaveBeenCalledTimes(1);
    expect(h.tx.send).not.toHaveBeenCalled();
    expect(h.ledger.bots[0].portfolio.feesPaidCodec).toBe('0');
  });
  it('stops before broadcast if consent is revoked while the wallet prompt is signing', async () => {
    const h = liveHarness();
    await h.executor.authorize(h.bot, 'password');
    h.sign.mockImplementationOnce(async () => {
      h.executor.stop(h.bot.id);
      return h.tx;
    });
    await expect(h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: '' })).rejects.toThrow(
      'bots.errors.session'
    );
    expect(h.tx.send).not.toHaveBeenCalled();
    expect(h.lock).toHaveBeenCalled();
    expect(h.ledger.orders[0].status).toBe('failed');
  });
  it('blocks changed wallet, network, and all paper-mode signing', async () => {
    const h = liveHarness();
    await expect(h.executor.authorize({ ...h.bot, mode: 'paper' })).rejects.toThrow('bots.errors.policy');
    expect(h.overrides.signer).not.toHaveBeenCalled();
    await h.executor.authorize(h.bot, 'password');
    h.wallet.address = 'other';
    await expect(h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: '' })).rejects.toThrow(
      'bots.errors.session'
    );
    expect(h.sign).not.toHaveBeenCalled();
  });
  it('does not permit a campaign member to use the ordinary single-bot unlock', async () => {
    const h = liveHarness();
    h.bot.discoveryCampaignId = 'reviewed-campaign';
    h.bot.policy.sessionDurationMs = 14 * 24 * 60 * 60_000;
    await expect(h.executor.authorize(h.bot, 'password')).rejects.toThrow('bots.errors.policy');
    expect(h.overrides.signer).not.toHaveBeenCalled();
    expect(h.storage.allocate).not.toHaveBeenCalled();
  });
  it('shares one decoded wallet grant across two campaign bots until both are stopped', async () => {
    const h = liveHarness();
    const network = `0x${'d'.repeat(64)}`;
    const originalStatus = h.agent.status();
    vi.spyOn(h.agent, 'status').mockImplementation(() => ({
      ...originalStatus,
      wallet: { ...originalStatus.wallet, source: 'sora' },
      node: { ...originalStatus.node, genesisHash: network },
    }));
    h.bot.network = network;
    h.bot.status = 'paused';
    h.bot.sessionExpiresAt = 0;
    h.bot.discoveryCampaignId = 'reviewed-campaign';
    h.bot.policy.sessionDurationMs = 14 * 24 * 60 * 60_000;
    const second = clone(h.bot);
    second.id = 'bot-2';
    h.ledger.bots = [clone(h.bot), second];
    const now = Date.now();
    const campaign = createDiscoveryCampaign(
      'reviewed-campaign',
      h.ledger.bots,
      {
        network,
        blockHash: `0x${'a'.repeat(64)}`,
        blockNumber: 100,
        timestampMs: now - 1000,
        denominator: '1000000000000000000',
        values: Object.fromEntries(
          h.ledger.bots.map((bot) => [
            bot.id,
            {
              currentOutputCodec: '10000000000000000000',
              holdOutputCodec: '10000000000000000000',
              capitalXorCodec: '11000000000000000000',
            },
          ])
        ),
      },
      '22000000000000000000',
      { [h.bot.id]: '5', [second.id]: '5' },
      now
    );
    h.storage.createCampaign = vi.fn();
    h.storage.listCampaigns = vi.fn(async () => [clone(campaign)]);
    h.storage.grantCampaign = vi.fn(async (_id, at) => {
      grantDiscoveryCampaign(campaign, h.ledger.bots, at);
      return clone(campaign);
    });
    h.storage.pauseCampaign = vi.fn(async () => {
      campaign.status = 'paused';
      delete campaign.grant;
    });
    h.storage.closeCampaign = vi.fn();
    h.storage.recordCampaignMark = vi.fn();
    vi.mocked(h.storage.allocate).mockImplementation(async (bot) => {
      h.ledger.bots = h.ledger.bots.map((item) => (item.id === bot.id ? clone(bot) : item));
    });
    const executor = createBotLiveExecutor(h.storage, h.agent, {
      ...h.overrides,
      balances: async () => ({ '0xin': '20000000000000000000', '0xout': '0', [XOR.address]: '2000000000000000000' }),
    });
    bots.push(executor);
    await executor.authorizeCampaign(campaign.id, 'password');
    expect(h.overrides.signer).toHaveBeenCalledTimes(1);
    executor.stop(h.bot.id);
    expect(h.lock).not.toHaveBeenCalled();
    const otherTab = createBotLiveExecutor(h.storage, h.agent, h.overrides);
    bots.push(otherTab);
    await otherTab.stopCampaign(campaign.id);
    await vi.waitFor(() => expect(h.lock).toHaveBeenCalledTimes(1));
  });
  it('stops a campaign order before signing when a new finalized mark breaches drawdown', async () => {
    const h = campaignLiveHarness();
    await h.executor.authorizeCampaign(h.campaign.id, 'password');
    // The scheduler has not yet observed block 101; the order admission must.
    h.campaignMark.mockResolvedValueOnce(h.nextMark('9400000000000000000'));
    await expect(h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: 'signal' })).rejects.toThrow(
      'bots.errors.goalComplete'
    );
    expect(h.storage.recordCampaignMark).toHaveBeenCalledTimes(1);
    expect(h.campaign.progress[h.bot.id].outcome).toBe('loss');
    expect(h.ledger.bots[0].status).toBe('paused');
    expect(h.sign).not.toHaveBeenCalled();
    expect(h.storage.reserve).not.toHaveBeenCalled();
  });
  it('checks drawdown again after signing and cancels the unbroadcast order on a new loss', async () => {
    const h = campaignLiveHarness();
    await h.executor.authorizeCampaign(h.campaign.id, 'password');
    h.campaignMark
      .mockResolvedValueOnce(h.nextMark('10000000000000000000', 101))
      .mockResolvedValueOnce(h.nextMark('9400000000000000000', 102));
    await expect(h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: 'signal' })).rejects.toThrow(
      'bots.errors.goalComplete'
    );
    expect(h.campaignMark).toHaveBeenCalledTimes(2);
    expect(h.sign).toHaveBeenCalledTimes(1);
    expect(h.tx.send).not.toHaveBeenCalled();
    expect(h.campaign.progress[h.bot.id].outcome).toBe('loss');
    expect(h.ledger.orders[0].status).toBe('failed');
  });
  it.each(['stale', 'unavailable'] as const)(
    'pauses the campaign without signing when the finalized mark is %s',
    async (failure) => {
      const h = campaignLiveHarness();
      await h.executor.authorizeCampaign(h.campaign.id, 'password');
      if (failure === 'stale') {
        h.campaignMark.mockResolvedValueOnce({
          ...h.nextMark('10000000000000000000'),
          timestampMs: Date.now() - 61_000,
        });
      } else h.campaignMark.mockRejectedValueOnce(new Error('bots.errors.stale'));
      await expect(h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: 'signal' })).rejects.toThrow(
        'bots.errors.stale'
      );
      expect(h.storage.pauseCampaign).toHaveBeenCalledWith(h.campaign.id);
      expect(h.campaign.status).toBe('paused');
      expect(h.sign).not.toHaveBeenCalled();
      expect(h.storage.reserve).not.toHaveBeenCalled();
    }
  );
  it('fails closed on signed-hash storage failure and retains uncertain submissions for reconciliation', async () => {
    const h = liveHarness();
    await h.executor.authorize(h.bot, 'password');
    vi.mocked(h.storage.markSigned).mockRejectedValueOnce(new Error('bots.errors.storage'));
    await expect(h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: '' })).rejects.toThrow(
      'bots.errors.storage'
    );
    expect(h.tx.send).not.toHaveBeenCalled();
    await h.executor.authorize(h.ledger.bots[0], 'password');
    h.tx.send.mockRejectedValueOnce(new Error('disconnected'));
    await expect(h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: '' })).rejects.toThrow('disconnected');
    expect(h.ledger.orders[1].status).toBe('submitted');
    await h.executor.reconcile(h.bot);
    expect(h.ledger.orders[1].status).toBe('submitted');
    vi.mocked(h.overrides.receipt).mockResolvedValueOnce({
      success: true,
      outputCodec: '2000000000000000000',
      actualFeeCodec: '100000000000000000',
      finalized: {
        blockHash: `0x${'2'.repeat(64)}`,
        blockNumber: 43,
        extrinsicIndex: 0,
        txHash: h.ledger.orders[1].txHash!,
        signedEnvelopeDigest: h.ledger.orders[1].signedEnvelopeDigest!,
      },
    });
    await h.executor.reconcile(h.bot);
    expect(h.ledger.orders[1].status).toBe('confirmed');
  });
  it('cancels a proven local pre-send submission when the grant is revoked during its durable mark', async () => {
    const h = liveHarness();
    await h.executor.authorize(h.bot, 'password');
    h.storage.cancelUnbroadcastSubmitted = vi.fn(async (id) => {
      const order = h.ledger.orders.find((item) => item.id === id)!;
      order.status = 'signed';
      settleOrder(h.ledger, id, { success: false, outputCodec: '0', actualFeeCodec: '0', unbroadcast: true });
    });
    h.storage.markBroadcastAttempted = vi.fn();
    vi.mocked(h.storage.markSubmitted).mockImplementationOnce(async (id) => {
      h.ledger.orders.find((item) => item.id === id)!.status = 'submitted';
      h.executor.stop(h.bot.id);
    });
    await expect(h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: '' })).rejects.toThrow(
      'bots.errors.session'
    );
    expect(h.tx.send).not.toHaveBeenCalled();
    expect(h.storage.markBroadcastAttempted).not.toHaveBeenCalled();
    expect(h.storage.cancelUnbroadcastSubmitted).toHaveBeenCalledWith(h.ledger.orders[0].id);
    expect(h.ledger.orders[0].status).toBe('failed');
  });
  it('preserves a rejected reservation error and never signs an unreserved order', async () => {
    const h = liveHarness();
    await h.executor.authorize(h.bot, 'password');
    vi.mocked(h.storage.reserve).mockRejectedValueOnce(new Error('bots.errors.balance'));
    await expect(h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: '' })).rejects.toThrow(
      'bots.errors.balance'
    );
    expect(h.sign).not.toHaveBeenCalled();
    expect(h.storage.settle).not.toHaveBeenCalled();
  });
  it('cancels an authorization that was still awaiting wallet access when Stop was pressed', async () => {
    const h = liveHarness();
    vi.mocked(h.overrides.signer).mockImplementationOnce(async () => {
      h.executor.stop(h.bot.id);
      return { sign: h.sign, lock: h.lock } as never;
    });
    await expect(h.executor.authorize(h.bot, 'password')).rejects.toThrow('bots.errors.session');
    expect(h.storage.allocate).not.toHaveBeenCalled();
    expect(h.lock).toHaveBeenCalled();
  });
  it('rejects changed call bytes, and never lets the private signer authorize a transfer', async () => {
    const h = liveHarness();
    await h.executor.authorize(h.bot, 'password');
    h.tx.method.method = 'transfer';
    await expect(h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: '' })).rejects.toThrow(
      'bots.errors.intent'
    );
    expect(h.sign).not.toHaveBeenCalled();
    expect(h.tx.send).not.toHaveBeenCalled();
  });
  it('holds one lifetime account lease for multiple bots and rejects another tab before unlocking', async () => {
    const h = liveHarness();
    await h.executor.authorize(h.bot, 'password');
    await h.executor.authorize({ ...h.bot, id: 'bot-2' }, 'password');
    expect(h.overrides.acquire).toHaveBeenCalledTimes(1);
    h.executor.stop(h.bot.id);
    expect(h.release).not.toHaveBeenCalled();
    h.executor.stop('bot-2');
    expect(h.release).toHaveBeenCalledTimes(1);
    vi.mocked(h.overrides.acquire).mockRejectedValueOnce(new Error('bots.errors.busy'));
    await expect(h.executor.authorize(h.bot, 'password')).rejects.toThrow('bots.errors.busy');
    expect(h.overrides.signer).toHaveBeenCalledTimes(2);
  });
  it('holds one lease when the same wallet uses different SS58 prefixes', async () => {
    const h = liveHarness();
    const account69 = encodeAddress(new Uint8Array(32).fill(17), 69);
    const account42 = encodeAddress(new Uint8Array(32).fill(17), 42);
    h.bot.account = account69;
    h.ledger.bots[0].account = account69;
    h.wallet.address = account42;
    await h.executor.authorize(h.bot, 'password');
    await h.executor.authorize({ ...h.bot, id: 'bot-2', account: account42 }, 'password');
    expect(h.overrides.acquire).toHaveBeenCalledTimes(1);
    expect(h.overrides.acquire).toHaveBeenCalledWith(`${h.bot.network}:${account69}`);
    h.executor.stop(h.bot.id);
    expect(h.release).not.toHaveBeenCalled();
    h.executor.stop('bot-2');
    expect(h.release).toHaveBeenCalledTimes(1);
  });
  it('revokes sessions on pagehide but permits a new consent after Safari restores the page', async () => {
    const h = liveHarness();
    await h.executor.authorize(h.bot, 'password');
    window.dispatchEvent(new Event('pagehide'));
    expect(h.lock).toHaveBeenCalled();
    await h.executor.authorize(h.ledger.bots[0], 'password');
    expect(h.overrides.signer).toHaveBeenCalledTimes(2);
  });
});

describe('finalized event accounting', () => {
  it('settles deferred native XOR fees once after gross XOR output while protecting the unspent reserve', () => {
    const bot = executionBot();
    bot.assetIn = KUSD;
    bot.assetOut = XOR;
    bot.policy.maxTradeCodec = { [KUSD.address]: '10000000000000000000', [XOR.address]: '1000000000000000000' };
    bot.portfolio.initial = { [KUSD.address]: '10000000000000000000', [XOR.address]: '1000000000000000000' };
    bot.portfolio.holdings = { ...bot.portfolio.initial };
    const order = {
      ...executionOrder(),
      inputAsset: KUSD.address,
      inputCodec: '3000000000000000000',
      outputAsset: XOR.address,
      minOutputCodec: '220000000000000000',
    };
    const ledger = { bots: [bot], orders: [] as BotOrder[] };
    reserveOrder(ledger, order, bot.portfolio.holdings);
    const settlement = parseBotReceipt(
      order,
      [
        event('liquidityProxy', 'Exchange', [
          bot.account,
          '0',
          KUSD.address,
          XOR.address,
          order.inputCodec,
          '230000000000000000',
        ]),
        // SORA's non-wip event contains account and fee; this fee may follow dispatch.
        event('xorFee', 'FeeWithdrawn', [bot.account, '91000000000000000']),
        event('transactionPayment', 'TransactionFeePaid', [bot.account, '91000000000000000', '0']),
        event('system', 'ExtrinsicSuccess', []),
      ],
      0
    );
    expect(settlement).toEqual({
      success: true,
      outputCodec: '230000000000000000',
      actualFeeCodec: '91000000000000000',
    });
    settleOrder(ledger, order.id, settlement);
    expect(bot.portfolio.holdings).toEqual({
      [KUSD.address]: '7000000000000000000',
      [XOR.address]: '1139000000000000000',
    });
    expect(bot.portfolio.feesPaidCodec).toBe('91000000000000000');
    expect(bot.portfolio.trades).toBe(1);
    expect(remainingFeeReserveCodec(bot)).toBe('909000000000000000');
    expect(spendableHoldingCodec(bot, XOR.address)).toBe('230000000000000000');
    expect(() => assertTradeFunds(bot, XOR.address, '230000000000000001')).toThrow('bots.errors.balance');
    const settled = clone(ledger);
    settleOrder(ledger, order.id, settlement);
    expect(ledger).toEqual(settled);
  });
  it('checks caller, pair, input, fee asset, and extrinsic phase before crediting proceeds', () => {
    const order = executionOrder();
    expect(parseBotReceipt(order, receipts(), 0)).toEqual({
      success: true,
      outputCodec: '2000000000000000000',
      actualFeeCodec: '100000000000000000',
    });
    expect(() => parseBotReceipt(order, receipts(), 1)).toThrow('bots.errors.receipt');
    const wrong = receipts();
    wrong[1].event.data[0] = 'other';
    expect(() => parseBotReceipt(order, wrong, 0)).toThrow('bots.errors.receipt');
    expect(() => parseBotReceipt(order, receipts().slice(1), 0)).toThrow('bots.errors.receipt');
  });
  it('accounts for failed extrinsic fees without manufacturing swap output', () => {
    expect(parseBotReceipt(executionOrder(), [receipts()[0], event('system', 'ExtrinsicFailed', [])], 0)).toEqual({
      success: false,
      outputCodec: '0',
      actualFeeCodec: '100000000000000000',
    });
  });
});

describe('explicit protocol boundary before legacy execution', () => {
  it.each([{ goalExecution: null }, { goalExecution: undefined }, { exactGoalState: null }])(
    'rejects an explicit marker before preview, wallet access or a legacy order',
    async (marker) => {
      const h = liveHarness();
      const supplied = { ...h.bot, ...marker };
      await expect(h.executor.previewAllocation(supplied)).rejects.toThrow('bots.errors.policy');
      await expect(h.executor.authorize(supplied, 'password')).rejects.toThrow('bots.errors.policy');
      await expect(h.executor.execute(supplied, { action: 'buy', amount: '1', reason: 'signal' })).rejects.toThrow(
        'bots.errors.policy'
      );
      expect(h.overrides.signer).not.toHaveBeenCalled();
      expect(h.storage.allocate).not.toHaveBeenCalled();
      expect(h.storage.reserve).not.toHaveBeenCalled();
      expect(h.storage.saveBot).not.toHaveBeenCalled();
      expect(h.tx.send).not.toHaveBeenCalled();
    }
  );

  it('does not let a caller strip the stored protocol marker before wallet authorization', async () => {
    const h = liveHarness();
    Object.assign(h.ledger.bots[0], { goalExecution: { protocol: 'finalized-xyk-goal-v1' } });
    await expect(h.executor.authorize(h.bot, 'password')).rejects.toThrow('bots.errors.policy');
    await expect(h.executor.reconcile(h.bot)).rejects.toThrow('bots.errors.policy');
    expect(h.overrides.signer).not.toHaveBeenCalled();
    expect(h.overrides.receipt).not.toHaveBeenCalled();
    expect(h.storage.allocate).not.toHaveBeenCalled();
  });

  it('cannot reconcile a new-protocol pending order through legacy estimated accounting', async () => {
    const h = liveHarness();
    h.ledger.orders.push({ ...executionOrder(), goalExecution: null } as BotOrder);
    await expect(h.executor.reconcile(h.bot)).rejects.toThrow('bots.errors.policy');
    expect(h.overrides.receipt).not.toHaveBeenCalled();
    expect(h.storage.settle).not.toHaveBeenCalled();
    expect(h.release).toHaveBeenCalledOnce();
  });
});

describe('continued live runs', () => {
  it('keeps the saved end of a continued run and never extends it past a fresh grant', async () => {
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now);
    try {
      const h = liveHarness();
      const fresh = now + h.bot.policy.sessionDurationMs;
      await h.executor.authorize(h.bot, 'password', { endsAt: now + 600_000 });
      expect(h.ledger.bots[0].sessionExpiresAt).toBe(now + 600_000);
      h.executor.stop(h.bot.id);
      await h.executor.authorize(h.bot, 'password', { endsAt: fresh + 86_400_000 });
      expect(h.ledger.bots[0].sessionExpiresAt).toBe(fresh);
      h.executor.stop(h.bot.id);
      // Without an end, a start is a new run of the reviewed length.
      await h.executor.authorize(h.bot, 'password');
      expect(h.ledger.bots[0].sessionExpiresAt).toBe(fresh);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('refuses a run whose saved end has passed before any wallet access', async () => {
    const h = liveHarness();
    for (const endsAt of [Date.now() - 1, Number.NaN]) {
      await expect(h.executor.authorize(h.bot, 'password', { endsAt })).rejects.toThrow('bots.errors.session');
    }
    expect(h.overrides.signer).not.toHaveBeenCalled();
    expect(h.storage.allocate).not.toHaveBeenCalled();
    expect(h.release).toHaveBeenCalled();
  });
});
