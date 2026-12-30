import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { nextTick, shallowRef } from 'vue';

import DirectionSwitch from '@/components/shared/Input/DirectionSwitch.vue';
import { blockTimeline, blockTimelineKey } from '@/components/shared/blockTimeline';
import SPopoverPanel from '@/lib/soramitsu-ui/components/Popover/SPopoverPanel';

/** Render the existing button contract without loading the icon library. */
function mountSwitch(disabled = false) {
  return mount(DirectionSwitch, {
    props: { disabled },
    attrs: { 'aria-label': 'Reverse token direction', class: 's-button--switch' },
    global: { stubs: { SButton: { template: '<button type="button" />' } } },
  });
}

describe('DirectionSwitch', () => {
  it('keeps reversals separate from the measured waves and exposes four recent gaps, newest first', async () => {
    const observations = [0, 3000, 6000, 9000, 15000, 18000].map((at, index) => ({ at, height: index + 1 }));
    const timeline = shallowRef(
      blockTimeline(observations.slice(0, 1), 'en', 'Block arrivals', 'Wider waves mean longer gaps.')
    );
    const wrapper = mount(DirectionSwitch, {
      global: {
        provide: { [blockTimelineKey]: timeline },
        stubs: {
          's-popover-panel': SPopoverPanel,
          SButton: { template: '<button type="button" />' },
          SIcon: true,
          teleport: true,
        },
      },
    });
    expect(wrapper.findAll('.block-wave__point')).toHaveLength(1);
    expect(wrapper.find('path').exists()).toBe(false);
    const reading = wrapper.get('.block-reading');
    expect(reading.text()).toContain('#1');
    expect(reading.find('strong').exists()).toBe(false);
    await reading.trigger('click');
    expect(wrapper.emitted('click')).toBeUndefined();
    expect(reading.attributes('aria-controls')).toBe(wrapper.get('.block-history').attributes('id'));
    expect(wrapper.find('ol').exists()).toBe(false);

    timeline.value = blockTimeline(observations, 'en', 'Block arrivals', 'Wider waves mean longer gaps.');
    await nextTick();
    expect(reading.attributes('aria-expanded')).toBe('true');
    expect(reading.attributes('aria-label')).toContain('Block arrivals #6 3s');
    expect(wrapper.findAll('li').map((row) => row.text())).toEqual(['#63s', '#56s', '#43s', '#33s']);
    const bars = wrapper.findAll('.block-history__track span');
    expect(bars[0].attributes('style')).toContain('50%');
    expect(bars[1].attributes('style')).toContain('100%');
    const dots = wrapper.findAll('.block-wave__point');
    expect(dots).toHaveLength(6);
    expect(dots[4].attributes('style')).toContain('--interval: 25%');
    expect(dots[5].attributes('style')).toContain('--interval: 12.5%');
    await reading.trigger('keydown.tab');
    expect(reading.attributes('aria-expanded')).toBe('false');
    await wrapper.get('.direction-switch__button').trigger('click');
    expect(wrapper.emitted('click')).toHaveLength(1);
    expect(wrapper.findAll('.block-wave__point').map((dot) => dot.element)).toEqual(dots.map((dot) => dot.element));

    await reading.trigger('click');
    timeline.value = null;
    await nextTick();
    expect(wrapper.find('.block-wave').exists()).toBe(false);
    expect(wrapper.find('.block-reading').exists()).toBe(false);
    expect(wrapper.find('.block-history').exists()).toBe(false);
    wrapper.unmount();
  });

  it('keeps the button mounted and replays only the decorative pulse for every activation', async () => {
    const wrapper = mountSwitch();
    const button = wrapper.get('button.s-button--switch');
    expect(button.attributes('data-test-name')).toBe('switchToken');
    expect(button.attributes('aria-label')).toBe('Reverse token direction');
    expect(wrapper.find('.block-wave').exists()).toBe(false);
    expect(wrapper.find('.block-reading').exists()).toBe(false);

    expect(wrapper.find('.direction-switch__ring').exists()).toBe(false);
    for (const count of [1, 2]) {
      const pulse = wrapper.element.querySelector('.direction-switch__ring');
      await button.trigger('click');
      expect(wrapper.emitted('click')).toHaveLength(count);
      expect(wrapper.get('button').element).toBe(button.element);
      expect(wrapper.get('.direction-switch__ring').element).not.toBe(pulse);
      expect(wrapper.element.style.getPropertyValue('--turn')).toBe(`${180 * count}deg`);
    }
  });

  it('does not reverse or pulse while disabled and accepts the next enabled click', async () => {
    const wrapper = mountSwitch(true);
    const button = wrapper.get('button');
    expect(button.attributes('disabled')).toBeDefined();
    expect(wrapper.find('.direction-switch__ring').exists()).toBe(false);
    button.element.dispatchEvent(new MouseEvent('click'));
    expect(wrapper.emitted('click')).toBeUndefined();

    await wrapper.setProps({ disabled: false });
    await button.trigger('click');
    expect(wrapper.emitted('click')).toHaveLength(1);
  });
});
