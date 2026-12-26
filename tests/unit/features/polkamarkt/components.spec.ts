import { readFileSync } from 'node:fs';

import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, markRaw, reactive } from 'vue';

import type { TransactionNotificationResult } from '@/composables/useTransaction';
import type { PolkamarktMarket } from '@/features/polkamarkt/types';
import createMarketDialogSource from '@/features/polkamarkt/components/CreateMarketDialog.vue?raw';
import marketDetailSource from '@/features/polkamarkt/components/MarketDetail.vue?raw';
import marketListSource from '@/features/polkamarkt/components/MarketList.vue?raw';
import marketOutcomeChartSource from '@/features/polkamarkt/components/MarketOutcomeChart.vue?raw';
import marketProbabilitySparklineSource from '@/features/polkamarkt/components/MarketProbabilitySparkline.vue?raw';
import marketShareWidgetSource from '@/features/polkamarkt/components/MarketShareWidget.vue?raw';
import myPositionsPanelSource from '@/features/polkamarkt/components/MyPositionsPanel.vue?raw';
import polkamarktPageSource from '@/features/polkamarkt/pages/PolkamarktPage.vue?raw';
import pricingCurvePositionChartSource from '@/features/polkamarkt/components/PricingCurvePositionChart.vue?raw';
import { PageNames } from '@/consts';

/** Component tests use only the identifier and status from the wallet history object. */
type MockNotificationResult = Omit<TransactionNotificationResult, 'transaction'> & {
  transaction?: { id: string; status: string };
};

const mocks = vi.hoisted(() => ({
  route: { params: {} as Record<string, unknown> },
  routerPush: vi.fn(),
  routerReplace: vi.fn(),
  fetchMarkets: vi.fn(),
  fetchHistory: vi.fn(),
  fetchActivity: vi.fn(),
  walletStore: {
    isLoggedIn: true,
    address: 'cnAccount',
    soraNetwork: 'main',
    history: {} as Record<string, unknown>,
    accountAssetsAddressTable: {
      '0x02000c0000000000000000000000000000000000000000000000000000000000': {
        balance: { transferable: '1000000000000000000000' },
      },
      '0x0200000000000000000000000000000000000000000000000000000000000000': {
        balance: { transferable: '1000000000000000000000' },
      },
    },
  },
  settingsStore: {
    blockNumber: 100,
    appConnection: {
      status: undefined as { connected: boolean; nodeAddressConnecting?: string } | undefined,
      connection: { api: null, endpoint: 'wss://runtime-a' },
      node: { address: 'wss://runtime-a' },
      defaultNodes: [] as Array<{ address: string }>,
    },
    indexers: { polkaswap: { endpoint: 'https://indexer-a' } },
  },
  connectSoraWallet: vi.fn(),
  withNotifications: vi.fn<(handler: () => Promise<void>) => Promise<MockNotificationResult>>(),
  api: {
    address: 'cnAccount',
    polkamarkt: {
      estimateMarketCreationFee: vi.fn().mockResolvedValue({ totalFee: '1', conditionFee: '1', marketFee: '0' }),
      quoteBuyTrade: vi.fn(),
      quoteSellTrade: vi.fn(),
      estimateBuyTradeNetworkFee: vi.fn().mockResolvedValue('1'),
      estimateSellTradeNetworkFee: vi.fn().mockResolvedValue('1'),
      estimateReportEarlyResolutionNetworkFee: vi.fn().mockResolvedValue('1'),
      getClaimableInfo: vi.fn(),
      getMarketState: vi.fn(),
      estimateClaimMarketNetworkFee: vi.fn().mockResolvedValue('1'),
      estimateClaimCreatorFeesNetworkFee: vi.fn().mockResolvedValue('1'),
      submitBuyTrade: vi.fn(),
      submitSellTrade: vi.fn(),
      reportEarlyResolution: vi.fn(),
      claimMarket: vi.fn(),
      claimCreatorFees: vi.fn(),
      createCondition: vi.fn().mockResolvedValue({ conditionId: 9 }),
      createMarket: vi.fn().mockResolvedValue({ marketId: 10 }),
    },
  },
}));

vi.mock('vue-router', () => ({
  useRoute: () => mocks.route,
  useRouter: () => ({ push: mocks.routerPush, replace: mocks.routerReplace }),
}));

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) => {
      if (!params) return key;
      return `${key} ${JSON.stringify(params)}`;
    },
  }),
}));

vi.mock('@/composables/useInternalConnect', async () => {
  const { computed, reactive } = await vi.importActual<typeof import('vue')>('vue');
  mocks.walletStore = reactive(mocks.walletStore);

  return {
    useInternalConnect: () => ({
      isLoggedIn: computed(() => mocks.walletStore.isLoggedIn),
      soraAddress: computed(() => mocks.walletStore.address),
      connectSoraWallet: mocks.connectSoraWallet,
    }),
  };
});

vi.mock('@/composables/useTransaction', () => ({
  useTransaction: () => ({ loading: { value: false }, withNotifications: mocks.withNotifications }),
}));

vi.mock('@/composables/useNotification', () => ({
  useNotification: () => ({
    getErrorMessage: (error: unknown) => (error instanceof Error ? error.message : 'unknownErrorText'),
  }),
}));

vi.mock('@/stores/wallet', () => ({
  useWalletStore: () => mocks.walletStore,
}));

vi.mock('@/stores/settings', async () => {
  const { reactive } = await vi.importActual<typeof import('vue')>('vue');
  mocks.settingsStore = reactive(mocks.settingsStore);

  return {
    useSettingsStore: () => mocks.settingsStore,
  };
});

vi.mock('@/lib/soraneo-wallet/src/api', () => ({
  api: mocks.api,
}));

vi.mock('@/features/polkamarkt/services/markets', () => ({
  fetchPolkamarktMarkets: mocks.fetchMarkets,
}));

vi.mock('@/features/polkamarkt/services/marketHistory', () => ({
  fetchPolkamarktMarketHistory: mocks.fetchHistory,
}));

vi.mock('@/features/polkamarkt/services/accountActivity', () => ({
  fetchPolkamarktAccountActivity: mocks.fetchActivity,
}));

vi.mock('@/lib/soraneo-wallet/src/components/DialogBase.vue', () => ({
  default: defineComponent({
    name: 'DialogBase',
    props: ['visible', 'title'],
    emits: ['update:visible'],
    template: '<section v-if="visible" class="dialog-base-stub"><slot /></section>',
  }),
}));

import { FPNumber } from '@/lib/substrate/sdk';
import { KUSD, XOR } from '@/lib/substrate/sdk/assets/consts';
import { Operation } from '@/lib/substrate/sdk/types';
import CreateMarketDialog from '@/features/polkamarkt/components/CreateMarketDialog.vue';
import MarketDetail from '@/features/polkamarkt/components/MarketDetail.vue';
import MarketList from '@/features/polkamarkt/components/MarketList.vue';
import MarketProbabilitySparkline from '@/features/polkamarkt/components/MarketProbabilitySparkline.vue';
import MarketShareWidget from '@/features/polkamarkt/components/MarketShareWidget.vue';
import MyPositionsPanel from '@/features/polkamarkt/components/MyPositionsPanel.vue';
import TradeTicket from '@/features/polkamarkt/components/TradeTicket.vue';
import { getPricingCurvePosition } from '@/features/polkamarkt/lib/pricingCurve';
import PolkamarktPage from '@/features/polkamarkt/pages/PolkamarktPage.vue';

const market = {
  id: 'm-1',
  chainId: 1,
  creator: 'cnAccount',
  title: 'Will Polkamarkt trade in Polkaswap?',
  description: 'Native market description',
  category: 'Crypto',
  liquidity: 1000,
  volume: 250,
  probability: 63,
  status: 'Open',
  closeBlock: 8000,
  mechanism: 'DynamicPariMutuel',
  virtualDepth: 100,
  dpmCollateral: 100,
  realYesShares: 26,
  realNoShares: 74,
} satisfies PolkamarktMarket;

/** The runtime's answer for an account without shares in a market that is still open. */
const openMarketAccount = {
  marketId: 1,
  account: 'cnAccount',
  status: 'Open',
  yesShares: '0',
  noShares: '0',
  netCollateralPaid: '0',
  traderPayout: '0',
  claimablePayout: '0',
  creatorFees: '0',
  isCreator: false,
};

const sButtonStub = defineComponent({
  props: ['loading', 'disabled', 'nativeType'],
  emits: ['click'],
  methods: {
    handleClick(event: MouseEvent) {
      this.$emit('click', event);
      if (this.nativeType !== 'submit') return;
      const form = (event.currentTarget as HTMLButtonElement | null)?.form;
      form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    },
  },
  template:
    '<button class="s-button-stub" :type="nativeType || \'button\'" :disabled="disabled" @click="handleClick"><slot /></button>',
});

const sSelectStub = {
  props: ['modelValue', 'options'],
  emits: ['update:modelValue'],
  template: `
    <select class="s-select-stub" :value="modelValue" @change="$emit('update:modelValue', $event.target.value)">
      <option v-for="option in options" :key="option.value" :value="option.value">{{ option.label }}</option>
    </select>
  `,
};

const sIconStub = {
  props: ['name', 'size'],
  template: '<i class="s-icon-stub" :data-name="name" :data-size="size"></i>',
};

const globalStubs = {
  's-button': sButtonStub,
  's-select': sSelectStub,
  's-icon': sIconStub,
};

function mockShareCanvas(): {
  canvas: () => HTMLCanvasElement | undefined;
  context: CanvasRenderingContext2D;
  restore: () => void;
} {
  const originalCreateElement = document.createElement.bind(document);
  const context = {
    arc: vi.fn(),
    beginPath: vi.fn(),
    clearRect: vi.fn(),
    closePath: vi.fn(),
    drawImage: vi.fn(),
    fill: vi.fn(),
    fillRect: vi.fn(),
    fillText: vi.fn(),
    lineTo: vi.fn(),
    measureText: vi.fn((text: string) => ({ width: text.length * 18 })),
    moveTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    setLineDash: vi.fn(),
    stroke: vi.fn(),
  } as unknown as CanvasRenderingContext2D;
  let canvas: HTMLCanvasElement | undefined;
  const createElement = vi.spyOn(document, 'createElement').mockImplementation((tagName, options) => {
    const element = originalCreateElement(tagName, options);
    if (tagName.toLowerCase() === 'canvas') {
      canvas = element as HTMLCanvasElement;
      Object.defineProperty(element, 'getContext', { configurable: true, value: () => context });
      Object.defineProperty(element, 'toBlob', {
        configurable: true,
        value: (callback: BlobCallback) => callback(new Blob(['png'], { type: 'image/png' })),
      });
    }
    return element;
  });

  return {
    canvas: () => canvas,
    context,
    restore: () => createElement.mockRestore(),
  };
}

describe('polkamarkt components', () => {
  beforeEach(() => {
    mocks.route.params = {};
    mocks.routerPush.mockReset();
    mocks.routerReplace.mockReset();
    mocks.fetchMarkets.mockReset().mockResolvedValue([market]);
    mocks.fetchHistory.mockReset().mockResolvedValue([
      { id: 'h1', marketId: 1, timestamp: 1780229164, probability: 60 },
      { id: 'h2', marketId: 1, timestamp: 1780232764, probability: 63 },
    ]);
    mocks.fetchActivity.mockReset().mockResolvedValue({
      account: 'cnAccount',
      positions: [{ id: 'p1', marketId: 1, marketTitle: market.title, yesShares: 2, noShares: 0 }],
      trades: [{ id: 't1', marketId: 1, marketTitle: market.title, side: 'buy' }],
    });
    mocks.connectSoraWallet.mockReset();
    mocks.withNotifications.mockClear();
    mocks.settingsStore.blockNumber = 100;
    mocks.settingsStore.appConnection.status = undefined;
    mocks.settingsStore.appConnection.connection.api = null;
    mocks.settingsStore.appConnection.connection.endpoint = 'wss://runtime-a';
    mocks.settingsStore.appConnection.node.address = 'wss://runtime-a';
    mocks.settingsStore.indexers.polkaswap.endpoint = 'https://indexer-a';
    mocks.walletStore.isLoggedIn = true;
    mocks.walletStore.address = 'cnAccount';
    mocks.api.address = 'cnAccount';
    mocks.walletStore.soraNetwork = 'main';
    mocks.walletStore.accountAssetsAddressTable[KUSD.address] = {
      balance: { transferable: '1000000000000000000000000000000' },
    };
    mocks.walletStore.accountAssetsAddressTable[XOR.address] = {
      balance: { transferable: '1000000000000000000000000000000' },
    };
    mocks.api.polkamarkt.estimateMarketCreationFee.mockClear().mockResolvedValue({
      totalFee: '1',
      conditionFee: '1',
      marketFee: '0',
    });
    mocks.api.polkamarkt.quoteBuyTrade.mockReset().mockResolvedValue({
      marketId: 1,
      outcome: 'Yes',
      collateralIn: '1000000000000000000',
      feeAmount: '10000000000000000',
      pricingCollateral: '990000000000000000',
      sharesOut: '2000000000000000000',
    });
    mocks.api.polkamarkt.quoteSellTrade.mockReset().mockResolvedValue({
      marketId: 1,
      outcome: 'Yes',
      sharesIn: '1000000000000000000',
      grossCollateralOut: '1010000000000000000',
      feeAmount: '10000000000000000',
      collateralOut: '1000000000000000000',
    });
    mocks.api.polkamarkt.estimateBuyTradeNetworkFee.mockReset().mockResolvedValue('1');
    mocks.api.polkamarkt.estimateSellTradeNetworkFee.mockReset().mockResolvedValue('1');
    mocks.api.polkamarkt.estimateReportEarlyResolutionNetworkFee.mockReset().mockResolvedValue('1');
    mocks.api.polkamarkt.getMarketState.mockReset().mockResolvedValue(null);
    mocks.api.polkamarkt.submitBuyTrade.mockReset();
    mocks.api.polkamarkt.submitSellTrade.mockReset();
    mocks.api.polkamarkt.claimMarket.mockReset();
    mocks.api.polkamarkt.claimCreatorFees.mockReset();
    mocks.api.polkamarkt.reportEarlyResolution.mockReset();
    mocks.api.polkamarkt.getClaimableInfo.mockReset().mockResolvedValue({
      marketId: 1,
      account: 'cnAccount',
      status: 'Resolved',
      yesShares: '0',
      noShares: '0',
      netCollateralPaid: '0',
      traderPayout: '1000000000000000000',
      claimablePayout: '1000000000000000000',
      creatorFees: '0',
      isCreator: false,
    });
    mocks.api.polkamarkt.estimateClaimMarketNetworkFee.mockClear().mockResolvedValue('1');
    mocks.api.polkamarkt.estimateClaimCreatorFeesNetworkFee.mockReset().mockResolvedValue('1');
    mocks.api.polkamarkt.createCondition.mockClear();
    mocks.api.polkamarkt.createMarket.mockClear();
    mocks.walletStore.history = reactive({});
    mocks.withNotifications.mockReset().mockImplementation(async (handler: () => Promise<void>) => {
      await handler();
      return { submitted: true, transaction: { id: 'tx-polkamarkt', status: 'inblock' } };
    });
  });

  it('renders and filters active market list items', async () => {
    const wrapper = mount(MarketList, {
      props: { markets: [market], status: 'active' },
      global: { stubs: globalStubs },
    });

    expect(wrapper.text()).toContain(market.title);
    await wrapper.find('.market-card').trigger('click');
    expect(wrapper.emitted('select')?.[0]?.[0]).toEqual(market);
  });

  it('renders a compact ranked grid with current outcome odds', () => {
    const aiMarket = {
      ...market,
      id: 'm-2',
      chainId: 2,
      category: 'AI' as const,
      liquidity: 800,
      title: 'Will AI markets heat up?',
      volume: 900,
    };
    const closedMarket = { ...market, id: 'm-3', chainId: 3, closeBlock: 99, title: 'Closed hidden market' };
    const wrapper = mount(MarketList, {
      props: {
        currentBlock: 100,
        markets: [market, aiMarket, closedMarket],
        status: 'active',
      },
      global: { stubs: globalStubs },
    });

    expect(wrapper.findAll('.market-card__question').map((item) => item.text())).toEqual([
      aiMarket.title,
      market.title,
    ]);
    expect(wrapper.text()).toContain('polkamarkt.markets.title');
    expect(wrapper.text()).toContain(aiMarket.title);
    expect(wrapper.text()).not.toContain(closedMarket.title);
    expect(wrapper.findAll('.market-card__outcomes')).toHaveLength(2);
    expect(wrapper.get('.market-card__outcome[data-polkamarkt-outcome="YES"] strong').text()).toBe('63%');
    expect(wrapper.get('.market-card__outcome[data-polkamarkt-outcome="NO"] strong').text()).toBe('37%');
    expect(wrapper.findAll('.market-card__outcome strong').map((odds) => odds.text())).toEqual([
      '63%',
      '37%',
      '63%',
      '37%',
    ]);
    expect(wrapper.find('[data-testid="market-card-sparkline"]').exists()).toBe(false);
  });

  it('shows only the question on cards but selects the unchanged market contract', async () => {
    const contract = {
      ...market,
      title: 'Will inflation exceed 3.7%? YES if the published figure is above 3.7%; otherwise NO. Source: bea.gov.',
    };
    const wrapper = mount(MarketList, {
      props: { markets: [contract] },
      global: { stubs: globalStubs },
    });

    expect(wrapper.get('.market-card__question').text()).toBe('Will inflation exceed 3.7%?');
    expect(wrapper.get('.market-card').text()).not.toContain('Source:');
    await wrapper.get('.market-card').trigger('click');
    expect(wrapper.emitted('select')?.[0]?.[0]).toEqual(contract);
  });

  it.each([undefined, NaN, Infinity, -1, 101])(
    'does not invent odds for unavailable or invalid probability %s',
    (probability) => {
      const wrapper = mount(MarketList, {
        props: { markets: [{ ...market, probability }] },
        global: { stubs: globalStubs },
      });
      expect(wrapper.findAll('.market-card__outcome strong').map((odds) => odds.text())).toEqual(['—', '—']);
    }
  );

  it('rounds complementary display odds consistently', () => {
    const wrapper = mount(MarketList, {
      props: { markets: [{ ...market, probability: 62.5 }] },
      global: { stubs: globalStubs },
    });
    expect(wrapper.findAll('.market-card__outcome strong').map((odds) => odds.text())).toEqual(['63%', '37%']);
  });

  it.each([
    [0.01, '<1%', '>99%'],
    [99.99, '>99%', '<1%'],
    [0, '0%', '100%'],
    [100, '100%', '0%'],
  ])('preserves probability extremes without implying certainty for %s', (probability, yes, no) => {
    const wrapper = mount(MarketList, {
      props: { markets: [{ ...market, probability: probability as number }] },
      global: { stubs: globalStubs },
    });
    expect(wrapper.findAll('.market-card__outcome strong').map((odds) => odds.text())).toEqual([yes, no]);
  });

  it('keeps search, ownership and category filters in view and resets them together', async () => {
    const wrapper = mount(MarketList, {
      props: {
        markets: [market, { ...market, id: 'm-2', category: 'AI' }],
        search: '',
        category: 'all',
        account: 'cnAccount',
      },
      global: { stubs: globalStubs },
    });
    const clearButton = () =>
      wrapper.findAll('.polkamarkt-text-action').find((button) => button.text() === 'polkamarkt.filters.clear');
    expect(wrapper.find('details').exists()).toBe(false);
    expect(clearButton()).toBeUndefined();
    expect(wrapper.get('input[type="search"]').attributes('aria-label')).toBe('polkamarkt.markets.search');
    await wrapper.get('input[type="search"]').setValue('inflation');
    expect(wrapper.emitted('update:search')?.[0]).toEqual(['inflation']);
    const categories = wrapper.findAll('.polkamarkt-categories__option');
    await categories.find((button) => button.text() === 'Crypto')!.trigger('click');
    expect(wrapper.emitted('update:category')?.[0]).toEqual(['Crypto']);
    await wrapper.get('.polkamarkt-check input').setValue(true);
    expect(wrapper.emitted('update:mineOnly')?.[0]).toEqual([true]);
    await wrapper.setProps({ search: 'inflation', category: 'Crypto', status: 'all', mineOnly: true });
    await clearButton()!.trigger('click');
    expect(wrapper.emitted('update:search')?.at(-1)).toEqual(['']);
    expect(wrapper.emitted('update:category')?.at(-1)).toEqual(['all']);
    expect(wrapper.emitted('update:status')?.at(-1)).toEqual(['active']);
    expect(wrapper.emitted('update:mineOnly')?.at(-1)).toEqual([false]);
  });

  it('shows past-close-block markets as closed and removes them from the active filter', async () => {
    const expiredMarket = { ...market, id: 'm-2', chainId: 2, closeBlock: 99, title: 'Expired block market' };
    const activeWrapper = mount(MarketList, {
      props: { markets: [market, expiredMarket], status: 'active', currentBlock: 100 },
      global: { stubs: globalStubs },
    });

    expect(activeWrapper.text()).toContain(market.title);
    expect(activeWrapper.text()).not.toContain(expiredMarket.title);

    const finalizedWrapper = mount(MarketList, {
      props: { markets: [expiredMarket], status: 'finalized', currentBlock: 100 },
      global: { stubs: globalStubs },
    });

    expect(finalizedWrapper.text()).toContain(expiredMarket.title);
    expect(finalizedWrapper.text()).toContain('polkamarkt.status.closed');
  });

  it('offers a closed-market shortcut from an empty active filter', async () => {
    const expiredMarket = { ...market, id: 'm-2', chainId: 2, closeBlock: 99, title: 'Expired block market' };
    const emptyWrapper = mount(MarketList, {
      props: { markets: [], status: 'active', currentBlock: 100 },
      global: { stubs: globalStubs },
    });
    const wrapper = mount(MarketList, {
      props: { markets: [expiredMarket], status: 'active', currentBlock: 100 },
      global: { stubs: globalStubs },
    });

    expect(emptyWrapper.text()).toContain('polkamarkt.markets.closed');
    expect(wrapper.text()).toContain('polkamarkt.noMarkets');
    expect(wrapper.text()).toContain('polkamarkt.markets.closed');

    await wrapper.get('.polkamarkt-empty__action').trigger('click');

    expect(wrapper.emitted('update:status')?.[0]?.[0]).toBe('finalized');
  });

  it('switches market status with explicit filter buttons', async () => {
    const wrapper = mount(MarketList, {
      props: { markets: [market], status: 'active', currentBlock: 100 },
      global: { stubs: globalStubs },
    });

    expect(wrapper.get('.polkamarkt-status-toggle').attributes('aria-label')).toBe('polkamarkt.metrics.status');

    const closedButton = wrapper
      .findAll('.polkamarkt-status-toggle__option')
      .find((button) => button.text().includes('polkamarkt.status.closed'));
    await closedButton?.trigger('click');

    expect(wrapper.emitted('update:status')?.[0]?.[0]).toBe('finalized');
  });

  it('renders market detail metrics without settlement placeholders', () => {
    const wrapper = mount(MarketDetail, {
      props: {
        market,
        currentBlock: 100,
        history: [
          { id: 'h1', marketId: 1, timestamp: 1780229164, probability: 60 },
          { id: 'h2', marketId: 1, timestamp: 1780232764, probability: 63 },
        ],
      },
    });

    expect(wrapper.text()).toContain(market.title);
    expect(wrapper.find('.pricing-curve__metrics').exists()).toBe(true);
    expect(wrapper.text()).not.toContain('polkamarkt.details.settlement');
    expect(wrapper.text()).not.toContain('polkamarkt.fields.evidenceUri');
    expect(wrapper.find('[data-testid="market-history-chart"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="pricing-curve-position-chart"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="market-share-widget"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="market-share-actions"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="market-share-native"]').exists()).toBe(true);
    expect(wrapper.find('a[href^="https://t.me/share/url"]').exists()).toBe(true);
    expect(wrapper.find('a[href^="https://twitter.com/intent/tweet"]').exists()).toBe(true);
    // The estimated close: a date and a time with minutes, and the time zone they are written in.
    expect(wrapper.get('.market-detail__metrics small').text()).toMatch(
      /^[A-Z][a-z]{2} \d{1,2}, \d{4}, \d{1,2}:\d{2}\s[AP]M GMT([+-]\d{1,2}(:\d{2})?)?$/
    );
    expect(wrapper.find('[data-testid="market-history-line-yes"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="market-history-line-no"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="market-history-label-yes"]').text()).toBe('polkamarkt.outcomes.yes 63%');
    expect(wrapper.find('[data-testid="market-history-label-no"]').text()).toBe('polkamarkt.outcomes.no 37%');
    expect(wrapper.find('svg [data-testid="market-history-label-yes"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="market-history-label-yes"]').element.tagName).toBe('SPAN');
    expect(wrapper.findAll('.market-detail__section')).toHaveLength(2);
    expect(wrapper.findAll('.market-detail__facts')).toHaveLength(2);
    expect(wrapper.findAll('.market-detail__fact')).toHaveLength(10);
    expect(wrapper.findAll('.market-detail__fact--wide')).toHaveLength(3);
  });

  it('stops drawing possible futures once the close block has passed', () => {
    const history = [
      { id: 'h1', marketId: 1, timestamp: 1780229164, probability: 60 },
      { id: 'h2', marketId: 1, timestamp: 1780232764, probability: 63 },
    ];
    const open = mount(MarketDetail, { props: { market, history, currentBlock: 100 } });
    expect(open.find('[data-testid="market-history-futures"]').exists()).toBe(true);

    const closed = mount(MarketDetail, {
      props: { market: { ...market, closeBlock: 99 }, history, currentBlock: 100 },
    });
    expect(closed.find('[data-testid="market-history-futures"]').exists()).toBe(false);
  });

  it('keeps market detail facts in responsive compact grids', () => {
    expect(marketDetailSource).toContain("grid-template-columns: repeat(auto-fit, #{'minmax(min(100%, 340px), 1fr)'})");
    expect(marketDetailSource).toContain("grid-template-columns: repeat(auto-fit, #{'minmax(min(100%, 150px), 1fr)'})");
    expect(marketDetailSource).toContain('align-items: start;');
    expect(marketDetailSource).toContain('align-self: start;');
    expect(marketDetailSource).toContain('market-detail__fact--wide');
    expect(marketDetailSource).toContain('<details class="market-detail__section">');
  });

  it('escapes Polkamarkt CSS grid minmax functions from the Sass breakpoint helper', () => {
    expect(polkamarktPageSource).toContain('class="polkamarkt__market-discovery"');
    expect(polkamarktPageSource).toContain("grid-template-columns: #{'minmax(0, 1fr)'} #{'minmax(280px, 380px)'}");
    expect(polkamarktPageSource).toContain('@media (max-width: 1100px)');
    expect(marketListSource).toContain('flex-wrap: wrap');
    expect(marketListSource).toContain("grid-template-columns: repeat(3, #{'minmax(0, 1fr)'})");
    expect(marketListSource).not.toContain('max-content auto');
    expect(createMarketDialogSource).toContain("grid-template-columns: repeat(auto-fit, #{'minmax(120px, 1fr)'})");
    expect(myPositionsPanelSource).toContain("grid-template-columns: #{'minmax(0, 1fr)'} auto auto");
  });

  it('keeps chart labels outside stretching SVG viewports', () => {
    expect(marketOutcomeChartSource).toContain('class="market-outcome-chart__plot-layer"');
    expect(marketOutcomeChartSource).toContain('gridLabelStyle(value)');
    expect(marketOutcomeChartSource).not.toContain('<text');
    expect(marketShareWidgetSource).toContain('chartGridLabelStyle(value)');
    expect(marketShareWidgetSource).not.toContain('<text');
    expect(pricingCurvePositionChartSource).toContain('data-testid="pricing-curve-position-chart"');
    expect(marketProbabilitySparklineSource).toContain('data-testid="market-card-sparkline"');
    expect(marketProbabilitySparklineSource).not.toContain(`marketHistory${'Fallback'}`);
  });

  it('keeps the pricing curve, history and ticket on the same YES and NO colors after selection', async () => {
    const host = document.createElement('div');
    // Vitest stubs stylesheet imports. Apply the feature's CSS to the mounted components.
    const styles = document.createElement('style');
    styles.textContent = readFileSync('src/features/polkamarkt/outcomes.css', 'utf8');
    host.appendChild(styles);
    document.body.appendChild(host);

    try {
      const detail = mount(MarketDetail, {
        attachTo: host,
        props: { market, history: [{ id: 'flat', probability: market.probability }] },
      });
      const ticket = mount(TradeTicket, { attachTo: host, props: { market }, global: { stubs: globalStubs } });
      await ticket.get('[data-testid="trade-ticket-outcome-no"]').trigger('click');
      expect(ticket.get('[data-polkamarkt-outcome="NO"]').attributes('aria-pressed')).toBe('true');

      for (const side of ['yes', 'no']) {
        const selector = `[data-polkamarkt-outcome="${side.toUpperCase()}"]`;
        const series = detail.get(`[data-testid="market-history-series-${side}"]${selector}`);
        expect(series.get('.market-outcome-chart__series-line').attributes('stroke')).toBe('currentColor');
        expect(series.get('.market-outcome-chart__end').attributes('stroke')).toBe('currentColor');
        expect(detail.get(`.market-outcome-chart__series-label${selector}`).text()).toContain(
          `polkamarkt.outcomes.${side}`
        );
        expect(ticket.get(`.trade-ticket__outcomes button${selector}`).text()).toContain(`polkamarkt.outcomes.${side}`);
        expect(detail.get(`.pricing-curve__line--${side}${selector}`).attributes('d')).toMatch(/^M /);
        expect(detail.find(`.pricing-curve__state-dot${selector}`).exists()).toBe(true);
        const labels = detail.findAll(`.pricing-curve__metric${selector} dt`);
        expect(labels.map((label) => label.text())).toContain(`polkamarkt.curve.${side}Quote`);
        for (const theme of ['light', 'dark']) {
          host.dataset.theme = theme;
          const red = theme === 'dark' ? 'rgb(255, 170, 164)' : 'rgb(180, 35, 45)';
          const expected = side === 'yes' ? 'var(--s-color-status-success-text)' : red;
          const colors = Array.from(host.querySelectorAll(selector), (el) => getComputedStyle(el).color);
          expect(new Set(colors)).toEqual(new Set([expected]));
        }
      }
    } finally {
      host.remove();
    }
  });

  it('renders compact probability sparklines from indexed history and market probability labels', () => {
    const historyWrapper = mount(MarketProbabilitySparkline, {
      props: {
        market,
        points: [
          { id: 'h1', marketId: 1, probability: 60, timestamp: 1 },
          { id: 'h2', marketId: 1, probability: 70, timestamp: 2 },
        ],
      },
    });
    const noHistoryWrapper = mount(MarketProbabilitySparkline, {
      props: { market },
    });

    for (const side of ['yes', 'no']) {
      const line = historyWrapper.get(`[data-testid="market-card-sparkline-line-${side}"]`);
      expect(line.attributes('data-polkamarkt-outcome')).toBe(side.toUpperCase());
    }
    expect(historyWrapper.text()).toContain('polkamarkt.outcomes.yes 70%');
    expect(historyWrapper.text()).toContain('polkamarkt.outcomes.no 30%');
    expect(noHistoryWrapper.text()).toContain('polkamarkt.outcomes.yes 63%');
    expect(noHistoryWrapper.find('[data-testid="market-card-sparkline-line-yes"]').exists()).toBe(false);
  });

  it('renders DPM trade modes with each side’s chance and its real price per share', async () => {
    const wrapper = mount(TradeTicket, {
      props: { market },
      global: { stubs: globalStubs },
    });

    expect(wrapper.text()).toContain('polkamarkt.ticket.title');
    expect(wrapper.text()).toContain('polkamarkt.ticket.dpmSubtitle');
    expect(wrapper.text()).not.toContain('polkamarkt.ticket.subtitle');
    expect(wrapper.find('.trade-ticket__tabs').text()).not.toContain('polkamarkt.modes.claim');
    expect(wrapper.find('.trade-ticket__tabs').text()).not.toContain('polkamarkt.modes.split');
    expect(wrapper.find('.trade-ticket__tabs').text()).not.toContain('polkamarkt.modes.merge');
    expect(wrapper.find('.trade-ticket__tabs').text()).not.toContain('polkamarkt.modes.flip');
    expect(wrapper.find('.trade-ticket__tabs').text()).not.toContain('polkamarkt.modes.liquidity');
    expect(wrapper.find('.trade-ticket__tabs').text()).not.toContain('polkamarkt.modes.report');
    const { yesQuote, noQuote } = getPricingCurvePosition(market);
    const yes = wrapper.get('[data-testid="trade-ticket-outcome-yes"]');
    const no = wrapper.get('[data-testid="trade-ticket-outcome-no"]');
    expect(yes.get('.trade-ticket__chance').text()).toBe('63%');
    expect(no.get('.trade-ticket__chance').text()).toBe('37%');
    if (yesQuote === undefined || noQuote === undefined) throw new Error('Missing DPM quotes for test market');
    // On the curve a 63% chance does not cost 0.63 KUSD.
    expect(yesQuote.toFixed(2)).not.toBe('0.63');
    expect(yes.get('small').text()).toContain(`${yesQuote.toFixed(2)} KUSD`);
    expect(no.get('small').text()).toContain(`${noQuote.toFixed(2)} KUSD`);
    // The curve is drawn once per page, in the market details.
    expect(wrapper.find('[data-testid="pricing-curve-position-chart"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="polkamarkt-order-book"]').exists()).toBe(false);
    expect(mocks.api.polkamarkt.quoteBuyTrade).not.toHaveBeenCalled();
  });

  it('writes the price per share with the decimal sign of the app language', () => {
    const delimiters = FPNumber.DELIMITERS_CONFIG;
    FPNumber.DELIMITERS_CONFIG = { thousand: '.', decimal: ',' };
    try {
      const wrapper = mount(TradeTicket, { props: { market }, global: { stubs: globalStubs } });
      const { yesQuote } = getPricingCurvePosition(market);
      if (yesQuote === undefined) throw new Error('Missing DPM quote for test market');
      const price = yesQuote.toFixed(2).replace('.', ',');
      expect(wrapper.get('[data-testid="trade-ticket-outcome-yes"] small').text()).toContain(`${price} KUSD`);
    } finally {
      FPNumber.DELIMITERS_CONFIG = delimiters;
    }
  });

  it('quotes and submits DPM buys with slippage protection', async () => {
    vi.useFakeTimers();
    try {
      mocks.api.polkamarkt.getClaimableInfo.mockResolvedValue({
        marketId: 1,
        account: 'cnAccount',
        status: 'Open',
        yesShares: '0',
        noShares: '0',
        netCollateralPaid: '0',
        traderPayout: '0',
        claimablePayout: '0',
        creatorFees: '0',
        isCreator: false,
      });

      const wrapper = mount(TradeTicket, {
        props: {
          market: {
            ...market,
            mechanism: 'DynamicPariMutuel',
            marginalYesPriceBps: 5100,
            impliedYesProbabilityBps: 6250,
          },
        },
        global: { stubs: globalStubs },
      });

      await wrapper.get('.trade-field input').setValue('1');
      await vi.advanceTimersByTimeAsync(301);

      await vi.waitFor(() => expect(mocks.api.polkamarkt.quoteBuyTrade).toHaveBeenCalled());
      expect(mocks.api.polkamarkt.quoteBuyTrade).toHaveBeenCalledWith({
        marketId: 1,
        outcome: 'Yes',
        collateralIn: '1000000000000000000',
      });
      expect(mocks.api.polkamarkt.estimateBuyTradeNetworkFee).toHaveBeenCalledWith(
        expect.objectContaining({
          collateralIn: '1000000000000000000',
          minSharesOut: '1990000000000000000',
        })
      );

      await wrapper.get('.trade-ticket__submit').trigger('click');

      expect(mocks.api.polkamarkt.submitBuyTrade).toHaveBeenCalledWith(
        expect.objectContaining({
          marketId: 1,
          outcome: 'Yes',
          collateralIn: '1000000000000000000',
          minSharesOut: '1990000000000000000',
        })
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    'account',
    'signer',
    'network',
    'amount',
    'market',
    'balance',
    'xorBalance',
    'unmount',
    'unchanged',
  ] as const)('revalidates a pending trade after wallet preparation when %s changes', async (change) => {
    vi.useFakeTimers();
    try {
      mocks.api.polkamarkt.getClaimableInfo.mockResolvedValue({
        marketId: 1,
        account: 'cnAccount',
        status: 'Open',
        yesShares: '0',
        noShares: '0',
        traderPayout: '0',
        claimablePayout: '0',
        creatorFees: '0',
        isCreator: false,
      });
      let finishPreparation!: () => void;
      const preparation = new Promise<void>((resolve) => {
        finishPreparation = resolve;
      });
      mocks.withNotifications.mockImplementationOnce(async (handler: () => Promise<void>) => {
        await preparation;
        try {
          await handler();
          return { submitted: true, transaction: { id: 'tx-deferred', status: 'broadcast' } };
        } catch {
          return { submitted: false, transaction: { id: 'tx-deferred', status: 'error' } };
        }
      });
      const wrapper = mount(TradeTicket, { props: { market }, global: { stubs: globalStubs } });
      await wrapper.get('.trade-field input').setValue('1');
      await vi.advanceTimersByTimeAsync(301);
      expect(wrapper.get<HTMLButtonElement>('.trade-ticket__submit').element.disabled).toBe(false);
      await wrapper.get('.trade-ticket__submit').trigger('click');
      expect(mocks.withNotifications).toHaveBeenCalledTimes(1);

      if (change === 'signer') mocks.api.address = 'cnOther';
      if (change === 'account') mocks.walletStore.address = 'different-account';
      if (change === 'network') mocks.walletStore.soraNetwork = 'testnet';
      if (change === 'amount') await wrapper.get('.trade-field input').setValue('2');
      if (change === 'market') await wrapper.setProps({ market: { ...market, id: 'm-2', chainId: 2 } });
      if (change === 'balance')
        mocks.walletStore.accountAssetsAddressTable[KUSD.address] = { balance: { transferable: '0' } };
      if (change === 'xorBalance')
        mocks.walletStore.accountAssetsAddressTable[XOR.address] = { balance: { transferable: '0' } };
      if (change === 'unmount') wrapper.unmount();
      finishPreparation();
      await flushPromises();

      if (change === 'unchanged') {
        expect(mocks.api.polkamarkt.submitBuyTrade).toHaveBeenCalledWith({
          marketId: 1,
          outcome: 'Yes',
          collateralIn: '1000000000000000000',
          minSharesOut: '1990000000000000000',
        });
      } else {
        expect(mocks.api.polkamarkt.submitBuyTrade).not.toHaveBeenCalled();
      }
      if (change !== 'unmount') wrapper.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(['account', 'signer', 'network', 'market', 'xorBalance', 'unmount', 'unchanged'] as const)(
    'revalidates a pending claim after wallet preparation when %s changes',
    async (change) => {
      vi.useFakeTimers();
      try {
        let finishPreparation!: () => void;
        const preparation = new Promise<void>((resolve) => {
          finishPreparation = resolve;
        });
        mocks.withNotifications.mockImplementationOnce(async (handler: () => Promise<void>) => {
          await preparation;
          try {
            await handler();
            return { submitted: true, transaction: { id: 'tx-deferred', status: 'broadcast' } };
          } catch {
            return { submitted: false, transaction: { id: 'tx-deferred', status: 'error' } };
          }
        });
        const wrapper = mount(TradeTicket, {
          props: { market: { ...market, status: 'Resolved' } },
          global: { stubs: globalStubs },
        });
        await vi.advanceTimersByTimeAsync(301);
        const button = wrapper.get<HTMLButtonElement>('.trade-ticket__claim-grid button');
        expect(button.element.disabled).toBe(false);
        await button.trigger('click');

        if (change === 'signer') mocks.api.address = 'cnOther';
        if (change === 'account') mocks.walletStore.address = 'different-account';
        if (change === 'network') mocks.walletStore.soraNetwork = 'testnet';
        if (change === 'xorBalance')
          mocks.walletStore.accountAssetsAddressTable[XOR.address] = { balance: { transferable: '0' } };
        if (change === 'market')
          await wrapper.setProps({ market: { ...market, id: 'm-2', chainId: 2, status: 'Resolved' } });
        if (change === 'unmount') wrapper.unmount();
        finishPreparation();
        await flushPromises();

        if (change === 'unchanged') expect(mocks.api.polkamarkt.claimMarket).toHaveBeenCalledWith(1);
        else expect(mocks.api.polkamarkt.claimMarket).not.toHaveBeenCalled();
        if (change !== 'unmount') wrapper.unmount();
      } finally {
        vi.useRealTimers();
      }
    }
  );

  it.each(['loaded', 'pending', 'network'] as const)(
    'invalidates %s claimable funds immediately when the wallet account changes',
    async (state) => {
      vi.useFakeTimers();
      try {
        let resolveClaimable!: (value: Record<string, unknown>) => void;
        const oldClaimable = {
          marketId: 1,
          account: 'cnAccount',
          status: 'Resolved',
          yesShares: '0',
          noShares: '0',
          traderPayout: '1000000000000000000',
          claimablePayout: '1000000000000000000',
          creatorFees: '0',
          isCreator: false,
        };
        if (state === 'pending') {
          mocks.api.polkamarkt.getClaimableInfo.mockReturnValueOnce(
            new Promise((resolve) => {
              resolveClaimable = resolve;
            })
          );
        }
        const wrapper = mount(TradeTicket, {
          props: { market: { ...market, status: 'Resolved' } },
          global: { stubs: globalStubs },
        });
        await vi.advanceTimersByTimeAsync(301);
        if (state === 'network') mocks.walletStore.soraNetwork = 'testnet';
        else mocks.walletStore.address = 'different-account';
        if (state === 'pending') resolveClaimable(oldClaimable);
        await flushPromises();

        expect(wrapper.get<HTMLButtonElement>('.trade-ticket__claim-grid button').element.disabled).toBe(true);
        expect(mocks.api.polkamarkt.getClaimableInfo).toHaveBeenCalledTimes(1);
        wrapper.unmount();
      } finally {
        vi.useRealTimers();
      }
    }
  );

  it.each([null, '0', 'invalid-fee'])('blocks a quoted trade when its network fee estimate is %s', async (fee) => {
    vi.useFakeTimers();
    try {
      mocks.api.polkamarkt.getClaimableInfo.mockResolvedValue({ status: 'Open', yesShares: '0', noShares: '0' });
      mocks.api.polkamarkt.estimateBuyTradeNetworkFee.mockResolvedValue(fee);
      const wrapper = mount(TradeTicket, { props: { market }, global: { stubs: globalStubs } });
      await wrapper.get('.trade-field input').setValue('1');
      await vi.advanceTimersByTimeAsync(301);

      const button = wrapper.get<HTMLButtonElement>('.trade-ticket__submit');
      expect(button.element.disabled).toBe(true);
      expect(button.text()).toContain('provider.messages.notAvailable');
      expect(button.text()).toContain('networkFeeText');
      expect(button.text()).not.toContain('polkamarkt.ticket.insufficientXor');
      wrapper.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(
    (['market', 'fees'] as const).flatMap((action) =>
      (['unknown', 'zero', 'malformed', 'insufficient', 'covered'] as const).map((state) => ({ action, state }))
    )
  )('requires the $action claim fee and enough XOR when $state', async ({ action, state }) => {
    vi.useFakeTimers();
    try {
      mocks.api.polkamarkt.getClaimableInfo.mockResolvedValue({
        marketId: 1,
        account: 'cnAccount',
        status: 'Resolved',
        yesShares: '0',
        noShares: '0',
        traderPayout: '1000000000000000000',
        claimablePayout: '1000000000000000000',
        creatorFees: '2000000000000000000',
        isCreator: true,
      });
      mocks.api.polkamarkt.estimateClaimMarketNetworkFee.mockResolvedValue('5');
      mocks.api.polkamarkt.estimateClaimCreatorFeesNetworkFee.mockResolvedValue('10');
      const feeEstimator =
        action === 'market'
          ? mocks.api.polkamarkt.estimateClaimMarketNetworkFee
          : mocks.api.polkamarkt.estimateClaimCreatorFeesNetworkFee;
      if (state === 'unknown') feeEstimator.mockResolvedValue(null);
      if (state === 'zero') feeEstimator.mockResolvedValue('0');
      if (state === 'malformed') feeEstimator.mockResolvedValue('invalid-fee');
      mocks.walletStore.accountAssetsAddressTable[XOR.address] = {
        balance: { transferable: state === 'insufficient' ? '0' : action === 'market' ? '5' : '10' },
      };
      const wrapper = mount(TradeTicket, {
        props: { market: { ...market, status: 'Resolved' } },
        global: { stubs: globalStubs },
      });
      await vi.advanceTimersByTimeAsync(301);

      expect(feeEstimator).toHaveBeenCalledWith(1);
      const button = wrapper.findAll<HTMLButtonElement>('.trade-ticket__claim-grid button')[
        action === 'market' ? 0 : 1
      ]!;
      expect(button.element.disabled).toBe(state !== 'covered');
      if (state === 'unknown' || state === 'zero' || state === 'malformed') {
        expect(wrapper.text()).toContain('provider.messages.notAvailable');
        expect(wrapper.text()).toContain('networkFeeText');
      }
      if (state === 'insufficient') expect(wrapper.text()).toContain('polkamarkt.ticket.insufficientXor');
      if (state === 'covered') {
        await button.trigger('click');
        const submit = action === 'market' ? mocks.api.polkamarkt.claimMarket : mocks.api.polkamarkt.claimCreatorFees;
        expect(submit).toHaveBeenCalledWith(1);
      }
      wrapper.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(['market', 'fees'] as const)(
    'keeps the other claim available when the %s fee estimator throws synchronously',
    async (failedAction) => {
      vi.useFakeTimers();
      try {
        mocks.api.polkamarkt.getClaimableInfo.mockResolvedValue({
          marketId: 1,
          account: 'cnAccount',
          status: 'Resolved',
          yesShares: '0',
          noShares: '0',
          claimablePayout: '1000000000000000000',
          creatorFees: '2000000000000000000',
          isCreator: true,
        });
        const failedEstimator =
          failedAction === 'market'
            ? mocks.api.polkamarkt.estimateClaimMarketNetworkFee
            : mocks.api.polkamarkt.estimateClaimCreatorFeesNetworkFee;
        failedEstimator.mockImplementationOnce(() => {
          throw new Error('Unsupported runtime action');
        });
        const wrapper = mount(TradeTicket, {
          props: { market: { ...market, status: 'Resolved' } },
          global: { stubs: globalStubs },
        });
        await vi.advanceTimersByTimeAsync(301);

        const buttons = wrapper.findAll<HTMLButtonElement>('.trade-ticket__claim-grid button');
        expect(buttons[failedAction === 'market' ? 0 : 1]!.element.disabled).toBe(true);
        const availableButton = buttons[failedAction === 'market' ? 1 : 0]!;
        expect(availableButton.element.disabled).toBe(false);
        await availableButton.trigger('click');
        const submit =
          failedAction === 'market' ? mocks.api.polkamarkt.claimCreatorFees : mocks.api.polkamarkt.claimMarket;
        expect(submit).toHaveBeenCalledWith(1);
        wrapper.unmount();
      } finally {
        vi.useRealTimers();
      }
    }
  );

  it('blocks a Polkamarkt trade when slippage would erase its minimum output', async () => {
    vi.useFakeTimers();
    try {
      mocks.api.polkamarkt.getClaimableInfo.mockResolvedValue({
        marketId: 1,
        account: 'cnAccount',
        status: 'Open',
        yesShares: '0',
        noShares: '0',
        netCollateralPaid: '0',
        traderPayout: '0',
        claimablePayout: '0',
        creatorFees: '0',
        isCreator: false,
      });
      const wrapper = mount(TradeTicket, {
        props: { market: { ...market, mechanism: 'DynamicPariMutuel' } },
        global: { stubs: globalStubs },
      });
      const [amountInput, slippageInput] = wrapper.findAll('.trade-field input');

      await amountInput.setValue('1');
      await slippageInput.setValue('100');
      await vi.advanceTimersByTimeAsync(301);

      expect(slippageInput.attributes('aria-invalid')).toBe('true');
      expect(wrapper.text()).toContain('dexSettings.slippageToleranceValidation.error');
      expect(wrapper.get('.trade-ticket__submit').attributes('disabled')).toBeDefined();
      expect(mocks.api.polkamarkt.quoteBuyTrade).not.toHaveBeenCalled();

      await wrapper.get('.trade-ticket__submit').trigger('click');

      expect(mocks.api.polkamarkt.submitBuyTrade).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    { mode: 'buy', field: 'outcome', value: 'No' },
    { mode: 'buy', field: 'marketId', value: 2 },
    { mode: 'buy', field: 'collateralIn', value: '999' },
    { mode: 'buy', field: 'sharesOut', value: '0' },
    { mode: 'sell', field: 'outcome', value: 'No' },
    { mode: 'sell', field: 'marketId', value: 2 },
    { mode: 'sell', field: 'sharesIn', value: '999' },
    { mode: 'sell', field: 'collateralOut', value: '0' },
  ])('rejects a $mode quote with an unusable $field', async ({ mode, field, value }) => {
    vi.useFakeTimers();
    const wrapper = mount(TradeTicket, { props: { market }, global: { stubs: globalStubs } });
    try {
      const amount = '1000000000000000000';
      mocks.api.polkamarkt.getClaimableInfo.mockResolvedValue({ status: 'Open', yesShares: amount, noShares: '0' });
      const buy = mode === 'buy';
      const quote = buy ? mocks.api.polkamarkt.quoteBuyTrade : mocks.api.polkamarkt.quoteSellTrade;
      quote.mockResolvedValue({
        marketId: 1,
        outcome: 'Yes',
        ...(buy ? { collateralIn: amount, sharesOut: amount } : { sharesIn: amount, collateralOut: amount }),
        [field]: value,
      });
      if (!buy) await wrapper.findAll('.trade-ticket__tabs button')[1].trigger('click');
      await wrapper.get('.trade-field input').setValue('1');
      await vi.advanceTimersByTimeAsync(301);
      expect(quote).toHaveBeenCalledTimes(1);
      expect(wrapper.get<HTMLButtonElement>('.trade-ticket__submit').element.disabled).toBe(true);
      expect(wrapper.text()).toContain('polkamarkt.ticket.quoteUnavailable');
      expect(mocks.api.polkamarkt.estimateBuyTradeNetworkFee).not.toHaveBeenCalled();
      expect(mocks.api.polkamarkt.estimateSellTradeNetworkFee).not.toHaveBeenCalled();
    } finally {
      wrapper.unmount();
      vi.useRealTimers();
    }
  });

  it('keeps a submitted Polkamarkt receipt visible until wallet history confirms the transaction', async () => {
    vi.useFakeTimers();
    try {
      mocks.api.polkamarkt.getClaimableInfo.mockResolvedValue({
        marketId: 1,
        account: 'cnAccount',
        status: 'Open',
        yesShares: '0',
        noShares: '0',
        netCollateralPaid: '0',
        traderPayout: '0',
        claimablePayout: '0',
        creatorFees: '0',
        isCreator: false,
      });
      mocks.withNotifications.mockImplementationOnce(async (handler: () => Promise<void>) => {
        await handler();
        return { submitted: true, transaction: { id: 'tx-pending', status: 'broadcast' } };
      });

      const wrapper = mount(TradeTicket, {
        props: { market: { ...market, mechanism: 'DynamicPariMutuel' } },
        global: { stubs: globalStubs },
      });

      const amountInput = wrapper.get<HTMLInputElement>('.trade-field input');
      await amountInput.setValue('1');
      await vi.advanceTimersByTimeAsync(301);
      await vi.waitFor(() => expect(mocks.api.polkamarkt.quoteBuyTrade).toHaveBeenCalled());

      await wrapper.get('.trade-ticket__submit').trigger('click');

      await vi.waitFor(() =>
        expect(wrapper.get('[data-testid="polkamarkt-ticket-receipt"]').text()).toContain(
          'polkamarkt.ticket.txStatus.submitted'
        )
      );
      expect(wrapper.get<HTMLInputElement>('.trade-field input').element.value).toBe('1');
      expect(wrapper.emitted('submitted')).toBeUndefined();

      mocks.walletStore.history['tx-pending'] = { id: 'tx-pending', status: 'inblock' };

      await wrapper.vm.$nextTick();
      expect(wrapper.get('[data-testid="polkamarkt-ticket-receipt"]').text()).toContain(
        'polkamarkt.ticket.txStatus.submitted'
      );
      expect(amountInput.element.value).toBe('1');
      expect(wrapper.emitted('submitted')).toBeUndefined();
      mocks.walletStore.history['tx-pending'] = { id: 'tx-pending', status: 'finalized' };

      await vi.waitFor(() =>
        expect(wrapper.get('[data-testid="polkamarkt-ticket-receipt"]').text()).toContain(
          'polkamarkt.ticket.txStatus.confirmed'
        )
      );
      expect(wrapper.get<HTMLInputElement>('.trade-field input').element.value).toBe('');
      expect(wrapper.emitted('submitted')).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps a new draft intact when a previous trade finalizes and refreshes the share balance', async () => {
    vi.useFakeTimers();
    const wrapper = mount(TradeTicket, { props: { market }, global: { stubs: globalStubs } });
    try {
      mocks.api.polkamarkt.getClaimableInfo.mockResolvedValue({ status: 'Open', yesShares: '0', noShares: '0' });
      mocks.withNotifications.mockImplementationOnce(async (handler) => {
        await handler();
        return { submitted: true, transaction: { id: 'pending-buy', status: 'broadcast' } };
      });
      const input = wrapper.get<HTMLInputElement>('.trade-field input');
      await input.setValue('1');
      await vi.advanceTimersByTimeAsync(301);
      await wrapper.get('.trade-ticket__submit').trigger('click');
      await flushPromises();
      await input.setValue('2');
      mocks.api.polkamarkt.getClaimableInfo.mockResolvedValue({
        status: 'Open',
        yesShares: '2000000000000000000',
        noShares: '0',
      });
      mocks.walletStore.history['pending-buy'] = { id: 'pending-buy', status: 'finalized' };
      await flushPromises();
      expect(wrapper.emitted('submitted')).toHaveLength(1);
      expect(input.element.value).toBe('2');
      expect(wrapper.get('.trade-ticket__balances strong').text()).toBe('2');
    } finally {
      wrapper.unmount();
      vi.useRealTimers();
    }
  });

  it('does not report a failed claim as confirmed when it was included before failing', async () => {
    vi.useFakeTimers();
    const wrapper = mount(TradeTicket, {
      props: { market: { ...market, status: 'Resolved' } },
      global: { stubs: globalStubs },
    });
    try {
      await vi.advanceTimersByTimeAsync(301);
      await wrapper.get('.trade-ticket__claim-grid button').trigger('click');
      await flushPromises();
      expect(mocks.api.polkamarkt.claimMarket).toHaveBeenCalledWith(1);
      mocks.walletStore.history['tx-polkamarkt'] = { id: 'tx-polkamarkt', status: 'error' };
      await flushPromises();
      expect(wrapper.get('[data-testid="polkamarkt-ticket-receipt"]').text()).toContain(
        'polkamarkt.ticket.txStatus.failed'
      );
      expect(wrapper.emitted('submitted')).toBeUndefined();
    } finally {
      wrapper.unmount();
      vi.useRealTimers();
    }
  });

  it('does not restore a claim receipt after leaving and reconnecting the same account', async () => {
    vi.useFakeTimers();
    const wrapper = mount(TradeTicket, {
      props: { market: { ...market, status: 'Resolved' } },
      global: { stubs: globalStubs },
    });
    try {
      const pending = Promise.withResolvers<void>();
      mocks.withNotifications.mockImplementationOnce(async (handler) => {
        await handler();
        await pending.promise;
        return { submitted: true, transaction: { id: 'prior-claim', status: 'finalized' } };
      });
      await vi.advanceTimersByTimeAsync(301);
      await wrapper.get('.trade-ticket__claim-grid button').trigger('click');
      expect(mocks.api.polkamarkt.claimMarket).toHaveBeenCalledWith(1);
      mocks.walletStore.address = 'other';
      await wrapper.vm.$nextTick();
      mocks.walletStore.address = 'cnAccount';
      pending.resolve();
      await flushPromises();
      expect(wrapper.find('[data-testid="polkamarkt-ticket-receipt"]').exists()).toBe(false);
      expect(wrapper.emitted('submitted')).toBeUndefined();
    } finally {
      wrapper.unmount();
      vi.useRealTimers();
    }
  });

  it('recovers a timed-out Polkamarkt receipt when wallet history arrives later', async () => {
    vi.useFakeTimers();
    try {
      mocks.api.polkamarkt.getClaimableInfo.mockResolvedValue({
        marketId: 1,
        account: 'cnAccount',
        status: 'Open',
        yesShares: '0',
        noShares: '0',
        netCollateralPaid: '0',
        traderPayout: '0',
        claimablePayout: '0',
        creatorFees: '0',
        isCreator: false,
      });
      mocks.withNotifications.mockImplementationOnce(async (handler: () => Promise<void>) => {
        await handler();
        return { submitted: true, submittedAt: 1_000, historyTimedOut: true };
      });

      const wrapper = mount(TradeTicket, {
        props: { market: { ...market, mechanism: 'DynamicPariMutuel' } },
        global: { stubs: globalStubs },
      });

      const amountInput = wrapper.get<HTMLInputElement>('.trade-field input');
      await amountInput.setValue('1');
      await vi.advanceTimersByTimeAsync(301);
      await vi.waitFor(() => expect(mocks.api.polkamarkt.quoteBuyTrade).toHaveBeenCalled());

      await wrapper.get('.trade-ticket__submit').trigger('click');

      await vi.waitFor(() =>
        expect(wrapper.get('[data-testid="polkamarkt-ticket-receipt"]').text()).toContain(
          'polkamarkt.ticket.txStatus.submitted'
        )
      );
      expect(wrapper.get<HTMLInputElement>('.trade-field input').element.value).toBe('1');
      expect(wrapper.emitted('submitted')).toBeUndefined();

      mocks.walletStore.history['unrelated-after-timeout'] = {
        id: 'unrelated-after-timeout',
        startTime: '1001',
        status: 'inblock',
        type: Operation.Transfer,
        payload: { marketId: 1 },
      };
      await wrapper.vm.$nextTick();

      expect(wrapper.get('[data-testid="polkamarkt-ticket-receipt"]').text()).toContain(
        'polkamarkt.ticket.txStatus.submitted'
      );
      expect(wrapper.get<HTMLInputElement>('.trade-field input').element.value).toBe('1');
      expect(wrapper.emitted('submitted')).toBeUndefined();

      mocks.walletStore.history['tx-after-timeout'] = {
        id: 'tx-after-timeout',
        startTime: '1002',
        status: 'finalized',
        type: Operation.PolkamarktBuy,
        payload: { marketId: 1, outcome: 'Yes' },
      };

      await vi.waitFor(() =>
        expect(wrapper.get('[data-testid="polkamarkt-ticket-receipt"]').text()).toContain(
          'polkamarkt.ticket.txStatus.confirmed'
        )
      );
      expect(wrapper.get<HTMLInputElement>('.trade-field input').element.value).toBe('');
      expect(wrapper.emitted('submitted')).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps Polkamarkt inputs visible when submission is rejected before a transaction is created', async () => {
    vi.useFakeTimers();
    try {
      mocks.api.polkamarkt.getClaimableInfo.mockResolvedValue({
        marketId: 1,
        account: 'cnAccount',
        status: 'Open',
        yesShares: '0',
        noShares: '0',
        netCollateralPaid: '0',
        traderPayout: '0',
        claimablePayout: '0',
        creatorFees: '0',
        isCreator: false,
      });
      mocks.withNotifications.mockImplementationOnce(async () => ({
        submitted: false,
        error: new Error('wallet rejected'),
      }));

      const wrapper = mount(TradeTicket, {
        props: { market: { ...market, mechanism: 'DynamicPariMutuel' } },
        global: { stubs: globalStubs },
      });

      await wrapper.get<HTMLInputElement>('.trade-field input').setValue('1');
      await vi.advanceTimersByTimeAsync(301);
      await vi.waitFor(() => expect(mocks.api.polkamarkt.quoteBuyTrade).toHaveBeenCalled());

      await wrapper.get('.trade-ticket__submit').trigger('click');

      await vi.waitFor(() =>
        expect(wrapper.get('[data-testid="polkamarkt-ticket-receipt"]').text()).toContain('wallet rejected')
      );
      expect(wrapper.get<HTMLInputElement>('.trade-field input').element.value).toBe('1');
      expect(wrapper.emitted('submitted')).toBeUndefined();
      expect(mocks.api.polkamarkt.submitBuyTrade).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('renders runtime share balances with indexer positions as secondary context', async () => {
    vi.useFakeTimers();
    try {
      mocks.api.polkamarkt.getClaimableInfo.mockResolvedValue({
        marketId: 1,
        account: 'cnAccount',
        status: 'Open',
        yesShares: '3000000000000000000',
        noShares: '1000000000000000000',
        netCollateralPaid: '0',
        traderPayout: '0',
        claimablePayout: '0',
        creatorFees: '0',
        isCreator: false,
      });

      const wrapper = mount(TradeTicket, {
        props: {
          market: { ...market, mechanism: 'DynamicPariMutuel' },
          accountPosition: { id: 'p1', marketId: 1, marketTitle: market.title, yesShares: 2, noShares: 0 },
        },
        global: { stubs: globalStubs },
      });

      await vi.advanceTimersByTimeAsync(301);
      await vi.waitFor(() => expect(mocks.api.polkamarkt.getClaimableInfo).toHaveBeenCalled());

      const balances = wrapper.get('.trade-ticket__balances').text();
      expect(balances).toContain('3');
      expect(balances).toContain('1');
      expect(balances).toContain('polkamarkt.ticket.indexedPosition');
    } finally {
      vi.useRealTimers();
    }
  });

  it('blocks Polkamarkt sells with a clear message when runtime share balances are unavailable', async () => {
    vi.useFakeTimers();
    try {
      mocks.api.polkamarkt.getClaimableInfo.mockResolvedValue(null);

      const wrapper = mount(TradeTicket, {
        props: { market: { ...market, mechanism: 'DynamicPariMutuel' } },
        global: { stubs: globalStubs },
      });
      const sellTab = wrapper
        .findAll('.trade-ticket__tabs button')
        .find((button) => button.text().includes('polkamarkt.modes.sell'));
      await sellTab?.trigger('click');
      await wrapper.get('.trade-field input').setValue('1');
      await vi.advanceTimersByTimeAsync(301);

      expect(wrapper.text()).toContain('polkamarkt.ticket.balanceUnavailable');
      expect(wrapper.get('.trade-ticket__submit').attributes('disabled')).toBeDefined();
      expect(mocks.api.polkamarkt.quoteSellTrade).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('clears stale DPM quotes synchronously before debounced refresh', async () => {
    vi.useFakeTimers();
    try {
      mocks.api.polkamarkt.getClaimableInfo.mockResolvedValue({
        marketId: 1,
        account: 'cnAccount',
        status: 'Open',
        yesShares: '0',
        noShares: '0',
        netCollateralPaid: '0',
        traderPayout: '0',
        claimablePayout: '0',
        creatorFees: '0',
        isCreator: false,
      });

      const wrapper = mount(TradeTicket, {
        props: { market: { ...market, mechanism: 'DynamicPariMutuel' } },
        global: { stubs: globalStubs },
      });

      await wrapper.get('.trade-field input').setValue('1');
      await vi.advanceTimersByTimeAsync(301);
      await vi.waitFor(() => expect(mocks.api.polkamarkt.quoteBuyTrade).toHaveBeenCalledTimes(1));

      await wrapper.get('.trade-field input').setValue('2');
      await wrapper.get('.trade-ticket__submit').trigger('click');

      expect(wrapper.text()).toContain('polkamarkt.ticket.quoteUnavailable');
      expect(mocks.api.polkamarkt.submitBuyTrade).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('quotes and submits DPM sells without exposing order-book controls', async () => {
    vi.useFakeTimers();
    try {
      mocks.api.polkamarkt.getClaimableInfo.mockResolvedValue({
        marketId: 1,
        account: 'cnAccount',
        status: 'Open',
        yesShares: '3000000000000000000',
        noShares: '0',
        netCollateralPaid: '0',
        traderPayout: '0',
        claimablePayout: '0',
        creatorFees: '0',
        isCreator: false,
      });

      const wrapper = mount(TradeTicket, {
        props: { market: { ...market, mechanism: 'DynamicPariMutuel' } },
        global: { stubs: globalStubs },
      });
      const sellTab = wrapper
        .findAll('.trade-ticket__tabs button')
        .find((button) => button.text().includes('polkamarkt.modes.sell'));
      await sellTab?.trigger('click');
      await wrapper.get('.trade-field input').setValue('1');
      await vi.advanceTimersByTimeAsync(301);

      await vi.waitFor(() => expect(mocks.api.polkamarkt.quoteSellTrade).toHaveBeenCalled());
      expect(wrapper.find('[data-testid="polkamarkt-order-book"]').exists()).toBe(false);
      expect(wrapper.find('[data-testid="polkamarkt-open-orders"]').exists()).toBe(false);
      expect(mocks.api.polkamarkt.estimateSellTradeNetworkFee).toHaveBeenCalledWith(
        expect.objectContaining({
          sharesIn: '1000000000000000000',
          minCollateralOut: '995000000000000000',
        })
      );

      await wrapper.get('.trade-ticket__submit').trigger('click');

      expect(mocks.api.polkamarkt.submitSellTrade).toHaveBeenCalledWith(
        expect.objectContaining({
          marketId: 1,
          outcome: 'Yes',
          sharesIn: '1000000000000000000',
          minCollateralOut: '995000000000000000',
        })
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('estimates and submits permissionless early resolution reports', async () => {
    vi.useFakeTimers();
    try {
      mocks.api.polkamarkt.getClaimableInfo.mockResolvedValue({
        marketId: 1,
        account: 'cnAccount',
        status: 'Open',
        yesShares: '0',
        noShares: '0',
        netCollateralPaid: '0',
        traderPayout: '0',
        claimablePayout: '0',
        creatorFees: '0',
        isCreator: false,
      });

      const wrapper = mount(TradeTicket, {
        props: { market: { ...market, mechanism: 'DynamicPariMutuel' } },
        global: { stubs: globalStubs },
      });
      await wrapper.get('[data-testid="early-report-open"]').trigger('click');
      await wrapper.get('[data-testid="early-report-evidence-uri"]').setValue('https://openai.com/news');
      await wrapper
        .get('[data-testid="early-report-evidence-hash"]')
        .setValue('0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
      await vi.advanceTimersByTimeAsync(301);

      await vi.waitFor(() => expect(mocks.api.polkamarkt.estimateReportEarlyResolutionNetworkFee).toHaveBeenCalled());
      expect(mocks.api.polkamarkt.estimateReportEarlyResolutionNetworkFee).toHaveBeenCalledWith({
        marketId: 1,
        outcome: 'Yes',
        evidence: {
          uri: 'https://openai.com/news',
          hash: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        },
      });

      await wrapper.get('[data-testid="early-report-submit"]').trigger('click');

      expect(mocks.api.polkamarkt.reportEarlyResolution).toHaveBeenCalledWith({
        marketId: 1,
        outcome: 'Yes',
        evidence: {
          uri: 'https://openai.com/news',
          hash: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        },
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('blocks duplicate early reports even when the indexer still marks the market open', async () => {
    vi.useFakeTimers();
    try {
      mocks.api.polkamarkt.getClaimableInfo.mockResolvedValue({
        marketId: 1,
        account: 'cnAccount',
        status: 'Open',
        yesShares: '0',
        noShares: '0',
        netCollateralPaid: '0',
        traderPayout: '0',
        claimablePayout: '0',
        creatorFees: '0',
        isCreator: false,
      });

      const wrapper = mount(TradeTicket, {
        props: {
          market: {
            ...market,
            status: 'Open',
            mechanism: 'DynamicPariMutuel',
          },
        },
        global: { stubs: globalStubs },
      });
      await wrapper.get('[data-testid="early-report-open"]').trigger('click');
      // Somebody else's report arrives while this form is open.
      await wrapper.setProps({ market: { ...market, status: 'Open', earlyResolutionOutcome: 'YES' } });
      await wrapper.get('[data-testid="early-report-evidence-uri"]').setValue('https://openai.com/news');
      await vi.advanceTimersByTimeAsync(301);

      expect(wrapper.text()).toContain('polkamarkt.ticket.earlyReportAlreadyExists');
      expect(mocks.api.polkamarkt.estimateReportEarlyResolutionNetworkFee).not.toHaveBeenCalled();

      await wrapper.get('[data-testid="early-report-submit"]').trigger('click');

      expect(mocks.api.polkamarkt.reportEarlyResolution).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not offer a second report while one is pending', () => {
    const wrapper = mount(TradeTicket, {
      props: { market: { ...market, earlyResolutionOutcome: 'YES' } },
      global: { stubs: globalStubs },
    });
    expect(wrapper.find('[data-testid="early-report-open"]').exists()).toBe(false);
    expect(wrapper.get('.trade-ticket__submit').text()).toBe('polkamarkt.ticket.earlyReportPending');
  });

  it('keeps the chosen side in step with the page and quotes that side', async () => {
    vi.useFakeTimers();
    try {
      mocks.api.polkamarkt.getClaimableInfo.mockResolvedValue(openMarketAccount);
      const wrapper = mount(TradeTicket, { props: { market, side: 'NO' }, global: { stubs: globalStubs } });
      expect(wrapper.get('[data-testid="trade-ticket-outcome-no"]').attributes('aria-pressed')).toBe('true');

      await wrapper.get('[data-testid="trade-ticket-outcome-yes"]').trigger('click');
      expect(wrapper.emitted('update:side')).toEqual([['YES']]);

      await wrapper.setProps({ side: 'YES' });
      await wrapper.setProps({ side: 'NO' });
      await wrapper.get('.trade-field input').setValue('1');
      await vi.advanceTimersByTimeAsync(301);
      expect(mocks.api.polkamarkt.quoteBuyTrade).toHaveBeenLastCalledWith(expect.objectContaining({ outcome: 'No' }));
    } finally {
      vi.useRealTimers();
    }
  });

  it('withdraws a quote as soon as the page chooses the other side', async () => {
    vi.useFakeTimers();
    try {
      mocks.api.polkamarkt.getClaimableInfo.mockResolvedValue(openMarketAccount);
      const wrapper = mount(TradeTicket, { props: { market, side: 'YES' }, global: { stubs: globalStubs } });
      await wrapper.get('.trade-field input').setValue('1');
      await vi.advanceTimersByTimeAsync(301);
      expect(wrapper.get('.trade-ticket__quote-primary').text()).toContain('2 polkamarkt.units.shares');

      await wrapper.setProps({ side: 'NO' });
      expect(wrapper.get('.trade-ticket__quote-primary').text()).toContain('—');
      expect(wrapper.get('.trade-ticket__submit').attributes('disabled')).toBeDefined();
    } finally {
      vi.useRealTimers();
    }
  });

  describe('payout estimate', () => {
    const units = (value: number): string => (BigInt(value) * 10n ** 18n).toString();
    const state = {
      marketId: 1,
      virtualDepth: units(100),
      dpmCollateral: units(100),
      realYesShares: units(26),
      realNoShares: units(74),
    };

    /** Quotes a one-KUSD purchase of YES. */
    async function quoteOne() {
      const wrapper = mount(TradeTicket, { props: { market }, global: { stubs: globalStubs } });
      await wrapper.get('.trade-field input').setValue('1');
      await vi.advanceTimersByTimeAsync(301);
      await flushPromises();
      return wrapper;
    }

    beforeEach(() => {
      vi.useFakeTimers();
      mocks.api.polkamarkt.getClaimableInfo.mockResolvedValue(openMarketAccount);
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('shows what the quoted purchase would return, and drops it with the quote', async () => {
      mocks.api.polkamarkt.getMarketState.mockResolvedValue(state);
      const wrapper = await quoteOne();
      // (100 + 0.99) * 2 / (26 + 2) = 7.2135…
      expect(wrapper.get('[data-testid="trade-ticket-payout"] strong').text()).toBe('≈ 7.21 KUSD');
      expect(wrapper.get('[data-testid="trade-ticket-payout"]').classes()).not.toContain('trade-ticket__payout--loss');

      await wrapper.get('.trade-field input').setValue('2');
      expect(wrapper.find('[data-testid="trade-ticket-payout"]').exists()).toBe(false);
    });

    it('marks a purchase that would return less than it costs', async () => {
      mocks.api.polkamarkt.getMarketState.mockResolvedValue({ ...state, realYesShares: units(400) });
      const wrapper = await quoteOne();
      expect(wrapper.get('[data-testid="trade-ticket-payout"]').classes()).toContain('trade-ticket__payout--loss');
    });

    it.each(['rejects', 'never answers'] as const)(
      'leaves the trade itself available when the read %s',
      async (how) => {
        mocks.api.polkamarkt.getMarketState.mockImplementation(() =>
          how === 'rejects' ? Promise.reject(new Error('offline')) : new Promise(() => undefined)
        );
        const wrapper = await quoteOne();
        expect(wrapper.find('[data-testid="trade-ticket-payout"]').exists()).toBe(false);
        expect(wrapper.text()).not.toContain('offline');
        expect(wrapper.get('.trade-ticket__submit').attributes('disabled')).toBeUndefined();
        await wrapper.get('.trade-ticket__submit').trigger('click');
        expect(mocks.api.polkamarkt.submitBuyTrade).toHaveBeenCalledOnce();
      }
    );

    it('ignores an answer that belongs to an earlier amount', async () => {
      let answer!: (value: unknown) => void;
      mocks.api.polkamarkt.getMarketState.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
      const wrapper = await quoteOne();
      await wrapper.get('.trade-field input').setValue('');
      answer(state);
      await flushPromises();
      expect(wrapper.find('[data-testid="trade-ticket-payout"]').exists()).toBe(false);
    });
  });

  it('fills amounts from the shortcuts and uses the whole balance without rounding it', async () => {
    mocks.walletStore.accountAssetsAddressTable[KUSD.address] = {
      balance: { transferable: '12345678901234567890123' },
    };
    const wrapper = mount(TradeTicket, { props: { market }, global: { stubs: globalStubs } });
    const input = wrapper.get('.trade-field input').element as HTMLInputElement;
    await wrapper.findAll('.trade-ticket__quick button')[1].trigger('click');
    expect(input.value).toBe('25');
    await wrapper.get('[data-testid="trade-ticket-max"]').trigger('click');
    expect(input.value).toBe('12345.678901234567890123');
    expect(wrapper.find('[data-testid="trade-ticket-get-kusd"]').exists()).toBe(false);
  });

  it('points an account without KUSD to the swap page', async () => {
    mocks.walletStore.accountAssetsAddressTable[KUSD.address] = { balance: { transferable: '0' } };
    const wrapper = mount(TradeTicket, { props: { market }, global: { stubs: globalStubs } });
    expect(wrapper.get('[data-testid="trade-ticket-get-kusd"]').attributes('href')).toBe(`#/swap/XOR/${KUSD.address}`);
    expect(wrapper.find('[data-testid="trade-ticket-max"]').exists()).toBe(false);
  });

  it('opens a market from the board with the picked side ready, and starts the next one on YES', async () => {
    const wrapper = mount(PolkamarktPage, {
      global: {
        stubs: {
          's-button': sButtonStub,
          's-icon': sIconStub,
          MarketDetail: true,
          TradeTicket: defineComponent({
            props: ['market', 'side'],
            emits: ['update:side'],
            template: '<aside class="trade-ticket-stub" @click="$emit(\'update:side\', \'NO\')">{{ side }}</aside>',
          }),
          MyPositionsPanel: true,
          CreateMarketDialog: true,
        },
      },
    });
    await vi.waitFor(() => expect(wrapper.find('.future-hero__question').exists()).toBe(true));

    await wrapper.get('[data-testid="polkamarkt-hero-no"]').trigger('click');
    expect(wrapper.get('.trade-ticket-stub').text()).toBe('NO');
    // Inside the market the hero and the ticket share one choice, in both directions.
    await wrapper.get('[data-testid="polkamarkt-hero-yes"]').trigger('click');
    expect(wrapper.get('.trade-ticket-stub').text()).toBe('YES');
    await wrapper.get('.trade-ticket-stub').trigger('click');
    expect(wrapper.get('[data-testid="polkamarkt-hero-no"]').attributes('aria-pressed')).toBe('true');

    await wrapper.get('.future-hero__back').trigger('click');
    await wrapper.get('.future-hero__open').trigger('click');
    expect(wrapper.get('.trade-ticket-stub').text()).toBe('YES');
  });

  it('does not estimate or submit early reports with malformed evidence hashes', async () => {
    vi.useFakeTimers();
    try {
      mocks.api.polkamarkt.getClaimableInfo.mockResolvedValue({
        marketId: 1,
        account: 'cnAccount',
        status: 'Open',
        yesShares: '0',
        noShares: '0',
        netCollateralPaid: '0',
        traderPayout: '0',
        claimablePayout: '0',
        creatorFees: '0',
        isCreator: false,
      });

      const wrapper = mount(TradeTicket, {
        props: { market: { ...market, mechanism: 'DynamicPariMutuel' } },
        global: { stubs: globalStubs },
      });
      await wrapper.get('[data-testid="early-report-open"]').trigger('click');
      await wrapper.get('[data-testid="early-report-evidence-uri"]').setValue('https://openai.com/news');
      await wrapper.get('[data-testid="early-report-evidence-hash"]').setValue('0x1234');
      await vi.advanceTimersByTimeAsync(301);

      expect(wrapper.text()).toContain('polkamarkt.ticket.invalidEvidenceHash');
      expect(mocks.api.polkamarkt.estimateReportEarlyResolutionNetworkFee).not.toHaveBeenCalled();

      await wrapper.get('[data-testid="early-report-submit"]').trigger('click');

      expect(mocks.api.polkamarkt.reportEarlyResolution).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('renders share links and copies the market snapshot', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    const wrapper = mount(MarketShareWidget, {
      props: {
        market,
        history: [
          { id: 'h1', marketId: 1, timestamp: 1780229164, probability: 60 },
          { id: 'h2', marketId: 1, timestamp: 1780232764, probability: 63 },
        ],
        baseUrl: 'https://polkaswap.io/#/polkamarkt',
      },
      global: { stubs: globalStubs },
    });

    expect(wrapper.text()).toContain(market.title);
    expect(wrapper.text()).toContain('0.63 KUSD');
    expect(wrapper.find('.market-share__logo').exists()).toBe(true);
    expect(wrapper.get('[data-testid="market-share-chart-line"]').attributes('data-polkamarkt-outcome')).toBe('YES');
    expect(wrapper.get('[data-testid="market-share-chart-no-line"]').attributes('data-polkamarkt-outcome')).toBe('NO');
    expect(wrapper.get('[data-testid="market-share-grid-label-50"]').element.tagName).toBe('SPAN');
    expect(wrapper.find('svg [data-testid="market-share-grid-label-50"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="market-share-trade-link"]').attributes('href')).toBe(
      'https://polkaswap.io/#/polkamarkt/1'
    );
    expect(wrapper.find('a[href^="https://t.me/share/url"]').exists()).toBe(true);

    await wrapper.get('[data-testid="market-share-copy"]').trigger('click');

    expect(writeText).toHaveBeenCalledWith(
      expect.stringContaining('Trade on Polkaswap: https://polkaswap.io/#/polkamarkt/1')
    );
  });

  it('uses the primary share image action with the generated PNG when file sharing is available', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    const canShare = vi.fn().mockReturnValue(true);
    const shareDescriptor = Object.getOwnPropertyDescriptor(navigator, 'share');
    const canShareDescriptor = Object.getOwnPropertyDescriptor(navigator, 'canShare');
    const { restore } = mockShareCanvas();
    const imageComplete = vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true);
    const imageNaturalWidth = vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(1133);
    const host = document.createElement('div');
    let wrapper: ReturnType<typeof mount> | undefined;
    document.body.appendChild(host);
    Object.defineProperty(navigator, 'share', { configurable: true, value: share });
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: canShare });

    try {
      wrapper = mount(MarketShareWidget, {
        attachTo: host,
        props: { market, baseUrl: 'https://polkaswap.io/#/polkamarkt' },
        global: { stubs: globalStubs },
      });

      await wrapper.get('[data-testid="market-share-native"]').trigger('click');

      await vi.waitFor(() => expect(share).toHaveBeenCalled());
      expect(canShare).toHaveBeenCalledWith({ files: [expect.any(File)] });
      expect(share).toHaveBeenCalledWith(
        expect.objectContaining({
          files: [expect.any(File)],
          text: expect.stringContaining('YES 63%'),
          url: 'https://polkaswap.io/#/polkamarkt/1',
        })
      );
      expect((share.mock.calls[0]?.[0] as ShareData).files?.[0]?.name).toBe('polkamarkt-market-1.png');
    } finally {
      if (shareDescriptor) Object.defineProperty(navigator, 'share', shareDescriptor);
      else Reflect.deleteProperty(navigator, 'share');
      if (canShareDescriptor) Object.defineProperty(navigator, 'canShare', canShareDescriptor);
      else Reflect.deleteProperty(navigator, 'canShare');
      restore();
      imageComplete.mockRestore();
      imageNaturalWidth.mockRestore();
      wrapper?.unmount();
      host.remove();
    }
  });

  it.each([
    ['telegram', 'https://t.me/share/url'],
    ['x', 'https://twitter.com/intent/tweet'],
  ])('lets %s open the market link directly even when native file sharing is available', async (target, endpoint) => {
    const share = vi.fn();
    const { canvas, restore } = mockShareCanvas();
    vi.stubGlobal('navigator', { canShare: () => true, share });
    const wrapper = mount(MarketShareWidget, {
      props: { compact: true, market, baseUrl: 'https://polkaswap.io/ipfs/root/#/polkamarkt' },
      global: { stubs: globalStubs },
    });

    try {
      const link = wrapper.get<HTMLAnchorElement>(`[data-testid="market-share-${target}"]`);
      const url = new URL(link.element.href);
      expect(url.origin + url.pathname).toBe(endpoint);
      expect(url.searchParams.get('url')).toBe('https://polkaswap.io/ipfs/root/#/polkamarkt/1');
      expect(url.searchParams.get('text')).toContain(market.title);
      expect(link.attributes('target')).toBe('_blank');

      // Observe whether the widget intercepted the click, then prevent navigation in the test.
      let intercepted: boolean | undefined;
      link.element.addEventListener('click', (event) => {
        intercepted = event.defaultPrevented;
        event.preventDefault();
      });
      await link.trigger('click');
      expect(intercepted).toBe(false);
      expect(canvas()).toBeUndefined();
      expect(share).not.toHaveBeenCalled();
      expect(link.text()).toBe(`polkamarkt.share.${target}`);
    } finally {
      wrapper.unmount();
      vi.unstubAllGlobals();
      restore();
    }
  });

  it('keeps the PNG download fallback separate from a subsequent Telegram link share', async () => {
    const share = vi.fn();
    const canShare = vi.fn().mockReturnValue(false);
    const shareDescriptor = Object.getOwnPropertyDescriptor(navigator, 'share');
    const canShareDescriptor = Object.getOwnPropertyDescriptor(navigator, 'canShare');
    const { restore } = mockShareCanvas();
    const createObjectUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:polkamarkt-share');
    const revokeObjectUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const linkClick = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const imageComplete = vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true);
    const imageNaturalWidth = vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(1133);
    const host = document.createElement('div');
    let wrapper: ReturnType<typeof mount> | undefined;
    document.body.appendChild(host);
    Object.defineProperty(navigator, 'share', { configurable: true, value: share });
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: canShare });

    try {
      wrapper = mount(MarketShareWidget, {
        attachTo: host,
        props: { market, baseUrl: 'https://polkaswap.io/#/polkamarkt' },
        global: { stubs: globalStubs },
      });

      await wrapper.get('[data-testid="market-share-native"]').trigger('click');

      await vi.waitFor(() => expect(linkClick).toHaveBeenCalled());
      expect(share).not.toHaveBeenCalled();
      expect(createObjectUrl).toHaveBeenCalledWith(expect.any(Blob));
      expect(revokeObjectUrl).toHaveBeenCalledWith('blob:polkamarkt-share');
      expect(wrapper.get('[data-testid="market-share-status"]').text()).toContain('polkamarkt.share.imageDownloaded');

      const telegram = wrapper.get('[data-testid="market-share-telegram"]');
      telegram.element.addEventListener('click', (event) => event.preventDefault());
      await telegram.trigger('click');
      await flushPromises();
      expect(wrapper.find('[data-testid="market-share-status"]').exists()).toBe(false);
      expect(linkClick).toHaveBeenCalledTimes(1);
      expect(open).not.toHaveBeenCalled();
    } finally {
      if (shareDescriptor) Object.defineProperty(navigator, 'share', shareDescriptor);
      else Reflect.deleteProperty(navigator, 'share');
      if (canShareDescriptor) Object.defineProperty(navigator, 'canShare', canShareDescriptor);
      else Reflect.deleteProperty(navigator, 'canShare');
      restore();
      createObjectUrl.mockRestore();
      revokeObjectUrl.mockRestore();
      linkClick.mockRestore();
      open.mockRestore();
      imageComplete.mockRestore();
      imageNaturalWidth.mockRestore();
      wrapper?.unmount();
      host.remove();
    }
  });

  it('creates an exact-size PNG with matching green YES and red NO lines, markers and cards', async () => {
    const originalCreateElement = document.createElement.bind(document);
    const strokes: string[] = [];
    const fills: string[] = [];
    const context = {
      arc: vi.fn(),
      beginPath: vi.fn(),
      clearRect: vi.fn(),
      closePath: vi.fn(),
      drawImage: vi.fn(),
      fill: vi.fn(function (this: CanvasRenderingContext2D) {
        fills.push(String(this.fillStyle));
      }),
      fillRect: vi.fn(),
      fillText: vi.fn(),
      lineTo: vi.fn(),
      measureText: vi.fn((text: string) => ({ width: text.length * 18 })),
      moveTo: vi.fn(),
      quadraticCurveTo: vi.fn(),
      setLineDash: vi.fn(),
      stroke: vi.fn(function (this: CanvasRenderingContext2D) {
        strokes.push(String(this.strokeStyle));
      }),
    } as unknown as CanvasRenderingContext2D;
    let canvas: HTMLCanvasElement | undefined;
    let downloadLink: HTMLAnchorElement | undefined;
    let wrapper: ReturnType<typeof mount> | undefined;
    const host = document.createElement('div');
    document.body.appendChild(host);
    const createObjectUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:polkamarkt-share');
    const revokeObjectUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const imageComplete = vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true);
    const imageNaturalWidth = vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(1133);
    const createElement = vi.spyOn(document, 'createElement').mockImplementation((tagName, options) => {
      const element = originalCreateElement(tagName, options);
      if (tagName.toLowerCase() === 'canvas') {
        canvas = element as HTMLCanvasElement;
        Object.defineProperty(element, 'getContext', { configurable: true, value: () => context });
        Object.defineProperty(element, 'toBlob', {
          configurable: true,
          value: (callback: BlobCallback) => callback(new Blob(['png'], { type: 'image/png' })),
        });
      }
      if (tagName.toLowerCase() === 'a') {
        Object.defineProperty(element, 'click', {
          configurable: true,
          value: vi.fn(() => {
            downloadLink = element as HTMLAnchorElement;
          }),
        });
      }
      return element;
    });

    try {
      wrapper = mount(MarketShareWidget, {
        attachTo: host,
        props: { market, baseUrl: 'https://polkaswap.io/#/polkamarkt' },
        global: { stubs: globalStubs },
      });

      await wrapper.get('[data-testid="market-share-png"]').trigger('click');
      await new Promise((resolve) => window.setTimeout(resolve, 0));

      expect(canvas?.width).toBe(1337);
      expect(canvas?.height).toBe(753);
      expect(context.drawImage).toHaveBeenCalled();
      const green = '#54df96';
      const red = '#ff7272';
      expect(strokes.slice(-2)).toEqual([red, green]);
      expect(fills.filter((color) => color === red || color === green)).toEqual([red, green, green, red]);
      const drawnText = (context.fillText as ReturnType<typeof vi.fn>).mock.calls.map(([text]) => text);
      expect(drawnText).not.toContain('polkamarkt.share.tradeLink');
      expect(downloadLink?.download).toBe('polkamarkt-market-1.png');
      expect(downloadLink?.href).toBe('blob:polkamarkt-share');
      expect(createObjectUrl).toHaveBeenCalledWith(expect.any(Blob));
      expect(revokeObjectUrl).toHaveBeenCalledWith('blob:polkamarkt-share');
    } finally {
      createElement.mockRestore();
      createObjectUrl.mockRestore();
      revokeObjectUrl.mockRestore();
      imageComplete.mockRestore();
      imageNaturalWidth.mockRestore();
      wrapper?.unmount();
      host.remove();
    }
  });

  it('only exposes claim mode after a market is finalized', async () => {
    const openWrapper = mount(TradeTicket, {
      props: { market },
      global: { stubs: globalStubs },
    });
    expect(openWrapper.find('.trade-ticket__tabs').text()).not.toContain('polkamarkt.modes.claim');

    const resolvedWrapper = mount(TradeTicket, {
      props: { market: { ...market, status: 'Resolved', resolutionOutcome: 'YES' } },
      global: { stubs: globalStubs },
    });
    expect(resolvedWrapper.find('.trade-ticket__tabs').text()).toContain('polkamarkt.modes.claim');
    expect(resolvedWrapper.find('.trade-ticket__tabs').text()).not.toContain('polkamarkt.modes.buy');
    expect(resolvedWrapper.find('.trade-ticket__claim-grid').exists()).toBe(true);

    const claimTab = resolvedWrapper
      .findAll('.trade-ticket__tabs button')
      .find((button) => button.text().includes('polkamarkt.modes.claim'));
    expect(claimTab).toBeDefined();
    await claimTab?.trigger('click');
    expect(resolvedWrapper.find('.trade-ticket__claim-grid').exists()).toBe(true);

    await resolvedWrapper.setProps({ market });

    expect(resolvedWrapper.find('.trade-ticket__tabs').text()).not.toContain('polkamarkt.modes.claim');
    expect(resolvedWrapper.find('.trade-ticket__claim-grid').exists()).toBe(false);

    const closedWrapper = mount(TradeTicket, {
      props: { market: { ...market, status: 'Closed' } },
      global: { stubs: globalStubs },
    });
    expect(closedWrapper.find('.trade-ticket__tabs').text()).not.toContain('polkamarkt.modes.claim');
    expect(closedWrapper.find('.trade-ticket__tabs').text()).toContain('polkamarkt.modes.buy');
  });

  it('disables trading actions after the market close block passes', () => {
    const wrapper = mount(TradeTicket, {
      props: { market: { ...market, closeBlock: 99 }, currentBlock: 100 },
      global: { stubs: globalStubs },
    });

    const submit = wrapper.get('.trade-ticket__submit');
    expect(submit.attributes('disabled')).toBeDefined();
    expect(submit.text()).toContain('polkamarkt.status.closed');
  });

  it('uses the primary trade action to connect disconnected accounts', async () => {
    mocks.walletStore.isLoggedIn = false;

    const wrapper = mount(TradeTicket, {
      props: { market },
      global: { stubs: globalStubs },
    });

    const submit = wrapper.get('.trade-ticket__submit');
    expect(submit.attributes('disabled')).toBeUndefined();
    expect(wrapper.find('.trade-ticket__connect').exists()).toBe(false);

    await submit.trigger('click');

    expect(mocks.connectSoraWallet).toHaveBeenCalled();
  });

  it('renders the create wizard with metadata and fee preview controls', () => {
    const wrapper = mount(CreateMarketDialog, {
      props: { visible: true },
      global: { stubs: globalStubs },
    });

    expect(wrapper.find('textarea').exists()).toBe(true);
    expect(wrapper.text()).toContain('polkamarkt.create.creationFee');
  });

  it('estimates create-market network fee without a connected account', async () => {
    vi.useFakeTimers();
    try {
      mocks.walletStore.isLoggedIn = false;
      mocks.api.polkamarkt.estimateMarketCreationFee.mockResolvedValueOnce({
        totalFee: '1000000000000000000',
        conditionFee: '600000000000000000',
        marketFee: '400000000000000000',
      });

      const wrapper = mount(CreateMarketDialog, {
        props: { visible: true },
        global: { stubs: globalStubs },
      });

      await vi.advanceTimersByTimeAsync(301);

      expect(mocks.api.polkamarkt.estimateMarketCreationFee).toHaveBeenCalledWith(
        expect.objectContaining({ question: '', closeBlock: expect.any(Number) })
      );
      expect(wrapper.text()).toContain('1 XOR');
      expect(wrapper.text()).not.toContain('0 XOR');
    } finally {
      mocks.walletStore.isLoggedIn = true;
      vi.useRealTimers();
    }
  });

  it('uses the create-market primary action to connect disconnected accounts', async () => {
    mocks.walletStore.isLoggedIn = false;

    const wrapper = mount(CreateMarketDialog, {
      props: { visible: true },
      global: { stubs: globalStubs },
    });

    const submit = wrapper.get('.create-market__button');
    expect(submit.attributes('disabled')).toBeUndefined();
    expect(submit.text()).toContain('connectWalletText');

    await submit.trigger('click');

    expect(mocks.connectSoraWallet).toHaveBeenCalled();
    expect(mocks.api.polkamarkt.createCondition).not.toHaveBeenCalled();
  });

  it('keeps creation fees bound to the latest draft even if an older estimate settles last', async () => {
    vi.useFakeTimers();
    const wrapper = mount(CreateMarketDialog, { props: { visible: true }, global: { stubs: globalStubs } });
    try {
      const previous = Promise.withResolvers<{ totalFee: string }>();
      mocks.api.polkamarkt.estimateMarketCreationFee
        .mockReturnValueOnce(previous.promise)
        .mockResolvedValueOnce({ totalFee: '2000000000000000000' });
      await wrapper.get('textarea').setValue('Will the first market launch?');
      await vi.advanceTimersByTimeAsync(301);
      await wrapper.get('textarea').setValue('Will the second market launch?');
      await vi.advanceTimersByTimeAsync(301);
      expect(wrapper.text()).toContain('2 XOR');
      previous.resolve({ totalFee: '1000000000000000000' });
      await flushPromises();
      expect(wrapper.text()).toContain('2 XOR');
      await wrapper.get('textarea').setValue('Will a third market launch?');
      expect(wrapper.text()).not.toContain('2 XOR');
    } finally {
      wrapper.unmount();
      vi.useRealTimers();
    }
  });

  it('blocks market creation while fees are pending or unavailable and until both balances cover the draft', async () => {
    vi.useFakeTimers();
    const wrapper = mount(CreateMarketDialog, { props: { visible: true }, global: { stubs: globalStubs } });
    try {
      const submit = wrapper.get('.create-market__button');
      mocks.api.polkamarkt.estimateMarketCreationFee
        .mockRejectedValueOnce(new Error('Fee unavailable'))
        .mockResolvedValueOnce({ totalFee: '1000000000000000001' });
      await wrapper.get('textarea').setValue('Will market creation succeed without a fee?');
      await wrapper.get('form').trigger('submit');
      expect(mocks.withNotifications).not.toHaveBeenCalled();
      expect(submit.attributes('disabled')).toBeDefined();
      await vi.advanceTimersByTimeAsync(301);
      expect(submit.text()).toContain('provider.messages.notAvailable');
      await wrapper.get('form').trigger('submit');
      expect(mocks.withNotifications).not.toHaveBeenCalled();

      const balances = mocks.walletStore.accountAssetsAddressTable;
      balances[XOR.address] = { balance: { transferable: '1000000000000000000' } };
      balances[KUSD.address] = { balance: { transferable: '5000000000000000000' } };
      await wrapper.get('textarea').setValue('Will the full creation fee be available?');
      await vi.advanceTimersByTimeAsync(301);
      expect(submit.text()).toContain('polkamarkt.ticket.insufficientXor');
      await wrapper.get('form').trigger('submit');
      expect(mocks.withNotifications).not.toHaveBeenCalled();
      balances[XOR.address] = { balance: { transferable: '1000000000000000001' } };
      await wrapper.get('form').trigger('submit');
      expect(mocks.api.polkamarkt.createMarket).toHaveBeenCalledTimes(1);
    } finally {
      wrapper.unmount();
      vi.useRealTimers();
    }
  });

  it('distinguishes an explicit zero fee from a failed read and rejects malformed balances', async () => {
    vi.useFakeTimers();
    const wrapper = mount(CreateMarketDialog, { props: { visible: true }, global: { stubs: globalStubs } });
    try {
      const balances = mocks.walletStore.accountAssetsAddressTable;
      balances[XOR.address] = { balance: { transferable: '0' } };
      balances[KUSD.address] = { balance: { transferable: 'unavailable' } };
      mocks.api.polkamarkt.estimateMarketCreationFee.mockResolvedValueOnce({
        conditionFee: '0',
        marketFee: '0',
        totalFee: '0',
      });
      await wrapper.get('textarea').setValue('Will both network fees be waived for this market?');
      await vi.advanceTimersByTimeAsync(301);
      expect(wrapper.text()).toContain('0 XOR');
      await wrapper.get('form').trigger('submit');
      expect(mocks.withNotifications).not.toHaveBeenCalled();
      balances[KUSD.address] = { balance: { transferable: '5000000000000000000' } };
      await wrapper.get('form').trigger('submit');
      expect(mocks.api.polkamarkt.createMarket).toHaveBeenCalledTimes(1);
    } finally {
      wrapper.unmount();
      vi.useRealTimers();
    }
  });

  it('requires a complete, encodable close block and time for both creation transactions', async () => {
    vi.useFakeTimers();
    const wrapper = mount(CreateMarketDialog, { props: { visible: true }, global: { stubs: globalStubs } });
    try {
      await wrapper.get('textarea').setValue('Will the market close at the chosen block?');
      await wrapper.get('input[type="datetime-local"]').setValue('3000-01-01T00:00');
      await vi.advanceTimersByTimeAsync(301);
      await wrapper.get('form').trigger('submit');
      expect(mocks.withNotifications).not.toHaveBeenCalled();
      await wrapper.get('[data-testid="polkamarkt-deadline-mode-block"]').trigger('click');
      const input = wrapper.get('input[inputmode="numeric"]');
      for (const invalid of ['4294967296', '9007199254740992', '14500.5', '14500e1', '7301', '']) {
        await input.setValue(invalid);
        await input.trigger('blur');
        await vi.advanceTimersByTimeAsync(301);
        expect((input.element as HTMLInputElement).value).toBe(invalid);
        expect(wrapper.get('.create-market__preview').text()).toContain('"name":"polkamarkt.create.deadline"');
        expect(wrapper.get('.create-market__button').attributes('disabled')).toBeDefined();
        await wrapper.get('form').trigger('submit');
      }
      expect(mocks.api.polkamarkt.estimateMarketCreationFee).not.toHaveBeenCalled();
      expect(mocks.withNotifications).not.toHaveBeenCalled();
      await input.setValue('4294967295');
      await vi.advanceTimersByTimeAsync(301);
      await wrapper.get('form').trigger('submit');
      expect(mocks.api.polkamarkt.createMarket).toHaveBeenCalledWith(
        expect.objectContaining({ closeBlock: 4294967295 })
      );
    } finally {
      wrapper.unmount();
      vi.useRealTimers();
    }
  });

  it.each(['account', 'signer', 'network', 'endpoint', 'question', 'close', 'balance', 'xor', 'unchanged'] as const)(
    'rechecks the market creation request after wallet preparation when %s changes',
    async (change) => {
      vi.useFakeTimers();
      const wrapper = mount(CreateMarketDialog, { props: { visible: true }, global: { stubs: globalStubs } });
      try {
        const pending = Promise.withResolvers<void>();
        mocks.withNotifications.mockImplementationOnce(async (handler) => {
          await pending.promise;
          try {
            await handler();
            return { submitted: true, transaction: { id: 'tx', status: 'finalized' } };
          } catch {
            return { submitted: false, transaction: { id: 'tx', status: 'error' } };
          }
        });
        const question = 'Will the first market open next week?';
        await wrapper.get('textarea').setValue(question);
        await vi.advanceTimersByTimeAsync(301);
        await wrapper.get('form').trigger('submit');
        expect(mocks.withNotifications).toHaveBeenCalledTimes(1);
        if (change === 'signer') mocks.api.address = 'cnOther';
        if (change === 'account') mocks.walletStore.address = 'cnOther';
        if (change === 'network') mocks.walletStore.soraNetwork = 'testnet';
        if (change === 'endpoint') mocks.settingsStore.appConnection.connection.endpoint = 'wss://runtime-b';
        if (change === 'question') await wrapper.get('textarea').setValue('Will an entirely different event occur?');
        if (change === 'close') await wrapper.setProps({ visible: false });
        if (change === 'balance')
          mocks.walletStore.accountAssetsAddressTable[KUSD.address] = { balance: { transferable: '0' } };
        if (change === 'xor')
          mocks.walletStore.accountAssetsAddressTable[XOR.address] = { balance: { transferable: '0' } };
        pending.resolve();
        await flushPromises();
        if (change === 'unchanged') {
          expect(mocks.api.polkamarkt.createMarket).toHaveBeenCalledWith(expect.objectContaining({ question }));
          expect(wrapper.emitted('created')).toEqual([[10]]);
        } else {
          expect(mocks.api.polkamarkt.createMarket).not.toHaveBeenCalled();
          expect(wrapper.emitted('created')).toBeUndefined();
        }
      } finally {
        wrapper.unmount();
        vi.useRealTimers();
      }
    }
  );

  it('keeps create-market values open when submission is rejected', async () => {
    mocks.withNotifications.mockResolvedValueOnce({
      submitted: false,
      error: new Error('wallet rejected'),
    });
    const wrapper = mount(CreateMarketDialog, {
      props: { visible: true },
      global: { stubs: globalStubs },
    });
    const question = 'Will this market remain open after rejection?';
    await wrapper.get('textarea').setValue(question);
    await vi.waitFor(() => expect(wrapper.get('.create-market__button').attributes('disabled')).toBeUndefined());

    await wrapper.get('form').trigger('submit');

    expect(mocks.withNotifications).toHaveBeenCalledTimes(1);
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe(question);
    expect(wrapper.emitted('update:visible')).toBeUndefined();
    expect(wrapper.emitted('created')).toBeUndefined();
  });

  it('links create-market trading deadline and close block modes', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-05-31T00:00:00Z'));
      mocks.settingsStore.blockNumber = 100;

      const wrapper = mount(CreateMarketDialog, {
        props: { visible: true },
        global: { stubs: globalStubs },
      });

      await wrapper.get('input[type="datetime-local"]').setValue('2026-05-31T00:01');
      expect(wrapper.text()).toContain('7,300');

      await wrapper.get('[data-testid="polkamarkt-deadline-mode-block"]').trigger('click');
      const blockInput = wrapper.get('input[inputmode="numeric"]').element as HTMLInputElement;
      expect(blockInput.value).toBe('7300');

      await wrapper.get('input[inputmode="numeric"]').setValue('14500');
      await wrapper.get('[data-testid="polkamarkt-deadline-mode-date"]').trigger('click');

      const deadlineInput = wrapper.get('input[type="datetime-local"]');
      expect(deadlineInput.attributes('step')).toBeUndefined();
      expect((deadlineInput.element as HTMLInputElement).value).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
      expect(wrapper.text()).toContain('14,500');
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps create-market form controls constrained to the dialog width', () => {
    expect(createMarketDialogSource).toContain('box-sizing: border-box;');
    expect(createMarketDialogSource).toContain('max-width: 100%;');
    expect(createMarketDialogSource).not.toContain('min-width: min(620px, calc(100vw - 48px))');
  });

  it('uses Polkaswap select controls instead of native browser selects', () => {
    expect(createMarketDialogSource).toContain('<s-select');
    expect(marketListSource).toContain('class="polkamarkt-categories"');
    expect(createMarketDialogSource).not.toContain('<select');
    expect(marketListSource).not.toContain('<select');
  });

  it('renders the My Markets panel for created markets and positions', () => {
    const wrapper = mount(MyPositionsPanel, {
      props: {
        markets: [market],
        positions: [{ id: 'p1', marketId: 1, marketTitle: market.title, yesShares: 2, noShares: 0 }],
        trades: [{ id: 't1', marketId: 1, marketTitle: market.title, side: 'buy' }],
        account: 'cnAccount',
        currentBlock: 100,
      },
      global: { stubs: globalStubs },
    });

    expect(wrapper.text()).toContain(market.title);
    expect(wrapper.text()).toContain('polkamarkt.my.createdMarkets');
    expect(wrapper.get('.my-row [data-polkamarkt-outcome="YES"]').text()).toContain('2');
    expect(wrapper.find('.my-row [data-polkamarkt-outcome="NO"]').exists()).toBe(false);
  });

  it.each(['runtime', 'api', 'indexer'] as const)(
    'withdraws the old ticket and loads the selected market again when only the %s changes',
    async (source) => {
      mocks.route.params = { marketId: '1' };
      const next = Promise.withResolvers<PolkamarktMarket[]>();
      mocks.fetchMarkets.mockResolvedValueOnce([market]).mockReturnValueOnce(next.promise);
      const wrapper = mount(PolkamarktPage, {
        global: {
          stubs: {
            ...globalStubs,
            MarketDetail: true,
            TradeTicket: true,
            MyPositionsPanel: true,
            CreateMarketDialog: true,
          },
        },
      });
      try {
        await flushPromises();
        expect(wrapper.find('.polkamarkt__workspace').exists()).toBe(true);
        expect(wrapper.vm.marketHistory).toHaveLength(2);
        if (source === 'runtime') mocks.settingsStore.appConnection.connection.endpoint = 'wss://runtime-b';
        if (source === 'api') Object.assign(mocks.settingsStore.appConnection.connection, { api: {} });
        if (source === 'indexer') mocks.settingsStore.indexers.polkaswap.endpoint = '';
        await flushPromises();
        expect(wrapper.find('.polkamarkt__workspace').exists()).toBe(false);
        expect(wrapper.vm.marketHistory).toEqual([]);
        expect(mocks.fetchMarkets).toHaveBeenCalledTimes(2);
        const replacement = { ...market, title: 'New market at the same chain ID' };
        next.resolve([replacement]);
        await flushPromises();
        expect(wrapper.vm.selectedMarket).toEqual(replacement);
      } finally {
        wrapper.unmount();
      }
    }
  );

  it('does not show a previous market’s chart while the selected market history loads', async () => {
    mocks.route.params = { marketId: '1' };
    const next = Promise.withResolvers<Array<{ id: string; marketId: number; probability: number }>>();
    const second = { ...market, id: 'm-2', chainId: 2, title: 'Second market' };
    mocks.fetchMarkets.mockResolvedValueOnce([market, second]);
    const wrapper = mount(PolkamarktPage, {
      global: {
        stubs: {
          ...globalStubs,
          MarketDetail: true,
          TradeTicket: true,
          MyPositionsPanel: true,
          CreateMarketDialog: true,
        },
      },
    });
    try {
      await flushPromises();
      expect(wrapper.vm.marketHistory).toHaveLength(2);
      mocks.fetchHistory.mockReturnValueOnce(next.promise);
      wrapper.getComponent(MyPositionsPanel).vm.$emit('select', second);
      await wrapper.vm.$nextTick();
      expect(wrapper.vm.selectedMarket).toEqual(second);
      expect(wrapper.vm.marketHistory).toEqual([]);
      next.resolve([{ id: 'second', marketId: 2, probability: 41 }]);
      await flushPromises();
      expect(wrapper.vm.marketHistory).toEqual([{ id: 'second', marketId: 2, probability: 41 }]);
    } finally {
      wrapper.unmount();
    }
  });

  it('loads markets and account activity on the native page', async () => {
    const wrapper = mount(PolkamarktPage, {
      global: {
        stubs: {
          's-button': sButtonStub,
          's-icon': sIconStub,
          MarketList: true,
          MarketDetail: true,
          TradeTicket: true,
          MyPositionsPanel: true,
          CreateMarketDialog: true,
        },
      },
    });

    await vi.waitFor(() => expect(mocks.fetchMarkets).toHaveBeenCalled());
    expect(mocks.fetchHistory).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(mocks.fetchActivity).toHaveBeenCalledWith('cnAccount'));
    expect(wrapper.text()).toContain('pageTitle.Polkamarkt');
    expect(wrapper.text()).toContain('polkamarkt.disclaimer');
    expect(wrapper.find('.polkamarkt__market-discovery').exists()).toBe(true);
    expect(wrapper.find('.polkamarkt__workspace').exists()).toBe(false);
    expect(
      mocks.fetchHistory.mock.calls.some(([requested, limit]) => requested?.id === market.id && limit === undefined)
    ).toBe(false);
    expect(wrapper.get('.polkamarkt__external-link').attributes('href')).toBe('https://polkamarkt.com');
    expect(wrapper.get('.polkamarkt__external-link').attributes('rel')).toContain('noopener');
  });

  it('shows indexed markets immediately and switches to the validated raw API without opening a fallback', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const app = mocks.settingsStore.appConnection;
    const original = app.connection;
    const raw = markRaw({ api: null, endpoint: 'wss://runtime-a' });
    app.connection = raw;
    app.status = { connected: false };
    const wrapper = mount(PolkamarktPage, { shallow: true, global: { stubs: globalStubs } });
    try {
      await flushPromises();
      expect(wrapper.vm.markets).toEqual([market]);
      const initial = mocks.fetchMarkets.mock.calls[0][0];
      expect(initial).toMatchObject({ api: null, endpoint: undefined });
      const api = { query: {} };
      Object.assign(raw, { api });
      await flushPromises();
      expect(mocks.fetchMarkets).toHaveBeenCalledOnce();
      app.status = { connected: true };
      await flushPromises();
      await vi.advanceTimersByTimeAsync(15_000);
      expect(initial.signal.aborted).toBe(true);
      expect(mocks.fetchMarkets).toHaveBeenCalledTimes(2);
      expect(mocks.fetchMarkets.mock.calls[1][0]).toMatchObject({ api, endpoint: 'wss://runtime-a' });
    } finally {
      wrapper.unmount();
      app.connection = original;
      app.status = undefined;
      vi.useRealTimers();
    }
  });

  it('keeps using the index during a slow shared handshake and manual refresh', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const app = mocks.settingsStore.appConnection;
    app.status = { connected: false, nodeAddressConnecting: 'wss://runtime-a' };
    const wrapper = mount(PolkamarktPage, { shallow: true, global: { stubs: globalStubs } });
    try {
      await flushPromises();
      await vi.advanceTimersByTimeAsync(12_000);
      expect(mocks.fetchMarkets).toHaveBeenCalledOnce();
      expect(wrapper.vm.markets).toEqual([market]);
      await wrapper.vm.refreshMarkets();
      expect(mocks.fetchMarkets).toHaveBeenCalledTimes(2);
      expect(mocks.fetchMarkets.mock.calls[1][0]).toMatchObject({ api: null, endpoint: undefined });

      const api = { query: {} };
      Object.assign(app.connection, { api });
      app.status = { connected: true };
      await flushPromises();
      expect(mocks.fetchMarkets).toHaveBeenCalledTimes(3);
      expect(mocks.fetchMarkets.mock.calls[2][0]).toMatchObject({ api, endpoint: 'wss://runtime-a' });
    } finally {
      wrapper.unmount();
      vi.useRealTimers();
    }
  });

  it('releases the read-only fallback after failed validation and cancels it on reconnect', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const app = mocks.settingsStore.appConnection;
    app.status = { connected: false, nodeAddressConnecting: 'wss://runtime-a' };
    const wrapper = mount(PolkamarktPage, { shallow: true, global: { stubs: globalStubs } });
    try {
      await flushPromises();
      await vi.advanceTimersByTimeAsync(12_000);
      expect(mocks.fetchMarkets).toHaveBeenCalledOnce();
      app.status = { connected: false };
      await flushPromises();
      expect(mocks.fetchMarkets).toHaveBeenCalledTimes(2);
      const fallback = mocks.fetchMarkets.mock.calls[1][0];
      expect(fallback).toMatchObject({ api: null, endpoint: 'wss://runtime-a' });
      expect(fallback.signal.aborted).toBe(false);

      app.status = { connected: false, nodeAddressConnecting: 'wss://runtime-a' };
      await flushPromises();
      expect(fallback.signal.aborted).toBe(true);
      expect(mocks.fetchMarkets).toHaveBeenCalledTimes(3);
      expect(mocks.fetchMarkets.mock.calls[2][0]).toMatchObject({ api: null, endpoint: undefined });
    } finally {
      wrapper.unmount();
      vi.useRealTimers();
    }
  });

  it('starts a single fallback for a stalled node and cancels it on unmount', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const wrapper = mount(PolkamarktPage, { shallow: true, global: { stubs: globalStubs } });
    try {
      await flushPromises();
      await vi.advanceTimersByTimeAsync(7_999);
      expect(mocks.fetchMarkets).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(mocks.fetchMarkets).toHaveBeenCalledTimes(2);
      const fallback = mocks.fetchMarkets.mock.calls[1][0];
      expect(fallback).toMatchObject({ api: null, endpoint: 'wss://runtime-a' });
      expect(fallback.signal.aborted).toBe(false);
      wrapper.unmount();
      expect(fallback.signal.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps markets from the latest endpoints when the previous request resolves last', async () => {
    const api = { query: {} };
    Object.assign(mocks.settingsStore.appConnection.connection, { api });
    let resolvePreviousMarkets!: (markets: PolkamarktMarket[]) => void;
    let resolveCurrentMarkets!: (markets: PolkamarktMarket[]) => void;
    const previousMarkets = new Promise<PolkamarktMarket[]>((resolve) => {
      resolvePreviousMarkets = resolve;
    });
    const currentMarkets = new Promise<PolkamarktMarket[]>((resolve) => {
      resolveCurrentMarkets = resolve;
    });
    const previousMarket = { ...market, id: 'market-old-endpoint', chainId: 11, title: 'Previous endpoint market' };
    const currentMarket = { ...market, id: 'market-new-endpoint', chainId: 12, title: 'Current endpoint market' };
    mocks.fetchMarkets.mockReset().mockReturnValueOnce(previousMarkets).mockReturnValueOnce(currentMarkets);

    const wrapper = mount(PolkamarktPage, {
      global: {
        stubs: {
          's-button': sButtonStub,
          's-icon': sIconStub,
          MarketList: true,
          MarketDetail: true,
          TradeTicket: true,
          MyPositionsPanel: true,
          CreateMarketDialog: true,
        },
      },
    });

    await vi.waitFor(() => expect(mocks.fetchMarkets).toHaveBeenCalledOnce());
    const previous = mocks.fetchMarkets.mock.calls[0][0];
    expect(previous).toMatchObject({ api, endpoint: 'wss://runtime-a' });

    mocks.settingsStore.appConnection.connection.endpoint = 'wss://runtime-b';
    mocks.settingsStore.indexers.polkaswap.endpoint = 'https://indexer-b';
    await vi.waitFor(() => expect(mocks.fetchMarkets).toHaveBeenCalledTimes(2));
    expect(previous.signal.aborted).toBe(true);
    expect(mocks.fetchMarkets.mock.calls[1][0]).toMatchObject({ api, endpoint: 'wss://runtime-b' });

    resolveCurrentMarkets([currentMarket]);
    await currentMarkets;
    await vi.waitFor(() => expect(wrapper.vm.markets).toEqual([currentMarket]));

    resolvePreviousMarkets([previousMarket]);
    await previousMarkets;
    await Promise.resolve();

    expect(wrapper.vm.markets).toEqual([currentMarket]);
  });

  it('ignores a stale market error after a newer endpoint request succeeds', async () => {
    let rejectPreviousMarkets!: (error: Error) => void;
    const previousMarkets = new Promise<PolkamarktMarket[]>((_resolve, reject) => {
      rejectPreviousMarkets = reject;
    });
    const currentMarket = { ...market, id: 'market-current', chainId: 13, title: 'Current market' };
    mocks.fetchMarkets.mockReset().mockReturnValueOnce(previousMarkets).mockResolvedValueOnce([currentMarket]);

    const wrapper = mount(PolkamarktPage, {
      global: {
        stubs: {
          's-button': sButtonStub,
          's-icon': sIconStub,
          MarketList: true,
          MarketDetail: true,
          TradeTicket: true,
          MyPositionsPanel: true,
          CreateMarketDialog: true,
        },
      },
    });

    await vi.waitFor(() => expect(mocks.fetchMarkets).toHaveBeenCalledTimes(1));

    mocks.settingsStore.appConnection.connection.endpoint = 'wss://runtime-b';
    mocks.settingsStore.indexers.polkaswap.endpoint = 'https://indexer-b';
    await vi.waitFor(() => expect(wrapper.vm.markets).toEqual([currentMarket]));

    rejectPreviousMarkets(new Error('previous endpoint unavailable'));
    await previousMarkets.catch(() => undefined);
    await Promise.resolve();

    expect(wrapper.vm.markets).toEqual([currentMarket]);
    expect(wrapper.text()).not.toContain('previous endpoint unavailable');
  });

  it('clears settled account positions immediately while the next account loads', async () => {
    const position = { id: 'owned-by-first-account', marketId: 1, yesShares: 42 };
    const trade = { id: 'previous-trade', marketId: 1 };
    let resolveNext!: (activity: Record<string, unknown>) => void;
    mocks.fetchActivity.mockReset().mockResolvedValueOnce({ positions: [position], trades: [trade] });
    const wrapper = mount(PolkamarktPage, {
      global: {
        stubs: {
          's-button': sButtonStub,
          's-icon': sIconStub,
          MarketList: true,
          MarketDetail: true,
          TradeTicket: true,
          MyPositionsPanel: true,
          CreateMarketDialog: true,
        },
      },
    });
    await flushPromises();
    expect(wrapper.vm.positions).toEqual([position]);

    mocks.fetchActivity.mockImplementation(() => new Promise((resolve) => (resolveNext = resolve)));
    mocks.walletStore.address = 'cnNextAccount';
    expect(wrapper.vm.positions).toEqual([]);
    expect(wrapper.vm.trades).toEqual([]);
    expect(mocks.fetchActivity).toHaveBeenLastCalledWith('cnNextAccount');

    resolveNext({ positions: [], trades: [] });
    await flushPromises();
    expect(wrapper.vm.positions).toEqual([]);
    wrapper.unmount();
  });

  it('ignores an activity response for the previous account after an account switch', async () => {
    let resolvePreviousActivity!: (activity: Record<string, unknown>) => void;
    let resolveCurrentActivity!: (activity: Record<string, unknown>) => void;
    const previousActivity = new Promise<Record<string, unknown>>((resolve) => {
      resolvePreviousActivity = resolve;
    });
    const currentActivity = new Promise<Record<string, unknown>>((resolve) => {
      resolveCurrentActivity = resolve;
    });
    const previousPosition = { id: 'old-position', marketId: 1, yesShares: 1 };
    const currentPosition = { id: 'new-position', marketId: 1, yesShares: 2 };
    mocks.fetchActivity.mockImplementation((account: string) =>
      account === 'cnAccount' ? previousActivity : currentActivity
    );

    const wrapper = mount(PolkamarktPage, {
      global: {
        stubs: {
          's-button': sButtonStub,
          's-icon': sIconStub,
          MarketList: true,
          MarketDetail: true,
          TradeTicket: true,
          MyPositionsPanel: true,
          CreateMarketDialog: true,
        },
      },
    });

    await vi.waitFor(() => expect(mocks.fetchActivity).toHaveBeenCalledWith('cnAccount'));

    mocks.walletStore.address = 'cnNextAccount';
    await vi.waitFor(() => expect(mocks.fetchActivity).toHaveBeenCalledWith('cnNextAccount'));

    resolveCurrentActivity({ account: 'cnNextAccount', positions: [currentPosition], trades: [] });
    await currentActivity;
    await vi.waitFor(() => expect(wrapper.vm.positions).toEqual([currentPosition]));

    resolvePreviousActivity({ account: 'cnAccount', positions: [previousPosition], trades: [] });
    await previousActivity;
    await Promise.resolve();

    expect(wrapper.vm.positions).toEqual([currentPosition]);
  });

  it('opens selected markets as a detail route and returns to the board', async () => {
    const marketListStub = defineComponent({
      props: ['markets'],
      emits: ['select'],
      template: `
        <section class="market-list-stub">
          <span class="market-list-count-stub">{{ markets.length }}</span>
          <button
            class="market-list-select-stub"
            type="button"
            :disabled="!markets.length"
            @click="$emit('select', markets[0])"
          >
            Select market
          </button>
        </section>
      `,
    });

    const wrapper = mount(PolkamarktPage, {
      global: {
        stubs: {
          's-button': sButtonStub,
          's-icon': sIconStub,
          MarketList: marketListStub,
          MarketDetail: defineComponent({
            props: ['market'],
            template: '<section class="market-detail-stub">{{ market?.title }}</section>',
          }),
          TradeTicket: defineComponent({ props: ['market'], template: '<aside class="trade-ticket-stub" />' }),
          MyPositionsPanel: defineComponent({ template: '<section class="my-positions-stub" />' }),
          CreateMarketDialog: true,
        },
      },
    });

    await vi.waitFor(() => expect(mocks.fetchMarkets).toHaveBeenCalled());
    await vi.waitFor(() => expect(wrapper.find('.market-list-count-stub').text()).toBe('1'));
    expect(wrapper.find('.polkamarkt__market-discovery').exists()).toBe(true);
    expect(wrapper.find('.polkamarkt__workspace').exists()).toBe(false);

    await wrapper.get('.market-list-select-stub').trigger('click');

    expect(mocks.routerPush).toHaveBeenCalledWith({ name: PageNames.Polkamarkt, params: { marketId: '1' } });
    await vi.waitFor(() => expect(wrapper.find('.market-detail-stub').text()).toContain(market.title));
    expect(wrapper.find('.polkamarkt__market-discovery').exists()).toBe(false);
    expect(wrapper.find('.polkamarkt__workspace').exists()).toBe(true);

    await wrapper.get('.future-hero__back').trigger('click');

    expect(mocks.routerReplace).toHaveBeenCalledWith({ name: PageNames.Polkamarkt });
    expect(wrapper.find('.polkamarkt__market-discovery').exists()).toBe(true);
    expect(wrapper.find('.polkamarkt__workspace').exists()).toBe(false);
  });

  it('keeps the board without a workspace when the active filter is empty', async () => {
    mocks.fetchMarkets.mockResolvedValueOnce([{ ...market, id: 'm-closed', chainId: 3, closeBlock: 99 }]);

    const wrapper = mount(PolkamarktPage, {
      global: {
        stubs: {
          's-button': sButtonStub,
          's-icon': sIconStub,
          MarketList: true,
          MarketDetail: defineComponent({ template: '<section class="market-detail-stub" />' }),
          TradeTicket: defineComponent({ template: '<aside class="trade-ticket-stub" />' }),
          MyPositionsPanel: defineComponent({ template: '<section class="my-positions-stub" />' }),
          CreateMarketDialog: true,
        },
      },
    });

    await vi.waitFor(() => expect(mocks.fetchMarkets).toHaveBeenCalled());

    expect(wrapper.find('.polkamarkt__workspace').exists()).toBe(false);
    expect(wrapper.find('.market-detail-stub').exists()).toBe(false);
    expect(wrapper.find('.trade-ticket-stub').exists()).toBe(false);
    // What the account already holds stays in reach.
    await vi.waitFor(() => expect(wrapper.find('.my-positions-stub').exists()).toBe(true));
    expect(wrapper.find('.polkamarkt__how').exists()).toBe(false);
  });

  it('keeps direct market routes selectable outside the active filter', async () => {
    const routedMarket = { ...market, id: 'm-closed', chainId: 3, closeBlock: 99, title: 'Direct closed route market' };
    mocks.route.params = { marketId: '3' };
    mocks.fetchMarkets.mockResolvedValueOnce([routedMarket, market]);

    const wrapper = mount(PolkamarktPage, {
      global: {
        stubs: {
          's-button': sButtonStub,
          's-icon': sIconStub,
          MarketList: true,
          MarketDetail: defineComponent({
            props: ['market'],
            template: '<section class="market-detail-stub">{{ market?.title }}</section>',
          }),
          TradeTicket: defineComponent({ template: '<aside class="trade-ticket-stub" />' }),
          MyPositionsPanel: defineComponent({ template: '<section class="my-positions-stub" />' }),
          CreateMarketDialog: true,
        },
      },
    });

    await vi.waitFor(() => expect(wrapper.find('.market-detail-stub').text()).toContain('Direct closed route market'));

    expect(wrapper.find('.polkamarkt__workspace').exists()).toBe(true);
    expect(wrapper.find('.polkamarkt__market-discovery').exists()).toBe(false);
  });
});
