import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';

import './cardFixtures';
import PointIcon from '@/features/rewards/components/point-system/PointIcon.vue';

describe('PointIcon', () => {
  const originalPath = window.location.href;
  afterEach(() => window.history.replaceState({}, '', originalPath));

  it('uses the wallet asset lookup for an unregistered token address', () => {
    const wrapper = mount(PointIcon, { props: { imageName: '0xnot-registered', small: true } });
    const logo = wrapper.getComponent({ name: 'TokenLogoStub' });
    expect(logo.props('token')).toMatchObject({
      address: '0xnot-registered',
      symbol: '0XNOT-REGISTERED',
      decimals: 18,
    });
    expect(logo.props('size')).toBe('small');
    expect(wrapper.find('img').exists()).toBe(false);
  });

  it.each(['', '/ipfs/bafy-test', '/ipns/example'])('loads a named badge under the current site path %s', (path) => {
    window.history.replaceState({}, '', `${path}/#/points`);
    const wrapper = mount(PointIcon, { props: { imageName: 'liquidity' } });
    const image = wrapper.get('img');
    expect(image.attributes('src')).toBe(`${window.location.origin}${path}/point-system/liquidity.svg`);
    expect(image.attributes('alt')).toBe('liquidity');
    expect(wrapper.findComponent({ name: 'TokenLogoStub' }).exists()).toBe(false);
  });
});
