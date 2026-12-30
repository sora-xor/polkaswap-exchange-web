import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

import './cardFixtures';
import ProgressCard from '@/features/rewards/components/point-system/ProgressCard.vue';

describe('ProgressCard.vue', () => {
  it('resolves the token address and keeps the wallet logo size inside the ring', () => {
    const wrapper = mount(ProgressCard, { props: { imageName: '0xabc', progressPercentage: 50 } });
    const logo = wrapper.getComponent({ name: 'TokenLogoStub' });
    expect(logo.props('token')).toMatchObject({ address: '0xabc' });
    expect(logo.props('size')).toBeUndefined();
    expect(logo.classes()).toContain('progress-circle__image');
    expect(wrapper.find('img').exists()).toBe(false);
  });

  it('switches from a token logo to the named badge and preserves its dimensions', async () => {
    const wrapper = mount(ProgressCard, { props: { imageName: '0xabc', progressPercentage: 25 } });
    await wrapper.setProps({ imageName: 'badge' });
    const image = wrapper.get('img.progress-circle__image');
    expect(image.attributes()).toMatchObject({
      src: new URL('/point-system/badge.svg', window.location.origin).href,
      alt: 'badge',
      width: '27',
      height: '27',
    });
    expect(wrapper.find('.token-logo-stub').exists()).toBe(false);
  });

  it('calculates the progress dash offset based on the percentage', () => {
    const wrapper = mount(ProgressCard, { props: { imageName: 'badge', progressPercentage: 75 } });
    const bar = wrapper.get('circle.progress-circle__bar');
    const circumference = Math.PI * (72 - 3);
    expect(Number(bar.attributes('stroke-dashoffset'))).toBeCloseTo(circumference * 0.25);
  });
});
