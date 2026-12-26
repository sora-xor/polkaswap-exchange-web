import { DOMWrapper, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, nextTick, ref, shallowRef } from 'vue';

import BlockArrivalWave from '@/components/shared/BlockArrivalWave.vue';
import DirectionSwitch from '@/components/shared/Input/DirectionSwitch.vue';
import { blockInspectionKey, blockTimeline, blockTimelineKey } from '@/components/shared/blockTimeline';
import SPopoverPanel from '@/lib/soramitsu-ui/components/Popover/SPopoverPanel';

const exchange = defineComponent({
  components: { BlockArrivalWave, DirectionSwitch },
  template: '<div><block-arrival-wave /><direction-switch /></div>',
});

/** Mount both views of the same measured intervals with a real keyboard-operable history panel. */
function renderTrace() {
  const inspected = ref<number | null>(null);
  const times = [0, 3_000, 7_000, 12_000, 18_000, 21_000, 24_000, 27_000];
  const epoch = new Date(2026, 11, 13, 16, 0, 0).getTime();
  const trace = (count: number) =>
    blockTimeline(
      times.slice(0, count).map((at, i) => ({ height: 101 + i, at, receivedAt: epoch + at })),
      'en',
      'Block arrivals',
      'Wider waves mean longer gaps.'
    );
  const timeline = shallowRef(trace(5));
  const app = mount(exchange, {
    attachTo: document.body,
    global: {
      provide: { [blockInspectionKey]: inspected, [blockTimelineKey]: timeline },
      stubs: {
        's-popover-panel': SPopoverPanel,
        SButton: { template: '<button type="button" />' },
        SIcon: true,
        teleport: false,
      },
    },
  });
  return { inspected, timeline, trace, app, wrapper: new DOMWrapper(document.body), button: app.get('.block-reading') };
}

describe('Block interval inspection', () => {
  let view: ReturnType<typeof renderTrace>;
  afterEach(() => view.app.unmount());

  it('keeps every strand anchored and lets an outgoing sweep finish without restarting it', async () => {
    view = renderTrace();
    const { wrapper, timeline, trace, button } = view;
    const waves = wrapper.findAll('.block-wave');
    expect(waves).toHaveLength(2);
    const latest = waves.map((wave) => wave.findAll('.block-ribbon').at(-1)!);
    const edges = latest.map((ribbon) => {
      const paths = ribbon.findAll('.block-ribbon__threads path').map((path) => path.attributes('d'));
      expect(paths.every((path) => path.startsWith('M0 50 C') && path.endsWith(' 100 50'))).toBe(true);
      expect(ribbon.get('.block-ribbon__threads').attributes('stroke')).toBe(
        'url(#' + ribbon.get('.block-ribbon__light').attributes('id') + ')'
      );
      expect(ribbon.get('path animate').attributes('dur')).toBe('9000ms');
      expect(ribbon.get('.block-ribbon__light').attributes('x1')).toBe('0');
      return [paths[0], paths.at(-1)];
    });
    expect(edges[0]).toEqual(edges[1]);
    expect(latest[1].findAll('.block-ribbon__threads path').length).toBeLessThan(
      latest[0].findAll('.block-ribbon__threads path').length
    );
    const gap = button.get('strong').element;
    await button.trigger('click');
    await wrapper.get('[role="listbox"]').trigger('keydown.down');
    expect(wrapper.findAll('.block-wave--inspecting')).toHaveLength(2);
    expect(wrapper.find('.block-history__track animate').exists()).toBe(false);
    expect(wrapper.find('.block-history__track .block-ribbon__light').exists()).toBe(false);
    expect(button.get('strong').element).toBe(gap);
    timeline.value = trace(6);
    await nextTick();
    expect(button.get('strong').element).not.toBe(gap);
    expect(latest.every((ribbon) => ribbon.find('.block-ribbon__light').exists())).toBe(true);
    expect(latest.every((ribbon) => ribbon.get('path animate').attributes('dur') === '9000ms')).toBe(true);
    const next = wrapper.get('.block-wave__point:last-child .block-ribbon');
    expect(next.get('path animate').attributes('dur')).toBe('4500ms');
    expect(next.get('.block-ribbon__light').attributes('x1')).toBe('100');
    expect(wrapper.findAll('.block-wave__point:last-child .block-ribbon__light')).toHaveLength(2);
  });

  it('adds overlapping shifts to the whole track and clears them as soon as the source drops', async () => {
    view = renderTrace();
    const { wrapper, timeline, trace } = view;
    const track = wrapper.get('.block-wave__track').element;
    const cancel = vi.fn();
    const animate = vi.fn(() => ({ cancel }));
    Object.assign(track, { animate, getAnimations: () => animate.mock.results.map(({ value }) => value) });
    timeline.value = trace(6);
    await nextTick();
    timeline.value = trace(7);
    await nextTick();
    expect(animate).toHaveBeenCalledTimes(2);
    for (const call of animate.mock.calls) {
      expect(call).toEqual([
        [{ transform: 'translateX(12.5%)' }, { transform: 'translateX(0%)' }],
        expect.objectContaining({ duration: 1050, composite: 'add' }),
      ]);
    }
    timeline.value = trace(7);
    await nextTick();
    expect(animate).toHaveBeenCalledTimes(2);
    timeline.value = null;
    await nextTick();
    expect(cancel).toHaveBeenCalledTimes(2);
  });

  it('scrolls the left edge out before dropping it without retaining it in history', async () => {
    view = renderTrace();
    const { wrapper, timeline, button } = view;
    const track = wrapper.get('.block-wave__track');
    const travel = { onfinish: () => {} };
    Object.assign(track.element, { animate: () => travel, getAnimations: () => [] });
    const oldest = track.findAll('.block-ribbon')[0].element;
    timeline.value = blockTimeline(
      [
        { height: 102, at: 3000 },
        { height: 103, at: 7000 },
        { height: 104, at: 12000 },
        { height: 105, at: 18000 },
        { height: 106, at: 30000 },
      ],
      'en',
      'Blocks',
      'Key'
    );
    await nextTick();
    expect(track.findAll('.block-ribbon')[0].element).toBe(oldest);
    expect(track.findAll('.block-wave__point')[1].attributes('style')).toContain('--offset: -112.5%');
    await button.trigger('click');
    expect(wrapper.get('[role="listbox"]').text()).not.toContain('#102');
    travel.onfinish();
    await nextTick();
    expect(track.findAll('.block-ribbon')).toHaveLength(4);
    expect(oldest.isConnected).toBe(false);
  });

  it('links both ribbons and the measurement to a keyboard selection and returns focus on Escape', async () => {
    view = renderTrace();
    const { wrapper, inspected, button } = view;
    expect(wrapper.findAll('.block-ribbon__light')).toHaveLength(2);
    expect(wrapper.find('.block-wave__measure').exists()).toBe(false);
    await button.trigger('keydown.down');
    const list = wrapper.get('[role="listbox"]');
    expect(document.activeElement).toBe(list.element);
    expect(inspected.value).toBe(105);
    expect(wrapper.get('.block-history__clock').text()).toBe('16:00:18');
    await list.trigger('keydown.down');
    expect(inspected.value).toBe(104);
    expect(list.attributes('aria-activedescendant')).toBe(wrapper.get('[aria-selected="true"]').attributes('id'));
    expect(wrapper.get('.block-wave__measure').text()).toBe('5s');
    expect(wrapper.findAll('.block-wave__point--lit')).toHaveLength(4);
    expect(wrapper.find('.block-wave__point--lit:last-child').exists()).toBe(false);
    expect(wrapper.findAll('.block-wave__point--selected .block-ribbon--even')).toHaveLength(2);
    await list.trigger('keydown.end');
    await list.trigger('keydown.down');
    expect(inspected.value).toBe(102);
    await list.trigger('keydown.up');
    expect(inspected.value).toBe(103);
    await list.trigger('keydown.home');
    expect(inspected.value).toBe(105);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await nextTick();
    expect(document.activeElement).toBe(button.element);
    expect(inspected.value).toBeNull();
    expect(wrapper.find('.block-wave__measure').exists()).toBe(false);
  });

  it('frames both ends of the oldest measured gap on desktop while keeping the compact time axis fixed', async () => {
    view = renderTrace();
    const { wrapper, button, timeline } = view;
    const [wide, compact] = wrapper.findAll('.block-wave__plot');
    expect(wide.attributes('style')).toBeUndefined();
    expect(wrapper.findAll('.block-wave__point--lit:last-child')).toHaveLength(2);
    await button.trigger('click');
    expect(wide.attributes('style')).toContain('--midpoint: 12.5%');
    expect(wide.attributes('style')).toContain('--widest: 0.25');
    expect(compact.attributes('style')).toBeUndefined();

    timeline.value = blockTimeline(
      [
        { height: 100, at: 0 },
        { height: 101, at: 12_000 },
        { height: 102, at: 30_000 },
      ],
      'en',
      'Blocks',
      'Key'
    );
    await nextTick();
    expect(wide.attributes('style')).toContain('--widest: 0.75');
    await wrapper.get('[role="listbox"]').trigger('keydown.end');
    expect(wide.attributes('style')).toContain('--midpoint: 100%');
    expect(wrapper.get('.block-wave__measure').text()).toBe('12s');
    expect(wide.findAll('.block-wave__point--lit')).toHaveLength(2);
    expect(compact.attributes('style')).toBeUndefined();
    expect(compact.attributes('style')).toBeUndefined();
    await wrapper.get('[role="listbox"]').trigger('keydown.enter');
    expect(wide.attributes('style')).toBeUndefined();
  });

  it('follows the newest head until selection, tracks by block height across updates and releases expired rows', async () => {
    view = renderTrace();
    const { wrapper, inspected, timeline, trace, button } = view;
    await button.trigger('click');
    timeline.value = trace(6);
    await nextTick();
    expect(inspected.value).toBe(106);
    const rows = wrapper.findAll('[role="option"]');
    await rows[1].trigger('pointermove', { pointerType: 'mouse' });
    expect(inspected.value).toBe(105);
    await rows[2].trigger('click');
    expect(inspected.value).toBe(104);
    timeline.value = trace(7);
    await nextTick();
    const shifted = wrapper.findAll('[role="option"]');
    expect(shifted).toHaveLength(4);
    expect(shifted[3].element).toBe(rows[2].element);
    expect(rows[3].element.isConnected).toBe(false);
    expect(inspected.value).toBe(104);
    expect(wrapper.get('.block-wave__measure').text()).toBe('5s');
    timeline.value = trace(8);
    await nextTick();
    expect(inspected.value).toBe(108);
    await wrapper.get('[role="listbox"]').trigger('keydown.tab');
    expect(document.activeElement).toBe(button.element);
    expect(inspected.value).toBeNull();
    await button.trigger('click');
    timeline.value = null;
    await nextTick();
    expect(inspected.value).toBeNull();
    expect(wrapper.find('[role="listbox"]').exists()).toBe(false);
  });

  it('does not invent a duration for a single receipt and allows keyboard access once a gap exists', async () => {
    view = renderTrace();
    const { wrapper, button, inspected, timeline, trace } = view;
    timeline.value = trace(1);
    await nextTick();
    await button.trigger('click');
    expect(inspected.value).toBeNull();
    expect(wrapper.find('.block-ribbon').exists()).toBe(false);
    timeline.value = trace(2);
    await nextTick();
    await button.trigger('keydown.down');
    expect(document.activeElement).toBe(wrapper.get('[role="listbox"]').element);
    expect(inspected.value).toBe(102);
    await wrapper.get('[role="listbox"]').trigger('keydown.enter');
    expect(inspected.value).toBeNull();
    expect(document.activeElement).toBe(button.element);
  });
});
