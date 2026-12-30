import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import { Comment, Fragment, h, ref } from 'vue';

import SFloatInput from '@/lib/soramitsu-ui/components/Input/SFloatInput.vue';
import { formatDecimalDisplay } from '@/lib/soramitsu-ui/components/Input/amountDisplay';
import { clampDecimalInput } from '@/lib/soramitsu-ui/components/Input/amountBounds';

describe('SFloatInput', () => {
  it.each([
    ['0', '0', '0', '0'],
    ['100', '100', '100', '100'],
    ['1.25', '1.25', '1,25', '1,25'],
    ['10000000', '9999999', '9999999', '9.999.999'],
  ])('keeps seven successive nines in sync with a maximum of %s', async (max, canonical, focused, blurred) => {
    const wrapper = mount(SFloatInput, {
      props: { max, decimals: 18, formatOnBlur: true, delimiters: { decimal: ',', thousand: '.' } },
    });
    const input = wrapper.get('input');
    await input.trigger('focus');
    for (const digit of '9999999') {
      input.element.value += digit;
      await input.trigger('input');
      expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([input.element.value.replace(',', '.')]);
    }
    expect(input.element.value).toBe(focused);
    await input.trigger('change');
    await input.trigger('blur');
    expect(wrapper.emitted('change')).toEqual([[canonical]]);
    expect(input.element.value).toBe(blurred);
  });

  it.each(['1,25', '1.25'])('keeps %s exact while typing, on change and after blur in a comma locale', async (edit) => {
    const wrapper = mount(SFloatInput, {
      props: { hasLocaleString: true, decimals: 2, delimiters: { decimal: ',', thousand: '.' } },
    });
    const input = wrapper.get('input');
    await input.trigger('focus');
    for (const character of edit) {
      input.element.value += character;
      await input.trigger('input');
    }
    await input.trigger('change');
    await input.trigger('blur');
    expect(input.element.value).toBe('1,25');
    expect(wrapper.emitted('update:modelValue')).toEqual([['1'], ['1.'], ['1.2'], ['1.25']]);
    expect(wrapper.emitted('change')).toEqual([['1.25']]);
  });

  it.each([
    ['1.25', '1.25', '1,25'],
    ['0.000001', '0.000001', '0,000001'],
    ['0.001', '0.001', '0,001'],
    ['.5', '0.5', '0,5'],
    ['-1234.567', '-1234.567', '-1.234,567'],
    ['1.234', '1234', '1.234'],
    ['1.234.567', '1234567', '1.234.567'],
    ['1.234,50', '1234.50', '1.234,50'],
    ['1,25', '1.25', '1,25'],
  ])('distinguishes pasted decimals from German grouping in %s', async (paste, canonical, display) => {
    const wrapper = mount(SFloatInput, {
      props: {
        hasLocaleString: true,
        formatOnBlur: true,
        decimals: 18,
        delimiters: { decimal: ',', thousand: '.' },
      },
    });
    const input = wrapper.get('input');
    await input.trigger('focus');
    await input.setValue(paste);
    await input.trigger('blur');
    expect(wrapper.emitted('update:modelValue')).toEqual([[canonical]]);
    expect(wrapper.emitted('change')).toEqual([[canonical]]);
    expect(input.element.value).toBe(display);
  });

  it.each([
    [',', '.', '1.234,50', '1234,50'],
    [',', '\u202f', '1\u202f234,50', '1234,50'],
    ['.', ',', '1,234.50', '1234.50'],
  ])('accepts grouped %s decimal input without enabling blur grouping', async (decimal, thousand, paste, display) => {
    const wrapper = mount(SFloatInput, {
      props: { hasLocaleString: true, decimals: 2, delimiters: { decimal, thousand } },
    });
    const input = wrapper.get('input');
    await input.trigger('focus');
    await input.setValue(paste);
    await input.trigger('blur');
    expect(input.element.value).toBe(display);
    expect(wrapper.emitted('update:modelValue')).toEqual([['1234.50']]);
    expect(wrapper.emitted('change')).toEqual([['1234.50']]);
  });

  it('keeps the browser number model in decimal-point notation even in a grouping locale', async () => {
    const wrapper = mount(SFloatInput, {
      props: { type: 'number', delimiters: { decimal: ',', thousand: '.' } },
    });
    const input = wrapper.get('input');
    await input.setValue('1.25');
    await input.trigger('blur');
    expect(input.element.value).toBe('1.25');
    expect(wrapper.emitted('update:modelValue')).toEqual([['1.25']]);
  });

  it('rechecks a changed bound on blur against the canonical model and leaves plain text untouched', async () => {
    const delimiters = { decimal: ',', thousand: '.' };
    const wrapper = mount(SFloatInput, { props: { hasLocaleString: true, delimiters, value: '1.25' } });
    const input = wrapper.get('input');
    await input.trigger('focus');
    await wrapper.setProps({ max: '1.20' });
    await input.trigger('blur');
    expect(input.element.value).toBe('1,20');
    expect(wrapper.emitted('update:modelValue')).toEqual([['1.20']]);

    const plain = mount(SFloatInput, { props: { delimiters, value: 'version 1.25' } });
    await plain.get('input').trigger('blur');
    expect(plain.get('input').element.value).toBe('version 1.25');
    expect(plain.emitted('update:modelValue')).toBeUndefined();
  });

  it.each([
    ['max', '123456789012345678.123456789012345679', '123456789012345678.123456789012345678'],
    ['max', '123456789012345678.123456789012345677', '123456789012345678.123456789012345677'],
    ['min', '123456789012345678.123456789012345677', '123456789012345678.123456789012345678'],
    ['min', '123456789012345678.123456789012345679', '123456789012345678.123456789012345679'],
  ])('compares %s bounds exactly when large amounts differ by one wei', async (bound, candidate, expected) => {
    const wrapper = mount(SFloatInput, {
      props: { decimals: 18, [bound]: '123456789012345678.123456789012345678' },
    });
    await wrapper.get('input').setValue(candidate);
    expect(wrapper.emitted('update:modelValue')).toEqual([[expected]]);
    expect(wrapper.emitted('change')).toEqual([[expected]]);
  });

  it('keeps bounded trailing zeros and locale focus/blur as display-only changes', async () => {
    const value = '123456789012345678.123456789012345670';
    const wrapper = mount(SFloatInput, {
      props: {
        value,
        min: '123456789012345678.123456789012345669',
        max: '123456789012345678.123456789012345678',
        decimals: 18,
        hasLocaleString: true,
        formatOnBlur: true,
        delimiters: { decimal: ',', thousand: '.' },
      },
    });
    const input = wrapper.get('input');
    await input.trigger('focus');
    expect(input.element.value).toBe('123456789012345678,123456789012345670');
    await input.setValue('123456789012345678,123456789012345670');
    await input.trigger('blur');
    await input.trigger('focus');
    await input.trigger('blur');
    expect(input.element.value).toBe('123.456.789.012.345.678,123456789012345670');
    expect(wrapper.emitted('update:modelValue')).toEqual([[value]]);
  });

  it('handles signed, scientific and invalid bounds without losing digits', () => {
    expect(clampDecimalInput('-1.000000000000000002', '-1.000000000000000001')).toBe('-1.000000000000000001');
    expect(clampDecimalInput('0.000000000000000002', undefined, 1e-18)).toBe('0.000000000000000001');
    expect(clampDecimalInput('2000', undefined, '1.123456789012345678e3')).toBe('1123.456789012345678');
    expect(clampDecimalInput('3', undefined, '2.5000')).toBe('2.5000');
    expect(clampDecimalInput('2.5000', '2.5', '2.5')).toBe('2.5000');
    expect(clampDecimalInput('1.', 'NaN', 'Infinity')).toBe('1.');
    expect(clampDecimalInput('-', '0', '1')).toBe('-');
  });

  it('groups unfocused amounts without changing precision or emitting model changes', async () => {
    const amount = '9007199254740993.123456789012345678';
    const wrapper = mount(SFloatInput, {
      props: { value: amount, decimals: 18, hasLocaleString: true, formatOnBlur: true },
      attrs: { 'aria-label': 'From XOR amount', inputmode: 'decimal' },
    });
    const input = wrapper.get('input');
    expect(input.element.value).toBe('9,007,199,254,740,993.123456789012345678');
    expect(input.attributes('aria-label')).toBe('From XOR amount');
    expect(input.attributes('inputmode')).toBe('decimal');
    await input.trigger('focus');
    expect(input.element.value).toBe(amount);
    await input.trigger('blur');
    expect(input.element.value).toBe('9,007,199,254,740,993.123456789012345678');
    expect(wrapper.emitted('update:modelValue')).toBeUndefined();
  });

  it('formats locale separators and preserves small decimals and trailing zeros', () => {
    expect(formatDecimalDisplay('12345.6700', ',', '.')).toBe('12.345,6700');
    expect(formatDecimalDisplay('0.000000000000000001')).toBe('0.000000000000000001');
    expect(formatDecimalDisplay('12345.')).toBe('12,345.');
    expect(formatDecimalDisplay('')).toBe('');
    expect(formatDecimalDisplay('-12345.6')).toBe('-12,345.6');
  });

  it('preserves the canonical decimal through focus and edits with locale separators', async () => {
    const wrapper = mount(SFloatInput, {
      props: {
        value: '12345.6700',
        hasLocaleString: true,
        formatOnBlur: true,
        delimiters: { decimal: ',', thousand: '.' },
      },
    });
    const input = wrapper.get('input');
    expect(input.element.value).toBe('12.345,6700');
    await input.trigger('focus');
    expect(input.element.value).toBe('12345,6700');
    await input.trigger('blur');
    expect(wrapper.emitted('update:modelValue')).toBeUndefined();
    await input.trigger('focus');
    await input.setValue('12345,6701');
    await input.trigger('blur');
    expect(wrapper.emitted('update:modelValue')).toEqual([['12345.6701']]);
    expect(input.element.value).toBe('12.345,6701');
  });

  it('emits sanitized numeric values for locale-style input', async () => {
    const wrapper = mount(SFloatInput, {
      props: {
        hasLocaleString: true,
        decimals: 2,
      },
    });

    const input = wrapper.find('input.el-input__inner');
    await input.setValue('1,234.567abc');

    expect(wrapper.emitted('update:modelValue')?.[0]).toEqual(['1234.56']);
  });

  it('renders top and bottom slots and exposes imperative focus api', async () => {
    const wrapper = mount(SFloatInput, {
      attachTo: document.body,
      slots: {
        top: '<div class="slot-top">Top slot</div>',
        right: '<button class="slot-right">Right slot</button>',
        bottom: '<div class="slot-bottom">Bottom slot</div>',
      },
    });

    expect(wrapper.find('.slot-top').exists()).toBe(true);
    expect(wrapper.find('.slot-right').exists()).toBe(true);
    expect(wrapper.find('.slot-bottom').exists()).toBe(true);

    const input = wrapper.get('input');
    wrapper.vm.focus();
    expect(document.activeElement).toBe(input.element);
    wrapper.vm.inputComponent.blur();
    expect(document.activeElement).not.toBe(input.element);
    wrapper.vm.inputComponent.focus();
    expect(document.activeElement).toBe(input.element);
    wrapper.vm.blur();
    expect(document.activeElement).not.toBe(input.element);
    expect(wrapper.emitted('focus')).toHaveLength(2);
    expect(wrapper.emitted('blur')).toHaveLength(2);
  });

  it('renders legacy fragments once and gives named slots precedence', async () => {
    const label = ref('Amount');
    const wrapper = mount(SFloatInput, {
      slots: {
        default: () =>
          h(Fragment, [
            h(Comment),
            h('span', { slot: 'top' }, label.value),
            h('span', { slot: 'left' }, '$'),
            h('span', { slot: 'bottom' }, 'legacy'),
            h('button', 'Max'),
          ]),
        bottom: '<span>named</span>',
      },
    });
    expect(wrapper.get('.s-input__top').text()).toBe('Amount');
    expect(wrapper.get('.s-input__left').text()).toBe('$');
    expect(wrapper.get('.s-input__bottom').text()).toBe('named');
    expect(wrapper.get('.s-input__right').text()).toBe('Max');
    label.value = 'Balance';
    await wrapper.vm.$nextTick();
    expect(wrapper.get('.s-input__top').text()).toBe('Balance');
  });

  it('keeps a legacy right control and forwards each keyboard event exactly once', async () => {
    const wrapper = mount(SFloatInput, { slots: { default: () => h('button', { slot: 'right' }, 'Max') } });
    expect(wrapper.get('.s-input__right').text()).toBe('Max');
    for (const key of ['keydown', 'keypress', 'keyup']) {
      await wrapper.get('input').trigger(key, { key: 'Enter' });
      expect(wrapper.emitted(key)).toEqual([[expect.objectContaining({ key: 'Enter' })]]);
    }
  });

  it('applies legacy disabled compatibility classes', () => {
    const wrapper = mount(SFloatInput, { props: { disabled: true } });
    expect(wrapper.classes()).toEqual(expect.arrayContaining(['is-disabled', 's-disabled']));
  });
});
