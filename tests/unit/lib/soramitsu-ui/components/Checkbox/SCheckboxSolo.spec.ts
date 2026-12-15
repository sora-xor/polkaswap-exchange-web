import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';

import SCheckboxSolo from '@/lib/soramitsu-ui/components/Checkbox/SCheckboxSolo.vue';

// Vitest resolves all UI subpaths to the same stub. Exercise the real model watchers here.
vi.mock('@soramitsu-ui/ui', async () => ({
  ...(await import('@/lib/soramitsu-ui/util')),
  ...(await import('@/lib/soramitsu-ui/composables/prop-type-filter')),
  ...(await import('@/lib/soramitsu-ui/composables/passive-model')),
}));

describe('SCheckboxSolo', () => {
  it('defaults to unchecked and reflects parent changes without emitting a second update', async () => {
    const wrapper = mount(SCheckboxSolo);
    const checkbox = wrapper.get('[role="checkbox"]');
    expect(checkbox.attributes('aria-checked')).toBe('false');

    await checkbox.trigger('click');
    expect(checkbox.attributes('aria-checked')).toBe('true');
    expect(wrapper.emitted('update:modelValue')).toEqual([[true]]);

    await wrapper.setProps({ modelValue: true });
    await wrapper.setProps({ modelValue: false });
    expect(checkbox.attributes('aria-checked')).toBe('false');
    expect(wrapper.emitted('update:modelValue')).toHaveLength(1);
  });
});
