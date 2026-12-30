import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { nextTick, reactive } from 'vue';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';

import PriceChartWidget from '@/components/shared/Widget/PriceChart.vue';
import { FPNumber } from '@/lib/substrate/sdk';

import type { AccountAsset } from '@/lib/substrate/sdk/assets/types';
import type { RequestMethod, RequestSubscription, SnapshotItem } from '@/types/chart';

const { fetchHistory } = vi.hoisted(() => ({ fetchHistory: vi.fn() }));
const store = reactive({
  currency: null,
  currencies: [],
  exchangeRate: 1,
  isLoggedIn: false,
  address: 'alice',
  soraNetwork: 'Prod',
  indexerType: 'polkaswap',
  indexers: { polkaswap: { endpoint: 'ready' } },
});

vi.mock('@/stores/wallet', () => ({ useWalletStore: () => store }));
vi.mock('@/stores/settings', () => ({ useSettingsStore: () => store }));
vi.mock('@/indexer/queries/asset/tradeHistory', () => ({ fetchChartHistory: fetchHistory }));
vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({ t: (key: string) => key, formatDate: String }),
}));
vi.mock('@/lib/echarts/component', () => ({
  default: {
    name: 'VChart',
    props: ['option'],
    emits: ['datazoom', 'zr:mousewheel'],
    methods: { dispatchAction: vi.fn() },
    template: '<div />',
  },
}));
vi.mock('@/components/shared/Widget/Base.vue', () => ({
  default: { template: '<section><slot name="title" /><slot name="filters" /><slot name="types" /><slot /></section>' },
}));
vi.mock('@/components/shared/Chart/ChartSkeleton.vue', () => ({
  default: {
    name: 'ChartSkeleton',
    props: ['loading', 'isEmpty', 'isError'],
    emits: ['retry'],
    template: '<div><slot /></div>',
  },
}));
vi.mock('@/components/shared/Button/SvgIconButton/SvgIconButton.vue', () => ({
  default: { name: 'SvgIconButton', template: '<button />' },
}));
vi.mock('@/components/shared/Stats/StatsFilter.vue', () => ({
  default: {
    name: 'StatsFilter',
    props: ['filters', 'modelValue'],
    emits: ['update:model-value'],
    template: '<select />',
  },
}));
vi.mock('@/components/shared/TokensRow.vue', () => ({ default: { template: '<div />' } }));
vi.mock('@/components/shared/PriceChange.vue', () => ({ default: { template: '<span />' } }));
vi.mock('@/lib/soraneo-wallet/src/components/FormattedAmount.vue', () => ({
  default: {
    name: 'FormattedAmount',
    props: ['value', 'assetSymbol'],
    template: '<span>{{ value }} {{ assetSymbol }}</span>',
  },
}));

const time = Date.UTC(2023, 9, 10);
const step = 300_000;
const asset = (address: string, symbol = address.toUpperCase()) => ({ address, symbol, decimals: 18 }) as AccountAsset;
const pair = { baseAsset: asset('a'), quoteAsset: asset('b'), isAvailable: true };
const book = { ...pair, requestEntityId: '0-a-b' };
const snapshot = (timestamp = time, price: SnapshotItem['price'] = [1, 2, 1, 3]): SnapshotItem => ({
  timestamp,
  price,
  volume: 10,
});

/** Model one connection page, including invalid cursors supplied by pagination tests. */
function page(nodes: SnapshotItem[], endCursor?: string) {
  return {
    totalCount: nodes.length,
    pageInfo: {
      hasNextPage: endCursor !== undefined,
      endCursor: endCursor ?? '',
      hasPreviousPage: false,
      startCursor: '',
    },
    edges: nodes.map((node, i) => ({ node, cursor: String(i) })),
  };
}

type Overrides = {
  baseAsset?: AccountAsset;
  quoteAsset?: AccountAsset;
  isAvailable?: boolean;
  requestEntityId?: string;
  requestSubscription?: RequestSubscription;
};

/** Use the real widget and inspect its rendered ECharts options and loading state. */
function mountChart(requestMethod: RequestMethod, props: Overrides = {}) {
  return mount(PriceChartWidget, {
    props: { baseAsset: asset('xor'), requestMethod, ...props },
    global: { stubs: { 's-button': { template: '<button class="reverse" />' }, 's-tooltip': true, 's-icon': true } },
  });
}

const rows = (wrapper: VueWrapper) => wrapper.getComponent({ name: 'VChart' }).props('option').dataset.source;
const skeleton = (wrapper: VueWrapper) => wrapper.getComponent({ name: 'ChartSkeleton' });

/** Wait for the source watcher, debounced read and the resulting render. */
async function flushChartDebounce() {
  await nextTick();
  await vi.advanceTimersByTimeAsync(600);
  await flushPromises();
}

async function selectFilterByLabel(wrapper: VueWrapper, label: string) {
  const control = wrapper.getComponent({ name: 'StatsFilter' });
  const filters = control.props('filters') as { label: string }[];
  const filter = filters.find((item) => item.label === label);
  expect(filter).toBeDefined();
  control.vm.$emit('update:model-value', filter);
  await flushChartDebounce();
}

describe('PriceChartWidget', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(time + step);
    store.isLoggedIn = false;
    store.soraNetwork = 'Prod';
    store.exchangeRate = 1;
    store.indexers.polkaswap.endpoint = 'ready';
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      measureText: () => ({ width: 24 }),
    } as unknown as CanvasRenderingContext2D);
    fetchHistory.mockReset().mockResolvedValue(null);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });
  it('shows wallet guides and bucketed swaps on line and candle prices, with separate visibility controls', async () => {
    store.isLoggedIn = true;

    const entry = new FPNumber('0.00000001234');
    const price = new FPNumber('0.00000001456');
    fetchHistory.mockResolvedValue({
      entry,
      avgBuy: entry,
      avgSell: price,
      trades: [
        { timestamp: time + 1000, side: 'buy', amount: FPNumber.ONE, quote: entry, price: entry },
        { timestamp: time + 300_000, side: 'sell', amount: FPNumber.ONE, quote: price, price },
        { timestamp: time + 600_000, side: 'sell', amount: FPNumber.ONE, quote: price, price },
      ],
    });

    const wrapper = mountChart(
      async () => page([step, 0].map((offset) => snapshot(time + offset, [1e-8, 2e-8, 0.9e-8, 3e-8]))),
      {
        ...book,
        baseAsset: asset('a', '<BASE>'),
        quoteAsset: asset('b', '<QUOTE>'),
      }
    );
    await flushChartDebounce();
    const spec = () => wrapper.getComponent({ name: 'VChart' }).props('option');
    expect(wrapper.get('.price-chart-levels').text()).toContain('0.00000001234');
    expect(spec().series[0].markLine.precision).toBe(-1);
    expect(spec().series[0].markLine.data.map(({ yAxis }: { yAxis: number }) => yAxis)).toEqual([
      2e-8, 1.234e-8, 1.234e-8, 1.456e-8,
    ]);
    expect(spec().series[1].markLine).toBeUndefined();
    expect(spec().series[0].markPoint.data).toMatchObject([
      { coord: [time, 2e-8], symbolRotate: 0 },
      { coord: [time + 300_000, 2e-8], symbolRotate: 180 },
    ]);

    await wrapper.findAllComponents({ name: 'SvgIconButton' })[1].trigger('click');
    expect(spec().series[0].type).toBe('candlestick');
    expect(spec().series[0].markPoint.data).toMatchObject([
      { coord: [time, 0.9e-8] },
      { coord: [time + 300_000, 3e-8] },
    ]);
    const tooltip = () => spec().tooltip.formatter([{ data: spec().dataset.source[0], seriesType: 'candlestick' }]);
    expect(tooltip()).toContain('tradeChart.buy');
    expect(tooltip()).toContain('1 &lt;BASE&gt; @ 0.00000001234 &lt;QUOTE&gt;');
    await wrapper.findAll('.price-chart-levels button')[1].trigger('click');
    expect(spec().series[0].markLine.data).toHaveLength(3);
    expect(wrapper.findAll('.price-chart-levels button')[1].attributes('aria-pressed')).toBe('false');
    await wrapper.get('.price-chart-swaps button').trigger('click');
    expect(spec().series[0].markLine.data).toHaveLength(1);
    expect(spec().series[0].markPoint.data).toEqual([]);
    expect(tooltip()).not.toContain('tradeChart.buy');
    expect(wrapper.text()).not.toContain('tradeChart.entry');
    await wrapper.get('.price-chart-swaps button').trigger('click');
    expect(spec().series[0].markPoint.data).toHaveLength(2);
    store.isLoggedIn = false;
    await nextTick();
    expect(wrapper.find('.price-chart-swaps').exists()).toBe(false);
    expect(spec().series[0].markPoint.data).toEqual([]);
  });

  it('updates the visible average after zoom without moving the viewport or converting pair prices to fiat', async () => {
    store.exchangeRate = 2;

    const wrapper = mountChart(
      async (id) =>
        page(
          [9, 5, 1].map((close, i) =>
            snapshot(time - i * step, id === 'a' ? [close, close, close, close] : [1, 1, 1, 1])
          )
        ),
      pair
    );
    await flushChartDebounce();
    const vChart = wrapper.getComponent({ name: 'VChart' });
    expect(wrapper.get('.price-chart-levels bdi').text()).toBe('5');
    expect(fetchHistory).not.toHaveBeenCalled();
    vChart.vm.$emit('datazoom', { batch: [{ start: 50, end: 100 }] });
    await nextTick();
    expect(wrapper.get('.price-chart-levels bdi').text()).toBe('7');
    expect(vChart.props('option').dataZoom[0]).toMatchObject({ start: 50, end: 100 });
    expect(vChart.props('option').series[0].markLine.data[0].yAxis).toBe(7);
    await wrapper.get('.price-chart-levels button').trigger('click');
    expect(vChart.props('option').series[0].markLine.data).toEqual([]);
    expect(vChart.props('option').dataZoom[0].start).toBe(50);
  });

  it('excludes a missing book close from the average and withdraws the quote until a valid update', async () => {
    let live = snapshot(time + 2 * step, [4, 6, 4, 6]);
    const requestSubscription = vi.fn<RequestSubscription>().mockResolvedValue(null);
    const wrapper = mountChart(
      async (_id, _type, first) =>
        page(first === 1 ? [live] : [snapshot(time + step, [4, 0, 0, 4]), snapshot(time, [3, 4, 3, 4])]),
      { ...book, requestSubscription }
    );
    await flushChartDebounce();
    expect(wrapper.get('.price-chart-levels bdi').text()).toBe('4');
    expect(wrapper.text()).toContain('— B');
    await requestSubscription.mock.calls[0][0]();
    await flushPromises();
    expect(wrapper.text()).not.toContain('— B');
    expect(wrapper.get('.price-chart-levels bdi').text()).toBe('5');
    live = snapshot(time + 900_000, [6, 0, 0, 6]);
    await requestSubscription.mock.calls[0][0]();
    await flushPromises();
    expect(wrapper.text()).toContain('— B');
    expect(wrapper.get('.price-chart-levels bdi').text()).toBe('5');
    live = snapshot(time + 901_000, [6, 8, 6, 8]);
    await requestSubscription.mock.calls[0][0]();
    await flushPromises();
    expect(wrapper.text()).not.toContain('— B');
    expect(wrapper.get('.price-chart-levels bdi').text()).toBe('6');
  });

  it('replaces the live candle without duplicating a buy when its block timestamp advances', async () => {
    store.isLoggedIn = true;

    const price = FPNumber.TWO;
    fetchHistory.mockResolvedValue({
      entry: price,
      avgBuy: price,
      avgSell: null,
      trades: [{ timestamp: time + 1_000, side: 'buy', amount: FPNumber.ONE, quote: price, price }],
    });

    const requestSubscription = vi.fn<RequestSubscription>().mockResolvedValue(null);
    const wrapper = mountChart(
      async (_id, _type, first) =>
        page([first === 1 ? snapshot(time + 6_000, [1, 3, 1, 3]) : snapshot(time, [1, 2, 1, 2])]),
      { ...book, requestSubscription }
    );
    await flushChartDebounce();
    await requestSubscription.mock.calls[0][0]();
    await flushPromises();
    const spec = wrapper.getComponent({ name: 'VChart' }).props('option');
    expect(spec.dataset.source).toEqual([[time + 6_000, 1, 3, 1, 3, 10]]);
    expect(spec.series[0].markPoint.data).toHaveLength(1);
    expect(wrapper.get('.price-chart-levels bdi').text()).toBe('3');
  });

  it('retains sub-unit market prices and fetches fresh prices when reversing the chart', async () => {
    const requestMethod = vi.fn(async (id: string) => {
      const value = id === 'a' ? 1e-18 : 10;

      return page([snapshot(time, [value, value, value, value])]);
    });
    const wrapper = mountChart(requestMethod, pair);
    await flushChartDebounce();
    expect(wrapper.get('.price-chart-levels bdi').text()).toBe('1.0000e-19');
    await wrapper.get('.reverse').trigger('click');
    await flushChartDebounce();
    expect(requestMethod).toHaveBeenCalledTimes(4);
    expect(wrapper.get('.price-chart-levels bdi').text()).toBe('1.0000e+19');
  });

  it('loads a pair only while swap availability permits it', async () => {
    const requestMethod = vi.fn(async (id: string) => page([snapshot(time, id === 'a' ? [2, 4, 1, 5] : [1, 2, 1, 2])]));
    const unsubscribe = vi.fn();
    const requestSubscription = vi.fn(async () => unsubscribe);
    const wrapper = mountChart(requestMethod, { ...pair, isAvailable: false, requestSubscription });
    await flushChartDebounce();
    expect(requestMethod).not.toHaveBeenCalled();
    expect(skeleton(wrapper).props('isEmpty')).toBe(true);
    await wrapper.setProps({ isAvailable: true });
    await flushChartDebounce();
    expect(requestMethod).toHaveBeenCalledTimes(2);
    expect(requestSubscription).toHaveBeenCalledTimes(1);
    expect(skeleton(wrapper).props('isEmpty')).toBe(false);
    expect(rows(wrapper)).toEqual([[time, 2, 2, 1, 2.5, 10]]);
    await wrapper.setProps({ isAvailable: false });
    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(rows(wrapper)).toEqual([]);
  });

  it('disposes an async price subscription that resolves after unmount', async () => {
    const pending = Promise.withResolvers<VoidFunction>();
    const requestSubscription = vi.fn(() => pending.promise);
    const wrapper = mountChart(async () => page([snapshot()]), { requestSubscription });
    await flushChartDebounce();
    expect(requestSubscription).toHaveBeenCalledOnce();
    wrapper.unmount();
    const unsubscribe = vi.fn();
    pending.resolve(unsubscribe);
    await flushPromises();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it('cancels a pending read if the widget unmounts before the debounce ends', async () => {
    const requestMethod = vi.fn<RequestMethod>();
    mountChart(requestMethod).unmount();
    await flushChartDebounce();
    expect(requestMethod).not.toHaveBeenCalled();
  });

  it('ignores a late history page after the asset changes', async () => {
    const pending = Promise.withResolvers<ReturnType<typeof page>>();
    const requestMethod = vi
      .fn<RequestMethod>()
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValue(page([snapshot(time + step, [4, 5, 3, 6])]));
    const wrapper = mountChart(requestMethod, { baseAsset: asset('first') });
    await flushChartDebounce();
    expect(requestMethod).toHaveBeenCalledWith('first', 'DEFAULT', 48, undefined);
    await wrapper.setProps({ baseAsset: asset('second') });
    await flushChartDebounce();
    expect(requestMethod).toHaveBeenCalledWith('second', 'DEFAULT', 48, undefined);
    pending.resolve(page([snapshot()], 'old-cursor'));
    await selectFilterByLabel(wrapper, '30M');
    expect(requestMethod).toHaveBeenCalledTimes(2);
    expect(rows(wrapper)).toEqual([[time, 4, 5, 3, 6, 10]]);
  });

  it('reloads chart data when the indexer endpoint becomes available after mount', async () => {
    store.indexers.polkaswap.endpoint = '';
    const requestMethod = vi.fn(async (id: string) =>
      store.indexers.polkaswap.endpoint ? page([snapshot(time, id === 'a' ? [3, 6, 2, 8] : [1, 2, 1, 4])]) : null
    );
    const wrapper = mountChart(requestMethod, pair);
    await flushChartDebounce();
    expect(requestMethod).toHaveBeenCalledTimes(2);
    expect(skeleton(wrapper).props('isEmpty')).toBe(true);
    store.indexers.polkaswap.endpoint = 'ready';
    await flushChartDebounce();
    expect(requestMethod).toHaveBeenCalledTimes(4);
    expect(skeleton(wrapper).props('isEmpty')).toBe(false);
    expect(rows(wrapper)).toEqual([[time, 3, 3, 2, 3, 10]]);
  });

  it('keeps the new endpoint’s cursor when an old page for the same asset arrives late', async () => {
    const pending = Promise.withResolvers<ReturnType<typeof page>>();
    const current = Array.from({ length: 48 }, (_, i) => snapshot(time - i * step));
    const requestMethod = vi
      .fn<RequestMethod>()
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(page(current, 'current'))
      .mockResolvedValueOnce(page([snapshot(time - 48 * step)]));
    const wrapper = mountChart(requestMethod);
    await flushChartDebounce();
    store.indexers.polkaswap.endpoint = 'another';
    await flushChartDebounce();
    pending.resolve(page([snapshot(time + step)], 'obsolete'));
    await flushPromises();
    await selectFilterByLabel(wrapper, '15M');
    expect(requestMethod).toHaveBeenCalledTimes(3);
    expect(requestMethod).toHaveBeenLastCalledWith('xor', 'DEFAULT', 96, 'current');
    expect(rows(wrapper)[0][0]).toBe(time - 48 * step);
    expect(rows(wrapper).at(-1)[0]).toBe(time);
  });

  it('coalesces a burst of live notifications into one follow-up read', async () => {
    const pending = Promise.withResolvers<ReturnType<typeof page>>();
    const requestMethod = vi
      .fn<RequestMethod>()
      .mockResolvedValueOnce(page([snapshot()]))
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValue(page([snapshot(time + 2 * step)]));
    const requestSubscription = vi.fn<RequestSubscription>().mockResolvedValue(null);
    const wrapper = mountChart(requestMethod, { requestSubscription });
    await flushChartDebounce();
    const refresh = requestSubscription.mock.calls[0][0];
    const updates = [refresh(), refresh(), refresh()];
    expect(requestMethod).toHaveBeenCalledTimes(2);
    pending.resolve(page([snapshot(time + step)]));
    await Promise.all(updates);
    expect(requestMethod).toHaveBeenCalledTimes(3);
    expect(rows(wrapper)).toHaveLength(3);
    expect(rows(wrapper).at(-1)[0]).toBe(time + 2 * step);
  });

  it.each(['endpoint', 'network'])(
    'discards pending live updates when the %s changes with the same asset',
    async (field) => {
      const pending = Promise.withResolvers<ReturnType<typeof page>>();
      const requestMethod = vi
        .fn<RequestMethod>()
        .mockResolvedValueOnce(page([snapshot()]))
        .mockReturnValueOnce(pending.promise)
        .mockResolvedValue(page([snapshot(time, [3, 4, 2, 4])]));
      const unsubscribe = vi.fn();
      const requestSubscription = vi.fn<RequestSubscription>().mockResolvedValue(unsubscribe);
      const wrapper = mountChart(requestMethod, { requestSubscription });
      await flushChartDebounce();
      const update = requestSubscription.mock.calls[0][0]();
      if (field === 'endpoint') store.indexers.polkaswap.endpoint = 'another';
      else store.soraNetwork = 'Test';
      await nextTick();
      expect(rows(wrapper)).toEqual([]);
      expect(unsubscribe).toHaveBeenCalledOnce();
      await flushChartDebounce();
      pending.resolve(page([snapshot(time + step)]));
      await update;
      await nextTick();
      expect(requestSubscription).toHaveBeenCalledTimes(2);
      expect(rows(wrapper)).toEqual([[time, 3, 4, 2, 4, 10]]);
    }
  );

  it.each([
    {
      case: 'sparse',
      input: [snapshot(), snapshot(time - 3 * step, [4, 5, 4, 6])],
      expected: [
        [time - 3 * step, 4, 5, 4, 6, 10],
        [time, 1, 2, 1, 3, 10],
      ],
    },
    {
      case: 'out of order',
      input: [snapshot(time + step, [2, 3, 2, 4]), snapshot(time + 2 * step), snapshot(time, [4, 5, 4, 6])],
      expected: [
        [time, 4, 5, 4, 6, 10],
        [time + step, 2, 3, 2, 4, 10],
        [time + 2 * step, 1, 2, 1, 3, 10],
      ],
    },
    {
      case: 'outside the 5M window',
      input: [
        snapshot(time, [5, 5.25, 5, 5.5]),
        snapshot(time - 4 * step, [5.1, 5.2, 5, 5.4]),
        snapshot(time - 48 * step),
        snapshot(time - 365 * 86400000),
      ],
      expected: [
        [time - 4 * step, 5.1, 5.2, 5, 5.4, 10],
        [time, 5, 5.25, 5, 5.5, 10],
      ],
    },
    { case: 'non-finite', input: [snapshot(NaN), snapshot(Infinity), snapshot()], expected: [[time, 1, 2, 1, 3, 10]] },
  ])('renders only chronological observations when history is $case', async ({ input, expected }) => {
    const requestMethod = vi.fn(async () => page(input));
    const wrapper = mountChart(requestMethod);
    await flushChartDebounce();
    expect(requestMethod).toHaveBeenCalledOnce();
    expect(rows(wrapper)).toEqual(expected);
  });

  it('groups sparse real snapshots without filling empty filter buckets', async () => {
    const requestMethod = vi.fn(async () =>
      page([
        snapshot(time + 12 * step, [20, 21, 19, 22]),
        snapshot(time + step, [12, 11, 8, 14]),
        snapshot(time, [10, 12, 9, 13]),
      ])
    );
    const wrapper = mountChart(requestMethod);
    await flushChartDebounce();
    await selectFilterByLabel(wrapper, '30M');
    expect(requestMethod).toHaveBeenCalledOnce();
    expect(rows(wrapper)).toEqual([
      [time, 10, 11, 8, 14, 20],
      [time + 12 * step, 20, 21, 19, 22, 10],
    ]);
  });

  it('does not count a replaced live candle twice when widening the time range', async () => {
    const requestMethod = vi
      .fn<RequestMethod>()
      .mockResolvedValueOnce(page([snapshot(), snapshot(time - 60 * step)]))
      .mockResolvedValue(page([snapshot(time + 6000, [1, 4, 1, 4])]));
    const wrapper = mountChart(requestMethod);
    await flushChartDebounce();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(rows(wrapper)).toEqual([[time + 6000, 1, 4, 1, 4, 10]]);
    await selectFilterByLabel(wrapper, '30M');
    expect(requestMethod).toHaveBeenCalledTimes(2);
    expect(rows(wrapper)).toEqual([
      [time - 60 * step, 1, 2, 1, 3, 10],
      [time, 1, 4, 1, 4, 10],
    ]);
  });

  it.each([
    { case: 'zero prices', quote: snapshot(time, [0, 0, 0, 0]) },
    { case: 'a different timestamp', quote: snapshot(time - step) },
  ])('drops pair candles when the quote has $case', async ({ quote }) => {
    const requestMethod = vi.fn(async (id: string) => page([id === 'a' ? snapshot() : quote]));
    const wrapper = mountChart(requestMethod, pair);
    await flushChartDebounce();
    expect(requestMethod).toHaveBeenCalledTimes(2);
    expect(skeleton(wrapper).props('isEmpty')).toBe(true);
    expect(rows(wrapper)).toEqual([]);
  });

  it('matches pairs by timestamp across gaps on either side', async () => {
    const wrapper = mountChart(
      async (id) =>
        id === 'a'
          ? page([snapshot(time), snapshot(time - step), snapshot(time - 3 * step)])
          : page([snapshot(time, [1, 1, 1, 1]), snapshot(time - 3 * step, [2, 2, 2, 2])]),
      pair
    );
    await flushChartDebounce();
    expect(rows(wrapper)).toEqual([
      [time - 3 * step, 0.5, 1, 0.5, 1.5, 10],
      [time, 1, 2, 1, 3, 10],
    ]);
  });

  it('truncates an oversized indexer page to the requested filter count', async () => {
    const requestMethod = vi.fn(async () =>
      page(Array.from({ length: 55 }, (_, i) => snapshot(time - i * step, [i + 1, i + 2, i, i + 3])))
    );
    const wrapper = mountChart(requestMethod);
    await flushChartDebounce();
    expect(requestMethod).toHaveBeenCalledWith('xor', 'DEFAULT', 48, undefined);
    expect(rows(wrapper)).toHaveLength(48);
    expect(rows(wrapper)[0]).toEqual([time - 47 * step, 48, 49, 47, 50, 10]);
    expect(rows(wrapper).at(-1)).toEqual([time, 1, 2, 0, 3, 10]);
  });

  it.each([
    { case: 'an empty page', input: page([], 'unused'), expected: [] },
    { case: 'a missing cursor', input: page([snapshot()], ''), expected: [[time, 1, 2, 1, 3, 10]] },
  ])('stops pagination at $case despite hasNextPage', async ({ input, expected }) => {
    const requestMethod = vi.fn(async () => input);
    const wrapper = mountChart(requestMethod);
    await flushChartDebounce();
    expect(requestMethod).toHaveBeenCalledOnce();
    expect(skeleton(wrapper).props('isEmpty')).toBe(!expected.length);
    expect(rows(wrapper)).toEqual(expected);
  });

  it('resumes at the saved cursor and stops if it repeats', async () => {
    const requestMethod = vi.fn<RequestMethod>(async (_id, _type, first, cursor) =>
      page(
        Array.from({ length: first ?? 0 }, (_, i) => snapshot(time - (i + (cursor ? 48 : 0)) * step)),
        'stuck-cursor'
      )
    );
    const wrapper = mountChart(requestMethod);
    await flushChartDebounce();
    await selectFilterByLabel(wrapper, '30M');
    expect(requestMethod).toHaveBeenCalledTimes(2);
    expect(requestMethod).toHaveBeenNthCalledWith(1, 'xor', 'DEFAULT', 48, undefined);
    expect(requestMethod).toHaveBeenNthCalledWith(2, 'xor', 'DEFAULT', 100, 'stuck-cursor');
  });

  it('stops pagination on a cursor cycle in the unbounded range', async () => {
    const requestMethod = vi
      .fn<RequestMethod>()
      .mockResolvedValueOnce(page([snapshot()], 'a'))
      .mockResolvedValueOnce(page([snapshot(time - 86400000)], 'b'))
      .mockResolvedValueOnce(page([snapshot(time - 172800000)], 'a'));
    const wrapper = mountChart(requestMethod);
    await selectFilterByLabel(wrapper, 'ALL');
    expect(requestMethod).toHaveBeenCalledTimes(3);
    expect(requestMethod).toHaveBeenLastCalledWith('xor', 'DAY', 100, 'b');
    expect(rows(wrapper)).toHaveLength(3);
  });

  it.each(['history', 'subscription'])('supports retry after rejected %s', async (stage) => {
    const error = new Error('indexer unavailable');
    const report = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const requestMethod = vi.fn<RequestMethod>().mockResolvedValue(page([snapshot()]));
    const requestSubscription = vi.fn<RequestSubscription>().mockResolvedValue(null);
    if (stage === 'history') requestMethod.mockRejectedValueOnce(error);
    else requestSubscription.mockRejectedValueOnce(error);
    const wrapper = mountChart(requestMethod, { requestSubscription });
    await flushChartDebounce();
    expect(report).toHaveBeenCalledWith(error);
    expect(skeleton(wrapper).props('isError')).toBe(true);
    if (stage === 'history') expect(rows(wrapper)).toEqual([]);
    skeleton(wrapper).vm.$emit('retry');
    await flushChartDebounce();
    expect(skeleton(wrapper).props('isError')).toBe(false);
    expect(rows(wrapper)).toEqual([[time, 1, 2, 1, 3, 10]]);
    expect(requestSubscription).toHaveBeenCalledTimes(stage === 'history' ? 1 : 2);
  });

  it.each([
    { case: 'a stale candle', update: snapshot(time - step) },
    { case: 'all-zero prices', update: snapshot(time + step, [0, 0, 0, 0]) },
    { case: 'a non-finite timestamp', update: snapshot(NaN) },
  ])('ignores live updates with $case', async ({ update }) => {
    const requestMethod = vi
      .fn<RequestMethod>()
      .mockResolvedValueOnce(page([snapshot()]))
      .mockResolvedValue(page([update]));
    const requestSubscription = vi.fn<RequestSubscription>().mockResolvedValue(null);
    const wrapper = mountChart(requestMethod, { requestSubscription });
    await flushChartDebounce();
    await requestSubscription.mock.calls[0][0]();
    expect(requestMethod).toHaveBeenCalledWith('xor', 'DEFAULT', 1, undefined);
    expect(rows(wrapper)).toEqual([[time, 1, 2, 1, 3, 10]]);
  });

  it.each([
    { case: 'missing', quote: null },
    { case: 'from another interval', quote: page([snapshot(time + 2 * step)]) },
  ])('drops live pairs if the quote is $case', async ({ quote }) => {
    const requestMethod = vi.fn<RequestMethod>(async (id, _type, first) => {
      if (first === 1) return id === 'a' ? page([snapshot(time + step)]) : quote;
      return page([snapshot(time, id === 'a' ? [2, 4, 1, 5] : [1, 2, 1, 2])]);
    });
    const requestSubscription = vi.fn<RequestSubscription>().mockResolvedValue(null);
    const wrapper = mountChart(requestMethod, { ...pair, requestSubscription });
    await flushChartDebounce();
    await requestSubscription.mock.calls[0][0]();
    expect(requestMethod).toHaveBeenCalledWith('a', 'DEFAULT', 1, undefined);
    expect(requestMethod).toHaveBeenCalledWith('b', 'DEFAULT', 1, undefined);
    expect(rows(wrapper)).toEqual([[time, 2, 2, 1, 2.5, 10]]);
  });

  it('shows the USD fallback and waits for an observed candle before adding a bucket', async () => {
    const requestMethod = vi.fn(async () => page([snapshot()]));
    const wrapper = mountChart(requestMethod);
    await flushChartDebounce();
    await vi.advanceTimersByTimeAsync(12_000);
    expect(requestMethod).toHaveBeenCalledOnce();
    expect(wrapper.get('.charts-price').text()).toContain('USD');
    expect(rows(wrapper)).toEqual([[time, 1, 2, 1, 3, 10]]);
  });
});
