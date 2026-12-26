import { mount } from '@vue/test-utils';
import { ref } from 'vue';
import { describe, expect, it, vi } from 'vitest';

import StatusBadge from '@/modules/staking/sora/components/StatusBadge.vue';
import { tokenLogoStub } from '@tests/stubs/walletComponents';

const maxApy = ref(0);

vi.mock('@/modules/staking/sora/composables/useSoraStaking', () => ({
  useSoraStaking: () => ({ maxApy, rewardAsset: ref({ symbol: 'VAL' }) }),
}));

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

describe('SORA v2 staking list', () => {
  it('identifies the reward without guessing account status or a missing yield', async () => {
    const wrapper = mount(StatusBadge, { global: { stubs: { TokenLogo: tokenLogoStub } } });
    expect(wrapper.text()).toContain('soraStaking.info.rewardToken');
    expect(wrapper.text()).toContain('VAL');
    expect(wrapper.text()).not.toMatch(/APY|APR|calculatingText|demeterFarming/);
    maxApy.value = 12.34;
    await wrapper.vm.$nextTick();
    expect(wrapper.text()).toMatch(/Max\. APY 12\.34%$/);
  });
});
