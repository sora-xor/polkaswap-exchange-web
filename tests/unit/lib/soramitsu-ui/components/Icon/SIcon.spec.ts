import { readFileSync } from 'node:fs';

import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';

import { ICON_COMPONENTS } from '@/lib/soramitsu-ui/components/Icon/glyphRegistry';
import SIcon from '@/lib/soramitsu-ui/components/Icon/SIcon.vue';

// Exercise the app's registry while the standalone component suite covers the full SVG set.
vi.mock(
  '@/lib/soramitsu-ui/components/Icon/svgRegistry',
  () => import('@/lib/soramitsu-ui/components/Icon/glyphRegistry')
);

describe('SIcon with the app icon font', () => {
  it('uses the font glyph for ordinary and aliased icons without creating hidden SVGs', async () => {
    const legacyIcons = readFileSync('src/styles/legacy-icon-font.css', 'utf8');
    const wrapper = mount(SIcon, { props: { name: 'arrows-swap-90-24' } });
    expect(wrapper.classes()).toContain('s-icon-arrows-swap-90-24');
    expect(legacyIcons).toContain('.s-icon-arrows-swap-90-24:before');
    expect(wrapper.find('svg').exists()).toBe(false);

    await wrapper.setProps({ name: 'el-icon-close' });
    expect(wrapper.classes()).toContain('el-icon-close');
    expect(wrapper.classes()).toContain('s-icon-basic-close-24');
    expect(legacyIcons).toContain('.s-icon-basic-close-24:before');
    expect(wrapper.find('svg').exists()).toBe(false);
  });

  it('retains the recommended wallet star and the independent loading spinner', async () => {
    expect(Object.keys(ICON_COMPONENTS)).toEqual(['../../icons/icomoon/star-16.svg']);
    const wrapper = mount(SIcon, { props: { name: 'star-16', size: '14' } });
    expect(wrapper.find('svg.s-icon__svg path').exists()).toBe(true);
    expect(wrapper.attributes('style')).toContain('font-size: 14px');

    await wrapper.setProps({ name: 'el-icon-loading' });
    expect(wrapper.find('svg.s-icon__svg').exists()).toBe(false);
    expect(wrapper.find('svg.s-spinner circle').exists()).toBe(true);
  });
});
