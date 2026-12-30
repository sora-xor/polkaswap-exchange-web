import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

import { cardProps } from './cardFixtures';
import PointCard from '@/features/rewards/components/point-system/PointCard.vue';
import ProgressCard from '@/features/rewards/components/point-system/ProgressCard.vue';
import TaskDialog from '@/features/rewards/components/point-system/TaskDialog.vue';

describe('PointCard.vue', () => {
  it('opens the task dialog for the displayed category and accepts its close event', async () => {
    const props = cardProps();
    const wrapper = mount(PointCard, { props });
    const dialog = wrapper.getComponent(TaskDialog);
    await wrapper.get('.point-card__name').trigger('click');
    expect(dialog.props()).toMatchObject({ ...props, visible: true });
    dialog.vm.$emit('update:visible', false);
    await wrapper.vm.$nextTick();
    expect(dialog.props('visible')).toBe(false);
  });

  it('does not open the dialog when no next level is available', async () => {
    const props = cardProps({ minimumAmountForNextLevel: null, nextLevelRewardPoints: null });
    const wrapper = mount(PointCard, { props });
    await wrapper.get('.point-card__name.disabled').trigger('click');
    expect(wrapper.get('.max-level').text()).toBe('points.maxLvl');
    expect(wrapper.getComponent(TaskDialog).props('visible')).toBe(false);
  });

  it('updates the ring and dialog bar together, capping progress and skipping zero thresholds', async () => {
    const wrapper = mount(PointCard, { props: cardProps() });
    for (const [minimumAmountForNextLevel, expected] of [
      [100, 50],
      [25, 100],
      [0, 0],
      [null, 0],
    ] as const) {
      await wrapper.setProps(cardProps({ minimumAmountForNextLevel }));
      expect(wrapper.getComponent(ProgressCard).props('progressPercentage')).toBe(expected);
      expect(wrapper.get('.progress-bar').attributes('style')).toContain(`width: ${expected}%`);
    }
  });
});
