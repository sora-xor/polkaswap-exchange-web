import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { reactive } from 'vue';

import SupplyChart from '@/components/shared/Widget/SupplyChart.vue';
import { FPNumber } from '@/lib/substrate/math';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import type { ChartData, fetchAssetSupplyData } from '@/indexer/queries/asset/supply';

const read = vi.hoisted(() => vi.fn<typeof fetchAssetSupplyData>());
const settings = reactive({ indexerType: 'pi', indexers: { pi: { endpoint: '' } }, soraNetwork: 'Prod' });
vi.mock('@/stores/settings', () => ({ useSettingsStore: () => settings }));
vi.mock('@/indexer/queries/asset/supply', () => ({ fetchAssetSupplyData: read }));
vi.mock('@/components/shared/Widget/Base.vue', () => ({
  default: { template: '<div><slot name="filters"/><slot/></div>' },
}));
vi.mock('@/components/shared/Stats/StatsFilter.vue', () => ({
  default: {
    props: ['filters'],
    template: '<button class="filter" @click="$emit(\'update:modelValue\', filters[1])"/>',
  },
}));
vi.mock('@/components/shared/Chart/ChartSkeleton.vue', () => ({
  default: { name: 'Skeleton', props: ['loading', 'isError', 'isEmpty'], template: '<div><slot/></div>' },
}));
vi.mock('@/components/shared/Input/TokenSelectButton.vue', () => ({ default: {} }));
vi.mock('@/components/shared/SelectAsset/SelectToken.vue', () => ({ default: {} }));
vi.mock('@/components/shared/PriceChange.vue', () => ({
  default: { name: 'Change', props: ['value'], template: '<span/>' },
}));
vi.mock('@/lib/soraneo-wallet/src/components/FormattedAmount.vue', () => ({
  default: { props: ['value'], template: '<span>{{value}}</span>' },
}));
vi.mock('@/lib/echarts/component', () => ({
  default: { name: 'Plot', props: ['option'], template: '<div/>' },
}));
vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

/** Build a complete snapshot without converting through a floating point balance. */
const row = (amount: string, timestamp = 2, decimals = 18): ChartData => ({
  timestamp,
  value: FPNumber.fromNatural(amount, decimals),
  mint: FPNumber.fromNatural('12'),
  burn: FPNumber.ZERO,
});

describe('Supply chart', () => {
  beforeEach(() => {
    read.mockReset().mockResolvedValue([]);
    settings.indexers.pi.endpoint = 'https://first.example/graphql';
    settings.soraNetwork = 'Prod';
  });

  it.each(['resolve', 'reject'])(
    'ignores a previous token that settles late (%s) without blocking the current token',
    async (mode) => {
      const old = Promise.withResolvers<ChartData[]>();
      read.mockReturnValueOnce(old.promise).mockResolvedValueOnce([row('0.000001')]);
      const wrapper = mount(SupplyChart, { props: { predefinedToken: XOR } });
      await wrapper.setProps({ predefinedToken: { ...XOR, address: 'next', decimals: 6 } });
      await flushPromises();
      expect(read).toHaveBeenLastCalledWith('next', expect.any(Number), expect.any(Number), expect.any(String), 6);
      const skeleton = wrapper.getComponent({ name: 'Skeleton' });
      expect(skeleton.props('loading')).toBe(false);
      if (mode === 'resolve') old.resolve([row('7')]);
      else old.reject(new Error('old failure'));
      await flushPromises();
      expect(skeleton.props('isError')).toBe(false);
      expect(wrapper.getComponent({ name: 'Plot' }).props('option').dataset.source).toEqual([[2, 0.000001, 12, 0]]);
      wrapper.unmount();
    }
  );

  it('binds the supply dimension, preserves the smallest amount and omits a percentage from zero', async () => {
    read.mockResolvedValueOnce([row('0.000000000000000001'), row('0', 1)]);
    const wrapper = mount(SupplyChart, { props: { predefinedToken: XOR } });
    await flushPromises();
    const option = wrapper.getComponent({ name: 'Plot' }).props('option');
    expect(option.dataset.dimensions).toContain(option.series[0].encode.y);
    expect(option.dataset.source[0][1]).toBe(1e-18);
    expect(
      option.tooltip.formatter([
        { marker: '', seriesName: 'Supply', seriesIndex: 0, dataIndex: 0, data: option.dataset.source[0] },
      ])
    ).toContain('0.000000000000000001');
    expect(wrapper.findComponent({ name: 'Change' }).exists()).toBe(false);
    wrapper.unmount();
  });

  it('re-reads the same address if its precision changes and computes an indivisible token trend', async () => {
    read.mockResolvedValueOnce([row('99')]).mockResolvedValueOnce([row('5', 2, 0), row('4', 1, 0)]);
    const wrapper = mount(SupplyChart, { props: { predefinedToken: XOR } });
    await flushPromises();
    await wrapper.setProps({ predefinedToken: { ...XOR, decimals: 0 } });
    await flushPromises();
    expect(read).toHaveBeenCalledTimes(2);
    expect(wrapper.getComponent({ name: 'Change' }).props('value').toString()).toBe('25');
    wrapper.unmount();
  });

  it('waits for the parent, discards old filters, and clears immediately when the endpoint disappears', async () => {
    const old = Promise.withResolvers<ChartData[]>();
    read.mockReturnValueOnce(old.promise).mockResolvedValueOnce([row('18')]);
    const wrapper = mount(SupplyChart, { props: { predefinedToken: XOR, parentLoading: true } });
    await wrapper.get('.filter').trigger('click');
    expect(read).not.toHaveBeenCalled();
    await wrapper.setProps({ parentLoading: false });
    await flushPromises();
    expect(read).toHaveBeenCalledTimes(1);
    settings.soraNetwork = 'Test';
    await flushPromises();
    expect(read).toHaveBeenCalledTimes(2);
    const skeleton = wrapper.getComponent({ name: 'Skeleton' });
    expect(skeleton.props('isEmpty')).toBe(false);
    settings.indexers.pi.endpoint = '';
    await flushPromises();
    old.resolve([row('99')]);
    await flushPromises();
    expect(skeleton.props('isEmpty')).toBe(true);
    expect(skeleton.props('loading')).toBe(false);
    expect(read).toHaveBeenCalledTimes(2);
    wrapper.unmount();
  });
});
