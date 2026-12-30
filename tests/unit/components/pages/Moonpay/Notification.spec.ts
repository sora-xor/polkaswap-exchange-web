import { mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { moonpay, translate } from './moonpayFixture';
import { MoonpayNotifications } from '@/features/deposit/components/moonpay/consts';
import MoonpayNotification from '@/features/deposit/components/moonpay/Notification.vue';

vi.mock('@/lib/soraneo-wallet/src/components/SimpleNotification.vue', () => ({
  default: {
    props: ['success'],
    emits: ['submit'],
    template:
      '<form :data-success="success" @submit="$emit(\'submit\', $event)"><slot name="title" /><slot name="text" /></form>',
  },
}));

beforeEach(() => {
  moonpay.notificationKey = MoonpayNotifications.Success;
  translate.mockImplementation((key: string) =>
    key.endsWith('.text') ? '<p>Allowed</p><script>alert("not-allowed")</script>' : key
  );
});

describe('MoonpayNotification.vue', () => {
  it('computes success state and sanitizes notification text', () => {
    const wrapper = mount(MoonpayNotification);
    expect(wrapper.get('form').attributes('data-success')).toBe('true');
    expect(wrapper.text()).toContain(`moonpay.notifications.${MoonpayNotifications.Success}.title`);
    expect(wrapper.get('p').text()).toBe('Allowed');
    expect(wrapper.html()).not.toContain('<script>');
  });

  it('clears the title and text when the notification is dismissed', async () => {
    const wrapper = mount(MoonpayNotification);
    moonpay.notificationKey = '';
    await wrapper.vm.$nextTick();
    expect(wrapper.get('form').attributes('data-success')).toBe('false');
    expect(wrapper.get('form').text()).toBe('');
  });

  it('closes the notification via store mutation', async () => {
    const wrapper = mount(MoonpayNotification);
    await wrapper.get('form').trigger('submit');
    expect(moonpay.setNotificationVisibility).toHaveBeenCalledExactlyOnceWith(false);
  });
});
