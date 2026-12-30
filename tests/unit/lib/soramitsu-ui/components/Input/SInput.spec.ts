import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

import { SFloatInput, SInput } from '@/lib/soramitsu-ui/components/Input';

describe.each([
  { name: 'SInput', component: SInput },
  { name: 'SFloatInput', component: SFloatInput },
])('$name', ({ component }) => {
  it('keeps styles on the root and forwards accessible attributes and explicit props to the field', async () => {
    const wrapper = mount(component, {
      attrs: { class: 'search-input neumorphic', style: 'max-width: 290px;', 'aria-label': 'Search', readonly: true },
      props: {
        placeholder: 'Search',
        readonly: false,
        autocomplete: 'off',
        maxlength: 48,
        minlength: '2',
        tabindex: 3,
      },
    });
    const input = wrapper.get('input');
    expect(wrapper.classes()).toEqual(expect.arrayContaining(['search-input', 'neumorphic']));
    expect((wrapper.element as HTMLElement).style.maxWidth).toBe('290px');
    expect(input.classes()).not.toContain('search-input');
    expect(input.attributes()).toMatchObject({
      'aria-label': 'Search',
      placeholder: 'Search',
      autocomplete: 'off',
      maxlength: '48',
      minlength: '2',
      tabindex: '3',
    });
    expect(input.element.readOnly).toBe(false);
    expect(input.attributes('readonly')).toBeUndefined();
    await wrapper.setProps({ readonly: true, disabled: true });
    expect(input.element.readOnly).toBe(true);
    expect(input.element.disabled).toBe(true);
  });

  it('preserves local edits until the selected model changes, including zero and null', async () => {
    const wrapper = mount(component, { props: { value: 'legacy', modelValue: 0 } });
    const input = wrapper.get('input');
    expect(input.element.value).toBe('0');
    await input.setValue('edited');
    await wrapper.setProps({ value: 'ignored' });
    expect(input.element.value).toBe('edited');
    await wrapper.setProps({ modelValue: null });
    expect(input.element.value).toBe('');
    await wrapper.setProps({ modelValue: undefined });
    expect(input.element.value).toBe('ignored');
    expect(wrapper.emitted('update:modelValue')).toEqual([['edited']]);
    expect(wrapper.emitted('change')).toEqual([['edited']]);
  });
});

describe('SInput', () => {
  it('keeps the draft and focus controls when switching to multiline editing', async () => {
    const wrapper = mount(SInput, { attachTo: document.body, props: { type: 'password' } });
    const input = wrapper.get('input');
    expect(input.element.type).toBe('password');
    await input.setValue('draft');
    await wrapper.setProps({ type: 'textarea' });
    const area = wrapper.get('textarea');
    expect(area.element.value).toBe('draft');
    expect(area.classes()).toContain('el-textarea__inner');
    expect(area.attributes('type')).toBeUndefined();
    wrapper.vm.focus();
    expect(document.activeElement).toBe(area.element);
    await area.setValue('one\ntwo');
    wrapper.vm.blur();
    expect(document.activeElement).not.toBe(area.element);
    expect(wrapper.emitted('focus')).toHaveLength(1);
    expect(wrapper.emitted('blur')).toHaveLength(1);
    expect(wrapper.emitted('update:modelValue')).toEqual([['draft'], ['one\ntwo']]);
    expect(wrapper.emitted('change')).toEqual([['draft'], ['one\ntwo']]);
  });

  it('clears a writable field without emitting a second change', async () => {
    const wrapper = mount(SInput, { props: { clearable: true, value: 'draft', readonly: true } });
    const clear = wrapper.get('button');
    expect(clear.element.disabled).toBe(true);
    await clear.trigger('click');
    expect(wrapper.emitted('update:modelValue')).toBeUndefined();
    await wrapper.setProps({ readonly: false });
    await clear.trigger('click');
    expect(wrapper.get('input').element.value).toBe('');
    expect(wrapper.find('button').exists()).toBe(false);
    expect(wrapper.emitted('update:modelValue')).toEqual([['']]);
    expect(wrapper.emitted('change')).toBeUndefined();
  });
});
