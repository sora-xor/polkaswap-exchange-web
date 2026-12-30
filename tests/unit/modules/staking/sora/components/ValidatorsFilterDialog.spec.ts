import { mount } from '@vue/test-utils';
import { reactive, nextTick } from 'vue';
import { describe, expect, it, vi } from 'vitest';

import { emptyValidatorsFilter } from '@/modules/staking/sora/consts';

const translations: Record<string, string> = {
  'soraStaking.validatorsFilterDialog.filters.hasIdentity.name': 'Identity',
  'soraStaking.validatorsFilterDialog.filters.hasIdentity.description': 'has identity',
  'soraStaking.validatorsFilterDialog.filters.notSlashed.name': 'Not slashed',
  'soraStaking.validatorsFilterDialog.filters.notSlashed.description': 'not slashed',
  'soraStaking.validatorsFilterDialog.filters.notOversubscribed.name': 'Not oversubscribed',
  'soraStaking.validatorsFilterDialog.filters.notOversubscribed.description': 'not over',
  'soraStaking.validatorsFilterDialog.filters.twoValidatorsPerIdentity.name': 'Two per identity',
  'soraStaking.validatorsFilterDialog.filters.twoValidatorsPerIdentity.description': 'two per identity',
};

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string) => translations[key] ?? key,
  }),
}));

import ValidatorsFilterDialog from '@/modules/staking/sora/components/ValidatorsFilterDialog.vue';

const mountComponent = (filter = { ...emptyValidatorsFilter }) =>
  mount(ValidatorsFilterDialog, {
    props: {
      visible: true,
      filter,
    },
    global: {
      stubs: {
        's-button': { template: '<button><slot /></button>' },
        'dialog-base': {
          template: '<div class="dialog-base-stub"><slot /></div>',
        },
        's-switch': {
          props: ['modelValue'],
          emits: ['update:modelValue'],
          template: '<button class="switch-stub" @click="$emit(\'update:modelValue\', !$props.modelValue)"></button>',
        },
      },
    },
  });

describe('ValidatorsFilterDialog.vue', () => {
  it('renders one translated row for each known filter', () => {
    const wrapper = mountComponent();

    const items = wrapper.findAll('.filter-item');

    expect(items).toHaveLength(4);
    expect(wrapper.text()).toContain('Identity');
    expect(wrapper.text()).toContain('has identity');
    expect(wrapper.text()).toContain('Two per identity');
    expect(wrapper.text()).not.toContain('soraStaking.validatorsFilterDialog.filters');
  });

  it('emits a separate snapshot and only resets the local edits', async () => {
    const filter = { ...emptyValidatorsFilter, notSlashed: true };
    const wrapper = mountComponent(filter);
    await wrapper.get('.switch-stub').trigger('click');
    await wrapper.get('.save-button').trigger('click');
    await wrapper.get('.reset-all').trigger('click');
    expect(wrapper.findAll('.is-active')).toHaveLength(0);
    expect(wrapper.emitted('save')).toEqual([[{ ...filter, hasIdentity: true }]]);
    expect(filter).toEqual({ ...emptyValidatorsFilter, notSlashed: true });
  });

  it('tracks open filter changes and discards unsaved edits on reopening', async () => {
    const filter = reactive({ ...emptyValidatorsFilter });
    const wrapper = mountComponent(filter);
    filter.notSlashed = true;
    await nextTick();
    expect(wrapper.findAll('.is-active')).toHaveLength(1);
    await wrapper.get('.switch-stub').trigger('click');
    expect(wrapper.findAll('.is-active')).toHaveLength(2);
    await wrapper.setProps({ visible: false });
    filter.notSlashed = false;
    await nextTick();
    expect(wrapper.findAll('.is-active')).toHaveLength(2);
    await wrapper.setProps({ visible: true });
    expect(wrapper.findAll('.is-active')).toHaveLength(0);
  });
});
