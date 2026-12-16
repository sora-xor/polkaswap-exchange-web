import { FPNumber } from '@/lib/substrate/math';
import type { fetchData } from '@/indexer/queries/network/tvl';
import { flushPromises, mount } from '@vue/test-utils';
import { defineComponent, nextTick, reactive } from 'vue';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import TvlChart from '@/features/misc/components/stats/TvlChart.vue';
import tvlChartSource from '@/features/misc/components/stats/TvlChart.vue?raw';

const fetchDataMock = vi.hoisted(() => vi.fn<typeof fetchData>().mockResolvedValue([]));
const settingsStoreMock = vi.hoisted(() => ({ state: undefined as any }));

vi.mock('@/components/shared/Widget/Base.vue', () => ({
  default: {
    template: '<div><slot name="filters"></slot><slot></slot></div>',
  },
}));

vi.mock('@/components/shared/Chart/ChartSkeleton.vue', () => ({
  default: {
    props: ['loading', 'isEmpty', 'isError'],
    template:
      '<div class="chart-skeleton-stub" :data-loading="String(loading)" :data-empty="String(isEmpty)" :data-error="String(isError)"><slot /></div>',
  },
}));

vi.mock('@/components/shared/PriceChange.vue', () => ({
  default: {
    template: '<div class="price-change-stub"></div>',
  },
}));

vi.mock('@/components/shared/Stats/StatsFilter.vue', () => ({
  default: {
    template: '<div><slot /></div>',
  },
}));

vi.mock('@/lib/soraneo-wallet/src/components/FormattedAmount.vue', () => ({
  default: defineComponent({
    template: '<div><slot name="prefix"></slot><slot></slot></div>',
  }),
}));

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    TranslationConsts: {
      TVL: 'TVL',
    },
  }),
}));

vi.mock('@/composables/useChartSpec', () => ({
  useChartSpec: () => ({
    gridSpec: (option: object) => option,
    xAxisSpec: () => ({}),
    yAxisSpec: (option: object) => option,
    tooltipSpec: (options: object) => options,
    lineSeriesSpec: (options: object) => options,
  }),
}));

vi.mock('@/lib/echarts/component', () => ({
  default: defineComponent({
    name: 'VChartStub',
    props: ['option'],
    template: '<div class="v-chart-stub"></div>',
  }),
}));

vi.mock('@/indexer/queries/network/tvl', () => ({
  fetchData: fetchDataMock,
}));

vi.mock('@/stores/settings', async () => {
  const { reactive } = await import('vue');

  settingsStoreMock.state ??= reactive({
    nodeIsConnected: false,
    indexerEndpoint: 'https://initial.example/graphql',
  });

  return {
    useSettingsStore: () => ({
      get nodeIsConnected() {
        return settingsStoreMock.state.nodeIsConnected;
      },
      get soraNetwork() {
        return settingsStoreMock.state.soraNetwork;
      },
      get indexerType() {
        return 'POLKASWAP';
      },
      get indexers() {
        return {
          POLKASWAP: {
            endpoint: settingsStoreMock.state.indexerEndpoint,
          },
        };
      },
    }),
  };
});

vi.mock('@/consts/snapshots', () => ({
  SECONDS_IN_TYPE: {
    day: 24 * 60 * 60,
  },
  NETWORK_STATS_FILTERS: [
    {
      label: '1D',
      type: 'day',
      count: 1,
    },
  ],
}));

vi.mock('pinia', async (importOriginal) => {
  const actual = await importOriginal<typeof import('pinia')>();

  return {
    ...actual,
    storeToRefs: () => ({
      exchangeRate: { value: 1 },
      currencySymbol: { value: '$' },
    }),
  };
});

describe('TvlChart', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    settingsStoreMock.state = reactive({
      nodeIsConnected: false,
      indexerEndpoint: 'https://initial.example/graphql',
    });
  });

  it('keeps chart skeleton loading when node is disconnected and data is unresolved', async () => {
    fetchDataMock.mockResolvedValueOnce([]);

    const wrapper = mount(TvlChart, {
      global: {
        stubs: {
          VChart: true,
          'v-chart': true,
        },
      },
    });

    await nextTick();
    await nextTick();

    const skeleton = wrapper.find('.chart-skeleton-stub');
    expect(skeleton.exists()).toBe(true);
    expect(skeleton.attributes('data-loading')).toBe('true');
  });

  it('stops chart skeleton loading when node is connected even with empty dataset', async () => {
    settingsStoreMock.state.nodeIsConnected = true;
    fetchDataMock.mockResolvedValueOnce([]);

    const wrapper = mount(TvlChart, {
      global: {
        stubs: {
          VChart: true,
          'v-chart': true,
        },
      },
    });

    await nextTick();
    await nextTick();

    const skeleton = wrapper.find('.chart-skeleton-stub');
    expect(skeleton.exists()).toBe(true);
    expect(skeleton.attributes('data-loading')).toBe('false');
  });

  it('renders without runtime errors when translation consts are available', async () => {
    fetchDataMock.mockResolvedValueOnce([]);

    const wrapper = mount(TvlChart, {
      global: {
        stubs: {
          VChart: true,
          'v-chart': true,
        },
      },
    });

    await nextTick();

    expect(wrapper.exists()).toBe(true);
    expect(fetchDataMock).toHaveBeenCalled();
    expect(wrapper.find('.price-change-stub').exists()).toBe(false);
  });

  it('requests TVL through the current second so the latest indexer bucket is included', async () => {
    const dateNowSpy = vi.spyOn(Date, 'now').mockReturnValue(1_782_755_207_999);
    fetchDataMock.mockResolvedValueOnce([]);

    try {
      mount(TvlChart, {
        global: {
          stubs: {
            VChart: true,
            'v-chart': true,
          },
        },
      });

      await nextTick();
      await nextTick();

      expect(fetchDataMock).toHaveBeenCalledWith(1_782_755_207, 1_782_668_807, 'day');
    } finally {
      dateNowSpy.mockRestore();
    }
  });

  it('refreshes unresolved TVL data when the indexer endpoint becomes available', async () => {
    settingsStoreMock.state.indexerEndpoint = '';
    fetchDataMock.mockResolvedValue([]);

    mount(TvlChart, {
      global: {
        stubs: {
          VChart: true,
          'v-chart': true,
        },
      },
    });

    await nextTick();
    await nextTick();
    expect(fetchDataMock).toHaveBeenCalledTimes(0);

    settingsStoreMock.state.indexerEndpoint = 'https://indexer.example/graphql';
    await nextTick();
    await nextTick();

    expect(fetchDataMock).toHaveBeenCalledTimes(1);
  });

  it('keeps data from the latest endpoint refresh when an older request resolves last', async () => {
    let resolveOldRequest!: (value: Array<{ timestamp: number; value: FPNumber }>) => void;
    let resolveNewRequest!: (value: Array<{ timestamp: number; value: FPNumber }>) => void;
    const oldRequest = new Promise<Array<{ timestamp: number; value: FPNumber }>>((resolve) => {
      resolveOldRequest = resolve;
    });
    const newRequest = new Promise<Array<{ timestamp: number; value: FPNumber }>>((resolve) => {
      resolveNewRequest = resolve;
    });
    fetchDataMock.mockImplementationOnce(() => oldRequest).mockImplementationOnce(() => newRequest);

    const wrapper = mount(TvlChart);
    await nextTick();

    settingsStoreMock.state.indexerEndpoint = 'https://indexer.example/graphql';
    await nextTick();
    expect(fetchDataMock).toHaveBeenCalledTimes(2);

    resolveNewRequest([{ timestamp: 2, value: new FPNumber(22) }]);
    await flushPromises();
    resolveOldRequest([{ timestamp: 1, value: new FPNumber(11) }]);
    await flushPromises();

    const option = wrapper.findComponent({ name: 'VChartStub' }).props('option') as {
      dataset: { source: Array<[number, number]> };
    };
    expect(option.dataset.source).toEqual([[2, 22]]);
  });

  it('shows the retry control when the indexer fails before a node connects', async () => {
    fetchDataMock.mockRejectedValueOnce(new Error('page failed'));
    const wrapper = mount(TvlChart);
    await flushPromises();
    const skeleton = wrapper.get('.chart-skeleton-stub');
    expect(skeleton.attributes('data-loading')).toBe('false');
    expect(skeleton.attributes('data-error')).toBe('true');
    settingsStoreMock.state.nodeIsConnected = true;
    await flushPromises();
    expect(fetchDataMock).toHaveBeenCalledTimes(2);
    expect(skeleton.attributes('data-error')).toBe('false');
    wrapper.unmount();
  });

  it('shows no latest value or trend for a missing reading and preserves small observations', async () => {
    fetchDataMock.mockResolvedValueOnce([
      { timestamp: 2, value: null },
      { timestamp: 1, value: new FPNumber('0.00000001') },
    ]);
    const wrapper = mount(TvlChart);
    await flushPromises();
    const option = wrapper.findComponent({ name: 'VChartStub' }).props('option');
    expect(option.dataset.source).toEqual([
      [1, 0.00000001],
      [2, null],
    ]);
    expect(option.series[0]).toMatchObject({ endLabel: { show: false }, connectNulls: false, showSymbol: true });
    expect(option.series[0].symbolSize(null, { dataIndex: 0 })).toBeGreaterThan(0);
    expect(option.tooltip.formatter([{ dataIndex: 1 }])).toBe('footer.statistics.title.unavailable');
    expect(option.tooltip.formatter([{ dataIndex: 0 }])).toContain('0.00000001');
    expect(wrapper.text()).toContain('footer.statistics.title.unavailable');
    expect(wrapper.find('.price-change-stub').exists()).toBe(false);
    wrapper.unmount();
  });

  it('distinguishes close TVL ticks even when they share the same compact label', async () => {
    fetchDataMock.mockResolvedValueOnce([
      { timestamp: 2, value: new FPNumber('79224.37326105') },
      { timestamp: 1, value: new FPNumber('79223.33999102') },
    ]);
    const wrapper = mount(TvlChart);
    await flushPromises();
    const option = wrapper.getComponent({ name: 'VChartStub' }).props('option');
    const labels = [79223.2, 79223.4, 79223.6, 79223.8, 79224, 79224.2, 79224.4].map(option.yAxis.axisLabel.formatter);
    expect(new Set(labels).size).toBe(7);
    expect(option.grid.left).toBeGreaterThan(45);
    wrapper.unmount();
  });

  it('traces forward through the selected range and keeps the latest highlight on an observed zero', async () => {
    fetchDataMock.mockResolvedValueOnce([
      { timestamp: 3, value: FPNumber.ZERO },
      { timestamp: 2, value: new FPNumber('0.000000000000000001') },
      { timestamp: 1, value: new FPNumber(18) },
    ]);
    const wrapper = mount(TvlChart);
    await flushPromises();
    const option = wrapper.getComponent({ name: 'VChartStub' }).props('option');
    expect(option.dataset.source).toEqual([
      [1, 18],
      [2, 1e-18],
      [3, 0],
    ]);
    expect(option.series[0]).toMatchObject({ endLabel: { show: true }, showSymbol: false, connectNulls: false });
    expect(option.series[0].animationDuration).toBeGreaterThan(0);
    expect(option.tooltip.formatter([{ dataIndex: 1 }])).toContain('0.000000000000000001');
    expect(option.tooltip.formatter([{ dataIndex: 2 }])).toMatch(/^\$ 0(\.00)?$/);
    expect(wrapper.get('.stats-summary dd').attributes('title')).toBe('$0.000000000000000001');
    wrapper.unmount();
  });

  it('withdraws data on a network change and ignores a result after endpoint removal', async () => {
    let finish!: (rows: Awaited<ReturnType<typeof fetchData>>) => void;
    fetchDataMock.mockResolvedValueOnce([{ timestamp: 1, value: new FPNumber(2) }]).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    const wrapper = mount(TvlChart);
    await flushPromises();
    settingsStoreMock.state.soraNetwork = 'Test';
    await nextTick();
    const skeleton = wrapper.get('.chart-skeleton-stub');
    expect(skeleton.attributes('data-empty')).toBe('true');
    expect(fetchDataMock).toHaveBeenCalledTimes(2);
    settingsStoreMock.state.indexerEndpoint = '';
    await nextTick();
    finish([{ timestamp: 2, value: new FPNumber(4) }]);
    await flushPromises();
    expect(skeleton.attributes('data-empty')).toBe('true');
    expect(fetchDataMock).toHaveBeenCalledTimes(2);
    wrapper.unmount();
  });

  it('uses direct shared imports instead of the central lazy registry', () => {
    expect(tvlChartSource).not.toContain('lazyComponent(');
    expect(tvlChartSource).not.toContain('Components.');
    expect(tvlChartSource).not.toContain("from '@/router'");
    expect(tvlChartSource).toContain("from '@/lib/soraneo-wallet/src/components/FormattedAmount.vue'");
    expect(tvlChartSource).toContain("import BaseWidget from '@/components/shared/Widget/Base.vue';");
    expect(tvlChartSource).toContain("import ChartSkeleton from '@/components/shared/Chart/ChartSkeleton.vue';");
    expect(tvlChartSource).toContain("import PriceChange from '@/components/shared/PriceChange.vue';");
    expect(tvlChartSource).toContain("import StatsFilter from '@/components/shared/Stats/StatsFilter.vue';");
  });
});
