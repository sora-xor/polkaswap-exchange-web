import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

import STextField from '@/lib/soramitsu-ui/components/TextField/STextField.vue';

describe('STextField model synchronization', () => {
  it('displays only the parent value in strict mode while emitting edits once', async () => {
    const wrapper = mount(STextField, { props: { modelValue: 'initial' } });
    const input = wrapper.get('input');
    await input.setValue('draft');
    expect(wrapper.emitted('update:modelValue')).toEqual([['draft']]);
    expect(input.element.value).toBe('initial');

    await wrapper.setProps({ modelValue: 'accepted' });
    expect(input.element.value).toBe('accepted');
  });

  it('keeps local input when strict sync is disabled and consumes model modifiers', async () => {
    const wrapper = mount(STextField, { props: { noModelValueStrictSync: true, modelModifiers: { trim: true } } });
    const input = wrapper.get('input');
    await input.setValue(' draft ');
    expect(input.element.value).toBe(' draft ');
    expect(wrapper.emitted('update:modelValue')).toEqual([['draft']]);
    expect(input.attributes('modelmodifiers')).toBeUndefined();
  });
});
