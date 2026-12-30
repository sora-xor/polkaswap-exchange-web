import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';

import DialogTitle from '@/modules/staking/demeter/components/DialogTitle.vue';

vi.mock('@/lib/soraneo-wallet/src/components/TokenLogo.vue', () => ({
  default: { props: ['token'], template: '<span class="single">{{ token.symbol }}</span>' },
}));
vi.mock('@/components/shared/PairTokenLogo.vue', () => ({
  default: {
    props: ['firstToken', 'secondToken'],
    template: '<span class="pair">{{ firstToken.symbol }}/{{ secondToken.symbol }}</span>',
  },
}));

describe('Demeter DialogTitle', () => {
  it('keeps the logo and title in sync while farm assets arrive or change', async () => {
    const wrapper = mount(DialogTitle, {
      props: { isFarm: true },
      global: { stubs: { SRow: { template: '<div><slot /></div>' } } },
    });
    expect(wrapper.find('.dialog-title-text').exists()).toBe(false);

    await wrapper.setProps({ poolAsset: { symbol: 'KSM' } });
    expect(wrapper.get('.single').text()).toBe('KSM');
    expect(wrapper.get('.dialog-title-text').text()).toBe('KSM');

    await wrapper.setProps({ baseAsset: { symbol: 'XOR' } });
    expect(wrapper.get('.pair').text()).toBe('XOR/KSM');
    expect(wrapper.get('.dialog-title-text').text()).toBe('XOR-KSM');

    await wrapper.setProps({ isFarm: false });
    expect(wrapper.find('.pair').exists()).toBe(false);
    expect(wrapper.get('.single').text()).toBe('KSM');
    expect(wrapper.get('.dialog-title-text').text()).toBe('KSM');
  });
});
