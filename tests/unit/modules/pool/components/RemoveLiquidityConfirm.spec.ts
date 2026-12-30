import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { FPNumber } from '@/lib/substrate/math';

import './liquidityReview';
import RemoveLiquidityConfirm from '@/modules/pool/components/RemoveLiquidity/Confirm.vue';

vi.mock('@/stores/pool', () => ({
  usePoolStore: () => ({
    removeLiquidityFirstTokenAmount: '1.01',
    removeLiquiditySecondTokenAmount: '2.02',
    removeLiquidityOutputs: [new FPNumber('1.000000000000000001'), new FPNumber('0.00000001', 8)],
    removeLiquidityFirstToken: { symbol: 'DEMO1' },
    removeLiquiditySecondToken: { symbol: 'DEMO2' },
  }),
}));
vi.mock('@/stores/settings', () => ({ useSettingsStore: () => ({ slippageTolerance: '0.5' }) }));
vi.mock('@/stores/wallet', () => ({ useWalletStore: () => ({ fiatPriceObject: {} }) }));
vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string, params?: { slippageTolerance: string }) => params?.slippageTolerance ?? key }),
}));

/** Keep the real review and transaction details together to verify the amounts actually shown. */
function mountComponent() {
  return mount(RemoveLiquidityConfirm, {
    props: { visible: true },
    global: { stubs: { SButton: { template: '<button><slot /></button>' }, SDivider: true, SIcon: true } },
  });
}

describe('RemoveLiquidityConfirm.vue', () => {
  it('renders projected outputs with independent precision even when edited amounts differ', () => {
    const wrapper = mountComponent();
    expect(wrapper.findAll('.token-value').map((node) => node.text())).toEqual(['1.000000000000000001', '0.00000001']);
    expect(wrapper.findAll('.token').map((node) => node.text())).toEqual(['DEMO1', 'DEMO2']);
    expect(wrapper.get('.transaction-message').text()).toBe('0.5');
    wrapper.unmount();
  });

  it('leaves closing to the parent and ignores repeated clicks while loading', async () => {
    const wrapper = mountComponent();
    await wrapper.get('button').trigger('click');
    expect(wrapper.emitted('confirm')).toHaveLength(1);
    expect(wrapper.emitted('update:visible')).toBeUndefined();
    await wrapper.setProps({ parentLoading: true });
    await wrapper.get('button').trigger('click');
    expect(wrapper.emitted('confirm')).toHaveLength(1);
    wrapper.unmount();
  });
});
