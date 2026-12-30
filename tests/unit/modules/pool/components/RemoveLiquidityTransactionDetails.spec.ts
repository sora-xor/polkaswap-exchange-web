import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { Operation } from '@/lib/substrate/sdk';
import { XOR } from '@/lib/substrate/sdk/assets/consts';

import './liquidityReview';
import RemoveLiquidityTransactionDetails from '@/modules/pool/components/RemoveLiquidity/TransactionDetails.vue';

vi.mock('@/stores/pool', () => ({
  usePoolStore: () => ({
    removeLiquidityShareOfPool: '12.5',
    removeLiquidityFirstToken: { symbol: 'DEMO1' },
    removeLiquiditySecondToken: { symbol: 'DEMO2' },
    removeLiquidityPriceReversed: '0.25',
    removeLiquidityPrice: '4',
  }),
}));
vi.mock('@/stores/settings', () => ({
  useSettingsStore: () => ({ networkFees: { [Operation.RemoveLiquidity]: '25000000000000000' } }),
}));
vi.mock('@/stores/wallet', () => ({
  useWalletStore: () => ({ fiatPriceObject: { [XOR.address]: '2000000000000000000' } }),
}));
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }));

describe('RemoveLiquidityTransactionDetails.vue', () => {
  it('pairs the price with the opposite asset and converts the codec fee to XOR and fiat', () => {
    const wrapper = mount(RemoveLiquidityTransactionDetails, { props: { infoOnly: false } });
    const [share, first, second, fee] = wrapper.findAll('.info-line');
    expect(share.text()).toBe('removeLiquidity.shareOfPool 12.5%');
    expect(first.text()).toContain('1 DEMO1 = 0.25');
    expect(first.attributes('data-asset')).toBe('DEMO2');
    expect(second.text()).toContain('1 DEMO2 = 4');
    expect(second.attributes('data-asset')).toBe('DEMO1');
    expect(fee.text()).toBe('networkFeeText 0.025');
    expect(fee.attributes('data-asset')).toBe('XOR');
    expect(fee.attributes('data-fiat')).toBe('0.05');
    wrapper.unmount();
  });
});
