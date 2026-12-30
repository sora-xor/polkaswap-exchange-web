import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

import { cardProps } from './cardFixtures';
import TaskCard from '@/features/rewards/components/point-system/TaskCard.vue';
import TaskDialog from '@/features/rewards/components/point-system/TaskDialog.vue';

describe('TaskCard.vue', () => {
  it('opens the task dialog from the action button and uses small token icons on both surfaces', async () => {
    const props = cardProps({ imageName: '0xabc' });
    const wrapper = mount(TaskCard, { props });
    const button = wrapper.get('button');
    expect(button.text()).toBe('points.complete-2');
    await button.trigger('click');
    expect(wrapper.getComponent(TaskDialog).props()).toMatchObject({ ...props, visible: true });
    expect(wrapper.findAllComponents({ name: 'TokenLogoStub' }).map((logo) => logo.props('size'))).toEqual([
      'small',
      'small',
    ]);
  });

  it('keeps the dialog closed when the task becomes complete', async () => {
    const wrapper = mount(TaskCard, { props: cardProps() });
    await wrapper.setProps(cardProps({ minimumAmountForNextLevel: null }));
    const button = wrapper.get('button.completed');
    expect(button.text()).toBe('points.complete-1');
    await button.trigger('click');
    expect(wrapper.getComponent(TaskDialog).props('visible')).toBe(false);
  });

  it('omits dollar progress for the first transaction', async () => {
    const wrapper = mount(TaskCard, { props: cardProps() });
    expect(wrapper.get('.task-card__current-progress p').text()).toContain('$50.00');
    await wrapper.setProps({ categoryName: 'firstTxAccount' });
    expect(wrapper.find('.task-card__current-progress p').exists()).toBe(false);
  });
});
