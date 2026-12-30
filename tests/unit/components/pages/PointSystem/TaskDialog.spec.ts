import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

import { cardProps } from './cardFixtures';
import TaskDialog from '@/features/rewards/components/point-system/TaskDialog.vue';

describe('TaskDialog.vue', () => {
  it('forwards visibility updates from the wallet dialog', () => {
    const wrapper = mount(TaskDialog, { props: { ...cardProps(), visible: true } });
    const dialog = wrapper.getComponent({ name: 'DialogBaseStub' });
    expect(dialog.props('visible')).toBe(true);
    dialog.vm.$emit('update:visible', false);
    expect(wrapper.emitted('update:visible')).toEqual([[false]]);
  });
});
