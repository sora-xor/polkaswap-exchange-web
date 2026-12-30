import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { defineComponent } from 'vue';

import { dialogProps, networkFees } from './dialogFixtures';
import { Operation } from '@/lib/substrate/sdk/types';
import StakeDialog from '@/modules/staking/demeter/components/StakeDialog.vue';

import type { DemeterLiquidityParams } from '@/stores/demeterFarming/types';

const stubs = {
  's-form': defineComponent({ template: '<form><slot /></form>' }),
  's-float-input': defineComponent({
    name: 'SFloatInputStub',
    props: ['value', 'decimals', 'max'],
    emits: ['update:modelValue'],
    template: '<div class="float-input-stub"><slot /></div>',
  }),
  's-slider': defineComponent({
    name: 'SSliderStub',
    props: ['value', 'showTooltip'],
    emits: ['input'],
    template: '<div class="slider-stub"></div>',
  }),
  's-button': defineComponent({
    name: 'SButtonStub',
    props: ['disabled', 'loading', 'type'],
    emits: ['click'],
    template: '<button class="s-button-stub" :disabled="disabled" @click="$emit(\'click\')"><slot /></button>',
  }),
};

/** Mount with the same pool and account mode so amounts use the real staking or liquidity balance. */
function mountStake({ isFarm = false, isAdding = true } = {}) {
  return mount(StakeDialog, {
    props: {
      ...dialogProps,
      isAdding,
      pool: { ...dialogProps.pool, isFarm },
      accountPool: { ...dialogProps.accountPool, isFarm },
    },
    global: { stubs },
  });
}

describe('Demeter StakeDialog', () => {
  it('resets the entered value whenever visibility toggles back to true', async () => {
    const wrapper = mountStake();
    const tokenInput = wrapper.getComponent({ name: 'TokenInputStub' });
    await tokenInput.vm.$emit('update:modelValue', '42');
    expect(tokenInput.props('modelValue')).toBe('42');

    await wrapper.setProps({ visible: false });
    await wrapper.setProps({ visible: true });
    expect(tokenInput.props('modelValue')).toBe('');
  });

  it('emits the exact add amount and current pool on confirm', async () => {
    const wrapper = mountStake();
    await wrapper.getComponent({ name: 'TokenInputStub' }).vm.$emit('update:modelValue', '5.000000000000000001');
    await wrapper.get('.action-button').trigger('click');
    const payload = wrapper.emitted('add')?.[0]?.[0] as DemeterLiquidityParams;
    expect(payload.value.toString()).toBe('5.000000000000000001');
    expect(payload.pool).toEqual(dialogProps.pool);
    expect(payload.accountPool).toEqual(dialogProps.accountPool);
  });

  it('disables confirmation without an amount and reflects the parent loading state', async () => {
    const wrapper = mountStake();
    const button = wrapper.getComponent({ name: 'SButtonStub' });
    expect(button.props('disabled')).toBe(true);
    expect(button.props('loading')).toBe(false);
    await wrapper.setProps({ parentLoading: true });
    expect(button.props('loading')).toBe(true);
  });

  it.each([
    [false, true, '0.000000003'],
    [false, false, '0.000000004'],
    [true, true, '0.000000001'],
    [true, false, '0.000000002'],
  ] as const)('quotes the matching operation (farm=%s, add=%s)', (isFarm, isAdding, fee) => {
    const wrapper = mountStake({ isFarm, isAdding });
    const line = wrapper
      .findAllComponents({ name: 'InfoLineStub' })
      .find((item) => item.props('label') === 'networkFeeText');
    expect(line?.props('value')).toBe(fee);
    expect(line?.attributes('fiat-value')).toBe(fee);
    wrapper.unmount();
  });

  it.each([
    { isFarm: false, isAdding: true, value: '-1' },
    { isFarm: false, isAdding: false, value: '-' },
    { isFarm: true, isAdding: true, value: '-' },
    { isFarm: true, isAdding: false, value: '-10' },
    { isFarm: true, isAdding: false, value: '101' },
  ])(
    'rejects invalid deposit or withdrawal amounts ($value, farm=$isFarm, add=$isAdding)',
    async ({ isFarm, isAdding, value }) => {
      const wrapper = mountStake({ isFarm, isAdding });
      wrapper
        .getComponent({ name: isFarm ? 'SFloatInputStub' : 'TokenInputStub' })
        .vm.$emit('update:modelValue', value);
      await wrapper.vm.$nextTick();
      wrapper.getComponent<(typeof stubs)['s-button']>('.action-button').vm.$emit('click');
      expect(wrapper.emitted(isAdding ? 'add' : 'remove')).toBeUndefined();
      expect(wrapper.get('.action-button').attributes('disabled')).toBeDefined();
      wrapper.unmount();
    }
  );

  it('rechecks deposit availability when a pool is removed before confirmation', async () => {
    const wrapper = mountStake();
    wrapper.getComponent({ name: 'TokenInputStub' }).vm.$emit('update:modelValue', '1');
    await wrapper.vm.$nextTick();
    expect(wrapper.get('.action-button').attributes('disabled')).toBeUndefined();
    await wrapper.setProps({ pool: { ...dialogProps.pool, isRemoved: true } });
    wrapper.getComponent<(typeof stubs)['s-button']>('.action-button').vm.$emit('click');
    expect(wrapper.emitted('add')).toBeUndefined();
    expect(wrapper.get('.action-button').attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });

  it('does not submit a stale account pool after the account changes', async () => {
    const wrapper = mountStake();
    await wrapper.getComponent({ name: 'TokenInputStub' }).vm.$emit('update:modelValue', '5');
    await wrapper.setProps({ accountPool: null });
    wrapper.getComponent({ name: 'SButtonStub' }).vm.$emit('click');
    expect(wrapper.emitted('add')).toBeUndefined();
  });

  it('withdraws an absent stake fee and accepts an explicit zero quote', async () => {
    const wrapper = mountStake();
    const input = wrapper.getComponent({ name: 'TokenInputStub' });
    input.vm.$emit('update:modelValue', '1');
    await wrapper.vm.$nextTick();
    expect(wrapper.get('.action-button').attributes('disabled')).toBeUndefined();
    delete networkFees[Operation.DemeterFarmingStakeToken];
    await wrapper.vm.$nextTick();
    expect(wrapper.get('.action-button').attributes('disabled')).toBeDefined();
    expect(input.props('isMaxAvailable')).toBe(false);
    wrapper.getComponent<(typeof stubs)['s-button']>('.action-button').vm.$emit('click');
    expect(wrapper.emitted('add')).toBeUndefined();
    networkFees[Operation.DemeterFarmingStakeToken] = '0';
    await wrapper.vm.$nextTick();
    expect(wrapper.get('.action-button').attributes('disabled')).toBeUndefined();
    wrapper.unmount();
  });

  it('applies the Demeter percentage input class and three-digit state for max farm removal', async () => {
    const wrapper = mountStake({ isFarm: true, isAdding: false });
    const slider = wrapper.findComponent({ name: 'SSliderStub' });
    slider.vm.$emit('input', 100);
    await wrapper.vm.$nextTick();

    const input = wrapper.get('.float-input-stub');
    expect(input.classes()).toContain('demeter-stake-part');
    expect(input.classes()).toContain('three-char');
    await wrapper.get('.action-button').trigger('click');
    const payload = wrapper.emitted('remove')?.[0]?.[0] as DemeterLiquidityParams;
    expect(payload.value.toString()).toBe('50');
  });
});
