import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

import { dialogProps } from './dialogFixtures';
import { FPNumber } from '@/lib/substrate/math';
import CalculatorDialog from '@/modules/staking/demeter/components/CalculatorDialog.vue';

/** Exercise both inputs against a farm whose pool token balance is twice the base balance. */
function mountCalculator() {
  return mount(CalculatorDialog, {
    props: {
      ...dialogProps,
      pool: { ...dialogProps.pool, isFarm: true },
      accountPool: { ...dialogProps.accountPool, isFarm: true },
      emission: new FPNumber('0.01'),
    },
    global: {
      stubs: {
        's-form': { template: '<form><slot /></form>' },
        's-icon': true,
        's-tabs': { name: 'STabsStub', props: ['value'], emits: ['update:modelValue'], template: '<div />' },
        's-tab': true,
      },
    },
  });
}

describe('Demeter CalculatorDialog', () => {
  it('converts both directions without rounding the entered amount and clears the pair together', async () => {
    const wrapper = mountCalculator();
    const [base, pool] = wrapper.findAllComponents({ name: 'TokenInputStub' });
    await base.vm.$emit('update:modelValue', '1.000000000000000001');
    expect(pool.props('modelValue')).toBe('2.000000000000000002');
    await pool.vm.$emit('update:modelValue', '5.50');
    expect(pool.props('modelValue')).toBe('5.50');
    expect(base.props('modelValue')).toBe('2.75');
    await pool.vm.$emit('update:modelValue', '');
    expect(base.props('modelValue')).toBe('');
    expect(pool.props('modelValue')).toBe('');
  });

  it('uses the latest liquidity and skips conversion when the source reserve is zero or missing', async () => {
    const wrapper = mountCalculator();
    const [base, pool] = wrapper.findAllComponents({ name: 'TokenInputStub' });
    await wrapper.setProps({ liquidity: { ...dialogProps.liquidity, firstBalance: '0' } });
    await base.vm.$emit('update:modelValue', '1');
    expect(pool.props('modelValue')).toBe('');
    await wrapper.setProps({ liquidity: null });
    await pool.vm.$emit('update:modelValue', '3');
    expect(base.props('modelValue')).toBe('1');
    await wrapper.setProps({ liquidity: { ...dialogProps.liquidity, secondBalance: '150000000000000000000' } });
    await base.vm.$emit('update:modelValue', '2');
    expect(pool.props('modelValue')).toBe('6');
  });

  it('uses each asset precision for max and resets both amounts on reopening', async () => {
    const wrapper = mountCalculator();
    const [base, pool] = wrapper.findAllComponents({ name: 'TokenInputStub' });
    const { baseAsset } = dialogProps;
    await wrapper.setProps({
      baseAsset: { ...baseAsset, decimals: 6, balance: { ...baseAsset.balance, transferable: '1234567' } },
    });
    expect(base.props('balance')).toBe('1234567');
    await base.vm.$emit('max');
    expect(base.props('modelValue')).toBe('1.234567');
    expect(pool.props('modelValue')).toBe('2.469134');
    await pool.vm.$emit('max');
    expect(pool.props('modelValue')).toBe('100');
    expect(base.props('modelValue')).toBe('50');
    await wrapper.setProps({ visible: false });
    await wrapper.setProps({ visible: true });
    expect(base.props('modelValue')).toBe('');
    expect(pool.props('modelValue')).toBe('');
  });

  it('updates selected period when tabs emit model updates', async () => {
    const wrapper = mountCalculator();
    const tabs = wrapper.getComponent({ name: 'STabsStub' });
    expect(tabs.props('value')).toBe('1');
    await tabs.vm.$emit('update:modelValue', '7');
    expect(tabs.props('value')).toBe('7');
  });

  it('calculates displayed rewards and ROI from both farm assets and fees', async () => {
    const wrapper = mountCalculator();
    const [base] = wrapper.findAllComponents({ name: 'TokenInputStub' });
    await base.vm.$emit('update:modelValue', '5');
    const [roi, rewards] = wrapper.get('.results').findAllComponents({ name: 'InfoLineStub' });
    expect(rewards.props('value')).toBe('9.6');
    expect(roi.props('value')).toBe('51.99%');
  });
});
