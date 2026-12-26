import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { h } from 'vue';
import QuantEquity from '@/features/bot-trading/components/quant/QuantEquity.vue';
import type { QuantEquityPoint, QuantFill, QuantFold } from '@/features/bot-trading/quant-loop';

const start = Date.UTC(2026, 11, 9, 0);
const hour = 3_600_000;
const points: QuantEquityPoint[] = [
  { timestamp: start, value: '9.92', price: '0.001' },
  { timestamp: start + hour, value: '11', price: '0.0007' },
  { timestamp: start + 4 * hour, value: '12', price: '0.0012' },
];
const fill: QuantFill = {
  timestamp: start + 2 * hour,
  side: 'buy',
  input: '1',
  output: '2',
  fee: '0.01',
  price: '0.0008',
  pnlPercent: '0.00',
  impactPercent: '1.00',
};
const fold: QuantFold = {
  startAt: start,
  endAt: start + hour,
  candidateId: null,
  family: null,
  robust: 0,
  returnPercent: '0.00',
  trades: 0,
  priceChangePercent: '-30.00',
};

/** Start with unevenly spaced closes to distinguish timestamp snapping from equal index spacing. */
function render(samples = points) {
  return mount(QuantEquity, {
    props: {
      points: samples,
      fills: [],
      folds: [],
      locale: 'en-US',
      capital: '10',
      ariaLabel: 'Results over time',
      strategyLabel: 'Bot',
      priceLabel: 'Holding DAI',
    },
  });
}

describe('QuantEquity', () => {
  it('links only visible sell receipts by original index without changing the curve or moving inspection', async () => {
    const wrapper = render();
    const sell: QuantFill = { ...fill, side: 'sell', pnlPercent: '-3' };
    await wrapper.setProps({ fills: [fill, { ...sell, timestamp: start - hour }, sell, sell] });
    await wrapper.get('.equity-plot').trigger('keydown', { key: 'ArrowLeft' });
    const curve = wrapper.get('.equity-line').attributes('d');
    const scale = wrapper.get('.equity-y').text();
    const cursor = wrapper.get('.equity-plot').attributes('aria-valuetext');
    const clear = '[data-testid="equity-clear-highlight"]';
    expect(wrapper.find(clear).exists()).toBe(false);
    const highlight = { label: '−5…0%', rows: [0, 1, 3, 3, 20], tone: 'down', sells: 'Sells', clear: 'Clear filters' };
    await wrapper.setProps({ highlight });
    expect(wrapper.get(clear).attributes('aria-label')).toBe('Clear filters · −5…0% · Sells · 1');
    expect(wrapper.findAll('.equity-fill').map((node) => node.classes().includes('matched'))).toEqual([
      false,
      false,
      true,
    ]);
    expect(wrapper.classes()).toContain('linked-down');
    expect(wrapper.get('.equity-fill.matched').attributes('style')).toContain('left: 50%');
    await wrapper.setProps({ highlight: { ...highlight, rows: [2, 3] } });
    expect(wrapper.findAll('.equity-fill.matched')).toHaveLength(2);
    expect(wrapper.get('.equity-line').attributes('d')).toEqual(curve);
    expect(wrapper.get('.equity-y').text()).toEqual(scale);
    expect(wrapper.get('.equity-plot').attributes('aria-valuetext')).toBe(cursor);
    await wrapper.setProps({ highlight: { ...highlight, rows: [] }, paused: true });
    expect(wrapper.get('.equity-track').classes()).toContain('calm');
    expect(wrapper.get(clear).text()).toContain('Sells 0');
    await wrapper.get(clear).trigger('click');
    expect(wrapper.emitted('clearHighlight')).toEqual([[]]);
    await wrapper.setProps({ highlight: null });
    expect(wrapper.find(clear).exists()).toBe(false);
    expect(wrapper.get('.equity-track').classes()).not.toContain('linked');
    wrapper.unmount();
  });

  it('pairs both returns at the latest close, marks sampled periods and keeps each gradient local', async () => {
    const wrapper = render();
    const slider = wrapper.get('[role="slider"]');
    expect(slider.attributes('aria-label')).toBe('Results over time');
    expect(slider.attributes('aria-valuenow')).toBe('2');
    expect(slider.attributes('aria-valuetext')).toContain('Bot +20.0%, Holding DAI +20.0%');
    expect(wrapper.get('.legend-strategy').text()).toBe('Bot +20.0%');
    expect(wrapper.get('.legend-price').text()).toBe('Holding DAI +20.0%');
    expect(wrapper.findAll('.equity-dates time')).toHaveLength(2);
    expect(wrapper.find('.equity-cursor').exists()).toBe(false);
    const gradients = wrapper.findAll('linearGradient').map((node) => node.attributes('id'));
    expect(gradients).toHaveLength(2);
    expect(new Set(gradients).size).toBe(2);
    for (const id of gradients) expect(wrapper.get(`path[fill="url(#${id})"]`).attributes('d')).toMatch(/Z$/);
    const pair = mount({ render: () => h('div', [h(QuantEquity, wrapper.props()), h(QuantEquity, wrapper.props())]) });
    expect(new Set(pair.findAll('linearGradient').map((node) => node.attributes('id'))).size).toBe(4);
    await wrapper.setProps({
      folds: [fold, { ...fold, startAt: start + 2 * hour, endAt: start + 4 * hour }],
      fills: [fill, { ...fill, timestamp: start - hour }],
    });
    expect(wrapper.get('.equity-tick').attributes('style')).toContain('left: 50%');
    expect(wrapper.findAll('.equity-fill')).toHaveLength(1);
    expect(wrapper.get('.equity-fill.buy').attributes('style')).toContain('left: 50%');
  });

  it('navigates unique UTC closes across repeated fold endpoints and resets after a window change', async () => {
    const wrapper = render([...points, points[2]]);
    const slider = wrapper.get('.equity-plot');
    expect(slider.attributes('aria-valuemax')).toBe('2');
    await slider.trigger('keydown', { key: 'ArrowLeft' });
    expect(slider.attributes('aria-valuenow')).toBe('1');
    expect(wrapper.get('.equity-time').text()).toMatch(/01:00 AM UTC/);
    expect(wrapper.get('.equity-cursor').attributes('style')).toContain('left: 25%');
    expect(wrapper.get('.legend-price').text()).toBe('Holding DAI -30.0%');
    await slider.trigger('keydown', { key: 'Home' });
    expect(wrapper.get('.legend-strategy').text()).toBe('Bot -0.8%');
    await slider.trigger('keydown', { key: 'ArrowDown' });
    expect(slider.attributes('aria-valuenow')).toBe('0');
    await slider.trigger('keydown', { key: 'PageUp' });
    expect(slider.attributes('aria-valuenow')).toBe('2');
    await slider.trigger('keydown', { key: 'Escape' });
    expect(wrapper.find('.equity-cursor').exists()).toBe(false);
    await slider.trigger('keydown', { key: 'Home' });
    await wrapper.setProps({ points: points.slice(0, 2) });
    expect(slider.attributes('aria-valuenow')).toBe('1');
    expect(wrapper.find('.equity-cursor').exists()).toBe(false);
  });

  it('uses elapsed time for touch and mouse input, preserving a tap until blur or cancellation', async () => {
    const wrapper = render();
    const slider = wrapper.get('.equity-plot');
    vi.spyOn(wrapper.get('.equity-track').element, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(10, 0, 200, 100)
    );
    await slider.trigger('pointerdown', { clientX: 50, pointerType: 'touch' });
    await slider.trigger('pointerleave', { pointerType: 'touch' });
    expect(slider.attributes('aria-valuenow')).toBe('1');
    expect(wrapper.get('.equity-cursor').attributes('style')).toContain('left: 25%');
    await slider.trigger('blur');
    expect(slider.attributes('aria-valuenow')).toBe('2');
    await slider.trigger('pointermove', { clientX: -1, pointerType: 'mouse' });
    expect(slider.attributes('aria-valuenow')).toBe('0');
    await slider.trigger('pointerleave', { pointerType: 'mouse' });
    expect(wrapper.find('.equity-time').exists()).toBe(false);
    await slider.trigger('pointerdown', { clientX: 50, pointerType: 'touch' });
    await slider.trigger('pointercancel');
    expect(slider.attributes('aria-valuenow')).toBe('2');
  });

  it('fits a single extreme price to the shared scale and preserves 36-place prices', () => {
    const samples = Array.from({ length: 100 }, (_, i) => ({
      timestamp: start + i * hour,
      value: '10',
      price: '0.' + (i === 8 ? '100' : i === 99 ? '2' : '1').padStart(36, '0'),
    }));
    const wrapper = render(samples);
    expect(wrapper.get('.equity-y span').text()).toBe('+9,900.0%');
    expect(wrapper.get('.legend-price').text()).toBe('Holding DAI +100.0%');
    expect(wrapper.get('.legend-strategy').text()).toBe('Bot 0.0%');
    expect(wrapper.get('.equity-price').attributes('d')).toContain('L80.81 0.00');
  });

  it('leaves a price gap, keeps a true zero and never invents a missing opening comparison', async () => {
    const wrapper = render([points[0], { ...points[1], price: undefined }, { ...points[2], price: '0' }]);
    expect(wrapper.get('.equity-price').attributes('d')).toMatch(/^M[^L]+ M[^L]+$/);
    expect(wrapper.get('.legend-price').text()).toBe('Holding DAI -100.0%');
    await wrapper.get('.equity-plot').trigger('keydown', { key: 'ArrowLeft' });
    expect(wrapper.get('.legend-price').text()).toBe('Holding DAI —');
    expect(wrapper.find('.equity-dot.price').exists()).toBe(false);
    await wrapper.setProps({ points: [{ ...points[0], price: undefined }, points[1]] });
    expect(wrapper.get('.legend-price').text()).toBe('Holding DAI —');
    expect(wrapper.get('.equity-price').attributes('d')).toBe('');
  });

  it('keeps a single close centered and withholds the plot when there is no valid capital or study', async () => {
    const wrapper = render([]);
    expect(wrapper.find('[role="slider"]').exists()).toBe(false);
    expect(wrapper.get('.legend-strategy').text()).toBe('Bot —');
    await wrapper.setProps({ points: [points[0]] });
    expect(wrapper.get('.equity-dot.strategy').attributes('style')).toContain('left: 50%');
    expect(wrapper.findAll('.equity-dates time')).toHaveLength(1);
    await wrapper.setProps({ points: [points[1], points[0]] });
    expect(wrapper.find('.equity-plot').exists()).toBe(false);
    await wrapper.setProps({ points: [{ ...points[0], timestamp: Number.MAX_VALUE }] });
    expect(wrapper.find('.equity-plot').exists()).toBe(false);
    for (const capital of ['0', '-4', 'NaN', '1e500']) {
      await wrapper.setProps({ points, capital });
      expect(wrapper.find('.equity-plot').exists()).toBe(false);
    }
  });
});

describe('QuantEquity replay', () => {
  const replay = { play: 'Replay', pause: 'Pause', resume: 'Resume' };
  afterEach(() => vi.unstubAllGlobals());

  it('shows elapsed time around replay for an inspected close, leaving gaps and the resting state clear', async () => {
    const wrapper = render();
    await wrapper.setProps({ replay });
    const ring = '.equity-play .equity-elapsed';
    expect(wrapper.find(ring).exists()).toBe(false);
    await wrapper.get('.equity-plot').trigger('keydown', { key: 'ArrowLeft' });
    expect(wrapper.get(ring).attributes('aria-hidden')).toBe('true');
    expect(wrapper.get(ring).get('circle').attributes('stroke-dasharray')).toBe('25 100');
    await wrapper.setProps({ probeAt: start + 2 * hour });
    expect(wrapper.find(ring).exists()).toBe(false);
    await wrapper.setProps({ probeAt: null });
    expect(wrapper.get(ring).get('circle').attributes('stroke-dasharray')).toBe('25 100');
    await wrapper.get('.equity-plot').trigger('keydown', { key: 'Escape' });
    expect(wrapper.find(ring).exists()).toBe(false);
    wrapper.unmount();
  });

  it('suspends replay for a grid probe and resumes at the same sampled hour without a clock jump', async () => {
    let tick: FrameRequestCallback;
    const raf = vi.fn((callback: FrameRequestCallback) => {
      tick = callback;
      return 73;
    });
    vi.stubGlobal('requestAnimationFrame', raf);
    const cancel = vi.fn();
    vi.stubGlobal('cancelAnimationFrame', cancel);
    const wrapper = render();
    await wrapper.setProps({ replay });
    await wrapper.get('.equity-play').trigger('click');
    tick!(0);
    tick!(3000);
    await wrapper.vm.$nextTick();
    const plot = wrapper.get('.equity-plot');
    expect(plot.attributes('aria-valuenow')).toBe('1');
    const before = raf.mock.calls.length;
    await wrapper.setProps({ probeAt: start });
    expect(cancel).toHaveBeenCalledWith(73);
    expect(raf).toHaveBeenCalledTimes(before);
    expect(wrapper.find('.equity-future').exists()).toBe(false);
    expect(plot.attributes('aria-valuenow')).toBe('0');
    await wrapper.setProps({ probeAt: start + 2 * hour });
    expect(wrapper.find('.equity-cursor').exists()).toBe(false);
    expect(wrapper.find('.equity-time').exists()).toBe(false);
    expect(wrapper.get('.equity-gap').attributes('style')).toContain('left: 50%');
    expect(wrapper.find('.equity-dot').exists()).toBe(false);
    expect(wrapper.get('.legend-strategy strong').text()).toBe('—');
    expect(wrapper.get('.legend-price strong').text()).toBe('—');
    expect(wrapper.emitted('inspectClose')?.at(-1)).toEqual([start + hour]);
    await wrapper.setProps({ probeAt: null });
    expect(raf).toHaveBeenCalledTimes(before + 1);
    expect(wrapper.find('.equity-future').exists()).toBe(true);
    expect(wrapper.find('.equity-gap').exists()).toBe(false);
    expect(wrapper.get('.legend-price strong').text()).toBe('-30.0%');
    tick!(90_000);
    await wrapper.vm.$nextTick();
    expect(plot.attributes('aria-valuenow')).toBe('1');
    wrapper.unmount();
  });

  it('uses elapsed time, pauses, resumes and restores the summary at the last close', async () => {
    let tick: FrameRequestCallback;
    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn((callback: FrameRequestCallback) => {
        tick = callback;
        return 19;
      })
    );
    const cancel = vi.fn();
    vi.stubGlobal('cancelAnimationFrame', cancel);
    const wrapper = render();
    expect(wrapper.find('.equity-play').exists()).toBe(false);
    await wrapper.setProps({ replay });
    const play = wrapper.get('.equity-play');
    await play.trigger('click');
    expect(wrapper.classes()).toContain('replaying');
    expect(wrapper.get('.legend-strategy strong').classes()).toContain('down');
    tick!(0);
    tick!(3000);
    await wrapper.vm.$nextTick();
    expect(wrapper.get('.equity-plot').attributes('aria-valuenow')).toBe('1');
    expect(wrapper.emitted('inspectClose')?.at(-1)).toEqual([start + hour]);
    await play.trigger('click');
    expect(cancel).toHaveBeenCalledWith(19);
    expect(play.attributes('aria-label')).toBe('Resume');
    expect(wrapper.find('.equity-future').exists()).toBe(false);
    await play.trigger('click');
    tick!(6000);
    tick!(15000);
    await wrapper.vm.$nextTick();
    expect(wrapper.find('.equity-cursor').exists()).toBe(false);
    expect(play.attributes('aria-label')).toBe('Replay');
    expect(wrapper.emitted('inspectClose')?.at(-1)).toEqual([null]);
    await play.trigger('click');
    await wrapper.get('.equity-plot').trigger('keydown', { key: 'ArrowRight' });
    expect(wrapper.classes()).not.toContain('replaying');
    await wrapper.setProps({ paused: true });
    expect(wrapper.find('.equity-cursor').exists()).toBe(false);
    wrapper.unmount();
  });

  it.each([false, true])('gates autoplay on visibility and reduced motion (%s)', async (reduced) => {
    let update: (e: Partial<IntersectionObserverEntry>[]) => void;
    const disconnect = vi.fn(),
      cancel = vi.fn();
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(onChange: typeof update) {
          update = onChange;
        }
        observe() {}
        disconnect = disconnect;
      }
    );
    vi.stubGlobal('matchMedia', () => ({ matches: reduced }));
    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn(() => 13)
    );
    vi.stubGlobal('cancelAnimationFrame', cancel);
    const base = render();
    const wrapper = mount(QuantEquity, { props: { ...base.props(), replay } });
    base.unmount();
    update!([{ isIntersecting: true, intersectionRatio: 1 }]);
    await wrapper.vm.$nextTick();
    expect(wrapper.classes().includes('replaying')).toBe(!reduced);
    if (reduced) await wrapper.get('.equity-play').trigger('click');
    update!([{ isIntersecting: false, intersectionRatio: 0 }]);
    expect(cancel).toHaveBeenCalledWith(13);
    wrapper.unmount();
    expect(disconnect).toHaveBeenCalledOnce();
  });
});
