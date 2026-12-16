import { flushPromises, mount } from '@vue/test-utils';
import { nextTick, reactive } from 'vue';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { FPNumber } from '@/lib/substrate/sdk';

import type { VueWrapper } from '@vue/test-utils';
import type { AccountAsset } from '@/lib/substrate/sdk/assets/types';
import type { SnapshotItem } from '@/types/chart';

const chartHarness = vi.hoisted(() => ({
  chartSources: [] as unknown[][],
  skeletonEmptyStates: [] as boolean[],
  skeletonErrorStates: [] as boolean[],
  dispatchAction: vi.fn(),
}));
const settingsHarness = vi.hoisted(() => ({
  store: {} as any,
  fetchHistory: vi.fn(),
}));

vi.mock('@/stores/wallet', () => ({ useWalletStore: () => settingsHarness.store }));
vi.mock('@/indexer/queries/asset/tradeHistory', () => ({ fetchChartHistory: settingsHarness.fetchHistory }));

const mockTheme = {
  color: {
    theme: {
      accent: '#accent',
      accentHover: '#accent-hover',
    },
    base: {
      content: {
        primary: '#primary',
        secondary: '#secondary',
        tertiary: '#tertiary',
      },
      border: {
        secondary: '#border',
      },
      onAccent: '#on-accent',
    },
    utility: {
      body: '#utility',
    },
    status: {
      success: '#success',
      error: '#error',
      warning: '#warning',
      info: '#info',
    },
  },
  border: {
    radius: {
      mini: '4px',
    },
  },
  shadow: {
    dialog: 'none',
  },
} as const;

vi.mock('@/lib/echarts/component', async () => {
  const { defineComponent, h, watch } = await import('vue');

  return {
    default: defineComponent({
      name: 'VChart',
      props: {
        option: {
          type: Object,
          default: () => ({}),
        },
      },
      setup(props, { expose }) {
        expose({ dispatchAction: chartHarness.dispatchAction });
        watch(
          () => props.option,
          (option) => {
            chartHarness.chartSources.push(((option as any).dataset?.source ?? []) as unknown[]);
          },
          { immediate: true, deep: true }
        );

        return () => h('div', { class: 'v-chart-stub' });
      },
    }),
  };
});

vi.mock('@/components/shared/Widget/Base.vue', async () => {
  const { defineComponent, h } = await import('vue');

  return {
    default: defineComponent({
      name: 'BaseWidget',
      setup(_, { slots }) {
        return () => h('section', [slots.title?.(), slots.filters?.(), slots.types?.(), slots.default?.()]);
      },
    }),
  };
});

vi.mock('@/components/shared/Chart/ChartSkeleton.vue', async () => {
  const { defineComponent, h, watch } = await import('vue');

  return {
    default: defineComponent({
      name: 'ChartSkeleton',
      props: {
        loading: {
          type: Boolean,
          default: false,
        },
        isEmpty: {
          type: Boolean,
          default: false,
        },
        isError: {
          type: Boolean,
          default: false,
        },
      },
      emits: ['retry'],
      setup(props, { slots }) {
        watch(
          () => props.isEmpty,
          (isEmpty) => {
            chartHarness.skeletonEmptyStates.push(isEmpty);
          },
          { immediate: true }
        );
        watch(
          () => props.isError,
          (isError) => {
            chartHarness.skeletonErrorStates.push(isError);
          },
          { immediate: true }
        );

        return () => h('div', { class: 'chart-skeleton-stub' }, slots.default?.());
      },
    }),
  };
});

vi.mock('@/components/shared/Button/SvgIconButton/SvgIconButton.vue', async () => {
  const { defineComponent, h } = await import('vue');

  return {
    default: defineComponent({
      name: 'SvgIconButton',
      setup() {
        return () => h('button');
      },
    }),
  };
});

vi.mock('@/components/shared/Stats/StatsFilter.vue', async () => {
  const { defineComponent, h } = await import('vue');

  return {
    default: defineComponent({
      name: 'StatsFilter',
      props: {
        filters: {
          type: Array,
          default: () => [],
        },
        modelValue: {
          type: Object,
          default: null,
        },
      },
      emits: ['update:model-value'],
      setup(props, { emit }) {
        return () =>
          h('select', {
            onChange: () => emit('update:model-value', props.filters[0]),
          });
      },
    }),
  };
});

vi.mock('@/components/shared/TokensRow.vue', async () => {
  const { defineComponent, h } = await import('vue');

  return {
    default: defineComponent({
      name: 'TokensRow',
      setup() {
        return () => h('div');
      },
    }),
  };
});

vi.mock('@/components/shared/PriceChange.vue', async () => {
  const { defineComponent, h } = await import('vue');

  return {
    default: defineComponent({
      name: 'PriceChange',
      setup() {
        return () => h('span');
      },
    }),
  };
});

vi.mock('@/lib/soraneo-wallet/src/components/FormattedAmount.vue', async () => {
  const { defineComponent, h } = await import('vue');

  return {
    default: defineComponent({
      name: 'FormattedAmount',
      setup() {
        return () => h('span');
      },
    }),
  };
});

vi.mock('@/composables/useLoading', async () => {
  const { ref } = await import('vue');

  return {
    useLoading: () => {
      const loading = ref(false);

      return {
        loading,
        withApi: async (callback: () => Promise<void> | void) => {
          loading.value = true;
          try {
            await callback();
          } finally {
            loading.value = false;
          }
        },
      };
    },
  };
});

vi.mock('@/composables/useThemePalette', async () => {
  const { computed } = await import('vue');

  return {
    useThemePalette: () => ({
      theme: computed(() => mockTheme),
    }),
    createThemePalette: () => mockTheme,
  };
});

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    formatDate: (value: number, format?: string) => `formatted-${value}-${format ?? ''}`,
  }),
}));

vi.mock('@/stores/settings', () => ({
  useSettingsStore: () => settingsHarness.store,
}));

import PriceChartWidget from '@/components/shared/Widget/PriceChart.vue';

const flushChartDebounce = async () => {
  await vi.advanceTimersByTimeAsync(600);
  await flushPromises();
  await nextTick();
  await flushPromises();
};

const asset = (address: string, symbol: string): AccountAsset =>
  ({
    address,
    symbol,
    decimals: 18,
  }) as AccountAsset;

const snapshot = (timestamp: number, price: [number, number, number, number]): SnapshotItem => ({
  timestamp,
  price,
  volume: 10,
});

const selectFilterByLabel = async (wrapper: VueWrapper, label: string): Promise<void> => {
  const statsFilter = wrapper.findComponent({ name: 'StatsFilter' });
  const filters = statsFilter.props('filters') as Array<{ label: string }>;
  const filter = filters.find((item) => item.label === label);

  expect(filter).toBeTruthy();

  statsFilter.vm.$emit('update:model-value', filter);
  await flushChartDebounce();
};

describe('PriceChartWidget', () => {
  let wrappers: VueWrapper[] = [];

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_700_000_300_000);
    settingsHarness.store = reactive({
      currency: null,
      currencies: [],
      exchangeRate: 1,
      currencySymbol: 'USD',
      indexerType: 'polkaswap',
      indexers: {
        polkaswap: {
          endpoint: 'ready',
        },
      },
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      measureText: () => ({ width: 24 }),
    } as unknown as CanvasRenderingContext2D);
    chartHarness.chartSources = [];
    chartHarness.skeletonEmptyStates = [];
    chartHarness.skeletonErrorStates = [];
    chartHarness.dispatchAction.mockClear();
    settingsHarness.fetchHistory.mockReset().mockResolvedValue(null);
    wrappers = [];
  });

  afterEach(() => {
    wrappers.forEach((wrapper) => wrapper.unmount());
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('shows wallet guides and bucketed swaps on line and candle prices, with separate visibility controls', async () => {
    Object.assign(settingsHarness.store, { isLoggedIn: true, address: 'alice', soraNetwork: 'Prod' });
    const time = Date.UTC(2023, 9, 10);
    const entry = new FPNumber('0.00000001234');
    const price = new FPNumber('0.00000001456');
    settingsHarness.fetchHistory.mockResolvedValue({
      entry,
      avgBuy: entry,
      avgSell: price,
      trades: [
        { timestamp: time + 1000, side: 'buy', amount: FPNumber.ONE, quote: entry, price: entry },
        { timestamp: time + 300_000, side: 'sell', amount: FPNumber.ONE, quote: price, price },
        { timestamp: time + 600_000, side: 'sell', amount: FPNumber.ONE, quote: price, price },
      ],
    });
    const wrapper = mount(PriceChartWidget, {
      props: {
        baseAsset: asset('a', '<BASE>'),
        quoteAsset: asset('b', '<QUOTE>'),
        isAvailable: true,
        requestEntityId: '0-a-b',
        requestMethod: vi.fn(async () => ({
          pageInfo: { hasNextPage: false },
          edges: [300_000, 0].map((offset) => ({
            node: snapshot(time + offset, [1e-8, 2e-8, 0.9e-8, 3e-8]),
          })),
        })),
        requestSubscription: vi.fn(async () => () => undefined),
      },
    });
    wrappers.push(wrapper);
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
    settingsHarness.store.isLoggedIn = false;
    await nextTick();
    expect(wrapper.find('.price-chart-swaps').exists()).toBe(false);
    expect(spec().series[0].markPoint.data).toEqual([]);
  });

  it('updates the visible average after zoom without moving the viewport or converting pair prices to fiat', async () => {
    settingsHarness.store.exchangeRate = 2;
    const requestMethod = vi.fn(async (id: string) => ({
      pageInfo: { hasNextPage: false },
      edges: [9, 5, 1].map((close, index) => ({
        node: snapshot(1_700_000_000_000 - index * 300_000, id === 'a' ? [close, close, close, close] : [1, 1, 1, 1]),
      })),
    }));
    const wrapper = mount(PriceChartWidget, {
      props: {
        baseAsset: asset('a', 'A'),
        quoteAsset: asset('b', 'B'),
        isAvailable: true,
        requestMethod,
        requestSubscription: vi.fn(async () => () => undefined),
      },
    });
    wrappers.push(wrapper);
    await flushChartDebounce();
    const vChart = wrapper.getComponent({ name: 'VChart' });
    expect(wrapper.get('.price-chart-levels bdi').text()).toBe('5');
    expect(settingsHarness.fetchHistory).not.toHaveBeenCalled();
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
    const time = Date.UTC(2023, 9, 10);
    let refresh: VoidFunction | undefined;
    let live = snapshot(time + 600_000, [4, 6, 4, 6]);
    const wrapper = mount(PriceChartWidget, {
      props: {
        baseAsset: asset('a', 'A'),
        quoteAsset: asset('b', 'B'),
        isAvailable: true,
        requestEntityId: '0-a-b',
        requestMethod: vi.fn(async (_id: string, _type: string, first?: number) => ({
          pageInfo: { hasNextPage: false },
          edges: (first === 1 ? [live] : [snapshot(time + 300_000, [4, 0, 0, 4]), snapshot(time, [3, 4, 3, 4])]).map(
            (node) => ({ node })
          ),
        })),
        requestSubscription: vi.fn(async (callback: VoidFunction) => {
          refresh = callback;
          return () => undefined;
        }),
      },
    });
    wrappers.push(wrapper);
    await flushChartDebounce();
    expect(wrapper.get('.price-chart-levels bdi').text()).toBe('4');
    expect(wrapper.text()).toContain('— B');
    refresh?.();
    await flushPromises();
    expect(wrapper.text()).not.toContain('— B');
    expect(wrapper.get('.price-chart-levels bdi').text()).toBe('5');
    live = snapshot(time + 900_000, [6, 0, 0, 6]);
    refresh?.();
    await flushPromises();
    expect(wrapper.text()).toContain('— B');
    expect(wrapper.get('.price-chart-levels bdi').text()).toBe('5');
    live = snapshot(time + 901_000, [6, 8, 6, 8]);
    refresh?.();
    await flushPromises();
    expect(wrapper.text()).not.toContain('— B');
    expect(wrapper.get('.price-chart-levels bdi').text()).toBe('6');
  });

  it('replaces the live candle without duplicating a buy when its block timestamp advances', async () => {
    Object.assign(settingsHarness.store, { isLoggedIn: true, address: 'alice', soraNetwork: 'Prod' });
    const time = Date.UTC(2023, 9, 10);
    const price = FPNumber.TWO;
    settingsHarness.fetchHistory.mockResolvedValue({
      entry: price,
      avgBuy: price,
      avgSell: null,
      trades: [{ timestamp: time + 1_000, side: 'buy', amount: FPNumber.ONE, quote: price, price }],
    });
    let refresh: VoidFunction | undefined;
    const wrapper = mount(PriceChartWidget, {
      props: {
        baseAsset: asset('a', 'A'),
        quoteAsset: asset('b', 'B'),
        isAvailable: true,
        requestEntityId: '0-a-b',
        requestMethod: vi.fn(async (_id: string, _type: string, first?: number) => ({
          pageInfo: { hasNextPage: false },
          edges: [{ node: first === 1 ? snapshot(time + 6_000, [1, 3, 1, 3]) : snapshot(time, [1, 2, 1, 2]) }],
        })),
        requestSubscription: vi.fn(async (callback: VoidFunction) => {
          refresh = callback;
          return () => undefined;
        }),
      },
    });
    wrappers.push(wrapper);
    await flushChartDebounce();
    refresh?.();
    await flushPromises();
    const spec = wrapper.getComponent({ name: 'VChart' }).props('option');
    expect(spec.dataset.source).toEqual([[time + 6_000, 1, 3, 1, 3, 10]]);
    expect(spec.series[0].markPoint.data).toHaveLength(1);
    expect(wrapper.get('.price-chart-levels bdi').text()).toBe('3');
  });

  it('retains sub-unit market prices and fetches fresh prices when reversing the chart', async () => {
    const requestMethod = vi.fn(async (id: string) => {
      const value = id === 'a' ? 1e-18 : 10;
      return {
        pageInfo: { hasNextPage: false },
        edges: [{ node: snapshot(1_700_000_000_000, [value, value, value, value]) }],
      };
    });
    const wrapper = mount(PriceChartWidget, {
      props: {
        baseAsset: asset('a', 'A'),
        quoteAsset: asset('b', 'B'),
        isAvailable: true,
        requestMethod,
        requestSubscription: vi.fn(async () => () => undefined),
      },
      global: { stubs: { 's-button': { template: '<button class="reverse"></button>' } } },
    });
    wrappers.push(wrapper);
    await flushChartDebounce();
    expect(wrapper.get('.price-chart-levels bdi').text()).toBe('1.0000e-19');
    await wrapper.get('.reverse').trigger('click');
    await flushChartDebounce();
    expect(requestMethod).toHaveBeenCalledTimes(4);
    expect(wrapper.get('.price-chart-levels bdi').text()).toBe('1.0000e+19');
  });

  it('loads pair chart data when swap availability resolves after mount', async () => {
    const requestMethod = vi.fn(async (entityId: string) => ({
      pageInfo: {
        hasNextPage: false,
        endCursor: undefined,
      },
      edges: [
        {
          cursor: `${entityId}-cursor`,
          node:
            entityId === 'base' ? snapshot(1_700_000_000_000, [2, 4, 1, 5]) : snapshot(1_700_000_000_000, [1, 2, 1, 2]),
        },
      ],
    }));
    const requestSubscription = vi.fn(() => () => undefined);

    const wrapper = mount(PriceChartWidget, {
      props: {
        baseAsset: asset('base', 'BASE'),
        quoteAsset: asset('quote', 'QUOTE'),
        isAvailable: false,
        requestMethod,
        requestSubscription,
      },
    });
    wrappers.push(wrapper);

    await flushChartDebounce();

    expect(requestMethod).not.toHaveBeenCalled();
    expect(chartHarness.skeletonEmptyStates.at(-1)).toBe(true);

    await wrapper.setProps({ isAvailable: true });
    await flushChartDebounce();

    expect(requestMethod).toHaveBeenCalledTimes(2);
    expect(requestSubscription).toHaveBeenCalledTimes(1);
    expect(chartHarness.skeletonEmptyStates.at(-1)).toBe(false);
    expect(chartHarness.chartSources.at(-1)).toContainEqual([1_700_000_000_000, 2, 2, 1, 2.5, 10]);
  });

  it('disposes an async price subscription that resolves after unmount', async () => {
    let resolveSubscription!: (unsubscribe: VoidFunction) => void;
    const unsubscribe = vi.fn();
    const requestSubscription = vi.fn(
      () =>
        new Promise<VoidFunction>((resolve) => {
          resolveSubscription = resolve;
        })
    );
    const requestMethod = vi.fn(async () => ({
      pageInfo: { hasNextPage: false, endCursor: undefined },
      edges: [{ cursor: 'initial', node: snapshot(1_700_000_000_000, [1, 2, 1, 3]) }],
    }));

    const wrapper = mount(PriceChartWidget, {
      props: {
        baseAsset: asset('xor', 'XOR'),
        requestMethod,
        requestSubscription,
      },
    });
    wrappers.push(wrapper);

    await vi.advanceTimersByTimeAsync(600);
    await flushPromises();
    expect(requestSubscription).toHaveBeenCalledTimes(1);

    wrapper.unmount();
    wrappers = wrappers.filter((item) => item !== wrapper);
    resolveSubscription(unsubscribe);
    await flushPromises();

    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('runs a follow-up history request when the asset changes during a slow fetch', async () => {
    let resolveFirstRequest!: (response: {
      pageInfo: { hasNextPage: boolean; endCursor: undefined };
      edges: Array<{ cursor: string; node: SnapshotItem }>;
    }) => void;
    const requestMethod = vi.fn((entityId: string) => {
      if (entityId === 'first') {
        return new Promise<{
          pageInfo: { hasNextPage: boolean; endCursor: undefined };
          edges: Array<{ cursor: string; node: SnapshotItem }>;
        }>((resolve) => {
          resolveFirstRequest = resolve;
        });
      }

      return Promise.resolve({
        pageInfo: { hasNextPage: false, endCursor: undefined },
        edges: [{ cursor: 'second', node: snapshot(1_700_000_100_000, [4, 5, 3, 6]) }],
      });
    });

    const wrapper = mount(PriceChartWidget, {
      props: {
        baseAsset: asset('first', 'FIRST'),
        requestMethod,
        requestSubscription: vi.fn(() => () => undefined),
      },
    });
    wrappers.push(wrapper);

    await vi.advanceTimersByTimeAsync(600);
    expect(requestMethod).toHaveBeenCalledWith('first', 'DEFAULT', 48, undefined);

    await wrapper.setProps({ baseAsset: asset('second', 'SECOND') });
    await vi.advanceTimersByTimeAsync(600);

    resolveFirstRequest({
      pageInfo: { hasNextPage: false, endCursor: undefined },
      edges: [{ cursor: 'first', node: snapshot(1_700_000_000_000, [1, 2, 1, 3]) }],
    });
    await flushChartDebounce();

    expect(requestMethod).toHaveBeenCalledWith('second', 'DEFAULT', 48, undefined);
    expect(chartHarness.chartSources.at(-1)).toEqual([[1_700_000_100_000, 4, 5, 3, 6, 10]]);
  });

  it('reloads chart data when the indexer endpoint becomes available after mount', async () => {
    settingsHarness.store.indexers.polkaswap.endpoint = '';
    const requestMethod = vi.fn(async (entityId: string) => {
      if (!settingsHarness.store.indexers.polkaswap.endpoint) return null;

      return {
        pageInfo: {
          hasNextPage: false,
          endCursor: undefined,
        },
        edges: [
          {
            cursor: `${entityId}-cursor`,
            node:
              entityId === 'base'
                ? snapshot(1_700_000_000_000, [3, 6, 2, 8])
                : snapshot(1_700_000_000_000, [1, 2, 1, 4]),
          },
        ],
      };
    });

    const wrapper = mount(PriceChartWidget, {
      props: {
        baseAsset: asset('base', 'BASE'),
        quoteAsset: asset('quote', 'QUOTE'),
        isAvailable: true,
        requestMethod,
        requestSubscription: vi.fn(() => () => undefined),
      },
    });
    wrappers.push(wrapper);

    await flushChartDebounce();

    expect(requestMethod).toHaveBeenCalledTimes(2);
    expect(chartHarness.skeletonEmptyStates.at(-1)).toBe(true);

    settingsHarness.store.indexers.polkaswap.endpoint = 'ready';
    await nextTick();
    await flushChartDebounce();

    expect(requestMethod).toHaveBeenCalledTimes(4);
    expect(chartHarness.skeletonEmptyStates.at(-1)).toBe(false);
    expect(chartHarness.chartSources.at(-1)).toContainEqual([1_700_000_000_000, 3, 3, 2, 3, 10]);
  });

  it('renders sparse indexer history without synthetic gap candles', async () => {
    const requestMethod = vi.fn(async () => ({
      pageInfo: {
        hasNextPage: false,
        endCursor: undefined,
      },
      edges: [
        {
          cursor: 'latest',
          node: snapshot(1_700_000_000_000, [1, 2, 1, 3]),
        },
        {
          cursor: 'older',
          node: snapshot(1_699_999_700_000, [4, 5, 4, 6]),
        },
      ],
    }));

    const wrapper = mount(PriceChartWidget, {
      props: {
        baseAsset: asset('xor', 'XOR'),
        requestMethod,
        requestSubscription: vi.fn(() => () => undefined),
      },
    });
    wrappers.push(wrapper);

    await flushChartDebounce();

    expect(requestMethod).toHaveBeenCalledTimes(1);
    expect(chartHarness.chartSources.at(-1)).toEqual([
      [1_699_999_700_000, 4, 5, 4, 6, 10],
      [1_700_000_000_000, 1, 2, 1, 3, 10],
    ]);
  });

  it('drops stale sparse rows outside the selected 5M time window', async () => {
    const latestTimestamp = 1_700_000_000_000;
    const requestMethod = vi.fn(async () => ({
      pageInfo: {
        hasNextPage: false,
        endCursor: undefined,
      },
      edges: [
        {
          cursor: 'latest',
          node: snapshot(latestTimestamp, [5, 5.25, 5, 5.5]),
        },
        {
          cursor: 'recent',
          node: snapshot(latestTimestamp - 20 * 60 * 1000, [5.1, 5.2, 5, 5.4]),
        },
        {
          cursor: 'stale-bad-day',
          node: snapshot(latestTimestamp - 24 * 60 * 60 * 1000, [360, 362, 360, 362]),
        },
        {
          cursor: 'legacy-bad-row',
          node: snapshot(latestTimestamp - 365 * 24 * 60 * 60 * 1000, [458, 588, 458, 588]),
        },
      ],
    }));

    const wrapper = mount(PriceChartWidget, {
      props: {
        baseAsset: asset('xor', 'XOR'),
        requestMethod,
        requestSubscription: vi.fn(() => () => undefined),
      },
    });
    wrappers.push(wrapper);

    await flushChartDebounce();

    expect(requestMethod).toHaveBeenCalledTimes(1);
    expect(chartHarness.chartSources.at(-1)).toEqual([
      [latestTimestamp - 20 * 60 * 1000, 5.1, 5.2, 5, 5.4, 10],
      [latestTimestamp, 5, 5.25, 5, 5.5, 10],
    ]);
  });

  it('renders out-of-order indexer history chronologically without adding candles', async () => {
    const requestMethod = vi.fn(async () => ({
      pageInfo: {
        hasNextPage: false,
        endCursor: undefined,
      },
      edges: [
        {
          cursor: 'middle',
          node: snapshot(1_700_000_300_000, [2, 3, 2, 4]),
        },
        {
          cursor: 'latest',
          node: snapshot(1_700_000_600_000, [1, 2, 1, 3]),
        },
        {
          cursor: 'oldest',
          node: snapshot(1_700_000_000_000, [4, 5, 4, 6]),
        },
      ],
    }));

    const wrapper = mount(PriceChartWidget, {
      props: {
        baseAsset: asset('xor', 'XOR'),
        requestMethod,
        requestSubscription: vi.fn(() => () => undefined),
      },
    });
    wrappers.push(wrapper);

    await flushChartDebounce();

    expect(requestMethod).toHaveBeenCalledTimes(1);
    expect(chartHarness.chartSources.at(-1)).toEqual([
      [1_700_000_000_000, 4, 5, 4, 6, 10],
      [1_700_000_300_000, 2, 3, 2, 4, 10],
      [1_700_000_600_000, 1, 2, 1, 3, 10],
    ]);
  });

  it('drops history rows with non-finite timestamps before rendering chart data', async () => {
    const requestMethod = vi.fn(async () => ({
      pageInfo: {
        hasNextPage: false,
        endCursor: undefined,
      },
      edges: [
        {
          cursor: 'invalid-nan',
          node: snapshot(Number.NaN, [90, 91, 89, 92]),
        },
        {
          cursor: 'invalid-infinity',
          node: snapshot(Number.POSITIVE_INFINITY, [80, 81, 79, 82]),
        },
        {
          cursor: 'valid',
          node: snapshot(1_700_000_000_000, [1, 2, 1, 3]),
        },
      ],
    }));

    const wrapper = mount(PriceChartWidget, {
      props: {
        baseAsset: asset('xor', 'XOR'),
        requestMethod,
        requestSubscription: vi.fn(() => () => undefined),
      },
    });
    wrappers.push(wrapper);

    await flushChartDebounce();

    expect(requestMethod).toHaveBeenCalledTimes(1);
    expect(chartHarness.chartSources.at(-1)).toEqual([[1_700_000_000_000, 1, 2, 1, 3, 10]]);
  });

  it('groups sparse real snapshots without filling empty filter buckets', async () => {
    const fiveMinutes = 5 * 60 * 1000;
    const thirtyMinutes = 6 * fiveMinutes;
    const baseTimestamp = Date.UTC(2026, 0, 1, 9, 0, 0);
    const requestMethod = vi.fn(async () => ({
      pageInfo: {
        hasNextPage: false,
        endCursor: undefined,
      },
      edges: [
        {
          cursor: 'latest',
          node: snapshot(baseTimestamp + 2 * thirtyMinutes, [20, 21, 19, 22]),
        },
        {
          cursor: 'same-bucket-newer',
          node: snapshot(baseTimestamp + fiveMinutes, [12, 11, 8, 14]),
        },
        {
          cursor: 'same-bucket-older',
          node: snapshot(baseTimestamp, [10, 12, 9, 13]),
        },
      ],
    }));

    const wrapper = mount(PriceChartWidget, {
      props: {
        baseAsset: asset('xor', 'XOR'),
        requestMethod,
        requestSubscription: vi.fn(() => () => undefined),
      },
    });
    wrappers.push(wrapper);

    await flushChartDebounce();
    await selectFilterByLabel(wrapper, '30M');

    expect(requestMethod).toHaveBeenCalledTimes(1);
    expect(chartHarness.chartSources.at(-1)).toEqual([
      [baseTimestamp, 10, 11, 8, 14, 20],
      [baseTimestamp + 2 * thirtyMinutes, 20, 21, 19, 22, 10],
    ]);
  });

  it('drops pair candles when the quote side returns zero prices', async () => {
    const requestMethod = vi.fn(async (entityId: string) => ({
      pageInfo: {
        hasNextPage: false,
        endCursor: undefined,
      },
      edges: [
        {
          cursor: `${entityId}-cursor`,
          node:
            entityId === 'base'
              ? snapshot(1_700_000_000_000, [10, 20, 5, 30])
              : snapshot(1_700_000_000_000, [0, 0, 0, 0]),
        },
      ],
    }));

    const wrapper = mount(PriceChartWidget, {
      props: {
        baseAsset: asset('base', 'BASE'),
        quoteAsset: asset('quote', 'QUOTE'),
        isAvailable: true,
        requestMethod,
        requestSubscription: vi.fn(() => () => undefined),
      },
    });
    wrappers.push(wrapper);

    await flushChartDebounce();

    expect(requestMethod).toHaveBeenCalledTimes(2);
    expect(chartHarness.skeletonEmptyStates.at(-1)).toBe(true);
    expect(chartHarness.chartSources.at(-1)).toEqual([]);
  });

  it('drops pair candles when base and quote snapshots have different timestamps', async () => {
    const requestMethod = vi.fn(async (entityId: string) => ({
      pageInfo: {
        hasNextPage: false,
        endCursor: undefined,
      },
      edges: [
        {
          cursor: `${entityId}-cursor`,
          node:
            entityId === 'base'
              ? snapshot(1_700_000_000_000, [10, 20, 5, 30])
              : snapshot(1_700_000_300_000, [1, 2, 1, 3]),
        },
      ],
    }));

    const wrapper = mount(PriceChartWidget, {
      props: {
        baseAsset: asset('base', 'BASE'),
        quoteAsset: asset('quote', 'QUOTE'),
        isAvailable: true,
        requestMethod,
        requestSubscription: vi.fn(() => () => undefined),
      },
    });
    wrappers.push(wrapper);

    await flushChartDebounce();

    expect(requestMethod).toHaveBeenCalledTimes(2);
    expect(chartHarness.skeletonEmptyStates.at(-1)).toBe(true);
    expect(chartHarness.chartSources.at(-1)).toEqual([]);
  });

  it('truncates an oversized indexer page to the requested filter count', async () => {
    const fiveMinutes = 5 * 60 * 1000;
    const latestTimestamp = 1_700_000_000_000;
    const requestMethod = vi.fn(async () => ({
      pageInfo: {
        hasNextPage: false,
        endCursor: undefined,
      },
      edges: Array.from({ length: 60 }, (_, index) => ({
        cursor: `oversized-${index}`,
        node: snapshot(latestTimestamp - index * fiveMinutes, [index + 1, index + 2, index, index + 3]),
      })),
    }));

    const wrapper = mount(PriceChartWidget, {
      props: {
        baseAsset: asset('xor', 'XOR'),
        requestMethod,
        requestSubscription: vi.fn(() => () => undefined),
      },
    });
    wrappers.push(wrapper);

    await flushChartDebounce();

    const source = chartHarness.chartSources.at(-1);

    expect(requestMethod).toHaveBeenCalledWith('xor', 'DEFAULT', 48, undefined);
    expect(source).toHaveLength(48);
    expect(source?.[0]).toEqual([latestTimestamp - 47 * fiveMinutes, 48, 49, 47, 50, 10]);
    expect(source?.at(-1)).toEqual([latestTimestamp, 1, 2, 0, 3, 10]);
  });

  it('stops paginating when the indexer reports an empty page with a next cursor', async () => {
    const requestMethod = vi.fn(async () => ({
      pageInfo: {
        hasNextPage: true,
        endCursor: 'empty-cursor',
      },
      edges: [],
    }));

    const wrapper = mount(PriceChartWidget, {
      props: {
        baseAsset: asset('xor', 'XOR'),
        requestMethod,
        requestSubscription: vi.fn(() => () => undefined),
      },
    });
    wrappers.push(wrapper);

    await flushChartDebounce();

    expect(requestMethod).toHaveBeenCalledTimes(1);
    expect(chartHarness.skeletonEmptyStates.at(-1)).toBe(true);
    expect(chartHarness.chartSources.at(-1)).toEqual([]);
  });

  it('stops paginating when the indexer reports more pages without a cursor', async () => {
    const requestMethod = vi.fn(async () => ({
      pageInfo: {
        hasNextPage: true,
        endCursor: undefined,
      },
      edges: [
        {
          cursor: 'first-page-only',
          node: snapshot(1_700_000_000_000, [1, 2, 1, 3]),
        },
      ],
    }));

    const wrapper = mount(PriceChartWidget, {
      props: {
        baseAsset: asset('xor', 'XOR'),
        requestMethod,
        requestSubscription: vi.fn(() => () => undefined),
      },
    });
    wrappers.push(wrapper);

    await flushChartDebounce();

    expect(requestMethod).toHaveBeenCalledTimes(1);
    expect(chartHarness.skeletonEmptyStates.at(-1)).toBe(false);
    expect(chartHarness.chartSources.at(-1)).toEqual([[1_700_000_000_000, 1, 2, 1, 3, 10]]);
  });

  it('stops paginating when the indexer repeats a non-advancing cursor', async () => {
    const fiveMinutes = 5 * 60 * 1000;
    const latestTimestamp = 1_700_000_000_000;
    const requestMethod = vi.fn(async (_entityId: string, _type: string, first: number, cursor?: string) => ({
      pageInfo: {
        hasNextPage: true,
        endCursor: 'stuck-cursor',
      },
      edges: Array.from({ length: first }, (_, index) => ({
        cursor: `${cursor ?? 'initial'}-${index}`,
        node: snapshot(latestTimestamp - index * fiveMinutes, [index + 1, index + 2, index, index + 3]),
      })),
    }));

    const wrapper = mount(PriceChartWidget, {
      props: {
        baseAsset: asset('xor', 'XOR'),
        requestMethod,
        requestSubscription: vi.fn(() => () => undefined),
      },
    });
    wrappers.push(wrapper);

    await flushChartDebounce();
    await selectFilterByLabel(wrapper, '30M');

    expect(requestMethod).toHaveBeenCalledTimes(2);
    expect(requestMethod).toHaveBeenNthCalledWith(1, 'xor', 'DEFAULT', 48, undefined);
    expect(requestMethod).toHaveBeenNthCalledWith(2, 'xor', 'DEFAULT', 100, 'stuck-cursor');
  });

  it('marks the chart as errored without retaining fabricated data when the indexer rejects', async () => {
    const requestError = new Error('indexer unavailable');
    const requestMethod = vi.fn(async () => {
      throw requestError;
    });
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const wrapper = mount(PriceChartWidget, {
      props: {
        baseAsset: asset('xor', 'XOR'),
        requestMethod,
        requestSubscription: vi.fn(() => () => undefined),
      },
    });
    wrappers.push(wrapper);

    await flushChartDebounce();

    expect(consoleError).toHaveBeenCalledWith(requestError);
    expect(chartHarness.skeletonErrorStates.at(-1)).toBe(true);
    expect(chartHarness.chartSources.at(-1)).toEqual([]);
  });

  it('ignores stale subscription updates that arrive after the latest candle', async () => {
    const fiveMinutes = 5 * 60 * 1000;
    const latestTimestamp = 1_700_000_000_000;
    let subscriptionCallback: VoidFunction | undefined;
    const requestMethod = vi.fn(async (_entityId: string, _type: string, first: number) => ({
      pageInfo: {
        hasNextPage: false,
        endCursor: undefined,
      },
      edges: [
        {
          cursor: first === 1 ? 'stale-update' : 'initial',
          node:
            first === 1
              ? snapshot(latestTimestamp - fiveMinutes, [90, 91, 89, 92])
              : snapshot(latestTimestamp, [1, 2, 1, 3]),
        },
      ],
    }));
    const requestSubscription = vi.fn((callback: VoidFunction) => {
      subscriptionCallback = callback;
      return () => undefined;
    });

    const wrapper = mount(PriceChartWidget, {
      props: {
        baseAsset: asset('xor', 'XOR'),
        requestMethod,
        requestSubscription,
      },
    });
    wrappers.push(wrapper);

    await flushChartDebounce();
    const initialSource = chartHarness.chartSources.at(-1);

    subscriptionCallback?.();
    await flushPromises();
    await nextTick();

    expect(requestMethod).toHaveBeenCalledWith('xor', 'DEFAULT', 1, undefined);
    expect(chartHarness.chartSources.at(-1)).toEqual(initialSource);
    expect(chartHarness.chartSources.at(-1)).toEqual([[latestTimestamp, 1, 2, 1, 3, 10]]);
  });

  it('ignores all-zero subscription updates instead of appending invalid live candles', async () => {
    const latestTimestamp = 1_700_000_000_000;
    let subscriptionCallback: VoidFunction | undefined;
    const requestMethod = vi.fn(async (_entityId: string, _type: string, first: number) => ({
      pageInfo: {
        hasNextPage: false,
        endCursor: undefined,
      },
      edges: [
        {
          cursor: first === 1 ? 'zero-update' : 'initial',
          node:
            first === 1
              ? snapshot(latestTimestamp + 5 * 60 * 1000, [0, 0, 0, 0])
              : snapshot(latestTimestamp, [1, 2, 1, 3]),
        },
      ],
    }));
    const requestSubscription = vi.fn((callback: VoidFunction) => {
      subscriptionCallback = callback;
      return () => undefined;
    });

    const wrapper = mount(PriceChartWidget, {
      props: {
        baseAsset: asset('xor', 'XOR'),
        requestMethod,
        requestSubscription,
      },
    });
    wrappers.push(wrapper);

    await flushChartDebounce();
    const initialSource = chartHarness.chartSources.at(-1);

    subscriptionCallback?.();
    await flushPromises();
    await nextTick();

    expect(requestMethod).toHaveBeenCalledWith('xor', 'DEFAULT', 1, undefined);
    expect(chartHarness.chartSources.at(-1)).toEqual(initialSource);
    expect(chartHarness.chartSources.at(-1)).toEqual([[latestTimestamp, 1, 2, 1, 3, 10]]);
  });

  it('ignores subscription updates with non-finite timestamps', async () => {
    const latestTimestamp = 1_700_000_000_000;
    let subscriptionCallback: VoidFunction | undefined;
    const requestMethod = vi.fn(async (_entityId: string, _type: string, first: number) => ({
      pageInfo: {
        hasNextPage: false,
        endCursor: undefined,
      },
      edges: [
        {
          cursor: first === 1 ? 'invalid-update' : 'initial',
          node: first === 1 ? snapshot(Number.NaN, [9, 10, 8, 11]) : snapshot(latestTimestamp, [1, 2, 1, 3]),
        },
      ],
    }));
    const requestSubscription = vi.fn((callback: VoidFunction) => {
      subscriptionCallback = callback;
      return () => undefined;
    });

    const wrapper = mount(PriceChartWidget, {
      props: {
        baseAsset: asset('xor', 'XOR'),
        requestMethod,
        requestSubscription,
      },
    });
    wrappers.push(wrapper);

    await flushChartDebounce();
    const initialSource = chartHarness.chartSources.at(-1);

    subscriptionCallback?.();
    await flushPromises();
    await nextTick();

    expect(requestMethod).toHaveBeenCalledWith('xor', 'DEFAULT', 1, undefined);
    expect(chartHarness.chartSources.at(-1)).toEqual(initialSource);
    expect(chartHarness.chartSources.at(-1)).toEqual([[latestTimestamp, 1, 2, 1, 3, 10]]);
  });

  it('ignores pair subscription updates when one side is missing from the indexer response', async () => {
    const latestTimestamp = 1_700_000_000_000;
    let subscriptionCallback: VoidFunction | undefined;
    const requestMethod = vi.fn(async (entityId: string, _type: string, first: number) => {
      if (first === 1) {
        return {
          pageInfo: {
            hasNextPage: false,
            endCursor: undefined,
          },
          edges:
            entityId === 'base'
              ? [
                  {
                    cursor: 'base-update',
                    node: snapshot(latestTimestamp + 5 * 60 * 1000, [30, 40, 20, 50]),
                  },
                ]
              : [],
        };
      }

      return {
        pageInfo: {
          hasNextPage: false,
          endCursor: undefined,
        },
        edges: [
          {
            cursor: `${entityId}-initial`,
            node:
              entityId === 'base' ? snapshot(latestTimestamp, [2, 4, 1, 5]) : snapshot(latestTimestamp, [1, 2, 1, 2]),
          },
        ],
      };
    });
    const requestSubscription = vi.fn((callback: VoidFunction) => {
      subscriptionCallback = callback;
      return () => undefined;
    });

    const wrapper = mount(PriceChartWidget, {
      props: {
        baseAsset: asset('base', 'BASE'),
        quoteAsset: asset('quote', 'QUOTE'),
        isAvailable: true,
        requestMethod,
        requestSubscription,
      },
    });
    wrappers.push(wrapper);

    await flushChartDebounce();
    const initialSource = chartHarness.chartSources.at(-1);

    subscriptionCallback?.();
    await flushPromises();
    await nextTick();

    expect(requestMethod).toHaveBeenCalledWith('base', 'DEFAULT', 1, undefined);
    expect(requestMethod).toHaveBeenCalledWith('quote', 'DEFAULT', 1, undefined);
    expect(chartHarness.chartSources.at(-1)).toEqual(initialSource);
    expect(chartHarness.chartSources.at(-1)).toEqual([[latestTimestamp, 2, 2, 1, 2.5, 10]]);
  });

  it('ignores pair subscription updates when base and quote timestamps diverge', async () => {
    const latestTimestamp = 1_700_000_000_000;
    let subscriptionCallback: VoidFunction | undefined;
    const requestMethod = vi.fn(async (entityId: string, _type: string, first: number) => {
      if (first === 1) {
        return {
          pageInfo: {
            hasNextPage: false,
            endCursor: undefined,
          },
          edges: [
            {
              cursor: `${entityId}-update`,
              node:
                entityId === 'base'
                  ? snapshot(latestTimestamp + 5 * 60 * 1000, [30, 40, 20, 50])
                  : snapshot(latestTimestamp + 10 * 60 * 1000, [1, 2, 1, 2]),
            },
          ],
        };
      }

      return {
        pageInfo: {
          hasNextPage: false,
          endCursor: undefined,
        },
        edges: [
          {
            cursor: `${entityId}-initial`,
            node:
              entityId === 'base' ? snapshot(latestTimestamp, [2, 4, 1, 5]) : snapshot(latestTimestamp, [1, 2, 1, 2]),
          },
        ],
      };
    });
    const requestSubscription = vi.fn((callback: VoidFunction) => {
      subscriptionCallback = callback;
      return () => undefined;
    });

    const wrapper = mount(PriceChartWidget, {
      props: {
        baseAsset: asset('base', 'BASE'),
        quoteAsset: asset('quote', 'QUOTE'),
        isAvailable: true,
        requestMethod,
        requestSubscription,
      },
    });
    wrappers.push(wrapper);

    await flushChartDebounce();
    const initialSource = chartHarness.chartSources.at(-1);

    subscriptionCallback?.();
    await flushPromises();
    await nextTick();

    expect(requestMethod).toHaveBeenCalledWith('base', 'DEFAULT', 1, undefined);
    expect(requestMethod).toHaveBeenCalledWith('quote', 'DEFAULT', 1, undefined);
    expect(chartHarness.chartSources.at(-1)).toEqual(initialSource);
    expect(chartHarness.chartSources.at(-1)).toEqual([[latestTimestamp, 2, 2, 1, 2.5, 10]]);
  });

  it('does not insert a current bucket before the indexer returns one', async () => {
    const requestMethod = vi.fn(async () => ({
      pageInfo: {
        hasNextPage: false,
        endCursor: undefined,
      },
      edges: [
        {
          cursor: 'latest',
          node: snapshot(1_700_000_000_000, [1, 2, 1, 3]),
        },
      ],
    }));

    const wrapper = mount(PriceChartWidget, {
      props: {
        baseAsset: asset('xor', 'XOR'),
        requestMethod,
        requestSubscription: vi.fn(() => () => undefined),
      },
    });
    wrappers.push(wrapper);

    await flushChartDebounce();
    const initialSource = chartHarness.chartSources.at(-1);

    await vi.advanceTimersByTimeAsync(12_000);
    await flushPromises();
    await nextTick();

    expect(chartHarness.chartSources.at(-1)).toEqual(initialSource);
    expect(chartHarness.chartSources.at(-1)).toEqual([[1_700_000_000_000, 1, 2, 1, 3, 10]]);
  });
});
