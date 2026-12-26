import { flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h, reactive, ref, shallowRef } from 'vue';
import { routeLocationKey } from 'vue-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DAI, XOR } from '@/lib/substrate/sdk/assets/consts';
import { decodeLabStudyHandoff } from '@/features/bot-trading/strategy-lab-handoff';
import QuantStudio from '@/features/bot-trading/components/quant/studio/QuantStudio.vue';
import {
  defaultStudioState,
  normalizeStudioState,
  studioCandidate,
  type StudioReplay,
  type StudioState,
} from '@/features/bot-trading/quant-studio';
import type { ResearchFeeSnapshot } from '@/features/bot-trading/research-fees';

// Public Lab links validate complete asset identifiers.
vi.mock('@/lib/substrate/sdk/assets/consts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/substrate/sdk/assets/consts')>()),
  XOR: { address: '0x0200000000000000000000000000000000000000000000000000000000000000', symbol: 'XOR', decimals: 18 },
  DAI: { address: '0x0200060000000000000000000000000000000000000000000000000000000000', symbol: 'DAI', decimals: 18 },
  VAL: { address: '0x0200040000000000000000000000000000000000000000000000000000000000', symbol: 'VAL', decimals: 18 },
}));

const mocks = vi.hoisted(() => ({ studio: null as unknown as Record<string, any> }));

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) => (values ? `${key} ${JSON.stringify(values)}` : key),
    language: { value: 'en' },
  }),
}));
vi.mock('@/features/bot-trading/useQuantStudio', () => ({ useQuantStudio: () => mocks.studio }));

const Stub = (name: string, emits: string[] = []) =>
  defineComponent({
    name,
    inheritAttrs: false,
    props: {
      landscape: null,
      selected: null,
      series: null,
      replay: null,
      replayCurrent: Boolean,
      recipe: null,
      values: null,
      axes: null,
      data: null,
      columns: null,
      rows: Number,
      current: Number,
      paused: Boolean,
      busy: Boolean,
      labels: null,
      describe: Function,
      formatX: Function,
    },
    emits,
    setup:
      (_props, { slots }) =>
      () =>
        h('div', { 'data-stub': name }, slots.tooltip?.({ x: 96, y: 15, row: 0 })),
  });
const TerrainStub = Stub('QuantTerrain', ['select', 'hover']);
const ChartStub = Stub('QuantSignalChart', ['change']);
const ParallelStub = Stub('QuantParallel', ['select', 'hover']);
const LinkStub = defineComponent({
  name: 'RouterLink',
  props: ['to'],
  setup:
    (props, { slots }) =>
    () =>
      h('a', { 'data-to': JSON.stringify(props.to) }, slots.default?.()),
});

const PSWAP = {
  address: '0x0200050000000000000000000000000000000000000000000000000000000000',
  symbol: 'PSWAP',
  decimals: 18,
};
const ASSETS = [{ address: XOR.address, symbol: 'XOR', decimals: 18 }, PSWAP];
const START = Date.UTC(2026, 2, 1);
const SPLIT = Date.UTC(2026, 5, 10);
const END = Date.UTC(2026, 8, 19);
const FEES = {
  networkFeeXor: '0.100020612589707326',
  swapFeePercent: '0.6',
  sellNetworkFeeXor: '0.100020612589707326',
  sellSwapFeePercent: '0.6',
  priceImpactPercent: '1',
  sellPriceImpactPercent: '1',
  assetInAddress: XOR.address,
  assetOutAddress: PSWAP.address,
  denominator: '100',
  queriedAt: END + 600_000,
  finalizedAt: END + 590_000,
  expiresAt: END + 900_000,
  blockNumber: 1,
  blockHash: `0x${'ab'.repeat(32)}`,
  genesisHash: `0x${'7e'.repeat(32)}`,
  endpoint: 'wss://ws.mof.sora.org',
  amountIn: '3',
  sellAmountIn: '100',
} as ResearchFeeSnapshot;

function replay(state: StudioState): StudioReplay {
  const half = (
    startAt: number,
    endAt: number,
    returnPercent: string,
    drawdownPercent: string,
    trades: number,
    holdPercent: string
  ) => ({
    startAt,
    endAt,
    returnPercent,
    drawdownPercent,
    trades,
    fills: [],
    equity: [{ timestamp: startAt, value: '10' }],
    maxImpactPercent: '4.00',
    holdPercent,
  });
  return {
    candidate: studioCandidate(state),
    splitAt: SPLIT,
    first: half(START, SPLIT - 3_600_000, '62.62', '50.91', 69, '20.50'),
    second: half(SPLIT, END, '-18.41', '28.67', 38, '60.04'),
    cadence: { episodes: 7, daysPerEpisode: 14.4, holdHours: { min: 20, max: 540 }, lastEntryAt: SPLIT },
    latestClose: '0.0001',
  };
}

function fakeStudio(state = defaultStudioState('dip')) {
  return {
    status: ref('ready'),
    error: ref(''),
    jobError: ref(''),
    info: shallowRef({
      genesisHash: FEES.genesisHash,
      denominator: '100',
      startAt: START,
      endAt: END,
      hours: 4851,
      splitAt: SPLIT,
      markets: [
        { symbol: 'PSWAP', address: PSWAP.address, decimals: 18, medianXorDepth: 56.55, tradable: true },
        { symbol: 'ETH', address: '0xeth', decimals: 18, medianXorDepth: 0.83, tradable: false },
      ],
    }),
    fees: shallowRef(FEES),
    costs: shallowRef({ networkFeeXor: FEES.networkFeeXor, swapFeePercent: '0.6', slippagePercent: '0.5' }),
    market: ref('PSWAP'),
    smartMarket: ref(false),
    state: shallowRef(state),
    landscape: shallowRef(null),
    grid: shallowRef({
      recipe: state.recipe,
      columns: ['window', 'buy', 'sell', 'amount', 'first', 'second', 'maxDrop', 'holding', 'trades'],
      rows: 2,
      data: Float32Array.from([24, 10, 5, 2, 0.1, 0.2, 0.3, 0.4, 10, 48, 15, 10, 3, 0.6, 0.18, 0.5, 0.9, 107]),
    }),
    series: shallowRef(null),
    replay: shallowRef(replay(state)),
    reviewReplay: vi.fn(async () => replay(state)),
    pending: reactive({ landscape: false, grid: false, series: false, replay: false, probe: false }),
    probeResult: shallowRef<{ key: string; replay: StudioReplay } | null>(null),
    probeKey: (target: StudioState) => JSON.stringify(normalizeStudioState(target)),
    probe: vi.fn(),
    start: vi.fn(),
    retry: vi.fn(),
    setMarket: vi.fn(),
    setRecipe: vi.fn(),
    setValues: vi.fn(),
    applyLink: vi.fn(() => true),
    dispose: vi.fn(),
  };
}

function render(options: { loadFees?: ReturnType<typeof vi.fn>; route?: unknown; busy?: boolean } = {}) {
  return mount(QuantStudio, {
    props: { assets: ASSETS, loadFees: options.loadFees ?? vi.fn(async () => FEES), busy: options.busy ?? false },
    global: {
      stubs: {
        QuantTerrain: TerrainStub,
        QuantSignalChart: ChartStub,
        QuantParallel: ParallelStub,
        RouterLink: LinkStub,
      },
      provide: options.route ? { [routeLocationKey as symbol]: options.route } : {},
    },
  });
}

beforeEach(() => {
  mocks.studio = fakeStudio();
  vi.stubGlobal(
    'requestAnimationFrame',
    vi.fn(() => 1)
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('QuantStudio', () => {
  it('starts loading on mount and explains the four steps in plain words', () => {
    const wrapper = render();
    expect(mocks.studio.start).toHaveBeenCalledTimes(1);
    expect(wrapper.findAll('[data-testid="studio-steps"] li')).toHaveLength(4);
    expect(wrapper.text()).toContain('bots.studio.title');
    expect(wrapper.text()).toContain('bots.studio.recipes.dip.idea');
  });

  it('lets users pick a deep enough market and any idea', async () => {
    const wrapper = render();
    expect(wrapper.get('[data-testid="studio-market-ETH"]').attributes('disabled')).toBeDefined();
    expect(wrapper.get('[data-testid="studio-market-PSWAP"]').attributes('aria-checked')).toBe('true');
    await wrapper.get('[data-testid="studio-market-PSWAP"]').trigger('click');
    expect(mocks.studio.setMarket).toHaveBeenCalledWith('PSWAP');
    expect(wrapper.findAll('.studio-recipe')).toHaveLength(34);
    expect(wrapper.find('[data-testid="studio-recipe-smart"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="studio-recipe-super-smart"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="studio-recipe-super-smart-flex"]').exists()).toBe(false);
    for (const recipe of wrapper.findAll('.studio-recipe')) expect(recipe.get('path').attributes('d')).toMatch(/^M/);
    await wrapper.get('[data-testid="studio-recipe-oversold"]').trigger('click');
    expect(mocks.studio.setRecipe).toHaveBeenCalledWith('oversold');
    // New ideas are marked as such.
    expect(wrapper.get('[data-testid="studio-recipe-oversold"]').text()).toContain('bots.studio.newIdea');
    expect(wrapper.get('[data-testid="studio-recipe-dip"]').text()).not.toContain('bots.studio.newIdea');
  });

  it('offers only current Smart first and shows its complete terms on eligible DAI', async () => {
    mocks.studio = fakeStudio(defaultStudioState('super-smart-flex'));
    mocks.studio.info.value.markets.push({ ...DAI, tradable: true });
    mocks.studio.market.value = 'DAI';
    mocks.studio.smartMarket.value = true;
    const wrapper = render();
    await wrapper.setProps({ assets: [...ASSETS, DAI] });
    const ideas = wrapper.findAll('.studio-recipe');
    expect(ideas).toHaveLength(35);
    expect(ideas[0].attributes('data-testid')).toBe('studio-recipe-super-smart-flex');
    expect(ideas[0].text()).toContain('bots.studio.recipes.super-smart-flex.name');
    expect(ideas[0].attributes('aria-checked')).toBe('true');
    expect(ideas[0].get('path').attributes('d')).toMatch(/^M/);
    expect(wrapper.find('[data-testid="studio-recipe-smart"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="studio-recipe-super-smart"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="studio-dynamic-range"]').text()).toContain('bots.studio.dynamicRange');
    const terms = wrapper.get('[data-testid="studio-idea"]').text();
    expect(terms).toContain('bots.studio.smartTwentyTwoTarget');
    expect(terms).toContain('bots.studio.smartTwelveRisk');
    expect(terms).not.toContain('bots.studio.smartFifteenTarget');
    expect(terms).not.toContain('bots.studio.smartFifteenSales');
    expect(terms).not.toContain('bots.studio.smartTwelveTarget');
    expect(terms).not.toContain('bots.studio.smartTwelveSales');
    expect(terms).not.toContain('bots.studio.smartElevenTarget');
    expect(terms).not.toContain('bots.studio.smartNineTarget');
    expect(terms).not.toContain('bots.studio.smartNineOpeningTarget');
    expect(terms).toContain('bots.studio.smartTenLiquidity');
    expect(terms).toContain('bots.studio.smartElevenRisk');
    expect(terms).toContain('bots.studio.smartTwentyTwoSales');
    expect(terms).not.toContain('bots.studio.orbitRisk');
    expect(terms).not.toContain('bots.studio.orbitRecoveryTarget');
    expect(wrapper.get('[data-testid="studio-paper-duration"]').text()).toContain(
      'bots.quant.consent.sessionDays {"count":14}'
    );
    expect(wrapper.find('[data-testid="studio-lab"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="studio-paper"]').attributes('disabled')).toBeUndefined();
  });

  it.each([
    ['two-way', 'quoteTarget'],
    ['rebound-target', 'quoteTarget'],
    ['recovery-range', 'recoveryTarget'],
    ['recovery-swing', 'recoveryTarget'],
    ['quiet-range', 'reboundTarget'],
    ['quiet-swing', 'reboundTarget'],
    ['rebound-range', 'reboundTarget'],
    ['rebound-swing', 'reboundTarget'],
    ['momentum-range', 'momentumTarget'],
    ['momentum-swing', 'momentumTarget'],
    ['reserve-range', 'reserveTarget'],
    ['reserve-swing', 'reserveTarget'],
    ['session-pulse', 'sessionTarget'],
    ['session-swing', 'sessionTarget'],
    ['swing-return', 'swingReturnTarget'],
    ['swing-premium', 'swingPremiumTarget'],
    ['range-switch', 'rangeSwitchTarget'],
    ['active-range', 'activeRangeTarget'],
  ] as const)('explains %s with its quote guard intact', (id, key) => {
    mocks.studio = fakeStudio(defaultStudioState(id));
    const wrapper = render();
    const idea = wrapper.get('[data-testid="studio-idea"]').text();
    expect(idea).toContain('bots.studio.' + key);
    expect(wrapper.get('[data-testid="studio-paper-duration"]').text()).toContain(
      'bots.quant.consent.sessionDays {"count":14}'
    );
    expect(idea).not.toContain('bots.studio.costGuard');
    expect(idea).not.toContain('bots.studio.lotCost');
    expect(wrapper.find('[data-testid="studio-lab"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="studio-paper"]').attributes('disabled')).toBeUndefined();
    expect(wrapper.text().includes('bots.quant.rule.momentumAbove')).toBe(id === 'rebound-target');
  });

  it.each(['exhaustion', 'turn', 'base', 'daily', 'patient'] as const)(
    'explains the cost guard for %s and omits the rules-only link',
    (id) => {
      mocks.studio = fakeStudio(defaultStudioState(id));
      const wrapper = render();
      expect(wrapper.find('[data-testid="studio-paper-duration"]').exists()).toBe(false);
      expect(wrapper.get('[data-testid="studio-idea"]').text()).toContain('bots.studio.costGuard');
      expect(wrapper.get('[data-testid="studio-idea"]').text().includes('bots.studio.lotCost')).toBe(
        id === 'daily' || id === 'patient'
      );
      expect(wrapper.find('[data-testid="studio-lab"]').exists()).toBe(false);
      expect(wrapper.get('[data-testid="studio-paper"]').attributes('disabled')).toBeUndefined();
      expect(wrapper.text()).toContain('bots.quant.rule.momentumAbove {"window":12,"value":"+15"}');
    }
  );

  it('prints exact results for both halves with the holding comparison, drop, trades and cadence', () => {
    const wrapper = render();
    expect(wrapper.get('[data-testid="studio-first"]').text()).toBe('+62.6%');
    expect(wrapper.get('[data-testid="studio-first"]').classes()).toContain('up');
    expect(wrapper.get('[data-testid="studio-second"]').text()).toBe('-18.4%');
    expect(wrapper.get('[data-testid="studio-second"]').classes()).toContain('down');
    expect(wrapper.text()).toContain('bots.quant.priceChange {"symbol":"PSWAP"} +60.0%');
    expect(wrapper.get('[data-testid="studio-drop"]').text()).toBe('50.91%');
    expect(wrapper.get('[data-testid="studio-trades"]').text()).toBe('107');
    expect(wrapper.get('[data-testid="studio-cadence"]').text()).toContain('bots.quant.cadence.every {"days":14.4}');
    expect(wrapper.text()).toContain('bots.quant.rule.deviationBelow {"window":48,"value":"-15"}');
    expect(wrapper.text()).toContain('bots.quant.rule.deviationAbove {"window":48,"value":"+10"}');
  });

  it('describes the newer conditions and any-of sell groups in words', () => {
    mocks.studio = fakeStudio(defaultStudioState('oversold'));
    expect(render().text()).toContain('bots.studio.rule.rsiBelow {"window":12,"value":"20"}');
    mocks.studio = fakeStudio(defaultStudioState('rebound'));
    const rebound = render().text();
    expect(rebound).toContain('bots.studio.rule.sellAny');
    expect(rebound).toContain('bots.quant.rule.momentumAbove {"window":6,"value":"+15"}');
    mocks.studio = fakeStudio(defaultStudioState('rare-drop'));
    expect(render().text()).toContain('bots.studio.rule.quantileBelow {"window":168,"percentile":2}');
  });

  it('turns every control into a snapped setting change', async () => {
    const wrapper = render();
    const range = wrapper.get('[data-testid="studio-param-buy"]');
    (range.element as HTMLInputElement).value = '6';
    await range.trigger('input');
    expect(mocks.studio.setValues).toHaveBeenLastCalledWith({ buy: 20 });
    await wrapper.get('[data-testid="studio-param-amount-2"]').trigger('click');
    expect(mocks.studio.setValues).toHaveBeenLastCalledWith({ amount: 2 });
    wrapper.getComponent(TerrainStub).vm.$emit('select', { x: 96, y: 25 });
    expect(mocks.studio.setValues).toHaveBeenLastCalledWith({ window: 96, buy: 25 });
    wrapper.getComponent(ChartStub).vm.$emit('change', { sell: 15 });
    expect(mocks.studio.setValues).toHaveBeenLastCalledWith({ sell: 15 });
    wrapper.getComponent(ParallelStub).vm.$emit('select', 0);
    expect(mocks.studio.setValues).toHaveBeenLastCalledWith({ window: 24, buy: 10, sell: 5, amount: 2 });
    // The current choice is found in the grid.
    expect(wrapper.getComponent(ParallelStub).props('current')).toBe(1);
  });

  it('asks for exact tooltip numbers on hover and shows them once they match', async () => {
    const wrapper = render();
    wrapper.getComponent(TerrainStub).vm.$emit('hover', { x: 96, y: 15 });
    const hovered = normalizeStudioState({ recipe: 'dip', values: { ...mocks.studio.state.value.values, window: 96 } });
    expect(mocks.studio.probe).toHaveBeenCalledWith(hovered);
    expect(wrapper.get('[data-stub="QuantTerrain"]').text()).toContain('bots.studio.calculating');
    mocks.studio.probeResult.value = { key: mocks.studio.probeKey(hovered), replay: replay(hovered) };
    await flushPromises();
    expect(wrapper.get('[data-stub="QuantTerrain"]').text()).toContain('+62.6%');
    wrapper.getComponent(ParallelStub).vm.$emit('hover', 0);
    expect(mocks.studio.probe).toHaveBeenLastCalledWith(
      normalizeStudioState({ recipe: 'dip', values: { window: 24, buy: 10, sell: 5, amount: 2 } })
    );
  });

  it('opens the exact market, sizing, rules and archive window in the Strategy Lab without fee authority', () => {
    const wrapper = render();
    const to = JSON.parse(wrapper.get('[data-testid="studio-lab"]').attributes('data-to')!);
    expect(to.params).toEqual({ section: 'lab' });
    expect(Object.keys(to.query)).toEqual(['study']);
    const draft = decodeLabStudyHandoff(to.query.study)!;
    expect(draft.rules).toEqual(studioCandidate(mocks.studio.state.value).rules);
    expect(draft.input).toEqual(ASSETS[0]);
    expect(draft.output).toEqual(PSWAP);
    expect(draft.settings).toMatchObject({
      capital: '10',
      tradePercent: 30,
      feeBudgetXor: '2',
      slippagePercent: '0.5',
      intervalBlocks: 600,
      validation: 'holdout',
      trainPercent: 50,
      historyStartAt: START,
      historyEndAt: END,
    });
    expect(draft.amount).toBe('3');
    expect(draft.identity).toEqual({ genesisHash: FEES.genesisHash, denominator: '100' });
    expect(JSON.stringify(draft)).not.toContain('networkFeeXor');
  });

  it('does not offer a Lab link when the selected market metadata is unavailable or mismatched', async () => {
    const wrapper = render();
    await wrapper.setProps({ assets: [ASSETS[0], { ...PSWAP, decimals: 6 }] });
    expect(wrapper.find('[data-testid="studio-lab"]').exists()).toBe(false);
    await wrapper.setProps({ assets: [ASSETS[0]] });
    expect(wrapper.find('[data-testid="studio-lab"]').exists()).toBe(false);
  });

  it('observes fresh fees and hands a reviewed paper template to the page', async () => {
    vi.setSystemTime(FEES.queriedAt);
    const loadFees = vi.fn(async () => FEES);
    const wrapper = render({ loadFees });
    await wrapper.get('[data-testid="studio-paper"]').trigger('click');
    await flushPromises();
    expect(loadFees).toHaveBeenCalledWith(expect.objectContaining({ mode: 'paper' }), { slippagePercent: '0.5' });
    const payload = wrapper.emitted('paper')?.[0]?.[0] as Record<string, any>;
    expect(payload.bot.strategy.rules).toEqual(studioCandidate(defaultStudioState('dip')).rules);
    expect(payload.research.validation).toBe('holdout');
    expect(payload.denomination).toEqual({ genesisHash: FEES.genesisHash, denominator: '100' });
  });

  const daiFees = {
    ...FEES,
    assetOutAddress: DAI.address,
    dexId: 0,
    sellDexId: 0,
    route: [XOR.address, DAI.address],
    sellRoute: [DAI.address, XOR.address],
    amountIn: '2',
    amountOut: '100',
    sellAmountOut: '1.9',
    sellNetworkFeeXor: '0.15',
  };

  it.each(['smart', 'super-smart', 'super-smart-flex'] as const)(
    'shows repriced %s results before saving a changed sell fee',
    async (id) => {
      vi.setSystemTime(FEES.queriedAt);
      const state = defaultStudioState(id);
      mocks.studio = fakeStudio(state);
      mocks.studio.info.value.markets.push({ ...DAI, tradable: true });
      mocks.studio.market.value = 'DAI';
      mocks.studio.smartMarket.value = true;
      const repriced = replay(state);
      repriced.second.trades = 4;
      repriced.second.returnPercent = '-2.19';
      mocks.studio.reviewReplay.mockResolvedValue(repriced);
      const fees = { ...daiFees, amountIn: id === 'super-smart-flex' ? '3' : '2' };
      const loadFees = vi.fn(async () => fees);
      const wrapper = render({ loadFees });
      await wrapper.setProps({ assets: [...ASSETS, DAI] });
      const button = wrapper.get('[data-testid="studio-paper"]');
      await button.trigger('click');
      await flushPromises();
      expect(mocks.studio.reviewReplay).toHaveBeenCalledWith(fees);
      expect(wrapper.emitted('paper')).toBeUndefined();
      expect(wrapper.get('[data-testid="studio-trades"]').text()).toBe('73');
      expect(wrapper.get('[data-testid="studio-review"]').text()).toContain('bots.lab.createBotNote');
      expect(wrapper.get('[data-testid="studio-disclaimer"]').text()).toContain('0.15');
      await button.trigger('click');
      await flushPromises();
      expect(loadFees).toHaveBeenCalledOnce();
      expect(wrapper.emitted('paper')?.[0][0]).toMatchObject({
        bot: { mode: 'paper', strategy: { quotePolicy: id === 'super-smart-flex' ? 'smart-v22' : id } },
        research: { sellNetworkFeeXor: '0.15', trades: 4, returnPercent: '-2.19' },
      });
      wrapper.unmount();
    }
  );

  it('refuses a Dynamic replay from an earlier policy even if its link and order match', async () => {
    vi.setSystemTime(FEES.queriedAt);
    const state = defaultStudioState('super-smart-flex');
    mocks.studio = fakeStudio(state);
    mocks.studio.info.value.markets.push({ ...DAI, tradable: true });
    mocks.studio.market.value = 'DAI';
    mocks.studio.smartMarket.value = true;
    const stale = replay(state);
    stale.candidate.quotePolicy = 'super-smart-pulse';
    mocks.studio.reviewReplay.mockResolvedValue(stale);
    const wrapper = render({ loadFees: vi.fn(async () => ({ ...daiFees, amountIn: '3' })) });
    await wrapper.setProps({ assets: [...ASSETS, DAI] });
    const button = wrapper.get('[data-testid="studio-paper"]');
    await button.trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('bots.errors.stale');
    expect(wrapper.find('[data-testid="studio-review"]').exists()).toBe(false);
    expect(wrapper.emitted('paper')).toBeUndefined();
    mocks.studio.replay.value = stale;
    await wrapper.vm.$nextTick();
    expect(button.attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });

  it('drops a stale Super Smart review and rejects a quote for an unrelated return path', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(FEES.queriedAt);
    mocks.studio = fakeStudio(defaultStudioState('super-smart'));
    mocks.studio.info.value.markets.push({ ...DAI, tradable: true });
    mocks.studio.market.value = 'DAI';
    mocks.studio.smartMarket.value = true;
    const loadFees = vi
      .fn()
      .mockResolvedValueOnce(daiFees)
      .mockResolvedValueOnce({
        ...daiFees,
        sellRoute: [PSWAP.address, XOR.address],
        queriedAt: daiFees.expiresAt,
        expiresAt: daiFees.expiresAt + 60000,
      });
    const wrapper = render({ loadFees });
    await wrapper.setProps({ assets: [...ASSETS, DAI] });
    const button = wrapper.get('[data-testid="studio-paper"]');
    await button.trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="studio-review"]').exists()).toBe(true);
    await vi.advanceTimersByTimeAsync(daiFees.expiresAt - daiFees.queriedAt);
    expect(wrapper.find('[data-testid="studio-review"]').exists()).toBe(false);
    await button.trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('bots.errors.stale');
    expect(mocks.studio.reviewReplay).toHaveBeenCalledOnce();
    expect(wrapper.emitted('paper')).toBeUndefined();
    wrapper.unmount();
  });

  it('discards a superseded round-trip quote even after restoring the same recipe and requesting again', async () => {
    vi.setSystemTime(FEES.queriedAt);
    const state = defaultStudioState('turn');
    mocks.studio = fakeStudio(state);
    const old = Promise.withResolvers<ResearchFeeSnapshot>();
    const current = Promise.withResolvers<ResearchFeeSnapshot>();
    const wrapper = render({ loadFees: vi.fn().mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise) });
    const button = wrapper.get('[data-testid="studio-paper"]');
    await button.trigger('click');
    mocks.studio.state.value = defaultStudioState('base');
    mocks.studio.state.value = state;
    await wrapper.vm.$nextTick();
    await button.trigger('click');
    old.resolve({ ...FEES, amountIn: '2' });
    await flushPromises();
    expect(wrapper.emitted('paper')).toBeUndefined();
    expect(button.attributes('disabled')).toBeDefined();
    current.resolve({ ...FEES, amountIn: '2', blockNumber: 2 });
    await flushPromises();
    expect(wrapper.emitted('paper')).toHaveLength(1);
    expect(wrapper.emitted('paper')?.[0][0]).toMatchObject({
      bot: { strategy: { positionMode: 'round-trip', amount: '2' } },
      research: { feeObservation: { blockNumber: 2 } },
    });
  });

  it('waits for a replay of the new market when its recipe and amount match the old result', async () => {
    vi.setSystemTime(FEES.queriedAt);
    const state = defaultStudioState('exhaustion');
    mocks.studio = fakeStudio(state);
    mocks.studio.info.value.markets.push({ ...DAI, tradable: true });
    const quote = Promise.withResolvers<ResearchFeeSnapshot>();
    const wrapper = render({ loadFees: vi.fn(() => quote.promise) });
    await wrapper.setProps({ assets: [...ASSETS, DAI] });
    const button = wrapper.get('[data-testid="studio-paper"]');
    await button.trigger('click');
    mocks.studio.market.value = 'DAI';
    quote.resolve({ ...FEES, amountIn: '2' });
    await flushPromises();
    expect(wrapper.emitted('paper')).toBeUndefined();
    expect(button.attributes('disabled')).toBeDefined();
    mocks.studio.replay.value = replay(state);
    await wrapper.vm.$nextTick();
    expect(button.attributes('disabled')).toBeUndefined();
  });

  it.each(['study', 'replay', 'busy', 'unmount'])('ignores late fee results after %s changes', async (change) => {
    vi.setSystemTime(FEES.queriedAt);
    const state = defaultStudioState('base');
    mocks.studio = fakeStudio(state);
    const quote = Promise.withResolvers<ResearchFeeSnapshot>();
    const wrapper = render({ loadFees: vi.fn(() => quote.promise) });
    await wrapper.get('[data-testid="studio-paper"]').trigger('click');
    if (change === 'study') mocks.studio.info.value = { ...mocks.studio.info.value };
    if (change === 'replay') mocks.studio.replay.value = replay(state);
    if (change === 'busy') await wrapper.setProps({ busy: true });
    if (change === 'unmount') wrapper.unmount();
    quote.resolve({ ...FEES, amountIn: '2' });
    await flushPromises();
    expect(wrapper.emitted('paper')).toBeUndefined();
  });

  it.each([
    { amountIn: '3' },
    { assetOutAddress: DAI.address },
    { expiresAt: FEES.queriedAt },
    { denominator: '10' },
    { finalizedAt: END - 1 },
  ])('rejects stale or mismatched round-trip fee evidence %o', async (patch) => {
    vi.setSystemTime(FEES.queriedAt);
    mocks.studio = fakeStudio(defaultStudioState('turn'));
    const wrapper = render({ loadFees: vi.fn(async () => ({ ...FEES, amountIn: '2', ...patch })) });
    await wrapper.get('[data-testid="studio-paper"]').trigger('click');
    await flushPromises();
    expect(wrapper.emitted('paper')).toBeUndefined();
    expect(wrapper.get('[role="alert"]').text()).toBe('bots.errors.stale');
  });

  it('rejects a fresh fee quote for an archive that expired while the tab was suspended', async () => {
    const now = FEES.queriedAt + 3_600_000;
    vi.setSystemTime(now);
    mocks.studio = fakeStudio(defaultStudioState('base'));
    const fees = { ...FEES, amountIn: '2', queriedAt: now, finalizedAt: now, expiresAt: now + 300_000 };
    const wrapper = render({ loadFees: vi.fn(async () => fees) });
    await wrapper.get('[data-testid="studio-paper"]').trigger('click');
    await flushPromises();
    expect(wrapper.emitted('paper')).toBeUndefined();
    expect(wrapper.get('[role="alert"]').text()).toBe('bots.errors.stale');
  });

  it('blocks paper trading while results are stale or the page is busy, and reports fee failures', async () => {
    mocks.studio.pending.replay = true;
    expect(render().get('[data-testid="studio-paper"]').attributes('disabled')).toBeDefined();
    mocks.studio = fakeStudio();
    expect(render({ busy: true }).get('[data-testid="studio-paper"]').attributes('disabled')).toBeDefined();
    mocks.studio = fakeStudio();
    const failing = render({ loadFees: vi.fn().mockRejectedValue(new Error('bots.errors.quote')) });
    await failing.get('[data-testid="studio-paper"]').trigger('click');
    await flushPromises();
    expect(failing.get('[role="alert"]').text()).toBe('bots.errors.quote');
    expect(failing.emitted('paper')).toBeUndefined();
  });

  it('shows loading and error states with a retry', async () => {
    mocks.studio.status.value = 'fees';
    expect(render().get('[data-testid="studio-status"]').text()).toContain('bots.quant.status.fees');
    mocks.studio = fakeStudio();
    mocks.studio.status.value = 'error';
    const wrapper = render();
    await wrapper.get('[data-testid="studio-retry"]').trigger('click');
    expect(mocks.studio.retry).toHaveBeenCalled();
  });

  it('opens a deep link from the bots page', () => {
    render({ route: reactive({ query: { studio: 'PSWAP~dip~96_20_10~2' } }) });
    expect(mocks.studio.applyLink).toHaveBeenCalledWith('PSWAP~dip~96_20_10~2');
  });

  it('settles every view after a quiet minute', async () => {
    vi.useFakeTimers();
    const wrapper = render();
    expect(wrapper.getComponent(TerrainStub).props('paused')).toBe(false);
    vi.advanceTimersByTime(60_000);
    await wrapper.vm.$nextTick();
    expect(wrapper.getComponent(TerrainStub).props('paused')).toBe(true);
    expect(wrapper.getComponent(ChartStub).props('paused')).toBe(true);
    document.dispatchEvent(new Event('pointerdown'));
    await wrapper.vm.$nextTick();
    expect(wrapper.getComponent(ParallelStub).props('paused')).toBe(false);
    wrapper.unmount();
  });
});
