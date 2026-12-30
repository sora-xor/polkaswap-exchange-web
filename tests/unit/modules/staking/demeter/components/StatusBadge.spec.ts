import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';

import { dialogProps } from './dialogFixtures';
import StatusBadge from '@/modules/staking/demeter/components/StatusBadge.vue';
import SharedBadge from '@/components/shared/StatusBadge.vue';

vi.mock('@/lib/soraneo-wallet/src/components/TokenLogo.vue', () => ({ default: { template: '<span />' } }));

const { pool, accountPool, poolAsset, rewardAsset } = dialogProps;

describe('Demeter StatusBadge', () => {
  it('reflects stake and removal changes on the shared badge', async () => {
    const wrapper = mount(StatusBadge, { props: { pool, poolAsset, rewardAsset, apr: '12%' } });
    const badge = wrapper.getComponent(SharedBadge);
    expect(badge.props()).toMatchObject({ active: false, stopped: false, apr: '12%', rewardAsset });
    await wrapper.setProps({ accountPool, pool: { ...pool, isRemoved: true } });
    expect(badge.props()).toMatchObject({ active: true, stopped: true });
  });

  it('opens a deposit with the current pool only when the badge can act', async () => {
    const wrapper = mount(StatusBadge, { props: { pool, poolAsset } });
    const event = new MouseEvent('click');
    const stop = vi.spyOn(event, 'stopPropagation');
    await wrapper.setProps({ pool: { ...pool, rewardAsset: 'new' } });
    wrapper.element.dispatchEvent(event);
    expect(stop).toHaveBeenCalledOnce();
    expect(wrapper.emitted('add')).toEqual([[{ baseAsset: 'base', poolAsset: 'pool', rewardAsset: 'new' }]]);
    await wrapper.setProps({ pool: { ...pool, isRemoved: true } });
    wrapper.element.dispatchEvent(event);
    expect(stop).toHaveBeenCalledOnce();
    expect(wrapper.emitted('add')).toHaveLength(1);
  });

  it('does not start a deposit while the account balance is unavailable', async () => {
    const wrapper = mount(StatusBadge, { props: { pool } });
    await wrapper.trigger('click');
    expect(wrapper.emitted('add')).toBeUndefined();
  });
});
