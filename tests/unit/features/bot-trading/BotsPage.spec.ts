import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computed, nextTick, ref } from 'vue';
import { createMemoryHistory, createRouter, type Router } from 'vue-router';
import { botTradingRoutes } from '@/features/bot-trading/routes';
import messages from '@/lang/en.json';

import type { BotAiClient } from '@/features/bot-trading/ai';
import type { BotAiModel } from '@/features/bot-trading/ai-models';
import type { BotAsset, BotDefinition, BotOrder, BotResearchSnapshot } from '@/features/bot-trading/types';
import BotsPage from '@/features/bot-trading/pages/BotsPage.vue';
import { AUTOPILOT_IMPACT_PREFLIGHT_MESSAGE, isAutopilotErrorKey } from '@/features/bot-trading/autopilot-diagnostics';
import * as autopilotExposure from '@/features/bot-trading/autopilot-exposure';
import * as launch from '@/features/bot-trading/smart-launch';
import { quantResearchSettings, quantStrategy, type QuantDeployPayload } from '@/features/bot-trading/quant-deploy';
import { normalizeStudioState, studioCandidate, STUDIO_SMART_RECIPE } from '@/features/bot-trading/quant-studio';
import { createResearchBot } from '@/features/bot-trading/research';
import {
  PAIR_ASSETS,
  PAIR_IMPACT_PERCENT,
  PAIR_LAST_ENTRY_MS,
  PAIR_MAX_ORDER_XOR,
  pairStrategy,
} from '@/features/bot-trading/pair-policy';
import { PAIR_FIRST_ENTRY_HOURS, PAIR_MARGIN_BPS, PAIR_MIN_ORDER, PAIR_WINDOW } from '@/features/bot-trading/pair-rule';
import { goalStorageBot, goalStorageOrder, GOAL_TEST_START } from './goal-storage-fixtures';
import { smartExecutionBot } from './smart-execution-fixtures';
import { DAI, KUSD, XOR } from '@/lib/substrate/sdk/assets/consts';
import {
  copyAutopilotTrainingWatchDiagnostics,
  copyAutopilotWatchFailure,
  writeAutopilotWatchCheckpoint,
  type AutopilotWatchCheckpoint,
} from '@/features/bot-trading/autopilot-watch-checkpoint';

const mocks = vi.hoisted(() => ({
  translate: vi.fn((key: string) => key),
  controller: null as unknown,
  connect: vi.fn(),
  connection: null as unknown,
  loadFees: vi.fn(),
  clearFees: vi.fn(),
  loadHistory: vi.fn(),
  clearHistory: vi.fn(),
  createAi: vi.fn(),
  runs: null as unknown as {
    items: { value: Array<{ id: string; state: string }> };
    busy: { value: boolean };
    failure: { value: null };
    stateOf: (item: BotDefinition) => string;
    pause: ReturnType<typeof vi.fn>;
    resume: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
  },
}));
vi.mock('@polkadot/util-crypto', async (original) => ({
  ...(await original<typeof import('@polkadot/util-crypto')>()),
  decodeAddress: () => new Uint8Array(),
  cryptoWaitReady: async () => true,
}));

vi.mock('@/features/bot-trading/ai', async (original) => ({
  ...(await original<typeof import('@/features/bot-trading/ai')>()),
  createBotAiClient: mocks.createAi,
}));
vi.mock('@/features/bot-trading/controller', () => ({ useBotTrading: () => mocks.controller }));
/** The shared run host, rebuilt from the mocked controller with the real run-state rules. */
vi.mock('@/features/bot-trading/runs', async () => {
  const { computed, ref } = await import('vue');
  const { botRunState, LISTED_RUN_STATES } = await import('@/features/bot-trading/run-continuity');
  return {
    useBotRuns: () => {
      const trading = mocks.controller as {
        bots: { value: BotDefinition[] };
        busy: { value: boolean };
        sessionActiveIds: { value: string[] };
        walletConnected: { value: boolean };
        externalWallet: { value: boolean };
      };
      const stateOf = (item: BotDefinition) =>
        botRunState(item, {
          now: Date.now(),
          active: new Set(trading.sessionActiveIds.value),
          elsewhere: new Set<string>(),
          wallet: {
            connected: trading.walletConnected.value,
            address: 'account',
            external: trading.externalWallet.value,
          },
        });
      const items = computed(() =>
        trading.bots.value
          .filter((item) => LISTED_RUN_STATES.has(stateOf(item)))
          .map((item) => ({
            id: item.id,
            name: item.name,
            mode: item.mode,
            assetIn: item.assetIn.symbol,
            assetOut: item.assetOut.symbol,
            state: stateOf(item),
            endsAt: item.sessionExpiresAt || null,
            returnPercent: null,
            account: item.account,
            needsPassword: item.mode === 'live' && !trading.externalWallet.value,
          }))
      );
      mocks.runs = {
        items,
        busy: trading.busy,
        failure: ref(null),
        pause: vi.fn(),
        resume: vi.fn(),
        stop: vi.fn(),
        stateOf,
      };
      return mocks.runs;
    },
  };
});
vi.mock('@/features/bot-trading/research-fees', () => ({
  createResearchFeeLoader: () => ({ load: mocks.loadFees, clear: mocks.clearFees }),
}));
vi.mock('@/features/bot-trading/playground-history', () => ({
  createPlaygroundHistoryLoader: () => ({ load: mocks.loadHistory, clear: mocks.clearHistory }),
}));
vi.mock('@/features/bot-trading/autopilot-history', () => ({
  createAutopilotHistoryLoader: () => ({ load: mocks.loadHistory, clear: vi.fn() }),
  createAutopilotHistoryReadinessReader: () => vi.fn(async () => null),
}));
vi.mock('@/composables/useTranslation', () => ({ useTranslation: () => ({ t: mocks.translate }) }));
const swapStore = vi.hoisted(() => ({ setTokenFromAddress: vi.fn(), setTokenToAddress: vi.fn() }));
vi.mock('@/features/swap/stores/useSwapStore', async (original) => ({
  ...(await original<typeof import('@/features/swap/stores/useSwapStore')>()),
  useSwapStore: () => swapStore,
}));
vi.mock('@/stores/wallet', async (original) => ({
  ...(await original<typeof import('@/stores/wallet')>()),
  useWalletStore: () => ({ whitelistIdsBySymbol: {} }),
}));
vi.mock('@/composables/useInternalConnect', () => ({
  useInternalConnect: () => ({ connectSoraWallet: mocks.connect, ...(mocks.connection as object) }),
}));

/** Minimal precise portfolio with a real distinction between paper and live execution. */
function bot(mode: 'paper' | 'live' = 'paper'): BotDefinition {
  return {
    version: 1,
    id: 'bot-1',
    name: 'XOR accumulator',
    mode,
    status: 'idle',
    account: 'account',
    network: 'main',
    assetIn: { address: 'xor', symbol: 'XOR', decimals: 18 },
    assetOut: { address: 'val', symbol: 'VAL', decimals: 18 },
    strategy: {
      kind: 'dca',
      amount: '1',
      intervalMs: 3_600_000,
      threshold: '1',
      direction: 'below',
      fastWindow: 5,
      slowWindow: 20,
      prompt: '',
    },
    policy: {
      maxTradeCodec: { xor: '1000000000000000000', val: '1000000000000000000' },
      slippagePercent: '0.5',
      maxPriceImpactPercent: '3',
      feeAsset: { address: 'xor', symbol: 'XOR', decimals: 18 },
      feeBudgetCodec: '1000000000000000000',
      sessionDurationMs: 3_600_000,
    },
    portfolio: {
      initial: { xor: '100000000000000000000', val: '0' },
      holdings: { xor: '100000000000000000000', val: '0' },
      feesPaidCodec: '0',
      trades: 0,
    },
    state: { lastEvaluatedAt: 0, lastTradeAt: 0 },
    provider: 'openai',
    model: 'test-model',
    endpoint: '',
    createdAt: 0,
    sessionExpiresAt: 0,
    activity: [],
    equity: [],
    apiUsage: { inputTokens: 0, outputTokens: 0, requests: 0 },
  };
}

/** Mock the controller boundary so component tests never access networks or wallet keys. */
function controller(initial: BotDefinition[] = []) {
  const bots = ref(initial);
  const selectedId = ref(initial[0]?.id || '');
  const selectedBot = computed(() => bots.value.find((item) => item.id === selectedId.value) || null);
  return {
    bots,
    selectedId,
    selectedBot,
    readGoalOrders: vi.fn(async (_id: string): Promise<BotOrder[]> => []),
    assets: ref([bot().assetIn, bot().assetOut]),
    loading: ref(false),
    busy: ref(false),
    error: ref(''),
    chartCandles: ref([]),
    backtestResult: ref(null),
    walletConnected: ref(true),
    externalWallet: ref(false),
    connectionIdentity: ref('review-connection'),
    readConnectionIdentity: vi.fn(() => 'review-connection'),
    readNetworkIdentity: vi.fn(() => 'review-network'),
    readWalletFunding: vi.fn(async (assetInAddress: string) => ({
      assetInAddress,
      assetInCodec: '9102677405771664461',
      xorCodec: '119868161609067204',
    })),
    prepareLiveBot: vi.fn(async (template: BotDefinition, research: BotResearchSnapshot) => ({
      ...JSON.parse(JSON.stringify(template)),
      id: 'review-bot',
      mode: 'live',
      research,
    })),
    saveLiveBot: vi.fn(async (draft: BotDefinition) => {
      bots.value.push(draft);
      selectedId.value = draft.id;
      return draft.id;
    }),
    discardLiveReview: vi.fn(),
    previewLiveFunding: vi.fn(async () => ({
      sufficient: true,
      assets: [
        { asset: bot().assetIn, requiredCodec: '100000000000000000000', availableCodec: '200000000000000000000' },
      ],
    })),
    providerConnectedIds: ref<string[]>([]),
    sessionActiveIds: ref<string[]>([]),
    initialize: vi.fn().mockResolvedValue(undefined),
    selectBot: vi.fn((id: string) => {
      selectedId.value = id;
    }),
    createBot: vi.fn().mockResolvedValue(undefined),
    createPaperBot: vi.fn().mockResolvedValue(undefined),
    updateBot: vi.fn().mockResolvedValue(undefined),
    resetGoal: vi.fn().mockResolvedValue(undefined),
    startBot: vi.fn().mockResolvedValue(undefined),
    pauseBot: vi.fn().mockResolvedValue(undefined),
    stopBot: vi.fn().mockResolvedValue(undefined),
    deleteBot: vi.fn().mockResolvedValue(undefined),
    backtestBot: vi.fn().mockResolvedValue(undefined),
    connectProviderClient: vi.fn().mockResolvedValue(undefined),
    exportBot: vi.fn(),
    suggestStrategy: vi.fn().mockResolvedValue({ ...bot().strategy, kind: 'threshold', threshold: '2' }),
  };
}

let router: Router;
const render = (attachTo?: HTMLElement) =>
  mount(BotsPage, {
    attachTo,
    global: {
      plugins: [router],
      renderStubDefaultSlot: true,
      stubs: {
        Teleport: true,
        BotPlayground: true,
        StrategyLab: true,
        QuantCommandCenter: {
          name: 'QuantCommandCenter',
          props: ['assets', 'loadFees', 'loadHistory', 'busy'],
          template: '<div><slot name="availability" /><slot /></div>',
        },
      },
    },
  });

describe('BotsPage', () => {
  let state: ReturnType<typeof controller>;
  let client: BotAiClient;
  beforeEach(async () => {
    router = createRouter({
      history: createMemoryHistory(),
      routes: botTradingRoutes.map(({ path, name, redirect }) =>
        redirect ? { path, redirect } : { path, name, component: {} }
      ),
    });
    await router.push('/bots/lab');
    await router.isReady();
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    state = controller();
    mocks.controller = state;
    mocks.connection = { isLoggedIn: ref(true), soraAddress: ref('account'), isSoraAccountDialogVisible: ref(false) };
    mocks.connect.mockReset().mockImplementation(() => {
      (
        mocks.connection as { isSoraAccountDialogVisible: ReturnType<typeof ref<boolean>> }
      ).isSoraAccountDialogVisible.value = true;
    });
    mocks.loadFees.mockReset();
    mocks.loadHistory.mockReset();
    client = {
      listModels: vi.fn().mockResolvedValue([
        { id: 'current-model', name: 'Current account model', createdAt: 2 },
        { id: 'other-model', name: 'Other account model', createdAt: 1 },
      ]),
      selectModel: vi.fn(),
      disconnect: vi.fn(),
      propose: vi.fn(),
      suggest: vi.fn(),
    };
    mocks.translate.mockReset().mockImplementation((key: string) => key);
    mocks.createAi.mockReset().mockReturnValue(client);
  });
  afterEach(() => {
    sessionStorage.clear();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('measures a paid Smart bid failure only in the selected wallet activity', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
    const at = Date.now() - 60_000;
    const bot = smartExecutionBot(at);
    bot.strategy.quotePolicy = 'smart-v22';
    bot.account = 'account';
    const order: BotOrder = {
      id: 'miss',
      intentId: 'first',
      botId: bot.id,
      network: bot.network,
      account: bot.account,
      status: 'failed',
      inputAsset: bot.assetIn.address,
      inputCodec: '1000000000000000000',
      outputAsset: bot.assetOut.address,
      minOutputCodec: '2000000000000000001',
      outputCodec: '0',
      feeAsset: bot.policy.feeAsset.address,
      feeCodec: '100000000000000000',
      actualFeeCodec: '99999999999999999',
      createdAt: at,
      signedAtBlock: 14,
      signedEnvelopeDigest: 'a'.repeat(64),
      signedCallHex: '0x123456',
      txHash: '0x' + 'b'.repeat(64),
      finalized: { blockHash: '0x' + 'c'.repeat(64), blockNumber: 15, extrinsicIndex: 1 },
    };
    bot.activity = [
      { id: order.id, txHash: order.txHash, kind: 'error', message: 'bots.errors.transaction', timestamp: at + 30_000 },
    ];
    const storage = await import('@/features/bot-trading/storage');
    const reader = storage.createBotStorage();
    reader.listOrders = vi.fn(async () => [order]);
    vi.spyOn(storage, 'createBotStorage').mockReturnValue(reader);
    const chain = await import('@/features/bot-trading/latency/chain');
    const blocks = Promise.withResolvers<{ headAt: number; includedAt: number }>();
    const read = vi.spyOn(chain, 'readBidBlocks').mockReturnValue(blocks.promise);
    state = controller([bot]);
    mocks.controller = state;
    await router.push('/bots/my-bots');
    const wrapper = render();
    // The activity reader loads the eligibility rules lazily before requesting chain evidence.
    await vi.dynamicImportSettled();
    expect(read).toHaveBeenCalledExactlyOnceWith(order);
    expect(wrapper.find('[data-testid="bid-delay"]').exists()).toBe(false);
    blocks.resolve({ headAt: at, includedAt: at + 6000 });
    await flushPromises();
    expect(wrapper.get('[data-testid="bid-delay"]').text()).toContain('bots.bidInclusionDelay');
    expect(mocks.translate).toHaveBeenCalledWith('bots.bidInclusionDelay', { duration: expect.stringContaining('6') });
    expect(read).toHaveBeenCalledExactlyOnceWith(order);
    state.walletConnected.value = false;
    await flushPromises();
    expect(wrapper.find('[data-testid="bid-delay"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('loads only selected exact order evidence and discards an older asynchronous reply', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(GOAL_TEST_START);
    const first = goalStorageBot('first');
    const second = goalStorageBot('second');
    state = controller([first, second]);
    mocks.controller = state;
    const pending = new Map<string, (orders: BotOrder[]) => void>();
    state.readGoalOrders.mockImplementation((id) => new Promise((resolve) => pending.set(id, resolve)));
    await router.push('/bots/my-bots');
    const wrapper = render();
    await flushPromises();
    expect(state.readGoalOrders).toHaveBeenCalledTimes(1);
    expect(state.readGoalOrders).toHaveBeenLastCalledWith(first.id);
    state.selectedId.value = second.id;
    await flushPromises();
    expect(state.readGoalOrders).toHaveBeenLastCalledWith(second.id);
    pending.get(second.id)!([goalStorageOrder(second)]);
    await flushPromises();
    expect(wrapper.get('[data-testid="goal-status"]').text()).toBe('bots.goals.exact.pending');
    pending.get(first.id)!([]);
    await flushPromises();
    expect(wrapper.get('[data-testid="goal-status"]').text()).toBe('bots.goals.exact.pending');
    expect(wrapper.get('[data-testid="goal-net-value"]').text()).toBe('—');
    expect(state.startBot).not.toHaveBeenCalled();
    expect(state.prepareLiveBot).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('shows Smart setup below the study, keeps AI drafts behind the header toggle and links to Advanced', async () => {
    await router.push('/bots');
    const wrapper = render(document.body);
    expect(wrapper.get('[data-testid="smart-launch"]').isVisible()).toBe(true);
    const art = wrapper.get('[data-testid="smart-launch"] .glass-art');
    expect(art.isVisible()).toBe(true);
    expect(art.element.closest('details')).toBeNull();
    const toggle = wrapper.get('[data-testid="bots-ai-toggle"]');
    expect(toggle.attributes('aria-controls')).toBe(wrapper.get('[data-testid="bots-ai-tools"]').attributes('id'));
    expect(toggle.attributes('aria-expanded')).toBe('false');
    expect(wrapper.get('[data-testid="autopilot-go"]').isVisible()).toBe(false);
    await toggle.trigger('click');
    expect(toggle.attributes('aria-expanded')).toBe('true');
    expect(wrapper.get('[data-testid="autopilot-go"]').isVisible()).toBe(true);
    expect(wrapper.get('[data-testid="autopilot-capital"]').isVisible()).toBe(true);
    expect(wrapper.get('[data-testid="autopilot-asset-out"]').isVisible()).toBe(true);
    const capital = wrapper.get<HTMLInputElement>('[data-testid="autopilot-capital"]');
    await capital.setValue('25');
    await toggle.trigger('click');
    expect(capital.isVisible()).toBe(false);
    await toggle.trigger('click');
    expect(capital.element.value).toBe('25');
    expect(wrapper.find('[data-testid="create-goal"]').exists()).toBe(false);
    expect(wrapper.findComponent({ name: 'StrategyLab' }).exists()).toBe(false);
    await wrapper.get('[data-testid="bots-advanced"]').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.params.section).toBe('lab');
    expect(wrapper.find('[data-testid="smart-launch"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="create-goal"]').isVisible()).toBe(true);
    expect(state.startBot).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('links the main view to My Bots with a saved-bot count and to the advanced tools', async () => {
    await router.push('/bots');
    const empty = render();
    expect(empty.get('[data-testid="bots-my-bots"]').text()).toBe('bots.yourBots');
    expect(empty.find('.bots-top-count').exists()).toBe(false);
    expect(empty.get('.bots-heading h1').text()).toBe('bots.title');
    expect(empty.get('.bots-mark').attributes('aria-hidden')).toBe('true');
    expect(empty.get('[data-testid="bots-advanced"]').text()).toBe('bots.advanced');
    empty.unmount();

    state = controller([bot()]);
    mocks.controller = state;
    const wrapper = render();
    expect(wrapper.get('[data-testid="bots-my-bots"] .bots-top-count').text()).toBe('1');
    await wrapper.get('[data-testid="bots-my-bots"]').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.params.section).toBe('my-bots');
    expect(wrapper.find('.bots-mark').exists()).toBe(false);
    expect(wrapper.find('[data-testid="bots-my-bots"]').exists()).toBe(false);
    expect(state.startBot).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('checks the connected wallet beside GO and refreshes without starting a bot', async () => {
    await router.push('/bots');
    state.assets.value = [KUSD, XOR];
    const wrapper = render();
    await wrapper.get('[data-testid="autopilot-asset-in"]').setValue(KUSD.address);
    await wrapper.get('[data-testid="autopilot-capital"]').setValue('10');
    await flushPromises();
    expect(state.readWalletFunding).toHaveBeenCalledWith(KUSD.address);
    expect(wrapper.get('[data-testid="autopilot-setup-funding-status"]').text()).toBe(
      'bots.autopilot.setupFunding.short'
    );
    const priorReads = state.readWalletFunding.mock.calls.length;
    await wrapper.get('[data-testid="autopilot-setup-funding-refresh"]').trigger('click');
    await flushPromises();
    expect(state.readWalletFunding).toHaveBeenCalledTimes(priorReads + 1);
    expect(state.startBot).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('renders a reloaded tc1 watch under another wallet without assigning its funds or limits to that wallet', async () => {
    await router.push('/bots');
    const now = Date.parse('2026-09-26T00:45:00Z');
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const genesis = `0x${'ab'.repeat(32)}`;
    const network = JSON.stringify([true, genesis, 'wss://node', 130]);
    const identity = (address: string) =>
      JSON.stringify([true, address, 'polkadot-js', true, genesis, 'wss://node', 130]);
    const checkpoint: AutopilotWatchCheckpoint = {
      version: 1,
      savedAt: now - 3_600_000,
      identity: identity('tc1-public-address'),
      network,
      assistantKind: 'desktop',
      input: {
        assetInAddress: KUSD.address,
        assetOutAddress: XOR.address,
        capital: '10',
        feeBudgetXor: '1',
        maxLossPercent: '10',
        targetReturnPercent: '5',
        title: 'Maximize XOR',
        valuationAsset: 'output',
      },
      lastAttemptedCompletedThrough: now - 45 * 60_000,
    };
    checkpoint.trainingDiagnostics = copyAutopilotTrainingWatchDiagnostics(
      { stage: 'training', failures: [{ candidate: 1, reasons: ['netLoss'] }] },
      checkpoint.lastAttemptedCompletedThrough,
      checkpoint
    )!;
    expect(writeAutopilotWatchCheckpoint(checkpoint)).toBe(true);
    const stored = sessionStorage.getItem('polkaswap-bots-opportunity-watch-v1');
    state.assets.value = [];
    state.connectionIdentity.value = identity('sora-store-public-address');
    state.readConnectionIdentity.mockImplementation(() => state.connectionIdentity.value);
    state.readNetworkIdentity.mockReturnValue(network);
    const connection = mocks.connection as { soraAddress: ReturnType<typeof ref<string>> };
    connection.soraAddress.value = 'sora-store-public-address';
    const wrapper = render();
    await flushPromises();
    expect(wrapper.get<HTMLInputElement>('[data-testid="autopilot-capital"]').element.value).toBe('10');
    expect(wrapper.get<HTMLInputElement>('[data-testid="autopilot-loss"]').element.value).toBe('10');
    state.assets.value = [KUSD, XOR];
    await flushPromises();
    expect(wrapper.get<HTMLSelectElement>('[data-testid="autopilot-asset-in"]').element.value).toBe(KUSD.address);
    expect(wrapper.get<HTMLSelectElement>('[data-testid="autopilot-asset-out"]').element.value).toBe(XOR.address);
    expect(wrapper.get('[data-testid="autopilot-watch-owner"]').text()).toBe('tc1-public-address');
    expect(wrapper.get('[data-testid="autopilot-diagnostics"]').text()).toContain('bots.autopilot.diagnostics.netLoss');
    expect(wrapper.get('[data-testid="autopilot-watch-resume"]').attributes('disabled')).toBeDefined();
    expect(wrapper.find('[data-testid="autopilot-wallet-address"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="autopilot"]').text()).not.toContain('sora-store-public-address');
    expect(state.readWalletFunding).not.toHaveBeenCalled();
    await wrapper.get('[data-testid="autopilot-watch-wallet"]').trigger('click');
    expect(mocks.connect).toHaveBeenCalledOnce();
    expect(sessionStorage.getItem('polkaswap-bots-opportunity-watch-v1')).toBe(stored);
    state.connectionIdentity.value = identity('tc1-public-address');
    connection.soraAddress.value = 'tc1-public-address';
    await flushPromises();
    expect(wrapper.get('[data-testid="autopilot-watch-resume"]').attributes('disabled')).toBeUndefined();
    expect(wrapper.get<HTMLInputElement>('[data-testid="autopilot-loss"]').element.value).toBe('10');
    expect(wrapper.get<HTMLInputElement>('[data-testid="autopilot-fee-budget"]').element.value).toBe('1');
    expect(state.readWalletFunding).toHaveBeenCalledWith(KUSD.address);
    expect(state.prepareLiveBot).not.toHaveBeenCalled();
    expect(state.startBot).not.toHaveBeenCalled();
    expect(mocks.createAi).not.toHaveBeenCalled();
    expect(mocks.loadHistory).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('polkaswap-bots-opportunity-watch-v1')).toBe(stored);
    wrapper.unmount();
  });

  it('exposes goal creation in the advanced workspace and saves precise paper settings without starting', async () => {
    const wrapper = render();
    expect(wrapper.get('[data-testid="create-goal"]').isVisible()).toBe(true);
    await wrapper.get('[data-testid="create-goal"]').trigger('click');
    const value = {
      name: 'Grow my capital',
      title: 'Grow my capital',
      assetInAddress: 'xor',
      assetOutAddress: 'val',
      allocation: '12.000000000000000001',
      feeBudget: '1',
      targetReturnPercent: '5',
      maxLossPercent: '3',
      durationMs: 86400000,
    };
    wrapper.getComponent({ name: 'BotGoalSetup' }).vm.$emit('create', value);
    await flushPromises();
    expect(state.createBot).toHaveBeenCalledWith({
      name: value.name,
      assetInAddress: 'xor',
      assetOutAddress: 'val',
      allocation: value.allocation,
      feeBudget: '1',
      strategyKind: 'ai',
      goal: { title: value.title, targetReturnPercent: '5', maxLossPercent: '3', durationMs: 86400000 },
    });
    expect(state.startBot).not.toHaveBeenCalled();
    expect(mocks.createAi).not.toHaveBeenCalled();
    expect(router.currentRoute.value.params.section).toBe('my-bots');
    wrapper.unmount();
  });

  it('saves an unconnected Jev goal without an endpoint while connection still requires HTTPS', async () => {
    const existing = bot();
    existing.provider = 'jev';
    existing.model = 'jev-latest';
    existing.strategy.kind = 'ai';
    existing.goal = { title: 'Grow', targetReturnPercent: '5', maxLossPercent: '3', durationMs: 86400000 };
    state.bots.value = [existing];
    state.selectedId.value = existing.id;
    const wrapper = render();
    const endpoint = wrapper.get('input[type="url"]').element as HTMLInputElement;
    expect(endpoint.value).toBe('');
    expect(endpoint.required).toBe(false);
    expect(endpoint.checkValidity()).toBe(true);

    const goalInput = (key: string) => {
      const label = wrapper.findAll('label').find((item) => item.text() === `bots.goals.${key}`);
      if (!label) throw new Error(`Missing goal label ${key}`);
      return label.get('input');
    };
    await goalInput('titleLabel').setValue('My revised goal');
    await goalInput('targetLabel').setValue('7.25');
    await goalInput('lossLabel').setValue('2.5');
    await wrapper.get('[data-testid="goal-edit-duration"]').setValue(604800000);
    const settings = wrapper.get('[data-testid="save-settings"]').element.closest('form') as HTMLFormElement;
    expect(settings.checkValidity()).toBe(true);
    settings.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flushPromises();
    expect(state.updateBot).toHaveBeenCalledWith(
      expect.objectContaining({
        endpoint: '',
        provider: 'jev',
        goal: { title: 'My revised goal', targetReturnPercent: '7.25', maxLossPercent: '2.5', durationMs: 604800000 },
      })
    );
    expect(state.startBot).not.toHaveBeenCalled();
    expect(mocks.createAi).not.toHaveBeenCalled();
    expect(client.listModels).not.toHaveBeenCalled();
    expect(client.propose).not.toHaveBeenCalled();

    await wrapper.get('[data-testid="goal-connect"]').trigger('click');
    const connectionEndpoint = wrapper.get('[data-testid="jev-endpoint"]').element as HTMLInputElement;
    expect(connectionEndpoint.required).toBe(true);
    expect(connectionEndpoint.checkValidity()).toBe(false);
    await wrapper.get('[data-testid="jev-endpoint"]').setValue('http://relay.example/jev');
    expect(connectionEndpoint.checkValidity()).toBe(false);
    await wrapper.get('[data-testid="jev-endpoint"]').setValue('https://relay.example/jev');
    expect((wrapper.get('[data-testid="jev-endpoint"]').element as HTMLInputElement).checkValidity()).toBe(true);
    expect(state.connectProviderClient).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('connects the fixed Jev model through the explicit endpoint without catalog discovery or signing', async () => {
    const existing = bot();
    existing.provider = 'jev';
    existing.model = 'jev-latest';
    existing.strategy.kind = 'ai';
    existing.goal = { title: 'Grow', targetReturnPercent: '5', maxLossPercent: '3', durationMs: 86400000 };
    state.bots.value = [existing];
    state.selectedId.value = existing.id;
    const wrapper = render();
    expect(wrapper.find('[data-testid="suggest-strategy"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="backtest"]').exists()).toBe(false);
    await wrapper.get('[data-testid="goal-connect"]').trigger('click');
    await wrapper.get('[data-testid="jev-endpoint"]').setValue('https://relay.example/jev');
    await wrapper.get('[data-testid="provider-key"]').setValue('session-only-key');
    await wrapper.get('[data-testid="provider-form"]').trigger('submit');
    await flushPromises();
    expect(mocks.createAi).toHaveBeenCalledWith('jev', {
      apiKey: 'session-only-key',
      model: 'jev-latest',
      endpoint: 'https://relay.example/jev',
    });
    expect(client.listModels).not.toHaveBeenCalled();
    expect(state.connectProviderClient).toHaveBeenCalledWith(
      existing.id,
      client,
      { provider: 'jev', model: 'jev-latest', endpoint: 'https://relay.example/jev' },
      expect.any(AbortSignal)
    );
    expect(JSON.stringify(state.updateBot.mock.calls)).not.toContain('session-only-key');
    expect(state.startBot).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('routes an unconnected AI start to connection setup and exposes an explicit completed-goal reset', async () => {
    const existing = bot();
    existing.provider = 'jev';
    existing.model = 'jev-latest';
    existing.strategy.kind = 'ai';
    existing.goal = { title: 'Grow', targetReturnPercent: '5', maxLossPercent: '3', durationMs: 86400000 };
    state.bots.value = [existing];
    state.selectedId.value = existing.id;
    const wrapper = render();
    await wrapper.get('[data-testid="start"]').trigger('click');
    expect(wrapper.find('[data-testid="provider-form"]').exists()).toBe(true);
    expect(state.startBot).not.toHaveBeenCalled();
    await wrapper.get('[role="dialog"]').trigger('keydown', { key: 'Escape' });
    state.bots.value[0].goalState = {
      startedAt: 1,
      baselineValue: '100',
      lastValue: '105',
      returnPercent: '5',
      outcome: 'target',
      completedAt: 2,
    };
    await flushPromises();
    expect(wrapper.get('[data-testid="start"]').attributes('disabled')).toBeDefined();
    await wrapper.get('[data-testid="goal-reset"]').trigger('click');
    await flushPromises();
    expect(state.resetGoal).toHaveBeenCalledWith(existing.id);
    expect(state.startBot).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  /** Completed study metadata stays descriptive and grants no signing authority. */
  function completedResearch(): BotResearchSnapshot {
    return {
      version: 1,
      source: 'historical',
      testedAt: 1,
      startAt: 0,
      endAt: 1,
      coverage: 1,
      validation: 'none',
      trainPercent: 70,
      folds: 3,
      optimized: false,
      returnPercent: '1',
      drawdownPercent: '2',
      trades: 3,
      networkFeeXor: '0.1',
      swapFeePercent: '0.6',
    };
  }

  it('reviews a selected result directly without creating a paper bot or signing', async () => {
    const wrapper = render();
    const template = bot();
    wrapper
      .getComponent({ name: 'StrategyLab' })
      .vm.$emit('start', template, {}, completedResearch(), { genesisHash: 'genesis', denominator: '1' });
    await flushPromises();
    expect(state.prepareLiveBot).toHaveBeenCalledWith(template, completedResearch(), {
      genesisHash: 'genesis',
      denominator: '1',
    });
    expect(wrapper.get('[data-testid="consent-form"]').text()).toContain('bots.startFlow.reviewIntro');
    expect(wrapper.get('[data-testid="review-limits"]').isVisible()).toBe(true);
    expect(wrapper.get('[data-testid="review-limits"]').text()).toContain('bots.slippage');
    expect(wrapper.find('details, summary').exists()).toBe(false);
    expect(wrapper.get('[data-testid="signing-behavior"]').text()).toContain('bots.startFlow.internalSigning');
    expect(state.createPaperBot).not.toHaveBeenCalled();
    expect(state.saveLiveBot).not.toHaveBeenCalled();
    expect(state.startBot).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('continues the exact result after connecting, but requires explicit consent to start', async () => {
    state.walletConnected.value = false;
    const connection = mocks.connection as {
      isLoggedIn: ReturnType<typeof ref<boolean>>;
      isSoraAccountDialogVisible: ReturnType<typeof ref<boolean>>;
    };
    connection.isLoggedIn.value = false;
    const wrapper = render();
    const template = bot();
    template.strategy.amount = '0.123456789123456789';
    wrapper
      .getComponent({ name: 'StrategyLab' })
      .vm.$emit('start', template, {}, completedResearch(), { genesisHash: 'genesis', denominator: '1' });
    await flushPromises();
    expect(mocks.connect).toHaveBeenCalledOnce();
    expect(state.prepareLiveBot).not.toHaveBeenCalled();
    template.strategy.amount = '999';
    connection.isLoggedIn.value = true;
    state.walletConnected.value = true;
    connection.isSoraAccountDialogVisible.value = false;
    await flushPromises();
    expect(state.prepareLiveBot.mock.calls[0][0].strategy.amount).toBe('0.123456789123456789');
    expect(state.startBot).not.toHaveBeenCalled();
    await wrapper.get('[data-testid="consent-form"]').trigger('submit');
    expect(state.saveLiveBot).not.toHaveBeenCalled();
    await wrapper.get('[data-testid="wallet-password"]').setValue('local-secret');
    await wrapper.get('[data-testid="consent-checkbox"]').setValue(true);
    await wrapper.get('[data-testid="consent-form"]').trigger('submit');
    await flushPromises();
    expect(state.saveLiveBot).toHaveBeenCalledOnce();
    expect(state.startBot).toHaveBeenCalledWith('review-bot', {
      password: 'local-secret',
      expectedConnection: 'review-connection',
    });
    expect(router.currentRoute.value.params.section).toBe('my-bots');
    expect(wrapper.find('[data-testid="consent-form"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('cancels a dismissed wallet connection and never revives it on a later login', async () => {
    state.walletConnected.value = false;
    const connection = mocks.connection as {
      isLoggedIn: ReturnType<typeof ref<boolean>>;
      isSoraAccountDialogVisible: ReturnType<typeof ref<boolean>>;
    };
    connection.isLoggedIn.value = false;
    const wrapper = render();
    wrapper
      .getComponent({ name: 'StrategyLab' })
      .vm.$emit('start', bot(), {}, completedResearch(), { genesisHash: 'genesis', denominator: '1' });
    await flushPromises();
    connection.isSoraAccountDialogVisible.value = false;
    await flushPromises();
    state.walletConnected.value = true;
    connection.isLoggedIn.value = true;
    await flushPromises();
    expect(state.prepareLiveBot).not.toHaveBeenCalled();
    expect(wrapper.find('[data-testid="start-progress"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('discards an in-flight preparation after cancellation, without saving or starting it', async () => {
    let resolve!: (draft: ReturnType<typeof bot>) => void;
    state.prepareLiveBot.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        })
    );
    const wrapper = render();
    wrapper
      .getComponent({ name: 'StrategyLab' })
      .vm.$emit('start', bot(), {}, completedResearch(), { genesisHash: 'genesis', denominator: '1' });
    await flushPromises();
    await wrapper.get('[data-testid="cancel-start-intent"]').trigger('click');
    resolve({ ...bot('live'), id: 'cancelled-draft' });
    await flushPromises();
    expect(state.discardLiveReview).toHaveBeenCalledWith('cancelled-draft');
    expect(state.saveLiveBot).not.toHaveBeenCalled();
    expect(state.startBot).not.toHaveBeenCalled();
    expect(wrapper.find('[data-testid="consent-form"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it.each(['wallet', 'network'])('clears review and consent when %s changes', async (kind) => {
    const wrapper = render();
    wrapper
      .getComponent({ name: 'StrategyLab' })
      .vm.$emit('start', bot(), {}, completedResearch(), { genesisHash: 'genesis', denominator: '1' });
    await flushPromises();
    await wrapper.get('[data-testid="wallet-password"]').setValue('must-clear');
    await wrapper.get('[data-testid="consent-checkbox"]').setValue(true);
    if (kind === 'network') state.readNetworkIdentity.mockReturnValue('changed-network');
    else state.readConnectionIdentity.mockReturnValue('changed-wallet');
    state.connectionIdentity.value = 'changed-context';
    await flushPromises();
    expect(wrapper.find('[data-testid="consent-form"]').exists()).toBe(false);
    expect(state.discardLiveReview).toHaveBeenCalledWith('review-bot');
    expect(state.startBot).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('retains one saved draft on a failed start and clears secrets before retrying', async () => {
    state.startBot.mockRejectedValueOnce(new Error('bots.errors.balance'));
    const wrapper = render();
    wrapper
      .getComponent({ name: 'StrategyLab' })
      .vm.$emit('start', bot(), {}, completedResearch(), { genesisHash: 'genesis', denominator: '1' });
    await flushPromises();
    await wrapper.get('[data-testid="wallet-password"]').setValue('local-secret');
    await wrapper.get('[data-testid="consent-checkbox"]').setValue(true);
    await wrapper.get('[data-testid="consent-form"]').trigger('submit');
    await flushPromises();
    expect(state.saveLiveBot).toHaveBeenCalledOnce();
    expect(wrapper.get<HTMLInputElement>('[data-testid="wallet-password"]').element.value).toBe('');
    expect(wrapper.get('[data-testid="consent-form"]').text()).toContain('bots.errors.balance');
    await wrapper.get('[data-testid="wallet-password"]').setValue('retry-secret');
    await wrapper.get('[data-testid="consent-form"]').trigger('submit');
    await flushPromises();
    expect(state.saveLiveBot).toHaveBeenCalledOnce();
    expect(state.startBot).toHaveBeenCalledTimes(2);
    wrapper.unmount();
  });

  it('does not duplicate a submitted start and retains external-wallet signing prompts', async () => {
    state.externalWallet.value = true;
    let finish!: () => void;
    state.startBot.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        })
    );
    const wrapper = render();
    wrapper
      .getComponent({ name: 'StrategyLab' })
      .vm.$emit('start', bot(), {}, completedResearch(), { genesisHash: 'genesis', denominator: '1' });
    await flushPromises();
    await wrapper.get('[data-testid="consent-checkbox"]').setValue(true);
    await wrapper.get('[data-testid="consent-form"]').trigger('submit');
    await flushPromises();
    await wrapper.get('[data-testid="consent-form"]').trigger('submit');
    expect(state.saveLiveBot).toHaveBeenCalledOnce();
    expect(state.startBot).toHaveBeenCalledOnce();
    expect(state.startBot).toHaveBeenCalledWith('review-bot', { expectedConnection: 'review-connection' });
    expect(wrapper.find('[data-testid="wallet-password"]').exists()).toBe(false);
    finish();
    await flushPromises();
    wrapper.unmount();
  });

  it('shows available and needed funds and blocks start until a read-only balance refresh passes', async () => {
    state.previewLiveFunding.mockResolvedValueOnce({
      sufficient: false,
      assets: [{ asset: bot().assetIn, requiredCodec: '100000000000000000000', availableCodec: '2000000000000000000' }],
    });
    const wrapper = render();
    wrapper
      .getComponent({ name: 'StrategyLab' })
      .vm.$emit('start', bot(), {}, completedResearch(), { genesisHash: 'genesis', denominator: '1' });
    await flushPromises();
    const funding = wrapper.get('[data-testid="review-funding"]');
    expect(funding.text()).toContain('100 XOR');
    expect(funding.text()).toContain('2 XOR');
    expect(funding.text()).toContain('bots.startFlow.fundingShort');
    expect(wrapper.find('[data-testid="wallet-password"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="consent-checkbox"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="authorize-start"]').attributes('disabled')).toBeDefined();
    await wrapper.get('[data-testid="consent-form"]').trigger('submit');
    expect(state.saveLiveBot).not.toHaveBeenCalled();
    expect(state.startBot).not.toHaveBeenCalled();
    await wrapper.get('[data-testid="refresh-start-funding"]').trigger('click');
    await flushPromises();
    expect(state.previewLiveFunding).toHaveBeenCalledTimes(2);
    expect(wrapper.get('[data-testid="review-funding"]').text()).toContain('200 XOR');
    expect(wrapper.get('[data-testid="review-funding"]').text()).toContain('bots.startFlow.fundingReady');
    expect(state.startBot).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('opens shared subpages and restores the same view after remounting', async () => {
    await router.push('/bots/backtesting?strategy=sma');
    const wrapper = render();
    expect(wrapper.get('[data-testid="backtesting-tab"]').attributes('aria-current')).toBe('page');
    expect(wrapper.get('[data-testid="backtesting-tab"]').isVisible()).toBe(true);
    expect(wrapper.find('details, summary').exists()).toBe(false);
    expect(wrapper.getComponent({ name: 'BotPlayground' }).props('strategyPreset')).toBe('sma');
    expect(wrapper.get('[data-testid="strategy-lab-tab"]').attributes('href')).toBe('/bots/lab');
    wrapper.unmount();
    await router.push('/bots/backtesting?strategy=sma');
    const reopened = render();
    expect(reopened.getComponent({ name: 'BotPlayground' }).props('active')).toBe(true);
    expect(reopened.getComponent({ name: 'BotPlayground' }).props('strategyPreset')).toBe('sma');
    expect(state.createBot).not.toHaveBeenCalled();
    expect(state.startBot).not.toHaveBeenCalled();
    reopened.unmount();
  });

  it('keeps Back and Forward navigation aligned with the visible workspace', async () => {
    const wrapper = render();
    await wrapper.get('[data-testid="backtesting-tab"]').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/bots/backtesting');
    await wrapper.get('[data-testid="your-bots-tab"]').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/bots/my-bots');
    router.back();
    await flushPromises();
    expect(wrapper.get('[data-testid="backtesting-tab"]').attributes('aria-current')).toBe('page');
    router.forward();
    await flushPromises();
    expect(wrapper.get('[data-testid="your-bots-tab"]').attributes('aria-current')).toBe('page');
    wrapper.unmount();
  });

  it('links composer and strategy choices without copying provider or draft data', async () => {
    await router.push('/bots/lab?panel=composer&strategy=threshold');
    const wrapper = render();
    const lab = wrapper.getComponent({ name: 'StrategyLab' });
    expect(lab.props()).toMatchObject({ composerOpen: true, strategyPreset: 'threshold' });
    lab.vm.$emit('navigate', { strategy: 'sma', composer: false });
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe('/bots/lab?strategy=sma');
    expect(state.startBot).not.toHaveBeenCalled();
    expect(state.createPaperBot).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('selects a linked local bot and chart without resuming its session', async () => {
    state.bots.value = [bot(), { ...bot('live'), id: 'bot-2', name: 'Second bot' }];
    state.selectedId.value = 'bot-1';
    await router.push('/bots/my-bots?bot=bot-2&chart=equity');
    const wrapper = render();
    expect(state.selectBot).toHaveBeenCalledWith('bot-2');
    expect(wrapper.get('.bot-toolbar h2').text()).toBe('Second bot');
    expect(wrapper.get('[role="tab"][aria-selected="true"]').text()).toBe('bots.chartTabs.equity');
    await wrapper.findAll('.bot-row')[0].trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.query).toEqual({ bot: 'bot-1', chart: 'equity' });
    expect(state.startBot).not.toHaveBeenCalled();
    expect(wrapper.find('input[type="password"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('labels a saved live-only bot as untested instead of created from a backtest', async () => {
    const live = {
      ...bot(),
      research: {
        version: 1 as const,
        source: 'live' as const,
        testedAt: 3,
        startAt: 1,
        endAt: 2,
        coverage: 1,
        validation: 'none' as const,
        trainPercent: 50,
        folds: 2,
        optimized: false,
        returnPercent: '0',
        drawdownPercent: '0',
        trades: 0,
      },
    };
    state.bots.value = [live];
    state.selectedId.value = 'bot-1';
    await router.push('/bots/my-bots?bot=bot-1');
    const wrapper = render();
    const saved = wrapper.get('[data-testid="saved-research"]');
    expect(saved.get('h3').text()).toBe('bots.research.liveData');
    expect(saved.text()).not.toContain('bots.research.createdFrom');
    expect(saved.get('[data-testid="saved-research-untested"]').text()).toBe('bots.quant.consent.untested');
    expect(saved.text()).not.toContain('bots.research.studyReturn');
    wrapper.unmount();
  });

  it('does not substitute another bot for a record absent from this browser', async () => {
    state.bots.value = [bot()];
    state.selectedId.value = 'bot-1';
    await router.push('/bots/my-bots?bot=missing-bot');
    const wrapper = render();
    expect(wrapper.find('.bot-toolbar').exists()).toBe(false);
    expect(wrapper.findAll('.bot-row')).toHaveLength(1);
    expect(state.selectedId.value).toBe('');
    expect(state.startBot).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('opens the parallel strategy lab before bot setup and saves only after an explicit action', async () => {
    const wrapper = render();
    expect(wrapper.get('[data-testid="strategy-lab-tab"]').attributes('aria-current')).toBe('page');
    expect(wrapper.element.firstElementChild?.classList.contains('bots-top')).toBe(true);
    expect(wrapper.get('[data-testid="create-goal"]').isVisible()).toBe(true);
    const target = wrapper.get('[data-testid="bots-market-entry"]');
    expect(wrapper.getComponent({ name: 'StrategyLab' }).attributes('marketcontrolstarget')).toBe(
      `#${target.attributes('id')}`
    );
    expect(wrapper.get('.bots-workspace').isVisible()).toBe(false);
    expect(wrapper.findAll('[data-testid="new-bot"]').filter((button) => button.isVisible())).toHaveLength(0);
    expect(wrapper.find('[data-testid="browser-runtime-notice"]').exists()).toBe(false);
    expect(state.createBot).not.toHaveBeenCalled();
    expect(state.startBot).not.toHaveBeenCalled();
    const template = bot();
    wrapper.getComponent({ name: 'StrategyLab' }).vm.$emit('save', template, { thresholdPercent: 10 });
    await flushPromises();
    expect(state.createPaperBot).toHaveBeenCalledWith(template, { thresholdPercent: 10 });
    expect(wrapper.get('[data-testid="your-bots-tab"]').attributes('aria-current')).toBe('page');
    expect(wrapper.get('[data-testid="browser-runtime-notice"]').text()).toBe('bots.runs.keepOpen');
    expect(state.startBot).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('keeps existing running bot pause and stop controls visible from the playground', async () => {
    state.bots.value = [{ ...bot('live'), status: 'running' }];
    state.selectedId.value = 'bot-1';
    const wrapper = render();
    const actions = wrapper.get('.playground-sessions');
    expect(actions.isVisible()).toBe(true);
    await actions.findAll('button')[1].trigger('click');
    await flushPromises();
    expect(state.stopBot).toHaveBeenCalledWith('bot-1');
    wrapper.unmount();
  });

  it('reveals and focuses the new idle bot after the research handoff without starting it', async () => {
    state.bots.value = [bot()];
    state.selectedId.value = 'bot-1';
    const wrapper = mount(BotsPage, {
      attachTo: document.body,
      global: {
        plugins: [router],
        stubs: { Teleport: true, BotPlayground: true, StrategyLab: true, QuantCommandCenter: true },
      },
    });
    const heading = wrapper.get<HTMLElement>('.bot-toolbar h2');
    const scroll = vi.fn();
    heading.element.scrollIntoView = scroll;
    const focus = vi.spyOn(heading.element, 'focus');
    const created = { ...bot(), id: 'created-bot', name: 'Reviewed strategy' };
    state.createPaperBot.mockImplementation(async () => {
      state.bots.value.push(created);
      state.selectedId.value = created.id;
    });
    wrapper.getComponent({ name: 'StrategyLab' }).vm.$emit('save', created, { thresholdPercent: 10 });
    await flushPromises();
    expect(wrapper.get('.bots-workspace').isVisible()).toBe(true);
    expect(heading.text()).toBe('Reviewed strategy');
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(document.activeElement).toBe(heading.element);
    expect(scroll).toHaveBeenCalledWith({ behavior: 'auto', block: 'start' });
    expect(state.selectedBot.value?.status).toBe('idle');
    expect(state.startBot).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('preserves research location when creating a paper bot fails', async () => {
    state.bots.value = [bot()];
    state.selectedId.value = 'bot-1';
    const wrapper = render();
    const heading = wrapper.get<HTMLElement>('.bot-toolbar h2');
    const scroll = vi.fn();
    heading.element.scrollIntoView = scroll;
    const focus = vi.spyOn(heading.element, 'focus');
    state.createPaperBot.mockRejectedValue(new Error('bots.errors.config'));
    wrapper.getComponent({ name: 'StrategyLab' }).vm.$emit('save', bot(), { thresholdPercent: 10 });
    await flushPromises();
    expect(wrapper.get('[data-testid="strategy-lab-tab"]').attributes('aria-current')).toBe('page');
    expect(scroll).not.toHaveBeenCalled();
    expect(focus).not.toHaveBeenCalled();
    expect(state.startBot).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('pauses the strategy inspector when switching away from its tab', async () => {
    const wrapper = render();
    expect(wrapper.findComponent({ name: 'BotPlayground' }).exists()).toBe(false);
    await wrapper.get('[data-testid="backtesting-tab"]').trigger('click');
    await flushPromises();
    const playground = wrapper.getComponent({ name: 'BotPlayground' });
    expect(playground.props('active')).toBe(true);
    await wrapper.get('[data-testid="strategy-lab-tab"]').trigger('click');
    await flushPromises();
    expect(playground.props('active')).toBe(false);
    await wrapper.get('[data-testid="backtesting-tab"]').trigger('click');
    await flushPromises();
    expect(playground.props('active')).toBe(true);
    wrapper.unmount();
  });

  it('creates a bot through the paper-only draft without requesting wallet credentials', async () => {
    const wrapper = render();
    expect(wrapper.text()).toContain('bots.emptyTitle');
    await wrapper.get('[data-testid="your-bots-tab"]').trigger('click');
    await flushPromises();
    expect(wrapper.findAll('[data-testid="new-bot"]').filter((button) => button.isVisible())).toHaveLength(1);
    await wrapper.get('[data-testid="new-bot"]').trigger('click');
    expect(wrapper.get('[data-testid="create-form"]').text()).toContain('bots.uxWorkspace.paperSimulation');
    expect(wrapper.get('[data-testid="allocation"]').element.parentElement?.textContent).toContain('XOR');
    await wrapper.get('[data-testid="bot-name"]').setValue('Patient accumulator');
    await wrapper.get('[data-testid="allocation"]').setValue('12.000000000000000001');
    await wrapper.get('[data-testid="create-form"]').trigger('submit');
    await flushPromises();
    expect(state.createBot).toHaveBeenCalledWith({
      name: 'Patient accumulator',
      assetInAddress: 'xor',
      assetOutAddress: 'val',
      allocation: '12.000000000000000001',
      feeBudget: '1',
      strategyKind: 'dca',
    });
    expect(state.startBot).not.toHaveBeenCalled();
    expect(wrapper.find('input[type="password"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('shows exact holdings and chart-derived performance without token floating-point arithmetic', async () => {
    const precise = bot();
    precise.portfolio.holdings.xor = '100000000000000000001';
    precise.equity = [
      { timestamp: 1, value: '100', benchmark: '100' },
      { timestamp: 2, value: '110', benchmark: '100' },
      { timestamp: 3, value: '99.000000000000000001', benchmark: '100' },
    ];
    state.bots.value = [precise];
    state.selectedId.value = precise.id;
    const wrapper = render();
    expect(wrapper.get('.holdings-list').text()).toContain('100.000000000000000001');
    expect(wrapper.get('.metrics-strip').text()).toContain('-0.999999999999999999');
    expect(wrapper.get('.metrics-strip').text()).toContain('9.99');
    wrapper.unmount();
  });

  it('keeps Stop usable while the controller is busy with a provider or backtest', async () => {
    const running = bot('live');
    running.status = 'running';
    state.bots.value = [running];
    state.selectedId.value = running.id;
    state.busy.value = true;
    state.sessionActiveIds.value = [running.id];
    const wrapper = render();
    expect(wrapper.get('[data-testid="stop"]').attributes('disabled')).toBeUndefined();
    await wrapper.get('[data-testid="stop"]').trigger('click');
    await flushPromises();
    expect(state.stopBot).toHaveBeenCalledWith(running.id);
    wrapper.unmount();
  });

  it('allows cancelling session authority from a pending consent dialog', async () => {
    state.bots.value = [bot('live')];
    state.selectedId.value = 'bot-1';
    const wrapper = render();
    await wrapper.get('[data-testid="start"]').trigger('click');
    await wrapper.get('[data-testid="wallet-password"]').setValue('never-store-this');
    state.busy.value = true;
    await flushPromises();
    await wrapper.get('[data-testid="stop-pending"]').trigger('click');
    await flushPromises();
    expect(state.stopBot).toHaveBeenCalledWith('bot-1');
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
    expect(state.startBot).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('keeps cost-aware buybacks in paper mode with their position policy intact', async () => {
    const existing = bot();
    existing.strategy = {
      ...existing.strategy,
      kind: 'rules',
      positionMode: 'round-trip',
      exitFloor: 'lot-cost',
      rules: {
        version: 1,
        entry: { operator: 'all', conditions: [{ kind: 'trend', window: 2, direction: 'below' }] },
        exit: { operator: 'all', conditions: [{ kind: 'trend', window: 2, direction: 'above' }] },
      },
    };
    state.bots.value = [existing];
    state.selectedId.value = existing.id;
    const wrapper = render();
    expect(wrapper.get('[data-testid="mode"]').attributes('disabled')).toBeDefined();
    expect(wrapper.find('[data-testid="bot-edit-rules"]').exists()).toBe(false);
    expect(wrapper.get('.bot-inspector').text()).toContain('bots.studio.lotCost');
    await wrapper.get('.bot-inspector form').trigger('submit');
    await flushPromises();
    expect(state.updateBot.mock.calls.at(-1)?.[0]).toMatchObject({
      mode: 'paper',
      strategy: { positionMode: 'round-trip', exitFloor: 'lot-cost' },
    });
    wrapper.unmount();
  });

  it('keeps reviewed quote terms read-only even while a bot is idle', async () => {
    const existing = bot();
    existing.strategy = {
      ...existing.strategy,
      kind: 'rules',
      positionMode: 'round-trip',
      exitFloor: 'quote-target',
      rules: {
        version: 1,
        entry: {
          operator: 'all',
          conditions: [{ kind: 'deviation', window: 48, direction: 'below', threshold: '-10' }],
        },
        exit: null,
      },
    };
    state.bots.value = [existing];
    state.selectedId.value = existing.id;
    const wrapper = render();
    expect(wrapper.get('.bot-inspector fieldset').attributes('disabled')).toBeDefined();
    expect(wrapper.get('.bot-inspector').text()).toContain('bots.studio.fixedTerms');
    expect(wrapper.find('[data-testid="bot-edit-rules"]').exists()).toBe(false);
    await wrapper.get('.bot-inspector form').trigger('submit');
    await flushPromises();
    expect(state.updateBot).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('starts paper mode without requesting a password or consent', async () => {
    state.bots.value = [bot()];
    state.selectedId.value = 'bot-1';
    const wrapper = render();
    await wrapper.get('[data-testid="start"]').trigger('click');
    await flushPromises();
    expect(state.startBot).toHaveBeenCalledWith('bot-1', {});
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('requires explicit live consent and erases the password after a failed start', async () => {
    state.bots.value = [bot('live')];
    state.selectedId.value = 'bot-1';
    state.startBot.mockRejectedValue(new Error('bots.errors.password'));
    const wrapper = render();
    await wrapper.get('[data-testid="start"]').trigger('click');
    expect(state.startBot).not.toHaveBeenCalled();
    expect(wrapper.get('[role="dialog"]').text()).toContain('bots.allowedPair');
    expect(wrapper.get('[data-testid="consent-browser-notice"]').text()).toBe('bots.runs.consentInternal');
    await wrapper.get('[data-testid="consent-form"]').trigger('submit');
    expect(state.startBot).not.toHaveBeenCalled();
    await wrapper.get('[data-testid="wallet-password"]').setValue('session-secret');
    await wrapper.get('[data-testid="consent-checkbox"]').setValue(true);
    await wrapper.get('[data-testid="consent-form"]').trigger('submit');
    await flushPromises();
    expect(state.startBot).toHaveBeenCalledWith('bot-1', { password: 'session-secret' });
    expect((wrapper.get('[data-testid="wallet-password"]').element as HTMLInputElement).value).toBe('');
    expect(wrapper.text()).not.toContain('session-secret');
    wrapper.unmount();
  });

  it('asks for the consent again when the limits under review change while the dialog is open', async () => {
    state.bots.value = [bot('live')];
    state.selectedId.value = 'bot-1';
    const wrapper = render();
    await wrapper.get('[data-testid="start"]').trigger('click');
    await wrapper.get('[data-testid="wallet-password"]').setValue('session-secret');
    await wrapper.get('[data-testid="consent-checkbox"]').setValue(true);
    // The list is read again, and another window has raised an order limit meanwhile.
    const raised = bot('live');
    raised.policy.maxTradeCodec.xor = '9000000000000000000';
    state.bots.value = [raised];
    await flushPromises();
    expect(wrapper.get<HTMLInputElement>('[data-testid="consent-checkbox"]').element.checked).toBe(false);
    await wrapper.get('[data-testid="consent-form"]').trigger('submit');
    await flushPromises();
    expect(state.startBot).not.toHaveBeenCalled();
    await wrapper.get('[data-testid="consent-checkbox"]').setValue(true);
    await wrapper.get('[data-testid="consent-form"]').trigger('submit');
    await flushPromises();
    expect(state.startBot).toHaveBeenCalledWith('bot-1', { password: 'session-secret' });
    wrapper.unmount();
  });

  it.each([
    ['20 hours later', 20],
    ['2 hours earlier', -2],
  ] as const)('asks for the consent again when the run that a Continue shows ends %s', async (_name, hours) => {
    const shown = { ...bot('live'), status: 'running' as const, sessionExpiresAt: Date.now() + 3 * 3_600_000 };
    state.bots.value = [shown];
    state.selectedId.value = 'bot-1';
    const wrapper = render();
    await wrapper.get('[data-testid="start"]').trigger('click');
    const before = wrapper.get('[data-testid="consent-runs-until"]').text();
    await wrapper.get('[data-testid="wallet-password"]').setValue('session-secret');
    await wrapper.get('[data-testid="consent-checkbox"]').setValue(true);
    // Another window has stopped the bot and started it again: the same limits, and a run with another end.
    state.bots.value = [{ ...shown, sessionExpiresAt: shown.sessionExpiresAt + hours * 3_600_000 }];
    await flushPromises();
    expect(wrapper.get('[data-testid="consent-runs-until"]').text()).not.toBe(before);
    expect(wrapper.get<HTMLInputElement>('[data-testid="consent-checkbox"]').element.checked).toBe(false);
    await wrapper.get('[data-testid="consent-form"]').trigger('submit');
    await flushPromises();
    expect(state.startBot).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('asks for the consent to a Continue again when a limit under review changes', async () => {
    const shown = { ...bot('live'), status: 'running' as const, sessionExpiresAt: Date.now() + 3 * 3_600_000 };
    state.bots.value = [shown];
    state.selectedId.value = 'bot-1';
    const wrapper = render();
    await wrapper.get('[data-testid="start"]').trigger('click');
    await wrapper.get('[data-testid="wallet-password"]').setValue('session-secret');
    await wrapper.get('[data-testid="consent-checkbox"]').setValue(true);
    const raised = structuredClone(shown);
    raised.policy.maxTradeCodec.xor = '9000000000000000000';
    state.bots.value = [raised];
    await flushPromises();
    expect(wrapper.get<HTMLInputElement>('[data-testid="consent-checkbox"]').element.checked).toBe(false);
    wrapper.unmount();
  });

  it('keeps the consent to a Continue when the list is read again and the end of the run is the same', async () => {
    const shown = { ...bot('live'), status: 'running' as const, sessionExpiresAt: Date.now() + 3 * 3_600_000 };
    state.bots.value = [shown];
    state.selectedId.value = 'bot-1';
    const wrapper = render();
    await wrapper.get('[data-testid="start"]').trigger('click');
    await wrapper.get('[data-testid="wallet-password"]').setValue('session-secret');
    await wrapper.get('[data-testid="consent-checkbox"]').setValue(true);
    state.bots.value = [{ ...structuredClone(shown), name: 'Renamed elsewhere' }];
    await flushPromises();
    expect(wrapper.get<HTMLInputElement>('[data-testid="consent-checkbox"]').element.checked).toBe(true);
    await wrapper.get('[data-testid="consent-form"]').trigger('submit');
    await flushPromises();
    expect(state.startBot).toHaveBeenCalledWith('bot-1', { password: 'session-secret', continueRun: true });
    wrapper.unmount();
  });

  it('keeps the consent when the list is read again and only the name and the log of the bot differ', async () => {
    state.bots.value = [bot('live')];
    state.selectedId.value = 'bot-1';
    const wrapper = render();
    await wrapper.get('[data-testid="start"]').trigger('click');
    await wrapper.get('[data-testid="wallet-password"]').setValue('session-secret');
    await wrapper.get('[data-testid="consent-checkbox"]').setValue(true);
    state.bots.value = [
      {
        ...bot('live'),
        name: 'Renamed elsewhere',
        activity: [{ id: 'note', timestamp: 1, kind: 'status', message: 'bots.events.sessionPaused' }],
      },
    ];
    await flushPromises();
    expect(wrapper.get<HTMLInputElement>('[data-testid="consent-checkbox"]').element.checked).toBe(true);
    await wrapper.get('[data-testid="consent-form"]').trigger('submit');
    await flushPromises();
    expect(state.startBot).toHaveBeenCalledWith('bot-1', { password: 'session-secret' });
    wrapper.unmount();
  });

  it('shows a running session only when this tab holds active authority', async () => {
    const running = { ...bot(), status: 'running' as const, sessionExpiresAt: Date.now() + 3_600_000 };
    state.bots.value = [running];
    state.selectedId.value = running.id;
    const wrapper = render();
    const status = wrapper.get('[data-testid="bot-runtime-status"]');
    expect(status.classes()).toContain('paused');
    // An interrupted paper run continues on its own until its saved end.
    expect(status.text()).toContain('bots.runs.detail.continuing');
    state.sessionActiveIds.value = [running.id];
    await flushPromises();
    expect(status.classes()).toContain('running');
    expect(status.text()).toContain('bots.uxWorkspace.paperRunning');
    state.bots.value[0].mode = 'live';
    await flushPromises();
    expect(status.text()).toContain('bots.uxWorkspace.liveRunning');
    wrapper.unmount();
  });

  it.each(['offline'] as const)('keeps the observed %s pause reason after the browser recovers', async (reason) => {
    const running = { ...bot(), status: 'running' as const };
    state.bots.value = [running];
    state.selectedId.value = running.id;
    state.sessionActiveIds.value = [running.id];
    const wrapper = render();
    const status = wrapper.get('[data-testid="bot-runtime-status"]');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    window.dispatchEvent(new Event('offline'));
    state.sessionActiveIds.value = [];
    state.bots.value[0].status = 'paused';
    await flushPromises();
    expect(status.classes()).toContain('paused');
    expect(status.text()).toContain(`bots.uxWorkspace.${reason}`);
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('online'));
    await flushPromises();
    expect(status.text()).toContain(`bots.uxWorkspace.${reason}Resume`);
    expect(state.startBot).not.toHaveBeenCalled();
    state.bots.value[0].status = 'running';
    state.sessionActiveIds.value = [running.id];
    await flushPromises();
    expect(status.text()).toContain('bots.uxWorkspace.paperRunning');
    wrapper.unmount();
  });

  it('explains idle, manual pause, attention and stopped states independently of browser interruptions', async () => {
    state.bots.value = [bot()];
    state.selectedId.value = 'bot-1';
    const wrapper = render();
    const status = wrapper.get('[data-testid="bot-runtime-status"]');
    expect(status.text()).toContain('bots.uxWorkspace.paperReady');
    state.bots.value[0].mode = 'live';
    await flushPromises();
    expect(status.text()).toContain('bots.uxWorkspace.liveReady');
    state.bots.value[0].status = 'paused';
    state.bots.value[0].activity = [{ id: 'pause', kind: 'status', timestamp: 1, message: 'bots.events.paused' }];
    state.bots.value[0].sessionExpiresAt = Date.now() + 3_600_000;
    await flushPromises();
    expect(status.text()).toContain('bots.runs.detail.paused');
    state.bots.value[0].sessionExpiresAt = Date.now() - 1;
    await flushPromises();
    expect(status.text()).toContain('bots.runs.detail.ended');
    for (const next of ['attention', 'stopped'] as const) {
      state.bots.value[0].status = next;
      await flushPromises();
      expect(status.text()).toContain(`bots.uxWorkspace.${next}`);
    }
    wrapper.unmount();
  });

  it('updates strategy explanations and capital units before creating a paper bot', async () => {
    const wrapper = render();
    await wrapper.get('[data-testid="your-bots-tab"]').trigger('click');
    await flushPromises();
    await wrapper.get('[data-testid="new-bot"]').trigger('click');
    for (const kind of ['dca', 'threshold', 'sma', 'ai']) {
      await wrapper.get('[data-testid="draft-strategy"]').setValue(kind);
      expect(wrapper.get('[data-testid="draft-strategy-explanation"]').text()).toContain(
        `bots.uxWorkspace.strategyDescriptions.${kind}`
      );
    }
    await wrapper.get('[data-testid="asset-in"]').setValue('val');
    expect(wrapper.get('[data-testid="allocation"]').element.parentElement?.textContent).toContain('VAL');
    expect(state.createBot).not.toHaveBeenCalled();
    expect(state.startBot).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('keeps external-wallet consent but never asks for the existing wallet password', async () => {
    state.bots.value = [bot('live')];
    state.selectedId.value = 'bot-1';
    state.externalWallet.value = true;
    const wrapper = render();
    await wrapper.get('[data-testid="start"]').trigger('click');
    expect(wrapper.find('[data-testid="wallet-password"]').exists()).toBe(false);
    expect(wrapper.get('[role="dialog"]').text()).toContain('bots.externalSigning');
    await wrapper.get('[data-testid="consent-checkbox"]').setValue(true);
    await wrapper.get('[data-testid="consent-form"]').trigger('submit');
    await flushPromises();
    expect(state.startBot).toHaveBeenCalledWith('bot-1', {});
    wrapper.unmount();
  });

  it('keeps running and waiting controls ahead of setup below the visual study', async () => {
    await router.push('/bots');
    const running = { ...bot(), id: 'running', status: 'running' as const, sessionExpiresAt: Date.now() + 3_600_000 };
    const ended = { ...bot(), id: 'ended', status: 'paused' as const };
    state.bots.value = [running, ended];
    state.sessionActiveIds.value = ['running'];
    const wrapper = render();
    const panel = wrapper.get('[data-testid="bots-runs"]');
    expect(panel.element.parentElement).toBe(wrapper.getComponent({ name: 'QuantCommandCenter' }).element);
    expect(panel.element.nextElementSibling).toBe(wrapper.get('[data-testid="smart-launch"]').element);
    expect(panel.text()).toContain('bots.runs.keepOpen');
    expect(panel.find('[data-testid="bot-run-running"]').exists()).toBe(true);
    expect(panel.find('[data-testid="bot-run-ended"]').exists()).toBe(false);
    expect(panel.get('[data-testid="bots-runs-manage"]').attributes('href')).toBe('/bots/my-bots');
    await panel.get('[data-testid="bot-run-pause-running"]').trigger('click');
    expect(mocks.runs.pause).toHaveBeenCalledWith('running');
    state.bots.value = [ended];
    state.sessionActiveIds.value = [];
    await flushPromises();
    expect(wrapper.find('[data-testid="bots-runs"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('continues an interrupted built-in wallet run until its saved end after the password and consent', async () => {
    const persisted = bot('live');
    persisted.status = 'running';
    persisted.sessionExpiresAt = Date.now() + 3 * 3_600_000;
    state.bots.value = [persisted];
    state.selectedId.value = 'bot-1';
    const wrapper = render();
    expect(wrapper.get('[data-testid="start"]').text()).toBe('bots.resume');
    await wrapper.get('[data-testid="start"]').trigger('click');
    expect(wrapper.find('[data-testid="consent-form"]').exists()).toBe(true);
    // The dialog shows when the continued run ends instead of a new run length.
    expect(wrapper.find('[data-testid="consent-runs-until"]').exists()).toBe(true);
    expect(state.startBot).not.toHaveBeenCalled();
    expect(wrapper.get('fieldset').attributes('disabled')).toBeDefined();
    await wrapper.get('[data-testid="wallet-password"]').setValue('secret');
    await wrapper.get('[data-testid="consent-checkbox"]').setValue(true);
    await wrapper.get('[data-testid="consent-form"]').trigger('submit');
    await flushPromises();
    expect(state.startBot).toHaveBeenCalledWith('bot-1', { password: 'secret', continueRun: true });
    wrapper.unmount();
  });

  it.each(['super-smart-orbit', 'smart-v2'] as const)('shows Smart terms when resuming %s', async (policy) => {
    const persisted = smartExecutionBot(Date.now());
    persisted.account = 'account';
    persisted.strategy.quotePolicy = policy;
    state.assets.value = [persisted.assetIn, persisted.assetOut];
    state.bots.value = [persisted];
    state.selectedId.value = persisted.id;
    const wrapper = render();
    expect(wrapper.get('[data-testid="start"]').text()).toBe('bots.resume');
    await wrapper.get('[data-testid="start"]').trigger('click');
    const consent = wrapper.get('[data-testid="consent-form"]');
    const terms = consent.get('[data-testid="smart-review"]').text();
    expect(terms).toContain('bots.smartLaunch.risk');
    expect(terms).toContain('bots.studio.orbitRecoveryTarget');
    expect(terms).toContain('bots.studio.orbitRisk');
    expect(terms).not.toContain('bots.studio.smartRisk');
    expect(consent.text()).not.toContain('bots.smartLaunch.impact');
    expect(consent.text()).toContain('bots.studio.dynamicMaximum');
    expect(consent.text()).toContain('3 XOR');
    expect(consent.text()).toContain('bots.startFlow.hourly');
    expect(consent.text()).not.toContain('bots.startFlow.seconds');
    expect(consent.find('[data-testid="consent-runs-until"]').exists()).toBe(true);
    expect(state.prepareLiveBot).not.toHaveBeenCalled();
    expect(state.startBot).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it.each([
    ['smart-v3', '4', 'bots.studio.smartRiskTarget'],
    ['smart-v3', '5', 'bots.studio.smartRiskTarget'],
    ['smart-v4', '4', 'bots.studio.smartDepthTarget'],
    ['smart-v4', '5', 'bots.studio.smartDepthTarget'],
  ] as const)(
    'shows the saved %s normal limit of %s%% and the 5%% sale limit on resume',
    async (policy, normal, target) => {
      const persisted = smartExecutionBot(Date.now());
      persisted.account = 'account';
      persisted.policy.maxPriceImpactPercent = normal;
      persisted.strategy.quotePolicy = policy;
      state.assets.value = [persisted.assetIn, persisted.assetOut];
      state.bots.value = [persisted];
      state.selectedId.value = persisted.id;
      mocks.translate.mockImplementation((key: string, params?: Record<string, unknown>) =>
        params ? `${key} ${JSON.stringify(params)}` : key
      );
      const wrapper = render();
      const limits = `bots.smartLaunch.impact {"normal":"${normal}","sale":"5"}`;
      expect(wrapper.get('[data-testid="smart-settings-impact"]').text()).toContain(limits);
      expect(wrapper.get('.bot-inspector').text()).toContain(target);
      await wrapper.get('[data-testid="start"]').trigger('click');
      const consent = wrapper.get('[data-testid="consent-form"]');
      expect(consent.get('[data-testid="review-limits"]').text()).toContain(limits);
      const terms = consent.get('[data-testid="smart-review"]');
      expect(terms.findAll('p').map((paragraph) => paragraph.text())).toEqual([
        target,
        'bots.studio.orbitTarget',
        'bots.studio.orbitRecoveryTarget',
        'bots.studio.smartRisk',
      ]);
      expect(consent.find('[data-testid="consent-runs-until"]').exists()).toBe(true);
      expect(state.startBot).not.toHaveBeenCalled();
      wrapper.unmount();
    }
  );

  it.each([
    ['smart-v7', 'smartSeven', 'smartEight'],
    ['smart-v8', 'smartEight', 'smartNine'],
    ['smart-v9', 'smartNine', 'smartEight'],
    ['smart-v10', 'smartNine', 'smartEight'],
    ['smart-v11', 'smartEleven', 'smartNine'],
    ['smart-v12', 'smartTwelve', 'smartThirteen'],
    ['smart-v13', 'smartThirteen', 'smartFourteen'],
    ['smart-v14', 'smartFourteen', 'smartFifteen'],
    ['smart-v15', 'smartFifteen', 'smartSixteen'],
    ['smart-v16', 'smartSixteen', 'smartSeventeen'],
    ['smart-v17', 'smartSeventeen', 'smartEighteen'],
    ['smart-v18', 'smartEighteen', 'smartNineteen'],
    ['smart-v19', 'smartNineteen', 'smartTwenty'],
    ['smart-v20', 'smartTwenty', 'smartTwentyOne'],
    ['smart-v21', 'smartTwentyOne', 'smartTwentyTwo'],
    ['smart-v22', 'smartTwentyTwo', 'smartTwentyOne'],
  ] as const)('keeps the approved opening and sale terms when resuming %s', async (policy, approved, other) => {
    const persisted = smartExecutionBot(Date.now());
    persisted.account = 'account';
    persisted.strategy.quotePolicy = policy;
    state.assets.value = [persisted.assetIn, persisted.assetOut];
    state.bots.value = [persisted];
    state.selectedId.value = persisted.id;
    const wrapper = render();
    expect(wrapper.get('[data-testid="start"]').text()).toBe('bots.resume');
    await wrapper.get('[data-testid="start"]').trigger('click');
    for (const selector of ['.bot-inspector', '[data-testid="smart-review"]']) {
      const terms = wrapper.get(selector).text();
      expect(terms).toContain(`bots.studio.${approved}Target`);
      const gridRules = [
        'smart-v12',
        'smart-v13',
        'smart-v14',
        'smart-v15',
        'smart-v16',
        'smart-v17',
        'smart-v18',
        'smart-v19',
        'smart-v20',
        'smart-v21',
        'smart-v22',
      ].includes(policy);
      const crowdRules = policy === 'smart-v11' || gridRules;
      if (crowdRules) expect(terms).not.toContain('OpeningTarget');
      else expect(terms).toContain(`bots.studio.${approved}OpeningTarget`);
      expect(terms).not.toContain(`bots.studio.${other}Target`);
      expect(terms).not.toContain(`bots.studio.${other}OpeningTarget`);
      const liquidityRules = policy === 'smart-v10' || crowdRules;
      expect(terms.includes('bots.studio.smartTenLiquidity')).toBe(liquidityRules);
      expect(terms.includes('bots.studio.smartElevenRisk')).toBe(crowdRules);
      expect(terms.includes('bots.studio.smartElevenTarget')).toBe(policy === 'smart-v11');
      expect(terms.includes('bots.studio.smartTwelveTarget')).toBe(policy === 'smart-v12');
      expect(terms.includes('bots.studio.smartTwelveRisk')).toBe(gridRules);
      expect(terms.includes('bots.studio.smartThirteenTarget')).toBe(policy === 'smart-v13');
      expect(terms.includes('bots.studio.smartThirteenSales')).toBe(policy === 'smart-v13');
      expect(terms.includes('bots.studio.smartFourteenTarget')).toBe(policy === 'smart-v14');
      expect(terms.includes('bots.studio.smartFourteenSales')).toBe(policy === 'smart-v14');
      expect(terms.includes('bots.studio.smartFifteenTarget')).toBe(policy === 'smart-v15');
      expect(terms.includes('bots.studio.smartFifteenSales')).toBe(policy === 'smart-v15');
      expect(terms.includes('bots.studio.smartSixteenTarget')).toBe(policy === 'smart-v16');
      expect(terms.includes('bots.studio.smartSeventeenTarget')).toBe(policy === 'smart-v17');
      expect(terms.includes('bots.studio.smartEighteenTarget')).toBe(policy === 'smart-v18');
      expect(terms.includes('bots.studio.smartEighteenSales')).toBe(policy === 'smart-v18');
      expect(terms.includes('bots.studio.smartNineteenTarget')).toBe(policy === 'smart-v19');
      expect(terms.includes('bots.studio.smartNineteenSales')).toBe(policy === 'smart-v19');
      expect(terms.includes('bots.studio.smartTwentyTarget')).toBe(policy === 'smart-v20');
      expect(terms.includes('bots.studio.smartTwentySales')).toBe(policy === 'smart-v20' || policy === 'smart-v21');
      expect(terms.includes('bots.studio.smartTwentyTwoSales')).toBe(policy === 'smart-v22');
      expect(terms.includes('bots.studio.smartTwentyOneTarget')).toBe(policy === 'smart-v21');
      expect(terms.includes('bots.studio.smartTwentyTwoTarget')).toBe(policy === 'smart-v22');
      expect(terms.includes('bots.studio.smartSixteenSales')).toBe(policy === 'smart-v16' || policy === 'smart-v17');
      expect(terms.includes('bots.studio.orbitRecoveryTarget')).toBe(
        ![
          'smart-v14',
          'smart-v15',
          'smart-v16',
          'smart-v17',
          'smart-v18',
          'smart-v19',
          'smart-v20',
          'smart-v21',
          'smart-v22',
        ].includes(policy)
      );
      expect(terms.includes('bots.studio.smartTwelveSales')).toBe(policy === 'smart-v12');
      expect(terms.includes('bots.studio.smartTenRisk')).toBe(liquidityRules && !gridRules);
      expect(terms.includes('bots.studio.smartRisk')).toBe(!liquidityRules);
      expect(terms).not.toContain('bots.studio.smartOpeningTarget');
      expect(terms.includes('bots.studio.smartReboundTarget')).toBe(!gridRules);
    }
    expect(state.startBot).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('asks a disconnected user to connect from the consent dialog before continuing a live run', async () => {
    const persisted = bot('live');
    persisted.status = 'running';
    persisted.sessionExpiresAt = Date.now() + 3_600_000;
    state.walletConnected.value = false;
    state.bots.value = [persisted];
    state.selectedId.value = 'bot-1';
    const wrapper = render();
    expect(wrapper.get('[data-testid="start"]').text()).toBe('bots.resume');
    await wrapper.get('[data-testid="start"]').trigger('click');
    expect(wrapper.find('[data-testid="consent-form"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="consent-runs-until"]').exists()).toBe(true);
    expect(mocks.connect).not.toHaveBeenCalled();
    expect(state.startBot).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('starts a new reviewed run when the saved run has ended', async () => {
    const persisted = bot('live');
    persisted.status = 'running';
    state.bots.value = [persisted];
    state.selectedId.value = 'bot-1';
    const wrapper = render();
    expect(wrapper.get('[data-testid="start"]').text()).toBe('bots.start');
    await wrapper.get('[data-testid="start"]').trigger('click');
    expect(wrapper.find('[data-testid="consent-form"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="consent-runs-until"]').exists()).toBe(false);
    await wrapper.get('[data-testid="wallet-password"]').setValue('secret');
    await wrapper.get('[data-testid="consent-checkbox"]').setValue(true);
    await wrapper.get('[data-testid="consent-form"]').trigger('submit');
    await flushPromises();
    expect(state.startBot).toHaveBeenCalledWith('bot-1', { password: 'secret' });
    wrapper.unmount();
  });

  it('resumes paper and external-wallet runs at once, keeping their saved end', async () => {
    const paused = bot('live');
    paused.status = 'paused';
    paused.activity = [{ id: 'pause', kind: 'status', timestamp: 1, message: 'bots.events.paused' }];
    paused.sessionExpiresAt = Date.now() + 3_600_000;
    state.externalWallet.value = true;
    state.bots.value = [paused];
    state.selectedId.value = 'bot-1';
    const wrapper = render();
    await wrapper.get('[data-testid="start"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="consent-form"]').exists()).toBe(false);
    expect(state.startBot).toHaveBeenCalledWith('bot-1', { continueRun: true });
    state.startBot.mockClear();
    state.externalWallet.value = false;
    state.bots.value = [{ ...paused, mode: 'paper' }];
    await flushPromises();
    await wrapper.get('[data-testid="start"]').trigger('click');
    await flushPromises();
    expect(state.startBot).toHaveBeenCalledWith('bot-1', { continueRun: true });
    wrapper.unmount();
  });

  it('discovers current provider models, persists only selected metadata and transfers the credential closure', async () => {
    const ai = bot();
    ai.strategy.kind = 'ai';
    state.bots.value = [ai];
    state.selectedId.value = ai.id;
    const wrapper = render();
    expect(wrapper.find('input[maxlength="120"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="editor-model"]').attributes('disabled')).toBeDefined();
    await wrapper.get('[data-testid="editor-load-models"]').trigger('click');
    await wrapper.get('[data-testid="provider-key"]').setValue('private-provider-key');
    await wrapper.get('[data-testid="provider-form"]').trigger('submit');
    await flushPromises();
    expect(mocks.createAi).toHaveBeenCalledWith('openai', { apiKey: 'private-provider-key', model: '', endpoint: '' });
    expect(client.listModels).toHaveBeenCalledOnce();
    expect(wrapper.find('[data-testid="provider-key"]').exists()).toBe(false);
    expect(
      wrapper
        .get('[data-testid="provider-model"]')
        .findAll('option')
        .map((option) => option.attributes('value'))
    ).toEqual(['current-model', 'other-model']);
    expect(state.connectProviderClient).not.toHaveBeenCalled();
    await wrapper.get('[data-testid="provider-model"]').setValue('other-model');
    await wrapper.get('[data-testid="provider-form"]').trigger('submit');
    await flushPromises();
    expect(client.selectModel).toHaveBeenLastCalledWith('other-model');
    expect(state.updateBot).toHaveBeenCalledWith({ ...ai, model: 'other-model' });
    expect(JSON.stringify(state.updateBot.mock.calls)).not.toContain('private-provider-key');
    expect(state.connectProviderClient).toHaveBeenCalledWith(
      'bot-1',
      client,
      {
        provider: 'openai',
        model: 'other-model',
        endpoint: '',
      },
      expect.any(AbortSignal)
    );
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
    wrapper.unmount();
    expect(client.disconnect).not.toHaveBeenCalled();
  });

  it('clears failed model-discovery keys and offers retry without an invented model list', async () => {
    const ai = bot();
    ai.strategy.kind = 'ai';
    state.bots.value = [ai];
    state.selectedId.value = ai.id;
    vi.mocked(client.listModels).mockRejectedValue(new Error('provider body must not reach UI'));
    const wrapper = render();
    await wrapper.get('[data-testid="editor-load-models"]').trigger('click');
    await wrapper.get('[data-testid="provider-key"]').setValue('private-provider-key');
    await wrapper.get('[data-testid="provider-form"]').trigger('submit');
    await flushPromises();
    expect(wrapper.get<HTMLInputElement>('[data-testid="provider-key"]').element.value).toBe('');
    expect(wrapper.text()).toContain('bots.labAi.modelsUnavailable');
    expect(wrapper.text()).not.toContain('provider body must not reach UI');
    expect(client.disconnect).toHaveBeenCalled();
    expect(state.updateBot).not.toHaveBeenCalled();
    expect(state.connectProviderClient).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('revokes cancelled discovery and ignores late models after provider changes', async () => {
    const ai = bot();
    ai.strategy.kind = 'ai';
    state.bots.value = [ai];
    state.selectedId.value = ai.id;
    let resolve!: (models: BotAiModel[]) => void;
    vi.mocked(client.listModels).mockReturnValue(
      new Promise((done) => {
        resolve = done;
      })
    );
    const wrapper = render();
    await wrapper.get('[data-testid="editor-load-models"]').trigger('click');
    await wrapper.get('[data-testid="provider-key"]').setValue('private-provider-key');
    await wrapper.get('[data-testid="provider-form"]').trigger('submit');
    await wrapper.get('[data-testid="editor-provider"]').setValue('claude');
    expect(client.disconnect).toHaveBeenCalled();
    expect(vi.mocked(client.listModels).mock.calls[0][0]?.aborted).toBe(true);
    resolve([{ id: 'stale-model', name: 'Must not appear', createdAt: 1 }]);
    await flushPromises();
    expect(wrapper.text()).not.toContain('Must not appear');
    expect(state.connectProviderClient).not.toHaveBeenCalled();
    expect(wrapper.get<HTMLSelectElement>('[data-testid="editor-model"]').element.value).toBe('');
    wrapper.unmount();
  });

  it.each(['dca', 'threshold', 'ai'] as const)(
    'clears SMA-only timing when explicitly changing the editor to %s, while unrelated edits preserve it',
    async (kind) => {
      const existing = bot();
      existing.strategy.kind = 'sma';
      existing.strategy.signalTiming = 'live-price';
      state.bots.value = [existing];
      state.selectedId.value = existing.id;
      const wrapper = render();
      await wrapper.get('[data-testid="bot-interval-blocks"]').setValue('10');
      await wrapper.get('.bot-inspector form').trigger('submit');
      await flushPromises();
      expect(state.updateBot.mock.calls.at(-1)?.[0].strategy).toMatchObject({
        kind: 'sma',
        signalTiming: 'live-price',
        intervalMs: 60000,
      });
      await wrapper.get('[data-testid="editor-strategy"]').setValue(kind);
      await wrapper.get('.bot-inspector form').trigger('submit');
      await flushPromises();
      const changed = state.updateBot.mock.calls.at(-1)?.[0].strategy;
      expect(changed.kind).toBe(kind);
      expect(changed).not.toHaveProperty('signalTiming');
      expect(existing.strategy).toMatchObject({ kind: 'sma', signalTiming: 'live-price', intervalMs: 3600000 });
      expect(state.startBot).not.toHaveBeenCalled();
      wrapper.unmount();
    }
  );

  it('shows saved hourly cadence in blocks and saves an explicit one-block cadence as six seconds', async () => {
    const existing = bot();
    state.bots.value = [existing];
    state.selectedId.value = existing.id;
    const wrapper = render();
    const cadence = wrapper.get<HTMLInputElement>('[data-testid="bot-interval-blocks"]');
    expect(cadence.element.value).toBe('600');
    await wrapper.get('.bot-inspector form').trigger('submit');
    await flushPromises();
    expect(state.updateBot.mock.calls.at(-1)?.[0].strategy.intervalMs).toBe(3600000);
    await cadence.setValue('1');
    await wrapper.get('.bot-inspector form').trigger('submit');
    await flushPromises();
    expect(state.updateBot.mock.calls.at(-1)?.[0].strategy.intervalMs).toBe(6000);
    wrapper.unmount();
  });

  it('preserves non-aligned saved durations unless edited and rejects fractional or zero block edits', async () => {
    const existing = bot();
    existing.strategy.intervalMs = 6501;
    state.bots.value = [existing];
    state.selectedId.value = existing.id;
    const wrapper = render();
    await wrapper.get('.bot-inspector form').trigger('submit');
    await flushPromises();
    expect(state.updateBot.mock.calls.at(-1)?.[0].strategy.intervalMs).toBe(6501);
    state.updateBot.mockClear();
    for (const value of ['0', '1.5']) {
      await wrapper.get('[data-testid="bot-interval-blocks"]').setValue(value);
      await wrapper.get('.bot-inspector form').trigger('submit');
      await flushPromises();
      expect(state.updateBot).not.toHaveBeenCalled();
      expect(wrapper.text()).toContain('bots.errors.config');
    }
    wrapper.unmount();
  });

  it('requires review before applying an AI-generated historical strategy', async () => {
    const ai = bot();
    ai.strategy.kind = 'ai';
    state.bots.value = [ai];
    state.selectedId.value = ai.id;
    state.providerConnectedIds.value = [ai.id];
    const wrapper = render();
    await wrapper.get('[data-testid="suggest-strategy"]').trigger('click');
    await flushPromises();
    expect(state.suggestStrategy).toHaveBeenCalledWith('bot-1');
    expect(state.updateBot).not.toHaveBeenCalled();
    expect(wrapper.get('[role="dialog"]').text()).toContain('bots.strategies.threshold');
    await wrapper.get('[role="dialog"] .primary').trigger('click');
    await flushPromises();
    expect(state.updateBot).toHaveBeenCalledWith(
      expect.objectContaining({ strategy: expect.objectContaining({ kind: 'threshold', threshold: '2' }) })
    );
    expect(state.startBot).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('passes historical assumptions to the backtest adapter without invoking live execution', async () => {
    const history = {
      candles: [{ timestamp: Date.UTC(2026, 2, 1, 1), close: '2' }],
      missing: 0,
      denominationVerified: true,
      identity: { genesisHash: 'sora', denominator: '1000' },
    };
    mocks.loadHistory.mockResolvedValueOnce(history);
    mocks.loadFees.mockResolvedValueOnce({
      networkFeeXor: '0.100020612589707326',
      swapFeePercent: '0.6',
      sellNetworkFeeXor: '0.200020612589707326',
      sellSwapFeePercent: '0.7',
      priceImpactPercent: '1.25',
      sellPriceImpactPercent: '2.5',
      expiresAt: Date.now() + 60_000,
      genesisHash: 'sora',
      denominator: '1000',
    });
    state.bots.value = [bot()];
    state.selectedId.value = 'bot-1';
    const wrapper = render();
    await wrapper.get('[data-testid="backtest"]').trigger('click');
    await wrapper.get('[data-testid="backtest-form"]').trigger('submit');
    await flushPromises();
    expect(state.backtestBot).toHaveBeenCalledWith('bot-1', {
      days: 30,
      interval: 'hour',
      slippagePercent: '0.5',
      feeAmount: '0.100020612589707326',
      swapFeePercent: '0.6',
      sellFeeAmount: '0.200020612589707326',
      sellSwapFeePercent: '0.7',
      priceImpactPercent: '1.25',
      sellPriceImpactPercent: '2.5',
      history,
    });
    expect(state.startBot).not.toHaveBeenCalled();
    expect(mocks.loadHistory).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({ historyStartAt: Date.UTC(2026, 2, 1) })
    );
    wrapper.unmount();
  });

  it('does not run a saved bot backtest when current chain fees cannot be verified', async () => {
    mocks.loadFees.mockRejectedValueOnce(new Error('bots.errors.quote'));
    state.bots.value = [bot()];
    state.selectedId.value = 'bot-1';
    const wrapper = render();
    await wrapper.get('[data-testid="backtest"]').trigger('click');
    await wrapper.get('[data-testid="backtest-form"]').trigger('submit');
    await flushPromises();
    expect(state.backtestBot).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('bots.errors.quote');
    wrapper.unmount();
  });
  it('rejects legacy history and current fees from different finalized denomination identities', async () => {
    mocks.loadFees.mockResolvedValueOnce({ genesisHash: 'sora', denominator: '1000', expiresAt: Date.now() + 60_000 });
    mocks.loadHistory.mockResolvedValueOnce({ identity: { genesisHash: 'sora', denominator: '1' } });
    state.bots.value = [bot()];
    state.selectedId.value = 'bot-1';
    const wrapper = render();
    await wrapper.get('[data-testid="backtest"]').trigger('click');
    await wrapper.get('[data-testid="backtest-form"]').trigger('submit');
    await flushPromises();
    expect(state.backtestBot).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('bots.errors.denomination');
    wrapper.unmount();
  });

  /** Complete only the new navigation cases' controller contract while mounting the real Discovery UI. */
  function installNavigationCampaignController() {
    const campaigns = {
      discoveryCampaigns: ref([]),
      prepareDiscoveryCampaign: vi.fn(async () => {
        throw new Error('Unexpected discovery preparation during watch navigation');
      }),
      startDiscoveryCampaign: vi.fn(async () => {
        throw new Error('Unexpected discovery authorization during watch navigation');
      }),
      prepareDiscoveryCampaignResume: vi.fn(async () => {
        throw new Error('Unexpected discovery resume preparation during watch navigation');
      }),
      pauseDiscoveryCampaign: vi.fn(async () => {
        throw new Error('Unexpected discovery pause during watch navigation');
      }),
      closeDiscoveryCampaign: vi.fn(async () => {
        throw new Error('Unexpected discovery close during watch navigation');
      }),
      readDiscoveryCampaignOrders: vi.fn(async (): Promise<BotOrder[]> => []),
    };
    Object.assign(state, campaigns);
    return campaigns;
  }

  /** Seed only validated public recovery for the route boundary; no assistant or wallet authority is supplied. */
  function seedNavigationWatch(): string {
    const now = Date.parse('2026-09-26T00:45:00Z');
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const genesis = `0x${'ab'.repeat(32)}`;
    const network = JSON.stringify([true, genesis, 'wss://node', 130]);
    const identity = JSON.stringify([true, 'tc1-public-address', 'polkadot-js', true, genesis, 'wss://node', 130]);
    const checkpoint: AutopilotWatchCheckpoint = {
      version: 1,
      savedAt: now - 3_600_000,
      identity,
      network,
      assistantKind: 'desktop',
      input: {
        assetInAddress: KUSD.address,
        assetOutAddress: XOR.address,
        capital: '10',
        feeBudgetXor: '1',
        maxLossPercent: '10',
        targetReturnPercent: '5',
        title: 'Maximize XOR',
        valuationAsset: 'output',
      },
      lastAttemptedCompletedThrough: now - 45 * 60_000,
    };
    checkpoint.trainingDiagnostics = copyAutopilotTrainingWatchDiagnostics(
      { stage: 'training', failures: [{ candidate: 1, reasons: ['netLoss'] }] },
      checkpoint.lastAttemptedCompletedThrough,
      checkpoint
    )!;
    expect(writeAutopilotWatchCheckpoint(checkpoint)).toBe(true);
    state.assets.value = [KUSD, XOR];
    state.connectionIdentity.value = identity;
    state.readConnectionIdentity.mockImplementation(() => state.connectionIdentity.value);
    state.readNetworkIdentity.mockReturnValue(network);
    (mocks.connection as { soraAddress: ReturnType<typeof ref<string>> }).soraAddress.value = 'tc1-public-address';
    return sessionStorage.getItem('polkaswap-bots-opportunity-watch-v1')!;
  }

  it.each(['lab', 'discover', 'backtesting', 'my-bots'] as const)(
    'keeps the exact paused watch when the user visits %s and returns to AI trading',
    async (section) => {
      // jsdom backs animation frames with setInterval, which the shared fixture runs synchronously.
      if (section === 'discover') vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
      await router.push('/bots');
      const campaigns = installNavigationCampaignController();
      const stored = seedNavigationWatch();
      const wrapper = render();
      try {
        await flushPromises();
        expect(wrapper.get('[data-testid="bots-ai-toggle"]').attributes('aria-expanded')).toBe('true');
        expect(wrapper.get('[data-testid="autopilot-watch-resume"]').isVisible()).toBe(true);
        if (section === 'lab') await wrapper.get('[data-testid="bots-advanced"]').trigger('click');
        else await router.push(`/bots/${section}`);
        await flushPromises();
        expect(router.currentRoute.value.params.section).toBe(section);
        expect(wrapper.find('[data-testid="autopilot"]').exists()).toBe(false);
        if (section === 'discover') {
          vi.advanceTimersToNextFrame();
          await nextTick();
          const discovery = wrapper.getComponent({ name: 'BotDiscovery' });
          expect(wrapper.get('[data-testid="bot-discovery"]').isVisible()).toBe(true);
          expect(discovery.props('campaigns')).toEqual([]);
          expect(discovery.props('prepare')).toBe(campaigns.prepareDiscoveryCampaign);
          expect(discovery.props('authorize')).toBe(campaigns.startDiscoveryCampaign);
          expect(discovery.props('prepareResume')).toBe(campaigns.prepareDiscoveryCampaignResume);
          expect(discovery.props('pauseCampaign')).toBe(campaigns.pauseDiscoveryCampaign);
          expect(discovery.props('closeCampaign')).toBe(campaigns.closeDiscoveryCampaign);
          expect(discovery.props('readCampaignOrders')).toBe(campaigns.readDiscoveryCampaignOrders);
        }
        expect(sessionStorage.getItem('polkaswap-bots-opportunity-watch-v1')).toBe(stored);

        await router.push('/bots');
        await flushPromises();
        if (section === 'discover') expect(vi.getTimerCount()).toBe(0);
        expect(wrapper.get('[data-testid="autopilot-watch-owner"]').text()).toBe('tc1-public-address');
        expect(wrapper.get<HTMLInputElement>('[data-testid="autopilot-capital"]').element.value).toBe('10');
        expect(wrapper.get<HTMLInputElement>('[data-testid="autopilot-loss"]').element.value).toBe('10');
        expect(wrapper.get<HTMLInputElement>('[data-testid="autopilot-fee-budget"]').element.value).toBe('1');
        expect(wrapper.get<HTMLSelectElement>('[data-testid="autopilot-asset-in"]').element.value).toBe(KUSD.address);
        expect(wrapper.get<HTMLSelectElement>('[data-testid="autopilot-asset-out"]').element.value).toBe(XOR.address);
        expect(wrapper.get('[data-testid="autopilot-watch-resume"]').attributes('disabled')).toBeUndefined();
        expect(wrapper.get('[data-testid="autopilot-diagnostics"]').text()).toContain(
          'bots.autopilot.diagnostics.netLoss'
        );
        expect(wrapper.find('[data-testid="autopilot-watching"]').exists()).toBe(false);
        expect(sessionStorage.getItem('polkaswap-bots-opportunity-watch-v1')).toBe(stored);
        expect(mocks.createAi).not.toHaveBeenCalled();
        expect(mocks.loadHistory).not.toHaveBeenCalled();
        expect(state.prepareLiveBot).not.toHaveBeenCalled();
        expect(state.saveLiveBot).not.toHaveBeenCalled();
        expect(state.createBot).not.toHaveBeenCalled();
        expect(state.resetGoal).not.toHaveBeenCalled();
        expect(state.startBot).not.toHaveBeenCalled();
        expect(campaigns.prepareDiscoveryCampaign).not.toHaveBeenCalled();
        expect(campaigns.startDiscoveryCampaign).not.toHaveBeenCalled();
        expect(campaigns.prepareDiscoveryCampaignResume).not.toHaveBeenCalled();
        expect(campaigns.pauseDiscoveryCampaign).not.toHaveBeenCalled();
        expect(campaigns.closeDiscoveryCampaign).not.toHaveBeenCalled();
        expect(campaigns.readDiscoveryCampaignOrders).not.toHaveBeenCalled();
      } finally {
        wrapper.unmount();
      }
    }
  );

  it('retains paused recovery through the real leave guard and a fresh Bots mount on return', async () => {
    router = createRouter({
      history: createMemoryHistory(),
      routes: [
        ...botTradingRoutes.map(({ path, name, redirect }) =>
          redirect ? { path, redirect } : { path, name, component: BotsPage }
        ),
        { path: '/outside', component: { template: '<div data-testid="outside-route">Outside</div>' } },
      ],
    });
    await router.push('/bots');
    await router.isReady();
    const campaigns = installNavigationCampaignController();
    const stored = seedNavigationWatch();
    const wrapper = mount(
      { template: '<router-view />' },
      {
        global: {
          plugins: [router],
          stubs: { Teleport: true, BotPlayground: true, StrategyLab: true, QuantCommandCenter: true },
        },
      }
    );
    try {
      await flushPromises();
      expect(wrapper.find('[data-testid="autopilot-watch-resume"]').exists()).toBe(true);

      await router.push('/outside');
      await flushPromises();
      expect(wrapper.find('[data-testid="outside-route"]').exists()).toBe(true);
      expect(sessionStorage.getItem('polkaswap-bots-opportunity-watch-v1')).toBe(stored);
      await router.push('/bots');
      await flushPromises();
      expect(wrapper.get<HTMLInputElement>('[data-testid="autopilot-capital"]').element.value).toBe('10');
      expect(wrapper.get('[data-testid="autopilot-watch-resume"]').attributes('disabled')).toBeUndefined();
      expect(wrapper.find('[data-testid="autopilot-watching"]').exists()).toBe(false);
      expect(sessionStorage.getItem('polkaswap-bots-opportunity-watch-v1')).toBe(stored);
      expect(mocks.createAi).not.toHaveBeenCalled();
      expect(mocks.loadHistory).not.toHaveBeenCalled();
      expect(state.prepareLiveBot).not.toHaveBeenCalled();
      expect(state.saveLiveBot).not.toHaveBeenCalled();
      expect(state.startBot).not.toHaveBeenCalled();
      expect(campaigns.prepareDiscoveryCampaign).not.toHaveBeenCalled();
      expect(campaigns.startDiscoveryCampaign).not.toHaveBeenCalled();
      expect(campaigns.prepareDiscoveryCampaignResume).not.toHaveBeenCalled();
      expect(campaigns.pauseDiscoveryCampaign).not.toHaveBeenCalled();
      expect(campaigns.closeDiscoveryCampaign).not.toHaveBeenCalled();
      expect(campaigns.readDiscoveryCampaignOrders).not.toHaveBeenCalled();
    } finally {
      wrapper.unmount();
    }
  });

  it('still discards navigation-retained recovery on the visible Stop watching action', async () => {
    await router.push('/bots');
    const campaigns = installNavigationCampaignController();
    seedNavigationWatch();
    const wrapper = render();
    try {
      await flushPromises();
      await wrapper.get('[data-testid="bots-advanced"]').trigger('click');
      await flushPromises();
      await router.push('/bots');
      await flushPromises();
      await wrapper.get('[data-testid="autopilot-watch-stop"]').trigger('click');
      await flushPromises();

      expect(sessionStorage.getItem('polkaswap-bots-opportunity-watch-v1')).toBeNull();
      expect(wrapper.find('[data-testid="autopilot-watch-resume"]').exists()).toBe(false);
      expect(wrapper.find('[data-testid="autopilot-go"]').exists()).toBe(true);
      expect(state.prepareLiveBot).not.toHaveBeenCalled();
      expect(state.startBot).not.toHaveBeenCalled();
      expect(campaigns.prepareDiscoveryCampaign).not.toHaveBeenCalled();
      expect(campaigns.startDiscoveryCampaign).not.toHaveBeenCalled();
      expect(campaigns.prepareDiscoveryCampaignResume).not.toHaveBeenCalled();
      expect(campaigns.pauseDiscoveryCampaign).not.toHaveBeenCalled();
      expect(campaigns.closeDiscoveryCampaign).not.toHaveBeenCalled();
      expect(campaigns.readDiscoveryCampaignOrders).not.toHaveBeenCalled();
    } finally {
      wrapper.unmount();
    }
  });

  it('localizes the precise impact cause in both paused recovery and the resumed unsigned watch', async () => {
    const localizedCause = 'The price impact has exceeded the selected value';
    mocks.translate.mockImplementation((key: string) =>
      key === AUTOPILOT_IMPACT_PREFLIGHT_MESSAGE ? localizedCause : key
    );
    await router.push('/bots');
    const checkpoint = JSON.parse(seedNavigationWatch()) as AutopilotWatchCheckpoint;
    delete checkpoint.trainingDiagnostics;
    const failure = copyAutopilotWatchFailure(
      AUTOPILOT_IMPACT_PREFLIGHT_MESSAGE,
      checkpoint.lastAttemptedCompletedThrough,
      checkpoint,
      { stage: 'preflight', cause: 'priceImpact', sampleCount: 5 }
    );
    expect(failure).not.toBeNull();
    checkpoint.lastFailure = failure!;
    expect(writeAutopilotWatchCheckpoint(checkpoint)).toBe(true);
    // This page case exercises rendering and the real portable mailbox, not IndexedDB or new research.
    const exposureStore = {
      read: vi.fn(async () => null),
      reserve: vi.fn(async () => {
        throw new Error('Unexpected validation reservation while resuming a watch');
      }),
      saveDiagnostics: vi.fn(async () => {
        throw new Error('Unexpected validation write while resuming a watch');
      }),
    };
    vi.spyOn(autopilotExposure, 'createAutopilotValidationExposureStore').mockReturnValue(exposureStore);
    const wrapper = render();
    try {
      await flushPromises();
      const saved = wrapper.get('[data-testid="autopilot-watch-saved-error"]');
      expect(saved.text()).toContain(localizedCause);
      expect(saved.text()).not.toContain(AUTOPILOT_IMPACT_PREFLIGHT_MESSAGE);
      await wrapper.get('[data-testid="autopilot-watch-resume"]').trigger('click');
      await flushPromises();
      const connectionId = wrapper.findComponent({ name: 'BotAutopilot' }).props('desktopConnectionId');
      expect(connectionId).toEqual(expect.any(String));
      expect(connectionId).not.toBe('');
      await wrapper.get('[data-testid="autopilot-agent-connection-id"]').setValue(connectionId);
      await wrapper.get('[data-testid="autopilot-agent-acknowledge"]').trigger('click');
      await flushPromises();
      await wrapper.get('[data-testid="autopilot-watch-resume"]').trigger('click');
      await flushPromises();
      expect(wrapper.find('[data-testid="autopilot-watching"]').exists()).toBe(true);
      expect(wrapper.findComponent({ name: 'BotAutopilot' }).props('error')).toBe(localizedCause);
      const active = wrapper.get('[data-testid="autopilot-watch-error"]');
      expect(active.text()).toContain(localizedCause);
      expect(active.text()).not.toContain(AUTOPILOT_IMPACT_PREFLIGHT_MESSAGE);
      const retained = JSON.parse(sessionStorage.getItem('polkaswap-bots-opportunity-watch-v1')!);
      expect(retained.lastFailure).toEqual(failure);
      expect(exposureStore.read).toHaveBeenCalledOnce();
      expect(exposureStore.reserve).not.toHaveBeenCalled();
      expect(exposureStore.saveDiagnostics).not.toHaveBeenCalled();
      expect(mocks.loadHistory).not.toHaveBeenCalled();
      expect(mocks.loadFees).not.toHaveBeenCalled();
      expect(mocks.createAi).not.toHaveBeenCalled();
      expect(state.prepareLiveBot).not.toHaveBeenCalled();
      expect(state.saveLiveBot).not.toHaveBeenCalled();
      expect(state.startBot).not.toHaveBeenCalled();
    } finally {
      wrapper.unmount();
    }
  });

  it.each([
    'historyErrorMessages.liquidityproxy.slippagenottolerated.extra',
    'historyErrorMessages.liquidityproxy.SecretProviderResponse',
    '<img src=x onerror="provider()">',
  ])('does not broaden recognized errors or translation to %s', async (value) => {
    expect(isAutopilotErrorKey(value)).toBe(false);
    mocks.translate.mockImplementation((key: string) =>
      key.startsWith('historyErrorMessages.') ? 'Unexpected broad translation' : key
    );
    state.error.value = value;
    const wrapper = render();
    try {
      await flushPromises();
      expect(wrapper.get('.bots-error').text()).toBe(value);
      expect(wrapper.get('.bots-error').find('img').exists()).toBe(false);
      expect(mocks.translate).not.toHaveBeenCalledWith(value);
      expect(state.startBot).not.toHaveBeenCalled();
    } finally {
      wrapper.unmount();
    }
  });

  describe('notice that a bot check makes no progress', () => {
    const alerts = (wrapper: ReturnType<typeof render>) =>
      wrapper.findAll('[role="alert"]').map((alert) => alert.text());

    it('shows in the error line, gives way to the controller error and goes away with the state', async () => {
      const noProgress = ref(false);
      Object.assign(state, { noProgress });
      const wrapper = render();
      expect(alerts(wrapper)).toEqual([]);
      noProgress.value = true;
      await flushPromises();
      expect(alerts(wrapper)).toEqual(['bots.errors.noProgress']);
      expect(wrapper.get('[role="alert"]').classes()).toEqual(['bots-error']);
      state.error.value = 'bots.errors.history';
      await flushPromises();
      expect(alerts(wrapper)).toEqual(['bots.errors.history']);
      state.error.value = '';
      await flushPromises();
      expect(alerts(wrapper)).toEqual(['bots.errors.noProgress']);
      noProgress.value = false;
      await flushPromises();
      expect(alerts(wrapper)).toEqual([]);
      wrapper.unmount();
    });

    it('gives way to the error of an action on the page', async () => {
      Object.assign(state, { noProgress: ref(true) });
      state.bots.value = [bot()];
      state.selectedId.value = 'bot-1';
      state.startBot.mockRejectedValue(new Error('bots.errors.balance'));
      const wrapper = render();
      await wrapper.get('[data-testid="start"]').trigger('click');
      await flushPromises();
      expect(alerts(wrapper)).toEqual(['bots.errors.balance']);
      wrapper.unmount();
    });

    it('gives way to the set-up error that shows beside the launch card', async () => {
      Object.assign(state, { noProgress: ref(true) });
      await router.push('/bots');
      state.assets.value = [XOR, DAI];
      vi.spyOn(launch, 'prepareLaunch').mockRejectedValue(new Error('bots.errors.history'));
      const wrapper = render();
      expect(alerts(wrapper)).toEqual(['bots.errors.noProgress']);
      await wrapper.get('[data-testid="smart-launch"] form').trigger('submit');
      await flushPromises();
      expect(alerts(wrapper)).toEqual(['bots.errors.history']);
      wrapper.unmount();
    });

    it('shows nothing for a controller without the field', async () => {
      expect(state).not.toHaveProperty('noProgress');
      const wrapper = render();
      await flushPromises();
      expect(alerts(wrapper)).toEqual([]);
      wrapper.unmount();
    });
  });

  describe('bot of a Discovery campaign', () => {
    const NOTE = 'bots.discovery.memberNote';
    /** A saved campaign bot; its record differs from an ordinary live bot only by the campaign it names. */
    const member = (changes: Partial<BotDefinition> = {}): BotDefinition => ({
      ...bot('live'),
      id: 'member',
      name: 'Campaign bot',
      status: 'paused',
      discoveryCampaignId: 'campaign-1',
      ...changes,
    });
    /** Count the elements that show the campaign note and nothing else. */
    const notes = (root: { findAll: (selector: string) => { text: () => string }[] }) =>
      root.findAll('p, span').filter((element) => element.text() === NOTE).length;

    it.each(['idle', 'paused', 'running', 'attention', 'stopped'] as const)(
      'offers no controls of its own while %s and says once per panel what controls it',
      async (status) => {
        state.bots.value = [member({ status, sessionExpiresAt: Date.now() + 3_600_000 })];
        state.selectedId.value = 'member';
        if (status === 'running') state.sessionActiveIds.value = ['member'];
        const wrapper = render();
        const main = wrapper.get('.bot-main');
        for (const id of ['start', 'pause', 'stop']) expect(main.find(`[data-testid="${id}"]`).exists()).toBe(false);
        expect(main.find('.bot-toolbar button').exists()).toBe(false);
        expect(notes(main)).toBe(1);
        const settings = wrapper.get('.bot-inspector');
        expect(settings.find('[data-testid="save-settings"]').exists()).toBe(false);
        expect(settings.find('.delete-button').exists()).toBe(false);
        expect(settings.get('fieldset').attributes('disabled')).toBeDefined();
        expect(settings.text()).not.toContain('bots.stopToEdit');
        expect(notes(settings)).toBe(1);
        const row = wrapper.find('.playground-sessions');
        expect(row.exists()).toBe(!['idle', 'stopped'].includes(status));
        if (row.exists()) {
          expect(row.find('button').exists()).toBe(false);
          expect(notes(row)).toBe(1);
        }
        wrapper.unmount();
      }
    );

    it('keeps every control and no note for an ordinary bot', async () => {
      state.bots.value = [{ ...bot('live'), status: 'running' }];
      state.selectedId.value = 'bot-1';
      state.sessionActiveIds.value = ['bot-1'];
      const wrapper = render();
      expect(wrapper.findAll('.playground-sessions button')).toHaveLength(2);
      expect(wrapper.findAll('.bot-toolbar button').map((button) => button.attributes('data-testid'))).toEqual([
        'pause',
        'stop',
      ]);
      expect(wrapper.find('[data-testid="save-settings"]').exists()).toBe(true);
      expect(wrapper.find('.delete-button').exists()).toBe(true);
      expect(wrapper.get('.bot-inspector').text()).toContain('bots.stopToEdit');
      expect(wrapper.text()).not.toContain(NOTE);
      state.sessionActiveIds.value = [];
      state.bots.value = [bot('live')];
      await flushPromises();
      expect(wrapper.findAll('.bot-toolbar button').map((button) => button.attributes('data-testid'))).toEqual([
        'start',
        'stop',
      ]);
      expect(wrapper.get('.bot-inspector fieldset').attributes('disabled')).toBeUndefined();
      expect(wrapper.text()).not.toContain(NOTE);
      wrapper.unmount();
    });

    it('offers no stop or new run for a finished goal, unlike an ordinary bot', async () => {
      const finished: Partial<BotDefinition> = {
        status: 'stopped',
        goal: { title: 'Goal', targetReturnPercent: '5', maxLossPercent: '5', durationMs: 86_400_000 },
        goalState: { startedAt: 1, baselineValue: '100', lastValue: '105', returnPercent: '5', outcome: 'target' },
      };
      state.bots.value = [member(finished), { ...bot('live'), ...finished }];
      state.selectedId.value = 'member';
      const wrapper = render();
      expect(wrapper.find('[data-testid="goal-next-action"]').exists()).toBe(false);
      state.selectedId.value = 'bot-1';
      await flushPromises();
      expect(wrapper.get('[data-testid="goal-next-action"]').find('[data-testid="goal-reset"]').exists()).toBe(true);
      wrapper.unmount();
    });

    /** The status strip of the selected bot, and the lines of the active bots above the workspace. */
    const strip = (wrapper: ReturnType<typeof render>) => wrapper.get('[data-testid="bot-runtime-status"]');
    const lines = (wrapper: ReturnType<typeof render>) =>
      wrapper.findAll('.playground-sessions > div').map((line) => line.get('span').text());

    it.each(['continuing', 'password', 'wallet', 'open', 'paused', 'ended'] as const)(
      'asks for no action in its status while its run is %s; an ordinary bot keeps the text',
      async (run) => {
        const paused = { status: 'paused' as const, sessionExpiresAt: Date.now() + 3_600_000 };
        state.bots.value = [member(paused), { ...bot('live'), ...paused }];
        state.selectedId.value = 'member';
        const wrapper = render();
        vi.spyOn(mocks.runs, 'stateOf').mockReturnValue(run);
        state.bots.value = [...state.bots.value];
        await flushPromises();
        expect(strip(wrapper).text()).toBe('bots.status.paused');
        expect(strip(wrapper).find('details').exists()).toBe(false);
        expect(notes(wrapper.get('.bot-main'))).toBe(1);
        expect(lines(wrapper)).toEqual(['bots.status.paused', `bots.status.paused · bots.runs.detail.${run}`]);
        expect(notes(wrapper.findAll('.playground-sessions > div')[0])).toBe(1);
        state.selectedId.value = 'bot-1';
        await flushPromises();
        expect(strip(wrapper).get('details p').text()).toBe(`bots.runs.detail.${run}`);
        expect(wrapper.get('.bot-main').text()).not.toContain(NOTE);
        wrapper.unmount();
      }
    );

    it.each([
      ['idle', 'live', 'liveReady'],
      ['idle', 'paper', 'paperReady'],
      ['stopped', 'live', 'stopped'],
    ] as const)('is not asked to start while %s (%s); an ordinary bot is', async (status, mode, detail) => {
      state.bots.value = [member({ status, mode }), { ...bot(mode), status }];
      state.selectedId.value = 'member';
      const wrapper = render();
      expect(strip(wrapper).text()).toBe(`bots.status.${status}`);
      expect(notes(wrapper.get('.bot-main'))).toBe(1);
      state.selectedId.value = 'bot-1';
      await flushPromises();
      expect(strip(wrapper).get('details p').text()).toBe(`bots.uxWorkspace.${detail}`);
      expect(wrapper.get('.bot-main').text()).not.toContain(NOTE);
      wrapper.unmount();
    });

    it('is not asked to resume while the browser is offline or after it reconnects; an ordinary bot is', async () => {
      const running = { status: 'running' as const, sessionExpiresAt: Date.now() + 3_600_000 };
      state.bots.value = [member(running), { ...bot('live'), ...running }];
      state.selectedId.value = 'member';
      state.sessionActiveIds.value = ['member', 'bot-1'];
      const wrapper = render();
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      window.dispatchEvent(new Event('offline'));
      state.sessionActiveIds.value = [];
      await flushPromises();
      expect(strip(wrapper).text()).toBe('bots.status.paused');
      expect(notes(wrapper.get('.bot-main'))).toBe(1);
      expect(lines(wrapper)).toEqual(['bots.status.paused', 'bots.status.paused · bots.uxWorkspace.offline']);
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
      window.dispatchEvent(new Event('online'));
      await flushPromises();
      expect(strip(wrapper).text()).toBe('bots.status.paused');
      expect(notes(wrapper.get('.bot-main'))).toBe(1);
      expect(lines(wrapper)).toEqual(['bots.status.paused', 'bots.status.paused · bots.uxWorkspace.offlineResume']);
      wrapper.unmount();
    });

    it('keeps the facts in its status: runs here, runs in another tab, needs attention', async () => {
      const running = member({ status: 'running', sessionExpiresAt: Date.now() + 3_600_000 });
      state.bots.value = [running];
      state.selectedId.value = 'member';
      state.sessionActiveIds.value = ['member'];
      const wrapper = render();
      expect(strip(wrapper).get('details p').text()).toBe('bots.uxWorkspace.liveRunning');
      vi.spyOn(mocks.runs, 'stateOf').mockReturnValue('elsewhere');
      state.sessionActiveIds.value = [];
      await flushPromises();
      expect(strip(wrapper).get('details p').text()).toBe('bots.runs.state.elsewhere');
      expect(lines(wrapper)).toEqual(['bots.status.running · bots.runs.state.elsewhere']);
      state.bots.value = [{ ...running, status: 'attention' }];
      await flushPromises();
      expect(strip(wrapper).get('details p').text()).toBe('bots.uxWorkspace.attention');
      wrapper.unmount();
    });

    it('still opens to show its log, settings, history test and export', async () => {
      const activity = [{ id: 'entry', kind: 'error' as const, timestamp: 1, message: 'bots.errors.transaction' }];
      state.bots.value = [bot('live'), member({ activity })];
      state.selectedId.value = 'bot-1';
      await router.push('/bots/my-bots');
      const wrapper = render();
      await wrapper.findAll('.bot-row')[1].trigger('click');
      await flushPromises();
      expect(router.currentRoute.value.query.bot).toBe('member');
      expect(wrapper.get('.bot-toolbar h2').text()).toBe('Campaign bot');
      expect(wrapper.get('.activity-list').text()).toContain('bots.errors.transaction');
      expect(wrapper.get<HTMLInputElement>('.bot-inspector input[maxlength="64"]').element.value).toBe('Campaign bot');
      expect(wrapper.find('[data-testid="backtest"]').exists()).toBe(true);
      await wrapper.get('.activity-section button').trigger('click');
      expect(state.exportBot).toHaveBeenCalledWith('member');
      wrapper.unmount();
    });

    it('offers no Stop in a dialog while the controller is busy', async () => {
      state.bots.value = [member(), bot('live')];
      state.selectedId.value = 'member';
      const wrapper = render();
      await wrapper.get('[data-testid="backtest"]').trigger('click');
      state.busy.value = true;
      await flushPromises();
      expect(wrapper.find('[data-testid="backtest-form"]').exists()).toBe(true);
      expect(wrapper.find('[data-testid="stop-pending"]').exists()).toBe(false);
      state.selectedId.value = 'bot-1';
      await flushPromises();
      const stop = wrapper.get<HTMLButtonElement>('[data-testid="stop-pending"]').element;
      state.selectedId.value = 'member';
      await flushPromises();
      stop.click();
      await flushPromises();
      expect(state.stopBot).not.toHaveBeenCalled();
      wrapper.unmount();
    });

    it('ignores a start or resume that arrives after the selection moved to it', async () => {
      const paused: Partial<BotDefinition> = { status: 'paused', sessionExpiresAt: Date.now() + 3_600_000 };
      paused.activity = [{ id: 'pause', kind: 'status', timestamp: 1, message: 'bots.events.paused' }];
      state.externalWallet.value = true;
      state.bots.value = [bot('live'), { ...bot('live'), id: 'bot-2', ...paused }, member(paused)];
      state.selectedId.value = 'bot-1';
      const wrapper = render();
      const start = wrapper.get<HTMLButtonElement>('[data-testid="start"]').element;
      state.selectedId.value = 'bot-2';
      await flushPromises();
      const resume = wrapper.get<HTMLButtonElement>('[data-testid="start"]').element;
      expect(resume.textContent).toContain('bots.resume');
      expect(resume).not.toBe(start);
      state.selectedId.value = 'member';
      await flushPromises();
      start.click();
      await flushPromises();
      expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
      resume.click();
      await flushPromises();
      expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
      expect(state.startBot).not.toHaveBeenCalled();
      wrapper.unmount();
    });

    it('does not start, change or delete it from a dialog that was opened for another bot', async () => {
      state.bots.value = [bot('live'), member()];
      state.selectedId.value = 'bot-1';
      const wrapper = render();
      await wrapper.get('[data-testid="start"]').trigger('click');
      await wrapper.get('[data-testid="wallet-password"]').setValue('secret');
      await wrapper.get('[data-testid="consent-checkbox"]').setValue(true);
      state.selectedId.value = 'member';
      await flushPromises();
      await wrapper.get('[data-testid="consent-form"]').trigger('submit');
      await flushPromises();
      expect(state.startBot).not.toHaveBeenCalled();
      await wrapper.get('.modal-heading button').trigger('click');
      state.selectedId.value = 'bot-1';
      await flushPromises();
      await wrapper.get('.delete-button').trigger('click');
      state.selectedId.value = 'member';
      await flushPromises();
      await wrapper.get('[role="dialog"] .primary').trigger('click');
      await flushPromises();
      expect(state.deleteBot).not.toHaveBeenCalled();
      wrapper.unmount();
    });

    it('does not change its settings, strategy or AI connection', async () => {
      const ai = bot();
      ai.strategy.kind = 'ai';
      state.bots.value = [ai, member()];
      state.selectedId.value = 'member';
      state.providerConnectedIds.value = [ai.id];
      const wrapper = render();
      await wrapper.get('.bot-inspector form').trigger('submit');
      await flushPromises();
      state.selectedId.value = ai.id;
      await flushPromises();
      await wrapper.get('[data-testid="suggest-strategy"]').trigger('click');
      await flushPromises();
      state.selectedId.value = 'member';
      await flushPromises();
      await wrapper.get('[role="dialog"] .primary').trigger('click');
      await flushPromises();
      expect(state.updateBot).not.toHaveBeenCalled();
      await wrapper.get('.modal-heading button').trigger('click');
      state.selectedId.value = ai.id;
      await flushPromises();
      await wrapper.get('.provider-section button').trigger('click');
      state.selectedId.value = 'member';
      await flushPromises();
      await wrapper.get('[data-testid="provider-key"]').setValue('private-provider-key');
      await wrapper.get('[data-testid="provider-form"]').trigger('submit');
      await flushPromises();
      expect(mocks.createAi).not.toHaveBeenCalled();
      expect(state.connectProviderClient).not.toHaveBeenCalled();
      wrapper.unmount();
    });

    it('is left alone by pause, stop and resume from the assistant, which still act on an ordinary bot', async () => {
      await router.push('/bots');
      state.bots.value = [bot('live'), member()];
      const wrapper = render();
      const assistant = wrapper.getComponent({ name: 'BotAutopilot' });
      for (const action of ['pause', 'stop', 'resume']) assistant.vm.$emit(action, 'member');
      await flushPromises();
      expect(state.pauseBot).not.toHaveBeenCalled();
      expect(state.stopBot).not.toHaveBeenCalled();
      expect(assistant.props('reviewBot')).toBeNull();
      for (const action of ['pause', 'stop', 'resume']) assistant.vm.$emit(action, 'bot-1');
      await flushPromises();
      expect(state.pauseBot).toHaveBeenCalledExactlyOnceWith('bot-1');
      expect(state.stopBot).toHaveBeenCalledExactlyOnceWith('bot-1');
      expect(assistant.props('reviewBot')).toMatchObject({ id: 'bot-1' });
      wrapper.unmount();
    });
  });

  describe('XOR / DAI launch', () => {
    beforeEach(async () => {
      await router.push('/bots');
      state.assets.value = [XOR, DAI];
      mocks.translate.mockImplementation((key: string, params?: Record<string, unknown>) =>
        params ? `${key} ${JSON.stringify(params)}` : key
      );
    });

    /** Build the unsigned template locally without reading any history or requesting a quote. */
    function launchPayload(
      recipe: typeof STUDIO_SMART_RECIPE | typeof launch.SLOW_RECIPE | 'dip' = STUDIO_SMART_RECIPE,
      token: BotAsset = DAI
    ): QuantDeployPayload {
      const pair = launch.launchPairPolicy(recipe);
      const settings = quantResearchSettings({ asset: token });
      const strategy = pair
        ? pairStrategy(pair)
        : quantStrategy(studioCandidate(normalizeStudioState({ recipe, values: { amount: launch.LIVE_BASE } })));
      const template = createResearchBot(settings, [XOR, token], Date.now(), strategy);
      template.name = `${launch.launchNameKey(recipe)}${pair ? ` · XOR/${token.symbol}` : ''}`;
      template.policy.sessionDurationMs = launch.launchDays(recipe) * 86_400_000;
      if (pair) template.policy.maxPriceImpactPercent = PAIR_IMPACT_PERCENT;
      return {
        bot: template,
        settings,
        research: completedResearch(),
        denomination: { genesisHash: 'genesis', denominator: '1' },
        sessionDurationMs: template.policy.sessionDurationMs,
        cadence: { episodes: 0, daysPerEpisode: null, holdHours: null, lastEntryAt: null },
      };
    }

    it('shows wallet and loss warnings while keeping only the technical schedule behind Trading limits', async () => {
      const wrapper = render();
      const form = wrapper.get('[data-testid="smart-launch"]');
      const limits = form.get<HTMLDetailsElement>('details');
      expect(limits.element.open).toBe(false);
      expect(limits.get('summary').text()).toBe('bots.tradingLimits');
      const term = limits.get('[data-testid="smart-launch-term"]');
      expect(term.isVisible()).toBe(false);
      const warnings = form.findAll('.launch-notes > div > p');
      expect(warnings.every((warning) => warning.isVisible())).toBe(true);
      expect(warnings.map((warning) => warning.text())).toEqual([
        'bots.liveNote bots.quant.steps.live.text',
        'bots.smartPair.risk',
      ]);
      await limits.get('summary').trigger('click');
      expect(term.isVisible()).toBe(true);
      await form.get('[data-testid="live-strategy"]').setValue('dip');
      expect(form.find('details').exists()).toBe(false);
      expect(form.text()).not.toContain('bots.smartPair.risk');
      expect(form.text()).toContain('bots.liveNote');
      expect(state.prepareLiveBot).not.toHaveBeenCalled();
      wrapper.unmount();
    });

    it('shows the same plain rules on the launch card and in the consent form', async () => {
      const texts = new Map(
        Object.entries(messages.bots.smartPair).map(([name, value]) => [`bots.smartPair.${name}`, value])
      );
      mocks.translate.mockImplementation((key: string) => texts.get(key) ?? key);
      vi.spyOn(launch, 'prepareLaunch').mockResolvedValue(launchPayload());
      const wrapper = render();
      const form = wrapper.get('[data-testid="smart-launch"]');
      await form.get('form').trigger('submit');
      await flushPromises();
      const review = wrapper.get('[data-testid="smart-review"]');
      const { dayBuys: buys, freshSells: sells, risk } = messages.bots.smartPair;
      expect(form.findAll('[data-testid="smart-launch-term"]').map((term) => term.text())).toEqual([buys, sells]);
      for (const panel of [form, review]) for (const text of [buys, sells, risk]) expect(panel.text()).toContain(text);
      // The texts state the limits that the code enforces.
      expect(buys).toContain(`${PAIR_MIN_ORDER / 10n ** 18n} to ${PAIR_MAX_ORDER_XOR} XOR`);
      expect(buys).toContain(`${PAIR_WINDOW}-hour average`);
      expect(buys).toContain('12 hours without a decline after two drops of at least 10% each');
      expect(buys).toContain('It can skip a purchase if the price moves before the quote.');
      expect(buys).toContain('It can buy after two declines or a pause near a low.');
      expect(buys).toContain('Smart can also buy when the price drops during the hour.');
      expect(buys).toContain(`a first purchase until ${PAIR_FIRST_ENTRY_HOURS} hours remain`);
      expect(buys).toContain('This leaves less time to sell.');
      expect(buys).toContain(`plus ${PAIR_MARGIN_BPS / 100n}%`);
      expect(buys).toContain(`${PAIR_LAST_ENTRY_MS / 86_400_000} days before the end`);
      expect(sells).toContain('A fresh sale can be signed for up to 30 seconds, even across the hour.');
      expect(sells).toContain('Smart may wait for a higher price and miss a sale.');
      expect(sells).toContain('After a delayed buy, Smart also checks current quotes during the hour.');
      expect(sells).toContain('below the 48-hour average after a sharp rebound or near expiry');
      expect(sells).toContain(`plus ${PAIR_MARGIN_BPS / 100n}%`);
      expect(sells).toContain(`cannot exceed ${PAIR_IMPACT_PERCENT}%`);
      expect(review.text()).not.toContain('bots.smartLaunch.risk');
      expect(state.startBot).not.toHaveBeenCalled();
      wrapper.unmount();
    });

    it.each(PAIR_ASSETS)('starts the review of XOR/$symbol when that token is chosen', async (token) => {
      const payload = launchPayload(STUDIO_SMART_RECIPE, token);
      const prepare = vi.spyOn(launch, 'prepareLaunch').mockResolvedValue(payload);
      state.assets.value = [XOR, ...PAIR_ASSETS];
      const wrapper = render();
      const form = wrapper.get('[data-testid="smart-launch"]');
      const choices = form.findAll<HTMLInputElement>('[data-testid="smart-pair"] input');
      expect(form.findAll('[data-testid="smart-pair"] label').map((label) => label.text())).toEqual([
        'DAI',
        'KUSD',
        'VAL',
        'ETH',
      ]);
      expect(choices.map(({ element }) => element.checked)).toEqual([true, false, false, false]);
      await choices[PAIR_ASSETS.indexOf(token)].setValue();
      const marked = form.findAll('[data-testid="smart-pair"] label.selected');
      expect(marked.map((label) => label.text())).toEqual([token.symbol]);
      expect(form.get('h2').text()).toBe(`XOR / ${token.symbol}`);
      expect(form.text()).toContain(`bots.smartPair.activeIntro {"symbol":"${token.symbol}"}`);
      await form.get('form').trigger('submit');
      await flushPromises();
      expect(prepare).toHaveBeenCalledExactlyOnceWith(
        STUDIO_SMART_RECIPE,
        `bots.smartPair.name · XOR/${token.symbol}`,
        expect.objectContaining({ closes: expect.any(Function), fees: expect.any(Function) }),
        token
      );
      expect(state.prepareLiveBot).toHaveBeenCalledWith(payload.bot, payload.research, payload.denomination, {
        sessionDurationMs: 14 * 86_400_000,
      });
      expect(wrapper.get('[data-testid="smart-review"]').text()).toContain('bots.smartPair.risk');
      expect(state.startBot).not.toHaveBeenCalled();
      wrapper.unmount();
    });

    it('requires a new user-selected review when the opening pool cannot take the minimum order', async () => {
      const first = { ...launchPayload(STUDIO_SMART_RECIPE, KUSD), belowMinimumDepth: true as const };
      const second = launchPayload();
      const prepare = vi.spyOn(launch, 'prepareLaunch').mockResolvedValueOnce(first).mockResolvedValueOnce(second);
      state.assets.value = [XOR, KUSD, DAI];
      const wrapper = render();
      const form = wrapper.get('[data-testid="smart-launch"]');
      await form.findAll('[data-testid="smart-pair"] input')[1].setValue();
      await form.get('form').trigger('submit');
      await flushPromises();
      const warning = wrapper.get('[data-testid="pair-depth"]');
      expect(warning.text()).toContain('XOR/KUSD · 1 XOR');
      expect(warning.findAll('button').map((button) => button.text())).toEqual(['bots.codex.reviewResult · XOR/DAI']);
      expect(prepare).toHaveBeenCalledOnce();
      await warning.get('button').trigger('click');
      await flushPromises();
      expect(state.discardLiveReview).toHaveBeenCalledOnce();
      expect(prepare).toHaveBeenCalledTimes(2);
      expect(prepare.mock.calls[1][3]).toEqual(PAIR_ASSETS[0]);
      expect(state.prepareLiveBot).toHaveBeenCalledTimes(2);
      expect(wrapper.find('[data-testid="pair-depth"]').exists()).toBe(false);
      expect(form.get('h2').text()).toBe('XOR / DAI');
      expect(state.startBot).not.toHaveBeenCalled();
      wrapper.unmount();
    });

    /** Supply an endpoint for requesting the separate one-XOR comparison. */
    function quotedLaunch(token: BotAsset) {
      const first = launchPayload(STUDIO_SMART_RECIPE, token);
      first.research.feeObservation = {
        genesisHash: first.denomination.genesisHash,
        endpoint: 'wss://example.test',
        queriedAt: Date.now(),
        blockNumber: 1,
        blockHash: '0x' + 'ff'.repeat(32),
        amountIn: '1',
        sellAmountIn: '5',
      };
      return first;
    }

    it.each([
      [0, undefined, undefined],
      [1, '1000000000000000001', undefined],
      [3, '1000000000000000001', undefined],
      [2, undefined, true],
    ] as const)(
      'compares depth for an incomplete or fee-constrained Smart replay with %i swaps, keeping the review',
      async (trades, unsoldCodec, belowExtensionDepth) => {
        const first = { ...quotedLaunch(DAI), unsoldCodec, belowExtensionDepth };
        first.research.trades = trades;
        const prepare = vi.spyOn(launch, 'prepareLaunch').mockResolvedValueOnce(first);
        const expiresAt = Date.now() + 60_000;
        const compare = vi.spyOn(launch, 'compareLaunchDepth').mockResolvedValueOnce([
          { address: DAI.address, impact: '1.5', expiresAt },
          { address: KUSD.address, impact: '1', expiresAt },
        ]);
        state.assets.value = [XOR, DAI, KUSD];
        const wrapper = render();
        await wrapper.get('[data-testid="smart-launch"] form').trigger('submit');
        await flushPromises();
        expect(compare).toHaveBeenCalledOnce();
        expect(wrapper.get('[data-testid="current-pair-depth"]').text()).toContain('XOR/DAI');
        expect(wrapper.get('[data-testid="review-pair-alternative"]').text()).toContain('XOR/KUSD');
        expect(wrapper.get('[data-testid="pair-depth"]').text()).not.toContain('swap.insufficientLiquidity');
        compare.mockRejectedValueOnce(new Error('bots.errors.quote'));
        await wrapper.get('[data-testid="compare-pair-depth"]').trigger('click');
        await flushPromises();
        const panel = wrapper.get('[data-testid="pair-depth"]');
        expect(panel.text()).toContain('bots.errors.quote');
        expect(panel.find('[data-testid="current-pair-depth"]').exists()).toBe(false);
        expect(panel.get('[data-testid="review-pair-alternative"]').text()).toBe('bots.codex.reviewResult · XOR/KUSD');
        expect(prepare).toHaveBeenCalledOnce();
        expect(state.discardLiveReview).not.toHaveBeenCalled();
        expect(state.startBot).not.toHaveBeenCalled();
        wrapper.unmount();
      }
    );

    it('offers a separate review after the depth ranking expires on an idle market', async () => {
      const eth = PAIR_ASSETS[3];
      const first = quotedLaunch(eth);
      first.research.trades = 0;
      const prepare = vi
        .spyOn(launch, 'prepareLaunch')
        .mockResolvedValueOnce(first)
        .mockResolvedValueOnce(launchPayload());
      state.assets.value = [XOR, DAI, KUSD, eth];
      const wrapper = render();
      const form = wrapper.get('[data-testid="smart-launch"]');
      await form.findAll('[data-testid="smart-pair"] input')[3].setValue();
      vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
      const expiresAt = Date.now() + 5000;
      vi.spyOn(launch, 'compareLaunchDepth').mockResolvedValueOnce([
        { address: KUSD.address, impact: '1', expiresAt },
        { address: eth.address, impact: '2', expiresAt },
      ]);
      await form.get('form').trigger('submit');
      await flushPromises();
      const choices = () => wrapper.findAll('[data-testid="review-pair-alternative"]');
      expect(choices()).toHaveLength(1);
      expect(choices()[0].text()).toContain('bots.priceImpact · 1%');
      await vi.advanceTimersByTimeAsync(5000);
      expect(choices().map((item) => item.text())).toEqual([
        'bots.codex.reviewResult · XOR/DAI',
        'bots.codex.reviewResult · XOR/KUSD',
      ]);
      expect(wrapper.find('[data-testid="current-pair-depth"]').exists()).toBe(false);
      expect(form.get('h2').text()).toBe('XOR / ETH');
      expect(prepare).toHaveBeenCalledOnce();
      await choices()[0].trigger('click');
      await flushPromises();
      expect(state.discardLiveReview).toHaveBeenCalledOnce();
      expect(prepare.mock.calls[1][3]).toEqual(PAIR_ASSETS[0]);
      expect(state.previewLiveFunding).toHaveBeenCalledTimes(2);
      expect(state.saveLiveBot).not.toHaveBeenCalled();
      expect(state.startBot).not.toHaveBeenCalled();
      wrapper.unmount();
    });

    it('lets an unsigned Smart review compare a fresh selected quote with ranked alternatives before starting over', async () => {
      const [dai, kusd, , eth] = PAIR_ASSETS;
      const first = quotedLaunch(dai);
      first.research.priceImpactPercent = '9';
      const prepare = vi
        .spyOn(launch, 'prepareLaunch')
        .mockResolvedValueOnce(first)
        .mockResolvedValueOnce(launchPayload(STUDIO_SMART_RECIPE, eth));
      const compare = vi.spyOn(launch, 'compareLaunchDepth');
      state.assets.value = [XOR, ...PAIR_ASSETS];
      const wrapper = render();
      const form = wrapper.get('[data-testid="smart-launch"]');
      await form.get('form').trigger('submit');
      await flushPromises();
      const section = wrapper.get('[data-testid="pair-depth"]');
      const choices = () => wrapper.findAll('[data-testid="review-pair-alternative"]');
      expect(section.text()).not.toContain('swap.insufficientLiquidity');
      expect(choices()).toHaveLength(0);
      expect(compare).not.toHaveBeenCalled();
      const expiresAt = Date.now() + 60_000;
      compare.mockResolvedValueOnce([
        { address: eth.address, impact: '0.75', expiresAt },
        { address: dai.address, impact: '1.05', expiresAt },
        { address: kusd.address, impact: '2.2', expiresAt },
      ]);
      await section.get('[data-testid="compare-pair-depth"]').trigger('click');
      await flushPromises();
      expect(compare).toHaveBeenCalledExactlyOnceWith(
        dai,
        first.denomination,
        'wss://example.test',
        expect.objectContaining({ fees: mocks.loadFees })
      );
      const current = wrapper.get('[data-testid="current-pair-depth"]');
      expect(current.text()).toContain('bots.research.selected · XOR/DAI');
      expect(current.text()).toContain('1.05%');
      expect(current.find('button').exists()).toBe(false);
      expect(choices()).toHaveLength(2);
      expect(choices()[0].text()).toContain('XOR/ETH');
      expect(choices()[1].text()).toContain('XOR/KUSD');
      expect(prepare).toHaveBeenCalledOnce();
      expect(state.discardLiveReview).not.toHaveBeenCalled();
      expect(form.get('h2').text()).toBe('XOR / DAI');
      await choices()[0].trigger('click');
      await flushPromises();
      expect(state.discardLiveReview).toHaveBeenCalledOnce();
      expect(prepare).toHaveBeenCalledTimes(2);
      expect(prepare.mock.calls[1][3]).toEqual(eth);
      expect(state.previewLiveFunding).toHaveBeenCalledTimes(2);
      expect(form.get('h2').text()).toBe('XOR / ETH');
      expect(wrapper.find('[data-testid="current-pair-depth"]').exists()).toBe(false);
      expect(state.saveLiveBot).not.toHaveBeenCalled();
      expect(state.startBot).not.toHaveBeenCalled();
      wrapper.unmount();
    });

    it('replaces the opening depth warning with the new quote and clears the ranking on refresh failure', async () => {
      const first = { ...quotedLaunch(DAI), belowMinimumDepth: true as const };
      const prepare = vi.spyOn(launch, 'prepareLaunch').mockResolvedValue(first);
      const expiresAt = Date.now() + 60_000;
      const compare = vi
        .spyOn(launch, 'compareLaunchDepth')
        .mockResolvedValueOnce([
          { address: DAI.address, impact: '1', expiresAt },
          { address: KUSD.address, impact: '1.5', expiresAt },
        ])
        .mockRejectedValueOnce(new Error('bots.errors.quote'));
      state.assets.value = [XOR, DAI, KUSD, PAIR_ASSETS[3]];
      const wrapper = render();
      await wrapper.get('[data-testid="smart-launch"] form').trigger('submit');
      await flushPromises();
      const section = wrapper.get('[data-testid="pair-depth"]');
      expect(compare).toHaveBeenCalledOnce();
      expect(section.text()).not.toContain('swap.insufficientLiquidity');
      expect(section.get('[data-testid="current-pair-depth"]').text()).toContain('1%');
      expect(section.findAll('[data-testid="review-pair-alternative"]')).toHaveLength(1);
      await section.get('[data-testid="compare-pair-depth"]').trigger('click');
      await flushPromises();
      expect(compare).toHaveBeenCalledTimes(2);
      const refreshed = wrapper.get('[data-testid="pair-depth"]');
      expect(refreshed.text()).toContain('bots.errors.quote');
      expect(refreshed.find('[data-testid="current-pair-depth"]').exists()).toBe(false);
      expect(refreshed.findAll('[data-testid="review-pair-alternative"]')).toHaveLength(2);
      expect(refreshed.find('small').exists()).toBe(false);
      expect(prepare).toHaveBeenCalledOnce();
      expect(state.discardLiveReview).not.toHaveBeenCalled();
      expect(state.saveLiveBot).not.toHaveBeenCalled();
      wrapper.unmount();
    });

    it('discards a suspended comparison before its timer can fire', async () => {
      const prepare = vi.spyOn(launch, 'prepareLaunch').mockResolvedValue(quotedLaunch(DAI));
      const compare = vi.spyOn(launch, 'compareLaunchDepth');
      state.assets.value = [XOR, DAI, KUSD];
      const wrapper = render();
      await wrapper.get('[data-testid="smart-launch"] form').trigger('submit');
      await flushPromises();
      vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
      const expiresAt = Date.now() + 5_000;
      compare.mockResolvedValueOnce([
        { address: DAI.address, impact: '12', expiresAt, belowMinimumDepth: true },
        { address: KUSD.address, impact: '2', expiresAt: expiresAt + 1_000 },
      ]);
      await wrapper.get('[data-testid="compare-pair-depth"]').trigger('click');
      await flushPromises();
      expect(wrapper.get('[data-testid="pair-depth"]').text()).toContain('swap.insufficientLiquidity');
      vi.setSystemTime(expiresAt);
      await wrapper.get('[data-testid="review-pair-alternative"]').trigger('click');
      await flushPromises();
      expect(wrapper.find('[data-testid="current-pair-depth"]').exists()).toBe(false);
      expect(wrapper.find('[data-testid="review-pair-alternative"]').exists()).toBe(false);
      expect(wrapper.get('[data-testid="pair-depth"]').text()).not.toContain('swap.insufficientLiquidity');
      expect(prepare).toHaveBeenCalledOnce();
      expect(state.discardLiveReview).not.toHaveBeenCalled();
      wrapper.unmount();
    });

    it('automatically compares a shallow opening once, expires the ranking and ignores a late result on another pair', async () => {
      const first = { ...quotedLaunch(KUSD), belowMinimumDepth: true as const };
      const prepare = vi
        .spyOn(launch, 'prepareLaunch')
        .mockResolvedValueOnce(first)
        .mockResolvedValueOnce(launchPayload());
      const compare = vi.spyOn(launch, 'compareLaunchDepth');
      const eth = PAIR_ASSETS[3];
      state.assets.value = [XOR, KUSD, DAI, eth];
      const wrapper = render();
      const form = wrapper.get('[data-testid="smart-launch"]');
      await form.findAll('[data-testid="smart-pair"] input')[1].setValue();
      const options = () => wrapper.findAll('[data-testid="review-pair-alternative"]');
      vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
      const quotes = [
        { address: eth.address, impact: '0.75', expiresAt: Date.now() + 5000 },
        { address: KUSD.address, impact: '12', expiresAt: Date.now() + 10_000, belowMinimumDepth: true as const },
      ];
      compare.mockResolvedValueOnce(quotes);
      await form.get('form').trigger('submit');
      await flushPromises();
      expect(compare).toHaveBeenCalledOnce();
      expect(wrapper.get('[data-testid="pair-depth"]').text()).toContain('swap.insufficientLiquidity');
      expect(wrapper.get('[data-testid="current-pair-depth"]').text()).toContain('XOR/KUSD');
      expect(options()[0].text()).toContain('XOR/ETH');
      expect(options()[0].text()).toContain('bots.priceImpact · 0.75%');
      expect(options()[1].text()).toContain('XOR/DAI');
      expect(prepare).toHaveBeenCalledOnce();
      expect(state.prepareLiveBot).toHaveBeenCalledOnce();
      expect(state.saveLiveBot).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(5000);
      expect(compare).toHaveBeenCalledOnce();
      expect(options()[0].text()).toContain('XOR/DAI');
      expect(options()[1].find('small').exists()).toBe(false);
      let resolve!: (value: launch.LaunchDepth[]) => void;
      compare.mockReturnValueOnce(
        new Promise((done) => {
          resolve = done;
        })
      );
      const again = wrapper.get('[data-testid="compare-pair-depth"]');
      await again.trigger('click');
      expect(compare).toHaveBeenCalledTimes(2);
      await flushPromises();
      const pending = wrapper.get('[data-testid="compare-pair-depth"]');
      expect(pending.attributes('aria-busy')).toBe('true');
      expect(pending.attributes('disabled')).toBeDefined();
      await options()[0].trigger('click');
      await flushPromises();
      resolve(quotes);
      await flushPromises();
      expect(wrapper.find('[data-testid="pair-depth"]').exists()).toBe(false);
      expect(form.get('h2').text()).toBe('XOR / DAI');
      expect(state.discardLiveReview).toHaveBeenCalledOnce();
      expect(prepare).toHaveBeenCalledTimes(2);
      expect(state.prepareLiveBot).toHaveBeenCalledTimes(2);
      expect(state.startBot).not.toHaveBeenCalled();
      wrapper.unmount();
    });

    it('returns to DAI for a standard rule and offers the tokens only with Smart', async () => {
      const wrapper = render();
      const form = wrapper.get('[data-testid="smart-launch"]');
      await form.findAll('[data-testid="smart-pair"] input')[2].setValue();
      expect(form.get('h2').text()).toBe('XOR / VAL');
      await form.get('[data-testid="live-strategy"]').setValue('dip');
      expect(form.find('[data-testid="smart-pair"]').exists()).toBe(false);
      expect(form.get('h2').text()).toBe('XOR / DAI');
      wrapper.unmount();
    });

    it('offers no token without a usable pool, and says why the chosen one cannot start', async () => {
      const prepare = vi.spyOn(launch, 'prepareLaunch');
      const loaded = ref(false);
      Object.assign(state, { assetsLoaded: loaded });
      state.assets.value = [XOR, KUSD];
      const wrapper = render();
      const form = wrapper.get('[data-testid="smart-launch"]');
      const choices = form.findAll<HTMLInputElement>('[data-testid="smart-pair"] input');
      const start = form.get<HTMLButtonElement>('[data-testid="smart-start"]');
      expect(choices.map(({ element }) => element.disabled)).toEqual([false, false, false, false]);
      loaded.value = true;
      await nextTick();
      expect(choices.map(({ element }) => element.disabled)).toEqual([true, false, true, true]);
      expect(form.get('[data-testid="smart-unavailable"]').text()).toBe('bots.playground.historyUnavailable');
      expect(start.element.disabled).toBe(true);
      await form.get('form').trigger('submit');
      expect(prepare).not.toHaveBeenCalled();
      await choices[1].setValue();
      expect(form.find('[data-testid="smart-unavailable"]').exists()).toBe(false);
      expect(start.element.disabled).toBe(false);
      wrapper.unmount();
    });

    it('refuses a token that the app does not list as eligible', async () => {
      const prepare = vi.spyOn(launch, 'prepareLaunch');
      state.assets.value = [XOR, DAI];
      const wrapper = render();
      const form = wrapper.get('[data-testid="smart-launch"]');
      await form.findAll('[data-testid="smart-pair"] input')[1].setValue();
      await form.get('form').trigger('submit');
      await flushPromises();
      expect(prepare).not.toHaveBeenCalled();
      expect(form.get('[role="alert"]').text()).not.toBe('');
      wrapper.unmount();
    });

    it('retains the chosen pair and shows only the v2 terms when switching to Smart Classic', async () => {
      const payload = launchPayload(STUDIO_SMART_RECIPE, KUSD);
      payload.bot.strategy = pairStrategy('pair-v2');
      const prepare = vi.spyOn(launch, 'prepareLaunch').mockResolvedValue(payload);
      state.assets.value = [XOR, ...PAIR_ASSETS];
      const wrapper = render();
      const form = wrapper.get('[data-testid="smart-launch"]');
      await form.findAll('[data-testid="smart-pair"] input')[1].setValue();
      await form.get('[data-testid="live-strategy"]').setValue(launch.CLASSIC_RECIPE);
      expect(form.text()).toContain('bots.smartPair.intro {"symbol":"KUSD"}');
      await form.get('form').trigger('submit');
      await flushPromises();
      expect(prepare).toHaveBeenCalledExactlyOnceWith(
        launch.CLASSIC_RECIPE,
        'bots.smartPair.classicName · XOR/KUSD',
        expect.anything(),
        PAIR_ASSETS[1]
      );
      for (const panel of [form, wrapper.get('[data-testid="smart-review"]')]) {
        for (const term of ['buys', 'sells', 'risk']) expect(panel.text()).toContain(`bots.smartPair.${term}`);
        expect(panel.text()).not.toContain('bots.smartPair.retest');
        expect(panel.text()).not.toContain('bots.smartPair.patient');
        expect(panel.text()).not.toContain('bots.smartPair.checked');
        expect(panel.text()).not.toContain('bots.smartPair.timed');
        expect(panel.text()).not.toContain('bots.smartPair.flex');
        expect(panel.text()).not.toContain('bots.smartPair.watch');
        expect(panel.text()).not.toContain('bots.smartPair.dayBuys');
        expect(panel.text()).not.toContain('bots.smartPair.slowBuys');
      }
      expect(wrapper.find('[data-testid="pair-comparison"]').exists()).toBe(false);
      expect(state.startBot).not.toHaveBeenCalled();
      wrapper.unmount();
    });

    it.each([
      ['pair-v8', 'checked'],
      ['pair-v9', 'timed'],
      ['pair-v10', 'flex'],
      ['pair-v11', 'watch'],
    ] as const)('retains the terms of a %s review even when new Smart launches use v12', async (policy, prefix) => {
      const payload = launchPayload();
      payload.bot.strategy = pairStrategy(policy);
      vi.spyOn(launch, 'prepareLaunch').mockResolvedValue(payload);
      const wrapper = render();
      const form = wrapper.get('[data-testid="smart-launch"]');
      expect(form.text()).toContain('bots.smartPair.dayBuys');
      expect(form.text()).toContain('bots.smartPair.freshSells');
      await form.get('form').trigger('submit');
      await flushPromises();
      const review = wrapper.get('[data-testid="smart-review"]').text();
      expect(review).toContain(`bots.smartPair.${prefix}Buys`);
      expect(review).toContain(`bots.smartPair.${prefix}Sells`);
      expect(review).not.toContain('bots.smartPair.dayBuys');
      if (prefix !== 'watch') expect(review).not.toContain('bots.smartPair.watch');
      if (prefix !== 'flex') expect(review).not.toContain('bots.smartPair.flex');
      expect(review).not.toContain('bots.smartPair.slowBuys');
      expect(state.startBot).not.toHaveBeenCalled();
      wrapper.unmount();
    });

    it.each([
      [STUDIO_SMART_RECIPE, 'name', 'activeIntro', 'dayBuys', 'freshSells'],
      [launch.SLOW_RECIPE, 'slowName', 'slowIntro', 'slowBuys', 'flexSells'],
    ] as const)(
      'shows the terms for %s and compares the selected pair with Classic before signing',
      async (recipe, name, intro, buys, sells) => {
        const payload: launch.LaunchPayload = launchPayload(recipe, KUSD);
        payload.unsoldCodec = '1000000000000000001';
        payload.standard = { returnPercent: '2.1', drawdownPercent: '0.3', trades: 2 };
        const prepare = vi.spyOn(launch, 'prepareLaunch').mockResolvedValue(payload);
        state.assets.value = [XOR, ...PAIR_ASSETS];
        const wrapper = render();
        const form = wrapper.get('[data-testid="smart-launch"]');
        await form.findAll('[data-testid="smart-pair"] input')[1].setValue();
        await form.get('[data-testid="live-strategy"]').setValue(recipe);
        expect(form.text()).toContain(`bots.smartPair.${intro} {"symbol":"KUSD"}`);
        expect(form.get('h2').text()).toBe('XOR / KUSD');
        expect(form.findAll('dd').map((dd) => dd.text())).toEqual([
          '10 XOR',
          '2 XOR',
          '8 XOR',
          'bots.quant.consent.sessionDays {"count":14}',
        ]);
        await form.get('form').trigger('submit');
        await flushPromises();
        expect(prepare).toHaveBeenCalledExactlyOnceWith(
          recipe,
          `bots.smartPair.${name} · XOR/KUSD`,
          expect.anything(),
          PAIR_ASSETS[1]
        );
        for (const panel of [form, wrapper.get('[data-testid="smart-review"]')]) {
          for (const term of [buys, sells, 'risk']) expect(panel.text()).toContain(`bots.smartPair.${term}`);
          expect(panel.text()).not.toContain('bots.smartPair.flexBuys');
          expect(panel.text()).not.toContain('bots.smartPair.watchBuys');
          const otherTerms = recipe === launch.SLOW_RECIPE ? ['dayBuys', 'freshSells'] : ['slowBuys', 'flexSells'];
          for (const term of otherTerms) expect(panel.text()).not.toContain(`bots.smartPair.${term}`);
          expect(panel.text()).not.toContain('bots.smartPair.timed');
          expect(panel.text()).not.toContain('bots.smartPair.buys');
          expect(panel.text()).not.toContain('bots.smartPair.checked');
          expect(panel.text()).not.toContain('bots.smartPair.patient');
          expect(panel.text()).not.toContain('bots.smartPair.retest');
        }
        const comparison = wrapper.get('[data-testid="pair-comparison"]').text();
        expect(wrapper.find('[data-testid="compare-pair-depth"]').exists()).toBe(false);
        expect(wrapper.find('[data-testid="review-pair-alternative"]').exists()).toBe(recipe === STUDIO_SMART_RECIPE);
        expect(wrapper.get('[data-testid="quant-consent"]').text()).toContain(`bots.smartPair.${name} ·`);
        expect(comparison).toContain('bots.smartPair.classicName');
        expect(comparison).toContain('bots.quant.consent.evidence {"return":"2.1","drawdown":"0.3","trades":2}');
        expect(wrapper.get('[data-testid="pair-unsold"]').text()).toContain(
          'bots.studio.positionOpen {"amount":"1.000000000000000001","symbol":"KUSD"}'
        );
        expect(state.startBot).not.toHaveBeenCalled();
        wrapper.unmount();
      }
    );

    it('defaults to Smart, shows its limits and requires approval before saving and starting', async () => {
      const payload = launchPayload();
      const prepare = vi.spyOn(launch, 'prepareLaunch').mockResolvedValue(payload);
      const wrapper = render();
      const form = wrapper.get('[data-testid="smart-launch"]');
      const strategy = form.get<HTMLSelectElement>('[data-testid="live-strategy"]');
      expect(strategy.element.value).toBe(STUDIO_SMART_RECIPE);
      const choices = Array.from(strategy.element.options, (option) => option.value);
      expect(choices.filter((id) => id.includes('smart'))).toEqual([
        STUDIO_SMART_RECIPE,
        launch.CLASSIC_RECIPE,
        launch.SLOW_RECIPE,
      ]);
      expect(choices).toEqual(expect.arrayContaining(['dip', 'trend']));
      expect(form.get('[data-testid="smart-start"]').text()).toBe('bots.smartLaunch.start');
      expect(form.text()).toContain('bots.smartPair.activeIntro {"symbol":"DAI"}');
      expect(form.text()).toContain('bots.smartPair.risk');
      expect(form.text()).toContain('bots.smartPair.dayBuys');
      expect(form.text()).toContain('bots.smartPair.freshSells');
      expect(form.text()).not.toMatch(/bots\.studio\.smart|bots\.smartLaunch\.(risk|depthRisk|intro)/);
      expect(form.get('.launch-impact').text()).toBe('bots.quant.consent.impact {"value":"14"}');
      expect(form.findAll('dd').map((dd) => dd.text())).toEqual([
        '10 XOR',
        '2 XOR',
        '8 XOR',
        'bots.quant.consent.sessionDays {"count":14}',
      ]);
      expect(prepare).not.toHaveBeenCalled();
      await form.get('form').trigger('submit');
      await flushPromises();
      expect(prepare).toHaveBeenCalledWith(
        STUDIO_SMART_RECIPE,
        'bots.smartPair.name · XOR/DAI',
        expect.objectContaining({
          assets: [XOR, DAI],
        }),
        PAIR_ASSETS[0]
      );
      expect(state.prepareLiveBot).toHaveBeenCalledWith(payload.bot, payload.research, payload.denomination, {
        sessionDurationMs: 14 * 86_400_000,
      });
      const terms = wrapper.get('[data-testid="smart-review"]').text();
      for (const key of ['risk', 'dayBuys', 'freshSells']) expect(terms).toContain(`bots.smartPair.${key}`);
      expect(terms).not.toMatch(/bots\.studio\.|bots\.smartLaunch\./);
      const limits = 'bots.quant.consent.impact {"value":"14"}';
      expect(wrapper.get('[data-testid="quant-consent"]').text()).toContain(limits);
      expect(wrapper.get('[data-testid="review-limits"]').text()).toContain('14%');
      expect(wrapper.get('[data-testid="review-funding"]').text()).toContain('bots.startFlow.fundingReady');
      expect(wrapper.get('[data-testid="authorize-start"]').attributes('disabled')).toBeDefined();
      await wrapper.get('[data-testid="wallet-password"]').setValue('test-password');
      await wrapper.get('[data-testid="consent-form"]').trigger('submit');
      await flushPromises();
      expect(state.saveLiveBot).not.toHaveBeenCalled();
      expect(state.startBot).not.toHaveBeenCalled();
      await wrapper.get('[data-testid="consent-checkbox"]').setValue(true);
      await wrapper.get('[data-testid="consent-form"]').trigger('submit');
      await flushPromises();
      expect(state.previewLiveFunding).toHaveBeenCalledTimes(2);
      expect(state.saveLiveBot).toHaveBeenCalledOnce();
      expect(state.startBot).toHaveBeenCalledWith('review-bot', {
        password: 'test-password',
        expectedConnection: 'review-connection',
      });
      expect(mocks.createAi).not.toHaveBeenCalled();
      wrapper.unmount();
    });

    it('keeps the selected manual rule through wallet connection and opens only its one-day review', async () => {
      const payload = launchPayload('dip');
      const prepare = vi.spyOn(launch, 'prepareLaunch').mockResolvedValue(payload);
      const connection = mocks.connection as {
        isLoggedIn: ReturnType<typeof ref<boolean>>;
        isSoraAccountDialogVisible: ReturnType<typeof ref<boolean>>;
      };
      state.walletConnected.value = false;
      connection.isLoggedIn.value = false;
      const wrapper = render();
      const form = wrapper.get('[data-testid="smart-launch"]');
      await form.get('[data-testid="live-strategy"]').setValue('dip');
      expect(form.text()).toContain('bots.studio.recipes.dip.idea');
      expect(form.text()).not.toMatch(
        /bots\.smartPair\.(?!name|classicName|slowName)|bots\.studio\.smart|bots\.smartLaunch\.(risk|depthRisk)/
      );
      expect(form.find('.launch-impact').exists()).toBe(false);
      expect(
        form
          .findAll('dd')
          .slice(-2)
          .map((dd) => dd.text())
      ).toEqual(['2 XOR', 'bots.startFlow.durationHours {"count":24}']);
      await form.get('form').trigger('submit');
      await flushPromises();
      expect(mocks.connect).toHaveBeenCalledOnce();
      expect(prepare).not.toHaveBeenCalled();
      connection.isLoggedIn.value = true;
      state.walletConnected.value = true;
      await flushPromises();
      expect(prepare).not.toHaveBeenCalled();
      connection.isSoraAccountDialogVisible.value = false;
      await flushPromises();
      expect(prepare).toHaveBeenCalledExactlyOnceWith('dip', payload.bot.name, expect.any(Object), PAIR_ASSETS[0]);
      expect(state.prepareLiveBot).toHaveBeenCalledWith(payload.bot, payload.research, payload.denomination, {
        sessionDurationMs: 86_400_000,
      });
      expect(wrapper.get('[data-testid="review-strategy"]').text()).toContain(payload.bot.name);
      expect(wrapper.find('[data-testid="smart-review"]').exists()).toBe(false);
      expect(state.saveLiveBot).not.toHaveBeenCalled();
      expect(state.startBot).not.toHaveBeenCalled();
      wrapper.unmount();
    });

    it('shows a failed launch beside the setup controls below the study', async () => {
      vi.spyOn(launch, 'prepareLaunch').mockRejectedValueOnce(new Error('bots.errors.history'));
      const wrapper = render();
      const form = wrapper.get('[data-testid="smart-launch"]');
      await form.get('form').trigger('submit');
      await flushPromises();
      expect(form.get('[role="alert"]').text()).toBe('bots.errors.history');
      expect(wrapper.findAll('.bots-error')).toHaveLength(1);
      expect(state.startBot).not.toHaveBeenCalled();
      wrapper.unmount();
    });

    it.each(['cancel', 'account change'])('discards a delayed result after %s', async (reason) => {
      let resolve!: (payload: QuantDeployPayload) => void;
      const prepare = vi.spyOn(launch, 'prepareLaunch').mockReturnValue(
        new Promise((done) => {
          resolve = done;
        })
      );
      state.readConnectionIdentity.mockImplementation(() => state.connectionIdentity.value);
      const wrapper = render();
      const form = wrapper.get('[data-testid="smart-launch"]');
      await form.get('form').trigger('submit');
      expect(form.attributes('aria-busy')).toBe('true');
      expect(form.get('[data-testid="live-strategy"]').attributes('disabled')).toBeDefined();
      expect(form.get('[data-testid="smart-start"]').attributes('disabled')).toBeDefined();
      await form.get('form').trigger('submit');
      expect(prepare).toHaveBeenCalledOnce();
      if (reason === 'cancel') await form.get('[data-testid="smart-cancel"]').trigger('click');
      else state.connectionIdentity.value = 'new-account';
      await flushPromises();
      expect(form.attributes('aria-busy')).toBe('false');
      expect(form.get('[data-testid="smart-start"]').attributes('disabled')).toBeUndefined();
      resolve(launchPayload());
      await flushPromises();
      expect(wrapper.find('[data-testid="consent-form"]').exists()).toBe(false);
      expect(state.prepareLiveBot).not.toHaveBeenCalled();
      expect(state.saveLiveBot).not.toHaveBeenCalled();
      expect(state.startBot).not.toHaveBeenCalled();
      wrapper.unmount();
    });
  });

  describe('Quant Loop command center', () => {
    /** A researched rules bot as the command center emits it: 10 XOR budget, 3 XOR orders. */
    function quantPayload() {
      const template = bot();
      template.name = 'VAL liquidity harvester';
      template.strategy = {
        ...template.strategy,
        kind: 'rules',
        amount: '3',
        intervalMs: 6_000,
        rules: {
          version: 1,
          entry: {
            operator: 'all',
            conditions: [{ kind: 'deviation', window: 48, direction: 'below', threshold: '-15' }],
          },
          exit: {
            operator: 'all',
            conditions: [{ kind: 'deviation', window: 48, direction: 'above', threshold: '10' }],
          },
        },
      };
      template.policy = {
        ...template.policy,
        maxPriceImpactPercent: '16',
        feeBudgetCodec: '2000000000000000000',
        sessionDurationMs: 7 * 86_400_000,
      };
      template.portfolio = {
        initial: { xor: '10000000000000000000', val: '0' },
        holdings: { xor: '10000000000000000000', val: '0' },
        feesPaidCodec: '0',
        trades: 0,
      };
      const research: BotResearchSnapshot = {
        version: 1,
        source: 'historical',
        testedAt: 3,
        startAt: 1,
        endAt: 2,
        coverage: 1,
        validation: 'walk-forward',
        trainPercent: 50,
        folds: 4,
        optimized: true,
        returnPercent: '43.49',
        drawdownPercent: '33.72',
        trades: 37,
        networkFeeXor: '0.1',
        swapFeePercent: '0.6',
      };
      return {
        bot: template,
        settings: {},
        research,
        denomination: { genesisHash: 'genesis', denominator: '1' },
        sessionDurationMs: 7 * 86_400_000,
        cadence: { episodes: 5, daysPerEpisode: 20.2, holdHours: { min: 26, max: 164 }, lastEntryAt: 1 },
      };
    }

    it('mounts the study ahead of setup with its own read-only loaders and no wallet action', async () => {
      await router.push('/bots');
      const wrapper = render();
      const center = wrapper.getComponent({ name: 'QuantCommandCenter' });
      expect(center.props('assets')).toEqual([bot().assetIn, bot().assetOut]);
      expect(center.props('loadFees')).toBe(mocks.loadFees);
      expect(center.props('loadHistory')).toBe(mocks.loadHistory);
      expect(center.isVisible()).toBe(true);
      expect(center.element.closest('details')).toBeNull();
      expect(center.element.previousElementSibling).toBe(wrapper.get('[data-testid="bots-ai-tools"]').element);
      expect(wrapper.get('[data-testid="bots-ai-tools"]').isVisible()).toBe(false);
      expect(center.get('[data-testid="smart-launch"]').isVisible()).toBe(true);
      expect(mocks.createAi).not.toHaveBeenCalled();
      expect(state.prepareLiveBot).not.toHaveBeenCalled();
      expect(state.startBot).not.toHaveBeenCalled();
      await router.push('/bots/lab');
      await flushPromises();
      expect(wrapper.findComponent({ name: 'QuantCommandCenter' }).exists()).toBe(false);
      wrapper.unmount();
    });

    it('opens the one-glance live review without signing until explicit consent', async () => {
      mocks.translate.mockImplementation((key: string, params?: Record<string, unknown>) =>
        params ? `${key} ${JSON.stringify(params)}` : key
      );
      await router.push('/bots');
      const wrapper = render();
      const payload = quantPayload();
      wrapper.getComponent({ name: 'QuantCommandCenter' }).vm.$emit('live', payload);
      await flushPromises();
      expect(state.prepareLiveBot).toHaveBeenCalledWith(payload.bot, payload.research, payload.denomination, {
        sessionDurationMs: 7 * 86_400_000,
      });
      const summary = wrapper.get('[data-testid="quant-consent"]');
      expect(summary.text()).toContain('bots.quant.consent.title {"symbol":"VAL"}');
      expect(summary.text()).toContain('bots.quant.consent.budget {"amount":"10"}');
      expect(summary.text()).toContain('bots.quant.consent.order {"amount":"3"}');
      expect(summary.text()).toContain('bots.quant.consent.reserve {"amount":"2"}');
      expect(summary.text()).toContain('bots.quant.consent.impact {"value":"16"}');
      expect(summary.text()).toContain('"return":"43.49","drawdown":"33.72","trades":37');
      expect(wrapper.get('[data-testid="quant-consent-session"]').text()).toBe(
        'bots.quant.consent.sessionDays {"count":7}'
      );
      expect(wrapper.get('[data-testid="quant-consent-cadence"]').text()).toBe(
        'bots.quant.consent.cadenceDays {"days":20.2,"hold":7}'
      );
      expect(wrapper.get('[data-testid="review-limits"]').isVisible()).toBe(true);
      expect(wrapper.find('[data-testid="quant-get-xor"]').exists()).toBe(false);
      expect(wrapper.find('[data-testid="wallet-password"]').exists()).toBe(true);
      expect(wrapper.get('[data-testid="authorize-start"]').attributes('disabled')).toBeDefined();
      expect(state.saveLiveBot).not.toHaveBeenCalled();
      expect(state.startBot).not.toHaveBeenCalled();
      await wrapper.get('[data-testid="wallet-password"]').setValue('local-secret');
      await wrapper.get('[data-testid="consent-checkbox"]').setValue(true);
      await wrapper.get('[data-testid="consent-form"]').trigger('submit');
      await flushPromises();
      expect(state.saveLiveBot).toHaveBeenCalledTimes(1);
      expect(state.startBot).toHaveBeenCalledWith('review-bot', expect.objectContaining({ password: 'local-secret' }));
      wrapper.unmount();
    });

    it('says a live-only bot is untested instead of showing test results', async () => {
      mocks.translate.mockImplementation((key: string, params?: Record<string, unknown>) =>
        params ? `${key} ${JSON.stringify(params)}` : key
      );
      await router.push('/bots');
      const wrapper = render();
      const base = quantPayload();
      const payload = {
        ...base,
        research: {
          ...base.research,
          source: 'live' as const,
          validation: 'none' as const,
          trainPercent: 50,
          folds: 2,
          optimized: false,
          returnPercent: '0',
          drawdownPercent: '0',
          trades: 0,
        },
        cadence: { episodes: 0, daysPerEpisode: null, holdHours: null, lastEntryAt: null },
      };
      wrapper.getComponent({ name: 'QuantCommandCenter' }).vm.$emit('live', payload);
      await flushPromises();
      const summary = wrapper.get('[data-testid="quant-consent"]');
      expect(wrapper.get('[data-testid="quant-consent-untested"]').text()).toBe('bots.quant.consent.untested');
      expect(summary.text()).not.toContain('bots.quant.consent.evidence');
      expect(wrapper.find('[data-testid="quant-consent-cadence"]').exists()).toBe(false);
      expect(summary.text()).toContain('bots.quant.consent.sessionDays {"count":7}');
      expect(state.startBot).not.toHaveBeenCalled();
      wrapper.unmount();
    });

    it('links to Buy XOR when the wallet cannot fund the selected bot', async () => {
      router.addRoute({ path: '/buy-xor', name: 'BuyXor', component: {} });
      state.previewLiveFunding.mockResolvedValueOnce({
        sufficient: false,
        assets: [
          { asset: bot().assetIn, requiredCodec: '10000000000000000000', availableCodec: '1000000000000000000' },
        ],
      });
      await router.push('/bots');
      const wrapper = render();
      wrapper.getComponent({ name: 'QuantCommandCenter' }).vm.$emit('live', quantPayload());
      await flushPromises();
      expect(wrapper.get('[data-testid="quant-get-xor"]').attributes('href')).toContain('/buy-xor');
      expect(wrapper.find('[data-testid="wallet-password"]').exists()).toBe(false);
      expect(state.startBot).not.toHaveBeenCalled();
      wrapper.unmount();
    });

    it('saves paper bots through the existing research path and opens Swap prefilled', async () => {
      router.addRoute({ path: '/swap/:first?/:second?', name: 'Swap', component: {} });
      await router.push('/bots');
      const wrapper = render();
      const payload = quantPayload();
      wrapper.getComponent({ name: 'QuantCommandCenter' }).vm.$emit('paper', payload);
      await flushPromises();
      // Paper trading keeps the run length chosen on the card.
      expect(state.createPaperBot).toHaveBeenCalledWith(
        payload.bot,
        expect.objectContaining({ research: payload.research, sessionDurationMs: payload.sessionDurationMs })
      );
      expect(state.prepareLiveBot).not.toHaveBeenCalled();
      // Saving a paper bot orients the user at My bots, like any researched bot.
      expect(router.currentRoute.value.params.section).toBe('my-bots');
      await router.push('/bots');
      await flushPromises();
      wrapper.getComponent({ name: 'QuantCommandCenter' }).vm.$emit('swap', 'val');
      await flushPromises();
      expect(swapStore.setTokenFromAddress).toHaveBeenCalledWith(XOR.address);
      expect(swapStore.setTokenToAddress).toHaveBeenCalledWith('val');
      expect(router.currentRoute.value.name).toBe('Swap');
      expect(router.currentRoute.value.params.second).toBe('val');
      wrapper.unmount();
    });
  });
});

/** Render public catalog status with the real beginner form; status never grants wallet or research authority. */
describe('BotsPage initial public eligibility visibility', () => {
  let state: ReturnType<typeof controller> & {
    assetsLoading: ReturnType<typeof ref<boolean>>;
    assetsError: ReturnType<typeof ref<string>>;
    assetsLoaded: ReturnType<typeof ref<boolean>>;
  };
  beforeEach(async () => {
    router = createRouter({
      history: createMemoryHistory(),
      routes: botTradingRoutes.map(({ path, name, redirect }) =>
        redirect ? { path, redirect } : { path, name, component: {} }
      ),
    });
    await router.push('/bots');
    await router.isReady();
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    state = Object.assign(controller(), { assetsLoading: ref(false), assetsError: ref(''), assetsLoaded: ref(false) });
    state.assets.value = [];
    mocks.controller = state;
    mocks.connection = { isLoggedIn: ref(true), soraAddress: ref('account'), isSoraAccountDialogVisible: ref(false) };
    mocks.translate.mockReset().mockImplementation((key: string) => key);
    mocks.connect.mockReset();
    mocks.createAi.mockReset();
    mocks.loadHistory.mockReset();
    mocks.loadFees.mockReset();
  });
  afterEach(() => {
    sessionStorage.clear();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('explains loading and failure, keeps the failure during retry and clears only after genuine catalog recovery', async () => {
    state.loading.value = true;
    state.assetsLoading.value = true;
    const wrapper = render();
    try {
      await flushPromises();
      const study = wrapper.getComponent({ name: 'QuantCommandCenter' });
      expect(study.get('[data-testid="autopilot-assets-status"]').text()).toBe('bots.autopilot.tokenLoading');
      expect(wrapper.get('[data-testid="autopilot-assets-status"]').attributes('role')).toBe('status');
      expect(wrapper.get('[data-testid="autopilot-go"]').attributes('disabled')).toBeDefined();
      expect(wrapper.get<HTMLInputElement>('[data-testid="autopilot-capital"]').element.value).toBe('');
      state.loading.value = false;
      state.assetsLoading.value = false;
      state.assetsError.value = 'bots.errors.stale';
      await flushPromises();
      expect(wrapper.get('[data-testid="autopilot-assets-status"]').text()).toBe('bots.autopilot.tokenUnavailable');
      expect(wrapper.get('[data-testid="autopilot-assets-status"]').attributes('role')).toBe('alert');
      expect(study.find('[data-testid="autopilot-assets-status"]').exists()).toBe(false);
      expect(wrapper.getComponent({ name: 'BotAutopilot' }).props('error')).toBe('');
      for (const cause of ['bots.errors.config', 'bots.errors.denomination']) {
        state.assetsError.value = cause;
        await flushPromises();
        expect(wrapper.get('[data-testid="autopilot-assets-status"]').text()).toBe('bots.autopilot.tokenUnavailable');
        expect(wrapper.get('[data-testid="autopilot-assets-status"]').text()).not.toContain(cause);
      }
      state.assetsError.value = 'bots.errors.stale';
      state.assetsLoading.value = true;
      await flushPromises();
      expect(wrapper.get('[data-testid="autopilot-assets-status"]').text()).toBe('bots.autopilot.tokenUnavailable');
      state.assets.value = [KUSD, XOR];
      state.assetsLoaded.value = true;
      state.assetsLoading.value = false;
      state.assetsError.value = '';
      await flushPromises();
      expect(wrapper.find('[data-testid="autopilot-assets-status"]').exists()).toBe(false);
      expect(wrapper.get<HTMLInputElement>('[data-testid="autopilot-capital"]').element.value).toBe('');
      expect(wrapper.get<HTMLInputElement>('[data-testid="autopilot-fee-budget"]').element.value).toBe('1');
      expect(wrapper.get<HTMLInputElement>('[data-testid="autopilot-loss"]').element.value).toBe('5');
      expect(wrapper.get('[data-testid="autopilot-go"]').attributes('disabled')).toBeDefined();
      expect(mocks.createAi).not.toHaveBeenCalled();
      expect(mocks.loadHistory).not.toHaveBeenCalled();
      expect(mocks.loadFees).not.toHaveBeenCalled();
      expect(state.prepareLiveBot).not.toHaveBeenCalled();
      expect(state.saveLiveBot).not.toHaveBeenCalled();
      expect(state.startBot).not.toHaveBeenCalled();
    } finally {
      wrapper.unmount();
    }
  });

  it('retains an existing action error instead of adding an eligibility explanation', async () => {
    state.assetsError.value = 'bots.errors.stale';
    state.error.value = 'bots.errors.storage';
    const wrapper = render();
    try {
      await flushPromises();
      expect(wrapper.find('[data-testid="autopilot-assets-status"]').exists()).toBe(false);
      expect(wrapper.get('.bots-error').text()).toBe('bots.errors.storage');
      expect(state.startBot).not.toHaveBeenCalled();
    } finally {
      wrapper.unmount();
    }
  });

  it('retains the real qualification error and diagnostic props when eligibility is also unavailable', async () => {
    const module = await import('@/features/bot-trading/useAutopilot');
    const original = module.useAutopilot;
    const diagnostics = { stage: 'training' as const, failures: [{ candidate: 1, reasons: ['netLoss' as const] }] };
    vi.spyOn(module, 'useAutopilot').mockImplementation((deps) => {
      const result = original(deps);
      result.error.value = 'bots.autopilot.errors.validationRejected';
      result.diagnostics.value = diagnostics;
      return result;
    });
    state.assetsError.value = 'bots.errors.stale';
    const wrapper = render();
    try {
      await flushPromises();
      expect(wrapper.find('[data-testid="autopilot-assets-status"]').exists()).toBe(false);
      expect(wrapper.getComponent({ name: 'BotAutopilot' }).props('error')).toBe(
        'bots.autopilot.errors.validationRejected'
      );
      expect(wrapper.getComponent({ name: 'BotAutopilot' }).props('diagnostics')).toEqual(diagnostics);
      expect(wrapper.get('[data-testid="autopilot-error"]').text()).toBe('bots.autopilot.errors.validationRejected');
      expect(mocks.loadHistory).not.toHaveBeenCalled();
      expect(state.prepareLiveBot).not.toHaveBeenCalled();
      expect(state.startBot).not.toHaveBeenCalled();
    } finally {
      wrapper.unmount();
    }
  });

  it('keeps the saved unsigned watch recovery and its original failure ahead of eligibility status', async () => {
    const now = Date.parse('2026-09-26T00:45:00Z');
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const genesis = `0x${'ab'.repeat(32)}`;
    const network = JSON.stringify([true, genesis, 'wss://unit-test.invalid', 130]);
    const identity = JSON.stringify([true, 'account', 'polkadot-js', true, genesis, 'wss://unit-test.invalid', 130]);
    const checkpoint: AutopilotWatchCheckpoint = {
      version: 1,
      savedAt: now - 3_600_000,
      identity,
      network,
      assistantKind: 'desktop',
      input: {
        assetInAddress: KUSD.address,
        assetOutAddress: XOR.address,
        capital: '10',
        feeBudgetXor: '1',
        maxLossPercent: '10',
        targetReturnPercent: '5',
        title: 'Maximize XOR',
        valuationAsset: 'output',
      },
      lastAttemptedCompletedThrough: now - 45 * 60_000,
    };
    checkpoint.lastFailure = copyAutopilotWatchFailure(
      'bots.errors.quote',
      checkpoint.lastAttemptedCompletedThrough,
      checkpoint
    )!;
    expect(writeAutopilotWatchCheckpoint(checkpoint)).toBe(true);
    const stored = sessionStorage.getItem('polkaswap-bots-opportunity-watch-v1');
    state.connectionIdentity.value = identity;
    state.readConnectionIdentity.mockImplementation(() => state.connectionIdentity.value);
    state.readNetworkIdentity.mockReturnValue(network);
    state.assetsError.value = 'bots.errors.stale';
    const wrapper = render();
    try {
      await flushPromises();
      expect(wrapper.find('[data-testid="autopilot-assets-status"]').exists()).toBe(false);
      expect(wrapper.get('[data-testid="autopilot-watch-saved-error"]').text()).toContain('bots.errors.quote');
      expect(wrapper.get<HTMLInputElement>('[data-testid="autopilot-capital"]').element.value).toBe('10');
      expect(wrapper.get<HTMLInputElement>('[data-testid="autopilot-loss"]').element.value).toBe('10');
      expect(sessionStorage.getItem('polkaswap-bots-opportunity-watch-v1')).toBe(stored);
      expect(mocks.createAi).not.toHaveBeenCalled();
      expect(mocks.loadHistory).not.toHaveBeenCalled();
      expect(state.prepareLiveBot).not.toHaveBeenCalled();
      expect(state.startBot).not.toHaveBeenCalled();
    } finally {
      wrapper.unmount();
    }
  });

  it.each([{ noPair: [] }, { noPair: [XOR] }] as { noPair: import('@/features/bot-trading/types').BotAsset[] }[])(
    'explains accepted no-pair catalog %j and removes the message only when an actual pair arrives',
    async ({ noPair }) => {
      state.assets.value = noPair;
      state.assetsLoaded.value = true;
      const wrapper = render();
      try {
        await flushPromises();
        expect(wrapper.get('[data-testid="autopilot-assets-status"]').text()).toBe('bots.autopilot.noLiquidPairs');
        expect(wrapper.get('[data-testid="autopilot-assets-status"]').attributes('role')).toBe('status');
        expect(wrapper.get('[data-testid="autopilot-go"]').attributes('disabled')).toBeDefined();
        expect(wrapper.get<HTMLInputElement>('[data-testid="autopilot-capital"]').element.value).toBe('');
        state.assetsLoading.value = true;
        await flushPromises();
        expect(wrapper.get('[data-testid="autopilot-assets-status"]').text()).toBe('bots.autopilot.tokenLoading');
        state.assets.value = [KUSD, XOR];
        state.assetsLoading.value = false;
        await flushPromises();
        expect(wrapper.find('[data-testid="autopilot-assets-status"]').exists()).toBe(false);
        expect(wrapper.get<HTMLInputElement>('[data-testid="autopilot-capital"]').element.value).toBe('');
        expect(wrapper.get<HTMLInputElement>('[data-testid="autopilot-fee-budget"]').element.value).toBe('1');
        expect(wrapper.get<HTMLInputElement>('[data-testid="autopilot-loss"]').element.value).toBe('5');
        expect(wrapper.get('[data-testid="autopilot-go"]').attributes('disabled')).toBeDefined();
        expect(mocks.createAi).not.toHaveBeenCalled();
        expect(mocks.loadHistory).not.toHaveBeenCalled();
        expect(mocks.loadFees).not.toHaveBeenCalled();
        expect(state.createBot).not.toHaveBeenCalled();
        expect(state.resetGoal).not.toHaveBeenCalled();
        expect(state.prepareLiveBot).not.toHaveBeenCalled();
        expect(state.saveLiveBot).not.toHaveBeenCalled();
        expect(state.startBot).not.toHaveBeenCalled();
      } finally {
        wrapper.unmount();
      }
    }
  );
});
