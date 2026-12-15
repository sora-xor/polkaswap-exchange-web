import { shallowMount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';

import ConfirmBridgeTransaction from '@/components/shared/Dialog/ConfirmBridgeTransaction.vue';

vi.mock('@/composables/useNetworkFormatter', () => ({
  useNetworkFormatter: () => ({ getNetworkName: () => 'Ethereum', getNetworkIcon: () => '' }),
}));

describe('ConfirmBridgeTransaction', () => {
  it('preserves every digit of both amounts, including a difference in the last decimal', () => {
    const wrapper = shallowMount(ConfirmBridgeTransaction, {
      props: { visible: true, amountSend: '1234.000000000000000002', amountReceived: '1234.000000000000000001' },
      global: { stubs: { DialogBase: { template: '<div><slot /></div>' } } },
    });

    expect(wrapper.findAll('.token-value').map((row) => row.text())).toEqual([
      '1,234.000000000000000002',
      '1,234.000000000000000001',
    ]);
    wrapper.unmount();
  });
});
