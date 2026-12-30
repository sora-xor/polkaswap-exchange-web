import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { nextTick, reactive } from 'vue';

import NetworkFeeLine from '@/components/shared/NetworkFeeLine.vue';
import { XOR } from '@/lib/substrate/sdk/assets/consts';

const fiatPriceObject = reactive<Record<string, string>>({});
vi.mock('@/stores/wallet', () => ({ useWalletStore: () => ({ fiatPriceObject }) }));
vi.mock('@/composables/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

describe('NetworkFeeLine', () => {
  it('distinguishes an unavailable fee from zero and reacts to fee and fiat price changes', async () => {
    const wrapper = mount(NetworkFeeLine, {
      props: { fee: null },
      global: {
        stubs: {
          InfoLine: {
            name: 'InfoLine',
            props: ['label', 'labelTooltip', 'value', 'fiatValue', 'assetSymbol', 'isFormatted'],
            template: '<div><slot /></div>',
          },
        },
      },
    });
    const line = wrapper.getComponent({ name: 'InfoLine' });
    expect(line.props()).toMatchObject({
      label: 'networkFeeText',
      labelTooltip: 'networkFeeTooltipText',
      assetSymbol: XOR.symbol,
      value: undefined,
      fiatValue: undefined,
    });
    expect(wrapper.text()).toBe('noDataText');

    await wrapper.setProps({ fee: '0' });
    expect(wrapper.text()).toBe('');
    expect(line.props('value')).toBe('0');
    expect(line.props('fiatValue')).toBeUndefined();

    await wrapper.setProps({ fee: '1250000000000000000' });
    expect(line.props('value')).toBe('1.25');
    fiatPriceObject[XOR.address] = '2000000000000000000';
    await nextTick();
    expect(line.props('fiatValue')).toBe('2.5');

    await wrapper.setProps({ fee: null });
    expect(line.props('value')).toBeUndefined();
    expect(line.props('fiatValue')).toBeUndefined();
    expect(wrapper.text()).toBe('noDataText');
    wrapper.unmount();
  });
});
