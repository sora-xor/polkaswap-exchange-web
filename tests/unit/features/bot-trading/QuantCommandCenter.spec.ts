import { flushPromises, mount } from '@vue/test-utils';
import { parse } from '@vue/compiler-sfc';
import { parse as parseCss } from 'postcss';
import { compileString } from 'sass';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref, shallowRef } from 'vue';
import { DAI as canonicalDai, XOR } from '@/lib/substrate/sdk/assets/consts';
import QuantCommandCenter from '@/features/bot-trading/components/quant/QuantCommandCenter.vue';
import pageSource from '@/features/bot-trading/pages/BotsPage.vue?raw';
import autopilotSource from '@/features/bot-trading/components/BotAutopilot.vue?raw';
import centerSource from '@/features/bot-trading/components/quant/QuantCommandCenter.vue?raw';
import gaugeSource from '@/features/bot-trading/components/quant/QuantGauge.vue?raw';
import {
  generateQuantCandidates,
  type QuantLoopResult,
  type QuantMarketResult,
} from '@/features/bot-trading/quant-loop';
import type { QuantDeployPayload } from '@/features/bot-trading/quant-deploy';
import type { ResearchFeeSnapshot } from '@/features/bot-trading/research-fees';
import type { BotAsset, BotDefinition } from '@/features/bot-trading/types';
import { FPNumber } from '@/lib/substrate/math';

const mocks = vi.hoisted(() => ({
  translate: vi.fn((key: string, params?: Record<string, unknown>) =>
    params ? `${key} ${JSON.stringify(params)}` : key
  ),
  loop: null as unknown as Record<string, unknown>,
}));
vi.mock('@/composables/useTranslation', () => ({ useTranslation: () => ({ t: mocks.translate }) }));
vi.mock('@/features/bot-trading/useQuantLoop', () => ({ useQuantLoop: () => mocks.loop }));

const PSWAP: BotAsset = { address: '0xpswap', symbol: 'PSWAP', decimals: 18 };
const DAI: BotAsset = { address: '0xdai', symbol: 'DAI', decimals: 18 };
const VAL: BotAsset = { address: '0xval', symbol: 'VAL', decimals: 18 };
const XST: BotAsset = { address: '0xxst', symbol: 'XST', decimals: 18 };
const ASSETS: BotAsset[] = [{ address: XOR.address, symbol: 'XOR', decimals: 18 }, PSWAP, DAI, VAL, XST];
const candidates = generateQuantCandidates();
const pick = (id: string) => candidates.find((item) => item.id === id)!;

function market(asset: BotAsset, status: QuantMarketResult['status'], returnPercent = '0.00'): QuantMarketResult {
  const start = Date.UTC(2026, 5, 10);
  return {
    asset,
    status,
    medianXorDepth: status === 'thin' ? 10.72 : 56.55,
    folds:
      status === 'thin'
        ? []
        : [0, 1, 2, 3].map((index) => ({
            startAt: start + index * 25 * 86_400_000,
            endAt: start + (index + 1) * 25 * 86_400_000 - 3_600_000,
            candidateId: index === 2 ? null : 'reversion:96/20/10:2',
            family: index === 2 ? null : 'reversion',
            robust: index === 2 ? 0 : 50,
            returnPercent: index === 2 ? '0.00' : '9.57',
            trades: index === 2 ? 0 : 10,
            priceChangePercent: '-8.54',
          })),
    walkForward:
      status === 'thin'
        ? null
        : {
            startAt: start,
            endAt: start + 100 * 86_400_000,
            returnPercent,
            drawdownPercent: '33.72',
            trades: 37,
            priceChangePercent: '60.04',
            equity: [
              { timestamp: start, value: '10', price: '0.00005' },
              { timestamp: start + 50 * 86_400_000, value: '12', price: '0.00007' },
              { timestamp: start + 100 * 86_400_000, value: '14.349', price: '0.00008' },
            ],
            cadence: {
              episodes: 5,
              daysPerEpisode: 20.2,
              holdHours: { min: 26, max: 164 },
              lastEntryAt: start + 91 * 86_400_000,
            },
            fills: [
              {
                timestamp: start + 86_400_000,
                side: 'sell',
                input: '1000',
                output: '2.4',
                fee: '0.1',
                price: '0.00005',
                pnlPercent: '12.50',
                impactPercent: '6.10',
              },
            ],
          },
    final:
      status === 'deploy'
        ? {
            candidate: pick('reversion:48/15/10:3'),
            robust: 103,
            train: { returnPercent: '94.17', drawdownPercent: '57.27', trades: 19, maxImpactPercent: '14.06' },
          }
        : status === 'watch'
          ? null
          : null,
  };
}

const RESULT: QuantLoopResult = {
  version: 1,
  testedAt: Date.UTC(2026, 9, 2),
  archive: {
    genesisHash: `0x${'7e'.repeat(32)}`,
    denominator: '100',
    generatedAt: Date.UTC(2026, 8, 19),
    startAt: Date.UTC(2026, 2, 1, 1),
    endAt: Date.UTC(2026, 8, 19, 3),
    hours: 4851,
  },
  costs: { networkFeeXor: '0.100020612589707326', swapFeePercent: '0.6', slippagePercent: '0.5' },
  counts: { candidates: 672, markets: 6, backtests: 19372, killed: 3907, robust: 125, deployable: 2 },
  markets: [
    market(XST, 'thin'),
    market(VAL, 'watch'),
    market(DAI, 'deploy', '11.20'),
    market(PSWAP, 'deploy', '43.49'),
  ],
  atlas: [
    {
      market: 'DAI',
      splitAt: Date.UTC(2026, 5, 10, 2),
      entries: [
        {
          id: 'reversion:48/30/5:2',
          family: 'reversion',
          amount: '2',
          first: 4,
          second: 9,
          drop: 8,
          holding: 20,
          trades: 12,
          robust: true,
          selected: true,
        },
      ],
    },
    {
      market: 'PSWAP',
      splitAt: Date.UTC(2026, 5, 10, 2),
      entries: [
        {
          id: 'reversion:48/15/10:3',
          family: 'reversion',
          amount: '3',
          first: 46,
          second: 21,
          drop: 49,
          holding: 87,
          trades: 38,
          robust: true,
          selected: true,
        },
        {
          id: 'trend:24/2:2',
          family: 'trend',
          amount: '2',
          first: -60,
          second: -50,
          drop: 70,
          holding: 90,
          trades: 76,
          robust: false,
          selected: false,
        },
      ],
    },
  ],
  families: [
    { family: 'reversion', tested: 240, robust: 60 },
    { family: 'guarded', tested: 480, robust: 50 },
    { family: 'shock', tested: 216, robust: 15 },
    { family: 'trend', tested: 96, robust: 0 },
    { family: 'breakout', tested: 24, robust: 0 },
  ],
};

const FEES = {
  networkFeeXor: '0.100020612589707326',
  swapFeePercent: '0.6',
  sellNetworkFeeXor: '0.100020612589707326',
  sellSwapFeePercent: '0.6',
  priceImpactPercent: '5',
  sellPriceImpactPercent: '5',
  queriedAt: Date.UTC(2026, 9, 2, 11),
  blockNumber: 1,
  blockHash: `0x${'ab'.repeat(32)}`,
  genesisHash: `0x${'7e'.repeat(32)}`,
  endpoint: 'wss://ws.mof.sora.org',
  amountIn: '3',
  sellAmountIn: '100',
} as ResearchFeeSnapshot;

function setLoop(overrides: Record<string, unknown> = {}) {
  mocks.loop = {
    practiceMarket: vi.fn(() => null),
    status: ref('done'),
    progress: shallowRef(null),
    result: shallowRef(RESULT),
    fees: shallowRef(FEES),
    signals: ref({
      PSWAP: {
        state: 'entry',
        observedAt: Date.UTC(2026, 9, 2, 10),
        deviation: { value: '-18.4', threshold: '-15', window: 48 },
        source: 'live',
      },
    }),
    live: shallowRef({}),
    depths: shallowRef({}),
    error: ref(''),
    start: vi.fn(),
    refreshSignals: vi.fn(),
    dispose: vi.fn(),
    ...overrides,
  };
}

function render(props: Partial<InstanceType<typeof QuantCommandCenter>['$props']> = {}, setup = '', availability = '') {
  return mount(QuantCommandCenter, {
    slots: { default: setup, availability },
    props: {
      assets: ASSETS,
      loadFees: vi.fn(async () => FEES),
      loadHistory: vi.fn(),
      busy: false,
      ...props,
    },
    global: { stubs: { RouterLink: true, QuantAtlasMap: true, QuantLattice: true } },
  });
}

beforeEach(() => {
  mocks.translate.mockClear();
  setLoop();
  // Reduced motion shows the gauge's exact value immediately instead of sweeping the needle.
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('reduce'),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe('QuantCommandCenter', () => {
  it('puts all four historical visualizations ahead of the trading controls, outside disclosures', () => {
    const wrapper = render();
    const charts = wrapper.get('.quant-grid');
    expect(charts.element.closest('details')).toBeNull();
    expect(charts.findComponent({ name: 'QuantAtlasMap' }).exists()).toBe(true);
    expect(charts.findComponent({ name: 'QuantLattice' }).exists()).toBe(true);
    expect(charts.get('[data-testid="quant-equity"]').isVisible()).toBe(true);
    expect(wrapper.get('.quant-heading').text()).toContain('bots.simpleSetup.previewNote');
    expect(wrapper.get('[data-testid="quant-tab-PSWAP"]').attributes('aria-controls')).toBe(charts.attributes('id'));
    expect(
      charts.element.compareDocumentPosition(wrapper.get('.quant-radar').element) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it('leads with the animated board and keeps setup after all charts across loading, failure and retry', async () => {
    const status = ref('loading');
    const result = shallowRef<QuantLoopResult | null>(null);
    setLoop({ status, result, signals: ref({}) });
    const wrapper = render({}, '<section data-testid="setup"></section>');
    const setup = wrapper.get('[data-testid="setup"]').element;
    const panel = wrapper.get('.quant-setup').element;
    expect(panel.contains(setup)).toBe(true);
    expect(setup.closest('[aria-busy="true"]')).toBeNull();
    const first = () => wrapper.get('.quant-grid > section:first-child');
    expect(first().classes()).toContain('quant-distribution');
    expect(panel.previousElementSibling).toBe(wrapper.get('.quant-grid').element);
    status.value = 'error';
    await wrapper.vm.$nextTick();
    expect(wrapper.get('[data-testid="setup"]').element).toBe(setup);
    expect(wrapper.get('[data-testid="quant-retry"]').isVisible()).toBe(true);
    status.value = 'running';
    await wrapper.vm.$nextTick();
    expect(first().classes()).toContain('quant-distribution');
    result.value = RESULT;
    status.value = 'done';
    await wrapper.vm.$nextTick();
    expect(first().classes()).toContain('quant-distribution');
    expect(wrapper.get('[data-testid="setup"]').element).toBe(setup);
    expect(panel.previousElementSibling).toBe(wrapper.get('.quant-disclaimer').element);
    expect(panel.previousElementSibling?.previousElementSibling).toBe(wrapper.get('.quant-grid').element);
    expect(panel.nextElementSibling).toBe(wrapper.get('.quant-radar').element);
    wrapper.unmount();
  });

  it.each([
    { label: 'a visible form', scroll: 540, top: -40, shift: 2477, expected: 3017 },
    { label: 'native scroll anchoring', scroll: 540, top: -40, shift: 0, expected: 540 },
    { label: 'the opening animation', scroll: 0, top: 630, shift: 2477, expected: 0 },
    { label: 'setup below the viewport', scroll: 10, top: 812, shift: 2477, expected: 10 },
    { label: 'setup above the viewport', scroll: 1800, top: -1100, shift: 2477, expected: 1800 },
  ])('respects $label when charts arrive', async ({ scroll, top, shift, expected }) => {
    const status = ref('running');
    const result = shallowRef<QuantLoopResult | null>(null);
    setLoop({ status, result, signals: ref({}) });
    const wrapper = render({}, '<button>Setup</button>');
    const scroller = document.createElement('div');
    scroller.className = 'el-scrollbar__wrap';
    scroller.scrollTop = scroll;
    scroller.append(wrapper.element);
    const panel = wrapper.get('.quant-setup').element;
    vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 64, 390, 748));
    vi.spyOn(panel, 'getBoundingClientRect').mockImplementation(
      () => new DOMRect(0, top + (wrapper.find('.quant-mesh').exists() ? shift : 0), 390, 950)
    );

    result.value = RESULT;
    status.value = 'done';
    await flushPromises();
    expect(scroller.scrollTop).toBe(expected);
    wrapper.unmount();
  });

  it('corrects a browser scroll adjustment during progress before the final results arrive', async () => {
    const progress = shallowRef({ market: 'DAI', candidates: 672, completed: 20, total: 22, backtests: 2400 });
    setLoop({ status: ref('running'), result: shallowRef(null), progress });
    const wrapper = render({}, '<button>Setup</button>');
    const scroller = document.createElement('div');
    scroller.className = 'el-scrollbar__wrap';
    scroller.scrollTop = 688;
    scroller.append(wrapper.element);
    const panel = wrapper.get('.quant-setup').element;
    vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 64, 390, 748));
    vi.spyOn(panel, 'getBoundingClientRect')
      .mockReturnValueOnce(new DOMRect(0, -12, 390, 950))
      .mockImplementation(() => {
        scroller.scrollTop = 668;
        return new DOMRect(0, 8, 390, 950);
      });

    progress.value = { ...progress.value, completed: 21 };
    await flushPromises();
    expect(scroller.scrollTop).toBe(688);
    wrapper.unmount();
  });

  it('previews prices for the verified market only and withdraws the hourly grid when switching away', async () => {
    const selected = market(PSWAP, 'deploy');
    const start = selected.walkForward!.startAt;
    const timestamps = Array.from({ length: 2401 }, (_, index) => start + index * 3_600_000);
    const closeUnits = timestamps.map((_, i) => (i === 0 ? 5n : i === 1200 ? 7n : 8n) * 10n ** 31n);
    setLoop({
      practiceMarket: (address: string) =>
        address === PSWAP.address ? { asset: PSWAP, timestamps, closeUnits } : null,
    });
    const wrapper = render();
    expect(wrapper.findAll('.market-preview')).toHaveLength(1);
    const tab = wrapper.get('[data-testid="quant-tab-PSWAP"]');
    const preview = tab.get('svg');
    expect(preview.text()).toContain('+60.0%');
    expect(preview.attributes('preserveAspectRatio')).toBe('none');
    expect(tab.get('.market-change').text()).toBe('+60.0%');
    expect(tab.get('.market-change').classes()).toContain('up');
    expect(tab.attributes('aria-label')).toBe(tab.attributes('title'));
    expect(tab.attributes('title')).toContain('bots.quant.priceChange {"symbol":"PSWAP"} +60.0%');
    expect(tab.attributes('title')).toContain('bots.quant.test.title');
    expect(tab.attributes('title')).toContain('"days":100');
    const line = preview.get('path[marker-end]');
    expect(line.attributes('marker-end')).toBe(`url(#${preview.get('marker').attributes('id')})`);
    expect(line.attributes('d')).toMatch(/L60\.00 0$/);
    expect(preview.get('path[fill="currentColor"]').attributes('d')).toBe(line.attributes('d') + ' V23 H0 Z');
    expect(wrapper.get('.study-hours .hour-label b').text()).toBe((2401).toLocaleString());
    await wrapper.get('[data-testid="quant-tab-DAI"]').trigger('click');
    expect(wrapper.get('[data-testid="quant-tab-PSWAP"] svg').element).toBe(preview.element);
    expect(wrapper.find('.study-hours').exists()).toBe(false);
    expect(wrapper.find('.study-close').exists()).toBe(false);
    wrapper.unmount();
  });

  it('keeps the paper trading explanation alongside the available actions', () => {
    const wrapper = render();
    expect(wrapper.get('.quant-radar').text()).toContain('bots.quant.steps.paper.text');
    const actions = wrapper.findAll('[data-testid="quant-market-PSWAP"] .quant-actions button');
    expect(actions.map((button) => button.attributes('data-testid'))).toEqual([
      'quant-paper-PSWAP',
      'quant-live-PSWAP',
      'quant-swap-PSWAP',
    ]);
  });

  it('defaults to the verified XOR/DAI pair without overriding the user or promoting an unqualified bot', async () => {
    setLoop({ result: shallowRef({ ...RESULT, markets: [market(PSWAP, 'deploy'), market(canonicalDai, 'watch')] }) });
    const wrapper = render({ assets: [XOR, PSWAP, canonicalDai] });
    const active = (symbol: string) => wrapper.get(`[data-testid="quant-tab-${symbol}"]`).attributes('aria-selected');
    expect(active('DAI')).toBe('true');
    expect(wrapper.get('[data-testid="quant-smart-simulation"]').text()).toContain('Smart Requote');
    expect(wrapper.get('[data-testid="quant-study-return"]').text()).toBe('0.0%');
    expect(wrapper.find('[data-testid="quant-live-DAI"]').exists()).toBe(false);
    await wrapper.get('[data-testid="quant-tab-PSWAP"]').trigger('click');
    expect(active('PSWAP')).toBe('true');
    expect(wrapper.find('[data-testid="quant-smart-simulation"]').exists()).toBe(false);
    await wrapper.get('[data-testid="quant-tab-DAI"]').trigger('click');
    expect(wrapper.get('[data-testid="quant-smart-simulation"]').find('button').exists()).toBe(false);
    wrapper.unmount();
  });

  it('orders ready markets first and lists the others with a plain reason', () => {
    const wrapper = render();
    const cards = wrapper.findAll('.quant-market').map((card) => card.attributes('data-testid'));
    expect(cards).toEqual(['quant-market-PSWAP', 'quant-market-DAI']);
    const idle = wrapper.findAll('.quant-idle-item').map((item) => item.attributes('data-testid'));
    expect(idle).toEqual(['quant-market-VAL', 'quant-market-XST']);
    expect(wrapper.get('.quant-other h4').text()).toBe('bots.quant.otherMarkets');
    expect(wrapper.find('[data-testid="quant-swap-XST"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="quant-market-XST"]').text()).toContain('bots.quant.thinNote');
    expect(wrapper.get('[data-testid="quant-market-VAL"]').text()).toContain('bots.quant.atlas.rejected');
    expect(wrapper.get('[data-testid="quant-market-VAL"]').text()).not.toContain('bots.quant.priceChange');
    expect(wrapper.find('[data-testid="quant-live-VAL"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="quant-return-PSWAP"]').text()).toBe('+43.5%');
    expect(wrapper.get('[data-testid="quant-close"]').attributes('datetime')).toBe(
      new Date(RESULT.archive.endAt).toISOString()
    );
    expect(wrapper.get('[data-testid="quant-close"]').text()).toContain('03:00');
    expect(wrapper.get('[data-testid="quant-disclaimer"]').text()).toContain('bots.quant.disclaimer');
  });

  it('shows the actual test and holding comparison when no market qualifies, including a gain on too few trades', async () => {
    const val = market(VAL, 'watch', '3.91');
    Object.assign(val.walkForward!, {
      startAt: Date.UTC(2026, 10, 23, 13),
      endAt: Date.UTC(2026, 11, 14, 12),
      trades: 2,
      priceChangePercent: '-2.77',
    });
    setLoop({ result: shallowRef({ ...RESULT, markets: [val, market(DAI, 'watch')] }) });
    const wrapper = render();
    expect(wrapper.get('.quant-empty').text()).toBe('bots.discovery.noQualified');
    expect(wrapper.text()).not.toContain('bots.quant.watchNote');
    const test = wrapper.get('[data-testid="quant-test-VAL"]');
    expect(test.get('h4').text()).toBe('bots.quant.test.title {"start":"Nov 23","end":"Dec 14","days":21}');
    expect(test.findAll('dd').map((item) => item.text())).toEqual(['+3.9%', '-2.8%', '2', '33.7%']);
    expect(wrapper.find('[data-testid="quant-live-VAL"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="quant-paper-VAL"]').exists()).toBe(false);
    await wrapper.get('[data-testid="quant-tab-DAI"]').trigger('click');
    expect(wrapper.find('[data-testid="quant-test-VAL"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="quant-return-DAI"]').text()).toBe('0.0%');
  });

  it('states each rule, the budget and the fee reserve in plain terms', () => {
    const card = render().get('[data-testid="quant-market-PSWAP"]');
    const rule = card.get('.quant-rule');
    expect(rule.attributes('aria-label')).toBe('bots.quant.rule.label');
    expect(rule.findAll('dt').map((term) => term.text())).toEqual([
      'bots.quant.rule.buy {"amount":"3"}',
      'bots.quant.rule.sell',
    ]);
    expect(rule.findAll('dd').map((item) => item.text())).toEqual([
      'bots.quant.rule.deviationBelow {"window":48,"value":"-15"}',
      'bots.quant.rule.deviationAbove {"window":48,"value":"+10"}',
    ]);
    expect(card.text()).toContain('bots.quant.budget {"total":"10","amount":"3","reserve":"2"}');
  });

  it('shows the live rule signal and the exact distance from the trigger', () => {
    const wrapper = render();
    expect(wrapper.get('[data-testid="quant-signal-PSWAP"]').text()).toContain('bots.quant.signal.entry');
    const gauge = wrapper.get('[data-testid="quant-market-PSWAP"] .gauge');
    expect(gauge.text()).toContain('-18.4%');
    expect(wrapper.find('[data-testid="quant-market-DAI"] .gauge').exists()).toBe(false);
  });

  it('never promotes archived prices to a current buy signal', () => {
    setLoop({
      signals: ref({
        PSWAP: { state: 'entry', observedAt: RESULT.archive.endAt, source: 'archive', deviation: null },
      }),
    });
    const wrapper = render();
    expect(wrapper.find('[data-testid="quant-banner"]').exists()).toBe(false);
    const card = wrapper.get('[data-testid="quant-market-PSWAP"]');
    expect(card.text()).toContain('bots.quant.now.unavailable');
    expect(card.text()).toContain('bots.quant.signalArchive');
    expect(card.text()).not.toContain('bots.quant.signal.entry');
  });

  it('shows research progress until results are ready, then hides the status line', () => {
    setLoop({
      status: ref('running'),
      result: shallowRef(null),
      progress: shallowRef({
        phase: 'backtest',
        market: 'PSWAP',
        fold: 1,
        folds: 4,
        backtests: 10,
        killed: 2,
        robust: 1,
        candidates: 672,
        completed: 5,
        total: 20,
      }),
    });
    const running = render();
    expect(running.get('[data-testid="quant-status"]').text()).toBe('bots.quant.status.running');
    expect(running.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('25');
    expect(running.find('[data-testid="quant-study-summary"]').exists()).toBe(false);
    expect(running.getComponent({ name: 'QuantLattice' }).props('scanning')).toBe(true);
    expect(running.getComponent({ name: 'QuantLattice' }).props('progress')).toMatchObject({
      market: 'PSWAP',
      backtests: 10,
      completed: 5,
      total: 20,
    });
    expect(running.findComponent({ name: 'QuantAtlasMap' }).exists()).toBe(false);
    expect(running.get('.quant-grid').attributes('aria-busy')).toBe('true');
    setLoop();
    const done = render();
    expect(done.find('[data-testid="quant-status"]').exists()).toBe(false);
    expect(done.find('[role="progressbar"]').exists()).toBe(false);
    expect(done.get('[data-testid="quant-study-summary"]').isVisible()).toBe(true);
  });

  it('observes fresh fees and emits a reviewed live template', async () => {
    const loadFees = vi.fn(async (_bot: BotDefinition) => FEES);
    const wrapper = render({ loadFees });
    await wrapper.get('[data-testid="quant-live-PSWAP"]').trigger('click');
    await flushPromises();
    expect(loadFees).toHaveBeenCalledTimes(1);
    expect(loadFees.mock.calls[0][0]).toMatchObject({ strategy: { kind: 'rules', amount: '3' }, assetOut: PSWAP });
    const [payload] = wrapper.emitted('live')![0] as [QuantDeployPayload];
    expect(payload.bot.name).toBe('bots.quant.botName {"symbol":"PSWAP"}');
    expect(payload.bot.strategy.rules).toEqual(pick('reversion:48/15/10:3').rules);
    expect(payload.bot.policy.maxPriceImpactPercent).toBe('16');
    expect(payload.research).toMatchObject({ validation: 'walk-forward', returnPercent: '43.49', trades: 37 });
    expect(payload.denomination).toEqual({ genesisHash: RESULT.archive.genesisHash, denominator: '100' });
    expect(payload.settings).toMatchObject({ capital: '10', assetOutAddress: PSWAP.address });
  });

  it('emits paper trading and swap requests', async () => {
    const wrapper = render();
    await wrapper.get('[data-testid="quant-paper-DAI"]').trigger('click');
    await flushPromises();
    expect(wrapper.emitted('paper')).toHaveLength(1);
    await wrapper.get('[data-testid="quant-swap-VAL"]').trigger('click');
    expect(wrapper.emitted('swap')).toEqual([[VAL.address]]);
  });

  it('withdraws the review when the study changes while fees are loading', async () => {
    const result = shallowRef(RESULT);
    setLoop({ result });
    const wrapper = render({
      loadFees: vi.fn(async () => {
        result.value = { ...RESULT, testedAt: RESULT.testedAt + 3_600_000 };
        return FEES;
      }),
    });
    await wrapper.get('[data-testid="quant-live-PSWAP"]').trigger('click');
    await flushPromises();
    expect(wrapper.emitted('live')).toBeUndefined();
    expect(wrapper.get('[data-testid="quant-market-PSWAP"] [role="alert"]').text()).toBe('bots.errors.stale');
  });

  it('keeps the user in place with a readable error when fees cannot be observed', async () => {
    const wrapper = render({
      loadFees: vi.fn(async () => {
        throw new Error('bots.errors.quote');
      }),
    });
    await wrapper.get('[data-testid="quant-live-PSWAP"]').trigger('click');
    await flushPromises();
    expect(wrapper.emitted('live')).toBeUndefined();
    expect(wrapper.get('[data-testid="quant-market-PSWAP"] [role="alert"]').text()).toBe('bots.errors.quote');
  });

  it('offers a retry after a failed research run and starts automatically when idle', async () => {
    const start = vi.fn();
    setLoop({ status: ref('error'), result: shallowRef(null), start });
    const failed = render();
    expect(failed.get('[data-testid="quant-status"]').text()).toContain('bots.quant.status.error');
    expect(failed.find('.quant-skeleton').exists()).toBe(false);
    expect(failed.find('.quant-grid').exists()).toBe(false);
    expect(failed.find('.quant-radar').exists()).toBe(false);
    await failed.get('[data-testid="quant-retry"]').trigger('click');
    expect(start).toHaveBeenCalledTimes(1);
    const idleStart = vi.fn();
    setLoop({ status: ref('idle'), result: shallowRef(null), start: idleStart });
    render();
    expect(idleStart).toHaveBeenCalledTimes(1);
  });

  it('starts on arrival and never restarts the study when the launch controls change state', async () => {
    const status = ref('idle');
    const start = vi.fn(() => (status.value = 'loading'));
    setLoop({ status, result: shallowRef(null), start });
    const wrapper = render();
    await flushPromises();
    expect(start).toHaveBeenCalledOnce();
    await wrapper.setProps({ busy: true });
    await wrapper.setProps({ busy: false });
    expect(start).toHaveBeenCalledOnce();
    wrapper.unmount();
  });

  it('omits an empty sell board and a missing market map without losing the comparison', async () => {
    const val = market(VAL, 'watch');
    Object.assign(val.walkForward!, { trades: 0, fills: [] });
    setLoop({ result: shallowRef({ ...RESULT, markets: [val, market(DAI, 'deploy')] }) });
    const wrapper = render();
    await wrapper.get('[data-testid="quant-tab-VAL"]').trigger('click');
    expect(wrapper.findComponent({ name: 'QuantAtlasMap' }).exists()).toBe(false);
    expect(wrapper.findComponent({ name: 'QuantLattice' }).exists()).toBe(false);
    expect(wrapper.get('[data-testid="quant-equity"]').isVisible()).toBe(true);
    expect(wrapper.get('[data-testid="quant-test-VAL"]').text()).toContain('0');
    await wrapper.get('[data-testid="quant-tab-DAI"]').trigger('click');
    expect(wrapper.getComponent({ name: 'QuantLattice' }).props('fills')).toHaveLength(1);
    expect(wrapper.getComponent({ name: 'QuantAtlasMap' }).props('atlas')).toEqual(RESULT.atlas![0]);
    wrapper.unmount();
  });

  it('keeps second-half strategy outcomes separate from completed sales and updates the whole dashboard', async () => {
    const dai = market(DAI, 'watch');
    Object.assign(dai.walkForward!, { trades: 0, fills: [] });
    setLoop({ result: shallowRef({ ...RESULT, markets: [dai, market(PSWAP, 'deploy')] }) });
    const wrapper = render();
    await wrapper.get('[data-testid="quant-tab-DAI"]').trigger('click');
    // Matching the DAI symbol alone must not attach the verified Smart results.
    expect(wrapper.find('[data-testid="quant-smart-simulation"]').exists()).toBe(false);
    expect(wrapper.getComponent({ name: 'QuantLattice' }).props('outcomes')).toEqual([9]);
    expect(wrapper.get('.quant-distribution').text()).toContain('bots.studio.outcomes.second');
    expect(wrapper.get('.quant-distribution').text()).not.toContain('bots.quant.lattice.caption');
    expect(wrapper.get('[data-testid="quant-ridges"]').text()).toContain('bots.quant.families.reversion');
    expect(wrapper.get('.quant-grid > section:first-child').classes()).toContain('quant-distribution');
    await wrapper.get('[data-testid="quant-tab-PSWAP"]').trigger('click');
    expect(wrapper.get('[data-testid="show-candidates"]').attributes('aria-pressed')).toBe('true');
    expect(wrapper.getComponent({ name: 'QuantLattice' }).props('outcomes')).toEqual([21, -50]);
    await wrapper.get('[data-testid="show-sales"]').trigger('click');
    await wrapper.get('[data-testid="quant-tab-DAI"]').trigger('click');
    expect(wrapper.getComponent({ name: 'QuantLattice' }).props('outcomes')).toEqual([9]);
    await wrapper.get('[data-testid="quant-tab-PSWAP"]').trigger('click');
    expect(wrapper.getComponent({ name: 'QuantLattice' }).props('outcomes')).toBeUndefined();
    expect(wrapper.get('.quant-distribution').text()).toContain('bots.quant.lattice.caption');
    await wrapper.get('[data-testid="show-candidates"]').trigger('click');
    expect(wrapper.getComponent({ name: 'QuantLattice' }).props('outcomes')).toEqual([21, -50]);
    expect(wrapper.get('.quant-distribution').text()).not.toContain('bots.quant.lattice.caption');
    await wrapper.get('[data-testid="show-sales"]').trigger('click');
    expect(wrapper.getComponent({ name: 'QuantLattice' }).props('outcomes')).toBeUndefined();
    wrapper.unmount();
  });

  it('links the selected range to the correct panel and clears both views on a source change', async () => {
    const wrapper = render();
    expect(wrapper.get('[data-testid="show-candidates"]').attributes('aria-pressed')).toBe('true');
    await wrapper.get('[data-testid="show-sales"]').trigger('click');
    const lattice = wrapper.getComponent({ name: 'QuantLattice' });
    const graph = wrapper.getComponent({ name: 'QuantAtlasMap' });
    const summary = wrapper.getComponent({ name: 'QuantStudySummary' });
    const link = '[data-testid="quant-linked"]';
    const range = { label: '≥ 20%', rows: [0] };
    lattice.vm.$emit('highlight', range);
    await wrapper.vm.$nextTick();
    expect(summary.props('highlight')).toEqual(range);
    expect(graph.props('highlight')).toBeNull();
    expect(wrapper.get(link).text()).toContain('bots.quant.equity.title');
    await wrapper.get('[data-testid="show-candidates"]').trigger('click');
    expect(wrapper.find(link).exists()).toBe(false);
    expect(summary.props('highlight')).toBeNull();
    lattice.vm.$emit('highlight', range);
    await wrapper.vm.$nextTick();
    expect(graph.props('highlight')).toEqual(range);
    expect(summary.props('highlight')).toBeNull();
    const panel = wrapper.get('.quant-mesh').element;
    const scroll = vi.fn();
    Object.defineProperty(panel, 'scrollIntoView', { value: scroll });
    const focus = vi.spyOn(panel as HTMLElement, 'focus');
    expect(wrapper.get(link).attributes('aria-controls')).toBe(panel.id);
    await wrapper.get(link).trigger('click');
    await flushPromises();
    expect(scroll).toHaveBeenCalledWith({ behavior: 'instant', block: 'center' });
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    graph.vm.$emit('clearHighlight');
    await wrapper.vm.$nextTick();
    expect(wrapper.find(link).exists()).toBe(false);
    lattice.vm.$emit('highlight', range);
    await wrapper.vm.$nextTick();
    await wrapper.get('[data-testid="quant-tab-DAI"]').trigger('click');
    expect(wrapper.find(link).exists()).toBe(false);
    wrapper.unmount();
  });

  it('maps every tested strategy of the market shown in the results chart', async () => {
    const wrapper = render();
    const map = wrapper.getComponent({ name: 'QuantAtlasMap' });
    // Ready markets lead with the strongest test result, so PSWAP is shown first.
    expect((map.props('atlas') as { market: string }).market).toBe('PSWAP');
    expect(wrapper.text()).not.toContain('bots.quant.atlas.caption');
    expect(wrapper.text()).toContain('PSWAP · bots.quant.mesh.summary {"robust":"1","killed":"1"}');
    await wrapper.get('[data-testid="quant-tab-DAI"]').trigger('click');
    expect((wrapper.getComponent({ name: 'QuantAtlasMap' }).props('atlas') as { market: string }).market).toBe('DAI');
    expect(wrapper.text()).toContain('DAI · bots.quant.mesh.summary {"robust":"1","killed":"0"}');
  });

  it('switches the results chart between markets and labels each test period', async () => {
    const wrapper = render();
    expect(wrapper.find('[data-testid="quant-equity"]').exists()).toBe(true);
    await wrapper.get('[data-testid="quant-tab-PSWAP"]').trigger('click');
    expect(wrapper.get('[data-testid="quant-tab-PSWAP"]').attributes('aria-selected')).toBe('true');
    const periods = wrapper.findAll('.quant-folds li');
    expect(periods).toHaveLength(4);
    expect(periods[0].get('strong').text()).toBe('+9.6%');
    expect(periods[0].text()).toContain('bots.quant.equity.trades {"count":10}');
    expect(periods[2].get('strong').text()).toBe('bots.quant.equity.idle');
    expect(periods[2].text()).not.toContain('bots.quant.equity.trades');
    const captions = wrapper.findAll('.quant-caption').map((caption) => caption.text());
    expect(captions).toContain('bots.quant.equity.caption {"symbol":"PSWAP"}');
  });

  it('never adds forms or the autopilot primary action to the page', () => {
    const wrapper = render();
    expect(wrapper.find('form').exists()).toBe(false);
    expect(wrapper.find('.autopilot-primary').exists()).toBe(false);
    wrapper.findAll('button').forEach((button) => expect(button.attributes('type')).toBe('button'));
  });
});

describe('QuantCommandCenter long sessions', () => {
  it('lets the user pick a session of up to 14 days and carries it into the review', async () => {
    const wrapper = render();
    expect(wrapper.get('[data-testid="quant-session-PSWAP-7"]').attributes('aria-checked')).toBe('true');
    await wrapper.get('[data-testid="quant-session-PSWAP-14"]').trigger('click');
    expect(wrapper.get('[data-testid="quant-session-DAI-14"]').attributes('aria-checked')).toBe('true');
    await wrapper.get('[data-testid="quant-live-PSWAP"]').trigger('click');
    await flushPromises();
    const [payload] = wrapper.emitted('live')![0] as [QuantDeployPayload];
    expect(payload.sessionDurationMs).toBe(14 * 86_400_000);
    expect(payload.cadence).toMatchObject({ episodes: 5, daysPerEpisode: 20.2 });
  });

  it('sets expectations for rare, multi-day trades', () => {
    const text = render().get('[data-testid="quant-cadence-PSWAP"]').text();
    expect(text).toContain('bots.quant.cadence.every {"days":20.2}');
    expect(text).toContain('bots.quant.cadence.holdDays {"min":1,"max":7}');
    expect(text).toContain('bots.quant.cadence.last');
  });

  it('highlights a market whose live rule is in the buy zone', async () => {
    const wrapper = render();
    const banner = wrapper.get('[data-testid="quant-banner"]');
    expect(banner.text()).toContain('bots.quant.banner.title {"symbol":"PSWAP"}');
    expect(banner.text()).toContain('"value":"-18.4%"');
    await wrapper.get('[data-testid="quant-banner-live"]').trigger('click');
    await flushPromises();
    expect(wrapper.emitted('live')).toHaveLength(1);
    setLoop({ signals: ref({}) });
    expect(render().find('[data-testid="quant-banner"]').exists()).toBe(false);
  });

  it('keeps the backdrop, panels, decorative overlays and badges static while the charts animate', () => {
    const wrapper = render();
    const surfaces = [
      wrapper.element,
      ...wrapper.element.querySelectorAll('.quant-heading, .quant-panel, .quant-market, .quant-badge'),
    ];
    expect(wrapper.findAll('.quant-grid .quant-panel')).toHaveLength(4);

    // Check the normal-motion rules too. jsdom does not run CSS animations or composite layers.
    const style = parse(centerSource).descriptor.styles[0];
    const effects: string[] = [];
    parseCss(compileString(style.content).css).walkRules((rule) => {
      if (rule.parent?.type === 'atrule' && rule.parent.name === 'keyframes') return;
      // Match the owning element too. The hero sweep and border were animated on pseudo-elements.
      const selector = rule.selector.replace(/::(?:before|after)\b/g, '');
      if (!surfaces.some((element) => element.matches(selector))) return;
      rule.walkDecls(/^(?:animation(?:-name)?|(?:-webkit-)?(?:backdrop-)?filter)$/, (decl) => {
        if (decl.value !== 'none') effects.push(`${rule.selector} ${decl}`);
      });
    });
    wrapper.unmount();
    expect(effects).toEqual([]);
  });

  it('pulses the entry gauge glow without changing SVG geometry', () => {
    const style = parse(gaugeSource).descriptor.styles[0];
    const properties = new Set<string>();
    parseCss(compileString(style.content).css).walkAtRules('keyframes', (frames) => {
      if (frames.params !== 'gauge-pulse') return;
      frames.walkDecls((decl) => {
        properties.add(decl.prop);
      });
    });
    expect([...properties]).toEqual(['opacity']);
  });

  it('reveals the market history once on arrival and leaves quiet or reduced-motion views complete', () => {
    const style = parse(centerSource).descriptor.styles[0];
    const traces: string[] = [];
    parseCss(compileString(style.content).css).walkRules((rule) => {
      if (!rule.selector.endsWith('.market-preview')) return;
      rule.walkDecls(/^animation/, (decl) => {
        const parent = rule.parent;
        if (parent?.type === 'atrule' && parent.name === 'media') {
          traces.push(`${parent.params} ${rule.selector} ${decl.prop} ${decl.value}`);
        }
      });
    });
    expect(traces).toEqual([
      '(prefers-reduced-motion: no-preference) .market-preview animation market-trace 850ms ease-out',
      '(prefers-reduced-motion: no-preference) .quant--calm .market-preview animation-duration 0s',
    ]);
  });

  it('keeps the page heading and setup visible during initial rendering and stage changes', () => {
    for (const source of [pageSource, autopilotSource]) {
      const style = parse(source).descriptor.styles[0];
      const effects: string[] = [];
      parseCss(compileString(style.content).css).walkRules((rule) => {
        if (!rule.selectors.some((s) => ['.bots-top', '.autopilot', '.autopilot-stage'].includes(s))) return;
        rule.walkDecls(/^(?:animation(?:-name)?|(?:-webkit-)?(?:backdrop-)?filter)$/, (decl) => {
          if (decl.value !== 'none') effects.push(rule.selector);
        });
      });
      expect(effects).toEqual([]);
    }
  });

  it('updates the status in place and keeps the same board through progress and completion', async () => {
    const status = ref('loading');
    const result = shallowRef<QuantLoopResult | null>(null);
    const start = vi.fn();
    setLoop({ status, result, start, signals: ref({}) });
    const wrapper = render({}, '', '<span class="token-loading" />');
    expect(wrapper.find('.quant-heading .quant-meta .token-loading').exists()).toBe(true);
    const slot = wrapper.get('.quant-heading .quant-meta').element;
    expect(wrapper.get('.quant-heading').classes()).toContain('quant-heading--running');
    const board = wrapper.getComponent({ name: 'QuantLattice' });
    const empty = board.props('fills');
    expect(wrapper.find('.quant-heading [role="progressbar"]').exists()).toBe(true);
    for (const stage of ['fees', 'running']) {
      status.value = stage;
      await wrapper.vm.$nextTick();
      expect(slot.contains(wrapper.get('[data-testid="quant-status"]').element)).toBe(true);
      expect(board.props('fills')).toBe(empty);
    }
    status.value = 'done';
    result.value = RESULT;
    await wrapper.vm.$nextTick();
    expect(slot.contains(wrapper.get('[data-testid="quant-close"]').element)).toBe(true);
    expect(wrapper.get('.quant-heading').classes()).not.toContain('quant-heading--running');
    expect(wrapper.find('[role="progressbar"]').exists()).toBe(false);
    expect(wrapper.getComponent({ name: 'QuantLattice' }).element).toBe(board.element);
    expect(start).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('settles ambient motion after a quiet minute and wakes on interaction', async () => {
    vi.useFakeTimers();
    try {
      const wrapper = render();
      const root = wrapper.get('[data-testid="quant-center"]');
      expect(root.classes()).not.toContain('quant--calm');
      vi.advanceTimersByTime(60_000);
      await wrapper.vm.$nextTick();
      expect(root.classes()).toContain('quant--calm');
      expect(root.attributes('style')).toContain('--quant-motion: paused');
      expect(wrapper.getComponent({ name: 'QuantAtlasMap' }).props('paused')).toBe(true);
      expect(wrapper.getComponent({ name: 'QuantLattice' }).props('paused')).toBe(true);
      document.dispatchEvent(new Event('pointerdown'));
      await wrapper.vm.$nextTick();
      expect(root.classes()).not.toContain('quant--calm');
      expect(root.attributes('style')).toContain('--quant-motion: running');
      wrapper.unmount();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('QuantCommandCenter result clarity', () => {
  afterEach(() => {
    FPNumber.DELIMITERS_CONFIG = { thousand: ',', decimal: '.' };
  });
  /** RESULT with PSWAP's price change replaced, to compare the bot with holding the token. */
  function withHolding(priceChangePercent: string): QuantLoopResult {
    const changed = JSON.parse(JSON.stringify(RESULT)) as QuantLoopResult;
    changed.markets.find((item) => item.asset.symbol === 'PSWAP')!.walkForward!.priceChangePercent = priceChangePercent;
    return changed;
  }

  it.each([
    ['-2.75', '-2,8%', 'down'],
    ['0.00', '0,0%', 'flat'],
    ['0.04', '+0,04%', 'up'],
    ['-0.01', '-0,01%', 'down'],
  ])('shows the recorded holding change %s even when hourly samples are unavailable', (value, text, direction) => {
    FPNumber.DELIMITERS_CONFIG = { thousand: '.', decimal: ',' };
    setLoop({ result: shallowRef(withHolding(value)) });
    const wrapper = render();
    const tab = wrapper.get('[data-testid="quant-tab-PSWAP"]');
    expect(tab.find('svg').exists()).toBe(false);
    expect(tab.get('.market-change').text()).toBe(text);
    expect(tab.get('.market-change').classes()).toContain(direction);
    expect(tab.attributes('aria-label')).toContain(text);
    expect(wrapper.find('[data-testid="quant-tab-XST"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('states the test period, what 10 XOR became and that results are in XOR', () => {
    const card = render().get('[data-testid="quant-market-PSWAP"]');
    expect(card.get('[data-testid="quant-test-PSWAP"]').text()).toContain('"days":100');
    expect(card.get('[data-testid="quant-return-PSWAP"]').text()).toBe('+43.5%');
    expect(card.get('[data-testid="quant-growth-PSWAP"]').text()).toBe(
      'bots.quant.test.growth {"start":"10","end":"14.35"}'
    );
    expect(card.get('[data-testid="quant-hold-PSWAP"]').text()).toBe('+60.0%');
    expect(card.get('[data-testid="quant-unit-PSWAP"]').text()).toBe(
      'bots.quant.test.unit {"symbol":"PSWAP"} bots.quant.test.holdBetter {"symbol":"PSWAP"}'
    );
  });

  it('says plainly when the bot did better than holding the token', () => {
    setLoop({ result: shallowRef(withHolding('-8.54')) });
    expect(render().get('[data-testid="quant-unit-PSWAP"]').text()).toBe(
      'bots.quant.test.unit {"symbol":"PSWAP"} bots.quant.test.botBetter {"symbol":"PSWAP"}'
    );
    setLoop({ result: shallowRef(withHolding('43.49')) });
    expect(render().get('[data-testid="quant-unit-PSWAP"]').text()).toBe('bots.quant.test.unit {"symbol":"PSWAP"}');
  });

  it('keeps the live check apart from the past test and explains it in one sentence', () => {
    const card = render().get('[data-testid="quant-market-PSWAP"]');
    expect(card.find('.quant-test .gauge').exists()).toBe(false);
    expect(card.find('.quant-now .gauge').exists()).toBe(true);
    expect(card.get('.quant-now').text()).toContain('bots.quant.now.title');
    expect(card.get('[data-testid="quant-signal-PSWAP"]').text()).toContain(
      'bots.quant.now.entry {"value":"-18.4%","window":48,"threshold":"-15%"}'
    );
  });

  it('explains a waiting rule with its buy trigger and a missing price with no numbers', () => {
    const observedAt = Date.UTC(2026, 9, 2, 10);
    setLoop({
      signals: ref({
        PSWAP: {
          state: 'neutral',
          observedAt,
          deviation: { value: '3.2', threshold: '-15', window: 48 },
          source: 'live',
        },
        DAI: { state: 'warmup', observedAt, deviation: null, source: 'live' },
      }),
    });
    const wrapper = render();
    expect(wrapper.get('[data-testid="quant-signal-PSWAP"]').text()).toContain(
      'bots.quant.now.neutralBelow {"value":"+3.2%","window":48,"threshold":"-15%"}'
    );
    expect(wrapper.get('[data-testid="quant-signal-DAI"]').text()).toContain('bots.quant.now.warmup');
  });

  it('warns when the chosen run is shorter than the tested time between buys', async () => {
    const wrapper = render();
    expect(wrapper.get('[data-testid="quant-session-note-PSWAP"]').text()).toBe(
      'bots.quant.session.note bots.quant.session.rare {"days":20,"count":7}'
    );
    const quick = JSON.parse(JSON.stringify(RESULT)) as QuantLoopResult;
    quick.markets.find((item) => item.asset.symbol === 'PSWAP')!.walkForward!.cadence.daysPerEpisode = 5;
    setLoop({ result: shallowRef(quick) });
    expect(render().get('[data-testid="quant-session-note-PSWAP"]').text()).toBe('bots.quant.session.note');
  });

  it('uses the app language decimal mark in every result', () => {
    FPNumber.DELIMITERS_CONFIG = { thousand: '.', decimal: ',' };
    const card = render().get('[data-testid="quant-market-PSWAP"]');
    expect(card.get('[data-testid="quant-return-PSWAP"]').text()).toBe('+43,5%');
    expect(card.get('[data-testid="quant-growth-PSWAP"]').text()).toContain('"end":"14,35"');
    expect(card.get('.gauge').text()).toContain('-18,4%');
  });
});

describe('QuantCommandCenter live-only markets', () => {
  const ETH: BotAsset = { address: '0xeth', symbol: 'ETH', decimals: 18 };
  const HOUR = 3_600_000;
  const START = Date.UTC(2026, 9, 11);
  const identity = { genesisHash: `0x${'7e'.repeat(32)}`, denominator: '100' };
  const closes = (last = '421.6') =>
    Array.from({ length: 48 }, (_value, index) => ({
      timestamp: START + index * HOUR,
      close: index === 47 ? last : '421.6',
    }));
  const liveMarket = (last?: string, stale = false) => ({
    asset: ETH,
    depth: { xor: '103.861388', token: '0.24634' },
    candles: closes(last),
    identity,
    observedAt: START + 48 * HOUR,
    stale,
  });
  /** The archive saw ETH as a sub-1-XOR pool; the live pool holds about 104 XOR now. */
  function setLive(last?: string, signals: Record<string, unknown> = {}, stale = false) {
    const result = { ...RESULT, markets: [...RESULT.markets, market(ETH, 'thin')] };
    setLoop({
      result: shallowRef(result),
      signals: ref(signals),
      live: shallowRef({ ETH: liveMarket(last, stale) }),
      depths: shallowRef({ XST: { xor: '14.15', token: '2327502370' } }),
      refreshLiveMarket: vi.fn(async () => liveMarket(last)),
    });
  }
  const renderLive = (props: Parameters<typeof render>[0] = {}) => render({ assets: [...ASSETS, ETH], ...props });

  it('shows a deep pool without a past test as a live-only bot, not as a pool too small', () => {
    setLive();
    const wrapper = renderLive();
    const cards = wrapper.findAll('.quant-market').map((card) => card.attributes('data-testid'));
    expect(cards).toEqual(['quant-market-PSWAP', 'quant-market-DAI', 'quant-market-ETH']);
    const card = wrapper.get('[data-testid="quant-market-ETH"]');
    expect(card.classes()).toContain('quant-market--live');
    expect(card.get('.quant-badge').text()).toBe('bots.quant.marketStatus.live');
    expect(card.get('[data-testid="quant-untested-ETH"]').text()).toContain('bots.quant.live.title');
    expect(card.get('[data-testid="quant-live-pool-ETH"]').text()).toBe(
      'bots.quant.live.pool {"xor":"104","token":"0.2463","symbol":"ETH"}'
    );
    expect(card.text()).toContain('bots.quant.live.note {"symbol":"ETH"}');
    expect(card.find('[data-testid="quant-return-ETH"]').exists()).toBe(false);
    // Only still-shallow pools stay under "Other markets", described with their live depth.
    const idle = wrapper.findAll('.quant-idle-item').map((item) => item.attributes('data-testid'));
    expect(idle).toEqual(['quant-market-VAL', 'quant-market-XST']);
    expect(wrapper.get('[data-testid="quant-market-XST"]').text()).toContain('bots.quant.thinNote {"depth":"14"}');
  });

  it('lets the user pick the dip and states the rule, order, costs and break-even floor', async () => {
    setLive();
    const card = renderLive().get('[data-testid="quant-market-ETH"]');
    expect(card.get('[data-testid="quant-live-dip-ETH-medium"]').attributes('aria-checked')).toBe('true');
    // The label says "drop", so the choices read 5%, 8% and 12% without a minus sign.
    expect(card.findAll('[data-testid^="quant-live-dip-ETH-"]').map((button) => button.text())).toEqual([
      '5%',
      '8%',
      '12%',
    ]);
    const rule = () =>
      card
        .get('.quant-rule')
        .findAll('dd')
        .map((item) => item.text());
    expect(rule()).toEqual([
      'bots.quant.rule.deviationBelow {"window":24,"value":"-8"}',
      'bots.quant.rule.deviationAbove {"window":24,"value":"+7"}',
    ]);
    // The pilot has one budget, so stacked buys stay bounded; there is no budget picker.
    expect(card.find('[data-testid^="quant-live-budget-ETH-"]').exists()).toBe(false);
    expect(card.get('[data-testid="quant-live-budget-note-ETH"]').text()).toBe(
      'bots.quant.budget {"total":"10","amount":"3","reserve":"2"}'
    );
    expect(card.get('[data-testid="quant-live-round-trip-ETH"]').text()).toBe(
      'bots.quant.live.roundTrip {"cost":"13.5"}'
    );
    expect(card.get('[data-testid="quant-live-break-even-ETH"]').text()).toBe('bots.quant.live.breakEven');
    expect(card.get('[data-testid="quant-live-costs-ETH"]').text()).toBe(
      'bots.quant.live.costs {"fee":"0.10","swap":"0.6"}'
    );
    await card.get('[data-testid="quant-live-dip-ETH-large"]').trigger('click');
    expect(card.get('[data-testid="quant-live-dip-ETH-large"]').attributes('aria-checked')).toBe('true');
    // A bigger dip needs less of a rise to cover the same round-trip cost.
    expect(rule()).toEqual([
      'bots.quant.rule.deviationBelow {"window":24,"value":"-12"}',
      'bots.quant.rule.deviationAbove {"window":24,"value":"+3"}',
    ]);
  });

  it('evaluates the chosen rule on live closes and highlights a buy after a large sale', () => {
    setLive('346');
    const wrapper = renderLive();
    expect(wrapper.get('[data-testid="quant-signal-ETH"]').text()).toContain('bots.quant.signal.entry');
    // No ready-made bot is in its buy zone, so the banner points at the live-only market.
    expect(wrapper.get('[data-testid="quant-banner"]').text()).toContain('bots.quant.banner.title {"symbol":"ETH"}');
    setLive('421.6');
    const calm = renderLive();
    expect(calm.get('[data-testid="quant-signal-ETH"]').text()).toContain('bots.quant.signal.neutral');
    expect(calm.find('[data-testid="quant-banner"]').exists()).toBe(false);
  });

  it('re-reads the pool, quotes the planned order and emits an untested template', async () => {
    setLive();
    const loadFees = vi.fn(async (_bot: BotDefinition) => FEES);
    const wrapper = renderLive({ loadFees });
    await wrapper.get('[data-testid="quant-session-ETH-3"]').trigger('click');
    await wrapper.get('[data-testid="quant-paper-ETH"]').trigger('click');
    await flushPromises();
    expect(mocks.loop.refreshLiveMarket).toHaveBeenCalledWith('ETH');
    const [paper] = wrapper.emitted('paper')![0] as [QuantDeployPayload];
    // The order did not change with the fresh fees, so one quote suffices.
    expect(loadFees).toHaveBeenCalledTimes(1);
    expect(loadFees.mock.calls[0][0]).toMatchObject({ strategy: { amount: '3' } });
    expect(paper.bot).toMatchObject({
      name: 'bots.quant.botName {"symbol":"ETH"}',
      assetOut: ETH,
      strategy: { kind: 'rules', amount: '3', exitFloor: 'break-even' },
      policy: { maxPriceImpactPercent: '5' },
    });
    expect(paper.research).toMatchObject({ source: 'live', validation: 'none', trades: 0, returnPercent: '0' });
    expect(paper.research.endAt).toBe(START + 47 * HOUR);
    expect(paper.denomination).toEqual(identity);
    expect(paper.sessionDurationMs).toBe(3 * 86_400_000);
    expect(paper.cadence).toEqual({ episodes: 0, daysPerEpisode: null, holdHours: null, lastEntryAt: null });
    await wrapper.get('[data-testid="quant-live-ETH"]').trigger('click');
    await flushPromises();
    expect((wrapper.emitted('live')![0] as [QuantDeployPayload])[0].research.source).toBe('live');
  });

  it('quotes again when fresh fees change the order, so the saved fees match the bot', async () => {
    setLive();
    // A doubled network fee moves the cheapest order from 3 to 4 XOR.
    const dearer = { ...FEES, networkFeeXor: '0.2', sellNetworkFeeXor: '0.2' };
    const loadFees = vi.fn(async (_bot: BotDefinition) => dearer);
    const wrapper = renderLive({ loadFees });
    await wrapper.get('[data-testid="quant-paper-ETH"]').trigger('click');
    await flushPromises();
    expect(loadFees.mock.calls.map(([bot]) => bot.strategy.amount)).toEqual(['3', '4']);
    const [paper] = wrapper.emitted('paper')![0] as [QuantDeployPayload];
    expect(paper.bot.strategy.amount).toBe('4');
    expect(paper.research.networkFeeXor).toBe('0.2');
  });

  it('stops a live-only review if a new study replaces its pool while quoting', async () => {
    setLive();
    const result = shallowRef({ ...RESULT, markets: [market(ETH, 'thin')] });
    mocks.loop.result = result;
    const wrapper = renderLive({
      loadFees: vi.fn(async () => {
        result.value = RESULT;
        return FEES;
      }),
    });
    await wrapper.get('[data-testid="quant-paper-ETH"]').trigger('click');
    await flushPromises();
    expect(wrapper.emitted('paper')).toBeUndefined();
  });

  it('keeps a stale or unreadable pool on the card but disables trading until fresh closes arrive', async () => {
    setLive(undefined, {}, true);
    const card = renderLive().get('[data-testid="quant-market-ETH"]');
    expect(card.get('[data-testid="quant-live-stale-ETH"]').text()).toBe('bots.quant.now.unavailable');
    expect(card.get('[data-testid="quant-paper-ETH"]').attributes('disabled')).toBeDefined();
    expect(card.get('[data-testid="quant-live-ETH"]').attributes('disabled')).toBeDefined();
    const result = { ...RESULT, markets: [...RESULT.markets, market(ETH, 'thin')] };
    setLoop({
      result: shallowRef(result),
      live: shallowRef({ ETH: { ...liveMarket(), candles: [] } }),
      refreshLiveMarket: vi.fn(),
    });
    const empty = renderLive().get('[data-testid="quant-market-ETH"]');
    expect(empty.get('[data-testid="quant-paper-ETH"]').attributes('disabled')).toBeDefined();
    expect(empty.get('[data-testid="quant-signal-ETH"]').text()).toContain('bots.quant.signal.unavailable');
  });

  it('shows a readable error and emits nothing when the re-read finds stale closes', async () => {
    setLive();
    (mocks.loop.refreshLiveMarket as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('bots.errors.stale'));
    const loadFees = vi.fn(async (_bot: BotDefinition) => FEES);
    const wrapper = renderLive({ loadFees });
    await wrapper.get('[data-testid="quant-live-ETH"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="quant-market-ETH"] .quant-error').text()).toBe('bots.errors.stale');
    expect(loadFees).not.toHaveBeenCalled();
    expect(wrapper.emitted('live')).toBeUndefined();
  });
});
