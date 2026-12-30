import { mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import ValidatorsType from '@/features/staking/pages/SoraValidatorsTypePage.vue';
import { SoraStakingPageNames, ValidatorsListMode } from '@/modules/staking/sora/consts';

const push = vi.fn();
const setValidatorsType = vi.fn();

vi.mock('@/composables/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('vue-router', () => ({ useRouter: () => ({ push }) }));
vi.mock('@/modules/staking/sora/composables/useSoraStaking', () => ({
  useSoraStaking: () => ({ setValidatorsType }),
}));
vi.mock('@/modules/staking/sora/components/StakingHeader.vue', () => ({
  default: { template: '<header><slot /></header>' },
}));
vi.mock('@/modules/staking/sora/components/ValidatorsAttentionDialog.vue', () => ({
  default: {
    name: 'ValidatorsAttentionDialog',
    props: { visible: Boolean, parentLoading: Boolean },
    emits: ['update:visible', 'proceed'],
    template: '<button class="proceed" @click="$emit(\'proceed\')" />',
  },
}));

describe('SoraValidatorsTypePage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    ['.card button', ValidatorsListMode.RECOMMENDED],
    ['.manual-select', ValidatorsListMode.SELECT],
  ])('requires confirmation for %s', async (selector, mode) => {
    const wrapper = mount(ValidatorsType);
    const dialog = wrapper.getComponent({ name: 'ValidatorsAttentionDialog' });

    expect(dialog.props('visible')).toBe(false);
    await wrapper.get(selector).trigger('click');
    expect(setValidatorsType).toHaveBeenCalledExactlyOnceWith(mode);
    expect(dialog.props('visible')).toBe(true);
    expect(push).not.toHaveBeenCalled();

    await wrapper.get('.proceed').trigger('click');
    expect(push).toHaveBeenCalledExactlyOnceWith({ name: SoraStakingPageNames.SelectValidators });
    expect(dialog.props('visible')).toBe(false);
  });

  it('forwards changes in parent loading and allows dismissal without navigating', async () => {
    const wrapper = mount(ValidatorsType);
    const dialog = wrapper.getComponent({ name: 'ValidatorsAttentionDialog' });
    await wrapper.get('.manual-select').trigger('click');
    expect(dialog.props('parentLoading')).toBe(false);
    await wrapper.setProps({ parentLoading: true });
    expect(dialog.props('parentLoading')).toBe(true);

    dialog.vm.$emit('update:visible', false);
    await wrapper.vm.$nextTick();
    expect(dialog.props('visible')).toBe(false);
    expect(push).not.toHaveBeenCalled();
  });
});
