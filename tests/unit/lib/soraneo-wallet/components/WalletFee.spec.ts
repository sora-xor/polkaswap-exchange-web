import { FPNumber } from '@/lib/substrate/sdk';
import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';

import WalletFee from '@/lib/soraneo-wallet/src/components/WalletFee.vue';

vi.mock('@/composables/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/lib/soraneo-wallet/src/composables/useFormattedAmount', () => ({
  useFormattedAmount: () => ({ getFPNumberFiatAmountByFPNumber: () => null }),
}));
vi.mock('@/lib/soraneo-wallet/src/components/InfoLine.vue', () => ({
  default: { props: ['value', 'assetSymbol'], template: '<div>{{value}} {{assetSymbol}}</div>' },
}));

describe('WalletFee', () => {
  it.each([
    ['1', '0.000000000000000001'],
    ['100000000000000001', '0.100000000000000001'],
    ['0', '0'],
  ])('shows %s base units without losing nonzero fee digits', (units, display) => {
    const wrapper = mount(WalletFee, { props: { value: FPNumber.fromCodecValue(units) } });
    expect(wrapper.text()).toBe(display + ' XOR');
    wrapper.unmount();
  });
});
