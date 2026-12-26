import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import StatsPlot from '@/components/shared/Chart/StatsPlot.vue';
import { chartLinkKey, createChartLink } from '@/components/shared/Chart/chartInspection';
import { FPNumber } from '@/lib/substrate/math';

const dispatch = vi.hoisted(() => vi.fn());
vi.mock('@/lib/echarts/component', () => ({
  default: {
    name: 'Plot',
    props: ['option'],
    template: '<canvas />',
    methods: {
      dispatchAction: dispatch,
      convertToPixel: (_axis: unknown, time: number | number[]) =>
        Array.isArray(time) ? [time[0] / 100, time[1]] : time / 100,
      getHeight: () => 200,
      getWidth: () => 400,
    },
  },
}));
vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string, fields?: Record<string, string>) =>
      fields?.total
        ? [key, fields.hits, fields.total, fields.value ?? fields.lower, fields.upper].join(' ').trim()
        : key,
  }),
}));

/** Irregular timestamps distinguish actual readings from generated increments, including the missing bucket. */
const props = {
  label: 'TVL',
  color: '#FF087B',
  option: {
    dataset: {
      source: [
        [1000, 0],
        [4000, null],
        [5000, 28],
      ],
    },
    xAxis: { type: 'time' },
    tooltip: { trigger: 'axis' },
  },
};

/** Mirror how a chart keeps precise amounts separate from its drawable coordinates. */
function history(...values: (number | null)[]) {
  const points = values.map((amount, i) => ({
    timestamp: (i + 1) * 1000,
    value: amount == null ? null : new FPNumber(amount),
  }));
  return {
    ...props,
    points,
    stepMs: 1000,
    unit: { currency: '€', rate: 2 },
    option: {
      ...props.option,
      dataset: { source: points.map(({ timestamp }, i) => [timestamp, values[i]]) },
      series: [{ type: 'line', yAxisIndex: 1 }],
    },
  };
}

describe('StatsPlot', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    dispatch.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('groups known readings from their actual chart positions and returns focus to the view switch', async () => {
    const wrapper = mount(StatsPlot, { props: history(0, null, 8, 8), attachTo: document.body });
    expect(wrapper.findAll('.stats-summary dd').map((el) => el.text())).toEqual(['€16', '€16', '€7.54']);
    expect(wrapper.get('.stats-note').text()).toBe('chartStatistics.sampleNote');
    expect(wrapper.find('.stats-average').exists()).toBe(false);
    const button = wrapper.get('.stats-distribution-toggle');
    const timeline = wrapper.get('.stats-plot');
    expect(wrapper.find('.stats-replay').exists()).toBe(false);
    await timeline.trigger('keydown', { key: 'Home' });
    expect(wrapper.get('.mini-histogram .selected').element).toBe(wrapper.findAll('.mini-histogram i')[0].element);
    await button.trigger('click');
    expect(vi.getTimerCount()).toBe(0);
    expect(button.attributes('aria-pressed')).toBe('true');
    expect(timeline.attributes('tabindex')).toBeUndefined();
    dispatch.mockClear();
    expect(wrapper.findAll('.summary dd').map((el) => el.text())).toEqual(['€10.67', '70.71%', '3']);
    const marks = wrapper.findAll('.mark');
    expect(marks).toHaveLength(3);
    expect(marks[1].attributes('style')).toContain('30px');
    const bins = wrapper.findAll('.bin');
    await bins[0].trigger('pointerenter');
    expect(wrapper.get('.range').text()).toBe('[€0, €2) · 1/3 · 33.3%');
    await bins[0].trigger('keydown', { key: 'ArrowRight' });
    expect(wrapper.get('.range').text()).toContain('0/3 · 0%');
    await bins[1].trigger('keydown', { key: 'End' });
    expect(wrapper.get('.range').text()).toBe('[€14, €16] · 2/3 · 66.7%');
    await bins[7].trigger('keydown', { key: 'Escape' });
    expect(wrapper.find('.distribution').exists()).toBe(false);
    expect(document.activeElement).toBe(button.element);
    expect(dispatch).not.toHaveBeenCalled();
    expect(timeline.attributes('tabindex')).toBe('0');
    wrapper.unmount();
  });

  it('plots only complete moving averages on the primary axis and keeps the extra series out of value formatters', async () => {
    const chart = history(1, 2, 3, 4, 5, null);
    const formatter = vi.fn(() => 'full-precision amount');
    const wrapper = mount(StatsPlot, { props: { ...chart, option: { ...chart.option, tooltip: { formatter } } } });
    const button = wrapper.get('.stats-average');
    const plot = wrapper.getComponent({ name: 'Plot' });
    await button.trigger('click');
    const { series, tooltip } = plot.props('option');
    expect(series[1]).toMatchObject({
      type: 'line',
      yAxisIndex: 1,
      connectNulls: false,
      silent: true,
      data: [
        [1000, null],
        [2000, null],
        [3000, null],
        [4000, null],
        [5000, 3],
        [6000, null],
      ],
    });
    expect(series[1].symbolSize(null, { dataIndex: 4 })).toBeGreaterThan(0);
    const row = { dataIndex: 4, axisValueLabel: '12:00' };
    const tip = tooltip.formatter([row, { ...row, seriesId: 'trailing-mean' }]);
    expect(formatter).toHaveBeenCalledWith([row]);
    expect(tip).toContain('full-precision amount');
    expect(tip).toContain('chartStatistics.averageLine · €6');
    expect(tip).toContain('chartStatistics.zScore · +1.41');
    const gap = tooltip.formatter([{ ...row, dataIndex: 5 }]);
    expect(gap).not.toContain('chartStatistics');
    await button.trigger('click');
    expect(plot.props('option').series).toHaveLength(1);
    wrapper.unmount();
  });

  it('does not interpolate token symbols into tooltip HTML or invent a z-score on a flat series', async () => {
    const wrapper = mount(StatsPlot, { props: { ...history(1, 1, 1, 1, 1), unit: { token: '<x>' } } });
    await wrapper.get('.stats-average').trigger('click');
    const tip = wrapper
      .getComponent({ name: 'Plot' })
      .props('option')
      .tooltip.formatter([{ axisValueLabel: '12:00', dataIndex: 4 }]);
    expect(tip).toContain('1 &lt;x&gt;');
    expect(tip).not.toContain('zScore');
    wrapper.unmount();
  });

  it('collapses dense stacks and clears the selected interval when new readings arrive', async () => {
    const wrapper = mount(StatsPlot, { props: history(...Array<number>(365).fill(0)) });
    await wrapper.get('.stats-distribution-toggle').trigger('click');
    expect(wrapper.find('.solid').exists()).toBe(true);
    expect(wrapper.findAll('.mark')).toHaveLength(0);
    expect(wrapper.get('.count').text()).toBe('365');
    expect(wrapper.findAll('.summary dd')[1].text()).toBe('—');
    await wrapper.get('.bin').trigger('click');
    expect(wrapper.get('.range').text()).toBe('€0 · 365/365 · 100%');
    await wrapper.setProps(history(0, 1, 2));
    expect(wrapper.find('.distribution').exists()).toBe(false);
    await wrapper.get('.stats-distribution-toggle').trigger('click');
    expect(wrapper.find('.range strong').exists()).toBe(false);
    wrapper.unmount();
  });

  it('withdraws analysis if observed data or the display exchange rate is unavailable', async () => {
    const wrapper = mount(StatsPlot, { props: history(null, 0, null) });
    expect(wrapper.find('.stats-summary').exists()).toBe(false);
    await wrapper.setProps({ ...history(1, 2, 3), unit: { currency: '£', rate: NaN } });
    expect(wrapper.find('.stats-distribution-toggle').exists()).toBe(false);
    expect(wrapper.find('.stats-summary').exists()).toBe(false);
    wrapper.unmount();
  });

  it('previews, pins and releases guides without rewriting plotted data and carries the same selection into distribution', async () => {
    const wrapper = mount(StatsPlot, { props: history(1, 2, null, 3, 10) });
    const chart = wrapper.getComponent({ name: 'Plot' });
    chart.vm.$emit('rendered');
    const original = chart.props('option');
    const summary = wrapper.get('.stats-summary');
    const metrics = summary.findAll('button');
    await metrics[0].trigger('click');
    expect(metrics[0].attributes('aria-pressed')).toBe('true');
    expect(wrapper.get('.reference .tag').text()).toBe('chartStatistics.above 2 4 €5');
    expect(wrapper.get('.rule').attributes('style')).toContain('width: 400px');
    expect(wrapper.get('.reference path').attributes('d')).toContain('M40.0 3.0');
    await summary.findAll('div')[1].trigger('pointerenter', { pointerType: 'mouse' });
    expect(wrapper.get('.reference .tag').text()).toBe('chartStatistics.above 1 4 €15.8');
    await summary.trigger('pointerleave');
    expect(wrapper.get('.reference .tag').text()).toBe('chartStatistics.above 2 4 €5');
    await metrics[2].trigger('click');
    expect(wrapper.get('.reference .tag').text()).toContain('chartStatistics.outside 1 4');
    expect(wrapper.find('.band').exists()).toBe(true);
    await wrapper.get('.stats-distribution-toggle').trigger('click');
    expect(wrapper.find('.reference').exists()).toBe(false);
    expect(wrapper.findAll('.mark.faint')).toHaveLength(3);
    expect(wrapper.get('.range').text()).toContain('chartStatistics.outside 1 4');
    await metrics[2].trigger('keydown', { key: 'Escape' });
    expect(wrapper.findAll('.mark.faint')).toHaveLength(0);
    expect(chart.props('option')).toBe(original);
    wrapper.unmount();
  });

  it('projects a linked clipped reading at its visible column while preserving the true time', async () => {
    const link = createChartLink();
    const chart = history(10, 0, 1);
    chart.points[0].timestamp = 1999;
    const wrapper = mount(StatsPlot, { global: { provide: { [chartLinkKey]: link } }, props: chart });
    wrapper.getComponent({ name: 'Plot' }).vm.$emit('rendered');
    link.select(Symbol('other'), 1000, 1300);
    await nextTick();
    expect(wrapper.get('.linked-reading').attributes('style')).toContain('translateX(10px)');
    expect(chart.points[0].timestamp).toBe(1999);
    wrapper.unmount();
  });

  it('links charts during keyboard and pointer inspection, releases on unmount and skips missing intervals', async () => {
    const link = createChartLink();
    const global = { provide: { [chartLinkKey]: link } };
    const source = mount(StatsPlot, { global, props: history(0, 1, 2) });
    const follower = mount(StatsPlot, { global, props: history(100, null, 200) });
    const timeline = source.get('.stats-plot');
    await timeline.trigger('keydown', { key: 'Home' });
    // A source may be inspected before ECharts renders the linked chart.
    expect(follower.find('.linked-reading').exists()).toBe(false);
    follower.getComponent({ name: 'Plot' }).vm.$emit('rendered');
    await nextTick();
    expect(follower.get('.linked-reading .tag').text()).toBe('€200');
    expect(source.find('.linked-reading').exists()).toBe(false);
    await timeline.trigger('keydown', { key: 'ArrowRight' });
    expect(follower.find('.linked-reading').exists()).toBe(false);
    await timeline.trigger('keydown', { key: 'Escape' });
    const { tooltip } = source.getComponent({ name: 'Plot' }).props('option');
    tooltip.formatter([{ dataIndex: 2, axisValueLabel: '12:00' }]);
    await nextTick();
    expect(follower.get('.linked-reading .tag').text()).toBe('€400');
    await timeline.trigger('pointerdown');
    expect(follower.get('.linked-reading .tag').text()).toBe('€400');
    dispatch.mockClear();
    await timeline.trigger('pointerleave', { pointerType: 'mouse' });
    expect(dispatch.mock.lastCall?.[0].currTrigger).toBe('leave');
    expect(follower.find('.linked-reading').exists()).toBe(false);
    await timeline.trigger('keydown', { key: 'Home' });
    source.unmount();
    await nextTick();
    expect(follower.find('.linked-reading').exists()).toBe(false);
    follower.unmount();
  });

  it('opens an annual distribution with at most one mark per occupied bin and no per-point pixel requests', async () => {
    const wrapper = mount(StatsPlot, { props: history(...Array.from({ length: 365 }, (_, i) => i)) });
    const plot = wrapper.getComponent({ name: 'Plot' });
    expect(plot.props('option').stateAnimation.duration).toBe(0);
    const convert = vi.spyOn(plot.vm, 'convertToPixel');
    await wrapper.get('.stats-distribution-toggle').trigger('click');
    expect(convert).not.toHaveBeenCalled();
    expect(wrapper.findAll('.solid')).toHaveLength(20);
    expect(wrapper.findAll('.mark')).toHaveLength(0);
    const median = wrapper.get('.stats-summary button');
    await median.trigger('click');
    expect(wrapper.findAll('.faded')[0].attributes('style')).toContain('100%');
    expect(wrapper.findAll('.faded').at(-1)?.attributes('style')).toContain('height: 0%');
    await wrapper.setProps(history(1, 3));
    expect(wrapper.get('.stats-summary button').attributes('aria-pressed')).toBe('false');
    expect(wrapper.find('.reference').exists()).toBe(false);
    wrapper.unmount();
  });

  it('lets a second chart take over from a keyboard selection without clearing the new cursor', async () => {
    const link = createChartLink();
    const global = { provide: { [chartLinkKey]: link } };
    const wrapper = mount(StatsPlot, { global, props: history(1, 2, 3) });
    await wrapper.get('.stats-plot').trigger('keydown', { key: 'Home' });
    expect(link.cursor.value?.bucket).toBe(1);
    const other = Symbol('pointer');
    link.select(other, 1000, 2000);
    await nextTick();
    expect(link.cursor.value?.owner).toBe(other);
    expect(dispatch.mock.lastCall?.[0].currTrigger).toBe('leave');
    wrapper.unmount();
  });

  it('keeps a tapped reading after lift and dismisses its tooltip when another chart takes over', async () => {
    const link = createChartLink();
    const wrapper = mount(StatsPlot, { global: { provide: { [chartLinkKey]: link } }, props: history(1, 2, 3) });
    const timeline = wrapper.get('.stats-plot');
    const { tooltip } = wrapper.getComponent({ name: 'Plot' }).props('option');
    await timeline.trigger('pointerdown', { pointerType: 'touch' });
    tooltip.formatter([{ dataIndex: 1, axisValueLabel: '12:00' }]);
    await timeline.trigger('pointerleave', { pointerType: 'touch' });
    expect(link.cursor.value?.bucket).toBe(2);
    expect(dispatch).not.toHaveBeenCalled();
    link.select(Symbol('other'), 1000, 3000);
    await nextTick();
    expect(dispatch.mock.lastCall?.[0].currTrigger).toBe('leave');
    expect(link.cursor.value?.bucket).toBe(3);
    wrapper.unmount();
  });

  it('distinguishes the edges of a narrow spread when the compact labels round to the same amount', async () => {
    const wrapper = mount(StatsPlot, { props: history(1000001, 1000002) });
    wrapper.getComponent({ name: 'Plot' }).vm.$emit('rendered');
    await wrapper.findAll('.stats-summary button')[2].trigger('click');
    expect(wrapper.get('.reference .tag').text()).toBe('chartStatistics.outside 0 2 €2,000,002 €2,000,004');
    wrapper.unmount();
  });

  it('steps through actual timestamps and gaps on the chart without advancing on a timer', async () => {
    const wrapper = mount(StatsPlot, { props });
    const timeline = wrapper.get('.stats-plot');
    expect(wrapper.find('button').exists()).toBe(false);
    expect(timeline.attributes('aria-label')).toBe('TVL');
    expect(timeline.attributes('tabindex')).toBe('0');
    await timeline.trigger('keydown', { key: 'Home' });
    await timeline.trigger('keydown', { key: 'ArrowRight' });
    vi.advanceTimersByTime(10000);
    expect(dispatch).toHaveBeenCalledTimes(2);
    expect(dispatch.mock.lastCall?.[0]).toMatchObject({ type: 'updateAxisPointer', x: 40, y: 100 });
    for (const key of ['End', 'ArrowLeft', 'Home']) await timeline.trigger('keydown', { key });
    expect(dispatch.mock.calls.map(([event]) => event.axesInfo[0].value)).toEqual([1000, 4000, 5000, 4000, 1000]);
    await timeline.trigger('keydown', { key: 'Escape' });
    expect(dispatch.mock.lastCall?.[0].currTrigger).toBe('leave');
    expect(vi.getTimerCount()).toBe(0);
    wrapper.unmount();
  });

  it('steps from a hovered point and hands control back to the pointer or clears on blur', async () => {
    const wrapper = mount(StatsPlot, { props });
    const timeline = wrapper.get('.stats-plot');
    const { tooltip } = wrapper.getComponent({ name: 'Plot' }).props('option');
    for (const event of ['pointermove', 'pointerdown', 'pointerenter', 'blur']) {
      tooltip.formatter([{ dataIndex: 1, axisValueLabel: '12:00' }]);
      await timeline.trigger('keydown', { key: 'ArrowRight' });
      expect(dispatch.mock.lastCall?.[0].axesInfo[0].value).toBe(5000);
      await timeline.trigger(event);
      expect(dispatch.mock.lastCall?.[0].currTrigger).toBe('leave');
    }
    wrapper.unmount();
  });

  it('clears the previous range and skips entirely unknown data in the tab order', async () => {
    const wrapper = mount(StatsPlot, { props });
    await wrapper.get('.stats-plot').trigger('keydown', { key: 'Home' });
    const source = props.option.dataset.source.map(([time]) => [time, null]);
    await wrapper.setProps({ option: { ...props.option, dataset: { source } } });
    expect(wrapper.get('.stats-plot').attributes('tabindex')).toBeUndefined();
    await wrapper.get('.stats-plot').trigger('keydown', { key: 'End' });
    expect(dispatch.mock.lastCall?.[0].currTrigger).toBe('leave');
    expect(vi.getTimerCount()).toBe(0);
    wrapper.unmount();
  });

  it('keeps the escaped date and full formatted amount together without covering the axis ticks', () => {
    const tooltip = { ...props.option.tooltip, formatter: () => '0.000000000000000001 XOR' };
    const wrapper = mount(StatsPlot, { props: { ...props, option: { ...props.option, tooltip } } });
    const spec = wrapper.getComponent({ name: 'Plot' }).props('option');
    const tip = spec.tooltip.formatter([{ dataIndex: 1, axisValueLabel: '<b>15 Dec</b>' }]);
    expect(tip).toContain('&lt;b&gt;15 Dec&lt;/b&gt;');
    expect(tip).toContain('0.000000000000000001 XOR');
    expect(spec.xAxis.axisPointer.label.show).toBe(false);
    wrapper.unmount();
  });

  it('respects reduced motion for the series, tooltip, emphasis and inspection pointer', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('prefers-reduced-motion'),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    const wrapper = mount(StatsPlot, { props });
    expect(wrapper.getComponent({ name: 'Plot' }).props('option')).toMatchObject({
      animation: false,
      stateAnimation: { duration: 0 },
      tooltip: { transitionDuration: 0, trigger: 'axis' },
      xAxis: { type: 'time', axisPointer: { animation: false } },
    });
    wrapper.unmount();
  });

  it('mounts once when visible and clears the selection when scrolled away', async () => {
    let intersect!: (entries: { isIntersecting: boolean }[]) => void;
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: typeof intersect) {
          intersect = callback;
        }
        observe = vi.fn();
        disconnect = vi.fn();
      }
    );
    const wrapper = mount(StatsPlot, { props });
    await nextTick();
    expect(wrapper.find('canvas').exists()).toBe(false);
    intersect([{ isIntersecting: true }]);
    await nextTick();
    const canvas = wrapper.get('canvas').element;
    await wrapper.get('.stats-plot').trigger('keydown', { key: 'Home' });
    intersect([{ isIntersecting: false }]);
    await nextTick();
    expect(dispatch.mock.lastCall?.[0].currTrigger).toBe('leave');
    expect(vi.getTimerCount()).toBe(0);
    expect(wrapper.get('canvas').element).toBe(canvas);
    wrapper.unmount();
  });
});
