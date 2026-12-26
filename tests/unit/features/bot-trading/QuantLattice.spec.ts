import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import QuantLattice from '@/features/bot-trading/components/quant/QuantLattice.vue';
import type { QuantFill } from '@/features/bot-trading/quant-loop';

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) => (values ? key + ' ' + JSON.stringify(values) : key),
  }),
}));

const sell: QuantFill = {
  timestamp: 1_000,
  side: 'sell',
  input: '1',
  output: '2',
  fee: '0.01',
  price: '2',
  pnlPercent: '6.00',
  impactPercent: '1',
};
const frames = new Map<number, FrameRequestCallback>();
const clear = vi.fn();
const addColorStop = vi.fn();
const arc = vi.fn<(x: number, y: number, radius: number) => void>();
let now: number;
let width: number;
let scroll: (visible: boolean) => void;
let resize: () => void;
let motion: (matches: boolean) => void;

/** Advance the animation clock and run only the callbacks already queued. */
function advance(ms: number): void {
  now += ms;
  const pending = [...frames.values()];
  frames.clear();
  pending.forEach((callback) => callback(now));
}

/** Before the final transition, a landed ball sits below every peg. */
function settledBalls() {
  const fieldHeight = clear.mock.lastCall?.[3] ?? 250;
  return arc.mock.calls.filter(([, y]) => y > fieldHeight - 66);
}

beforeEach(() => {
  width = 480;
  now = 1_000;
  frames.clear();
  clear.mockReset().mockImplementation(() => arc.mockClear());
  addColorStop.mockClear();
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(() => width);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    setTransform: vi.fn(),
    createRadialGradient: () => ({ addColorStop }),
    clearRect: clear,
    beginPath: vi.fn(),
    arc,
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke: vi.fn(),
    fill: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  vi.stubGlobal('devicePixelRatio', 1);
  let id = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (key: number) => frames.delete(key));
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: (_: string, callback: (event: { matches: boolean }) => void) => {
      motion = (matches) => callback({ matches });
    },
    removeEventListener: vi.fn(),
  }));
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        scroll = (isIntersecting) => callback([{ isIntersecting }]);
      }
      observe = vi.fn();
      disconnect = vi.fn();
    }
  );
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resize = callback;
      }
      observe = vi.fn();
      disconnect = vi.fn();
    }
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('QuantLattice', () => {
  it('starts on first display, preserves progress across scrolling and leaves settled results painted', async () => {
    const board = mount(QuantLattice, { props: { fills: [sell] } });
    advance(5_000);
    expect(frames.size).toBe(0);
    scroll(true);
    advance(600);
    expect(frames.size).toBe(1);
    expect(settledBalls()).toHaveLength(0);
    scroll(false);
    expect(frames.size).toBe(0);
    scroll(true);
    advance(600);
    expect(settledBalls()).toHaveLength(1);
    expect(frames.size).toBe(0);
    clear.mockClear();
    scroll(false);
    scroll(true);
    await board.setProps({ fills: [{ ...sell }, { ...sell, side: 'buy' }] });
    expect(clear).not.toHaveBeenCalled();
    expect(frames.size).toBe(0);
    expect(settledBalls()).toHaveLength(1);
  });

  it('animates a changed sell distribution even if the timestamps stay the same', async () => {
    const board = mount(QuantLattice, { props: { fills: [sell] } });
    scroll(true);
    advance(1_200);
    const previousX = settledBalls()[0][0];
    await board.setProps({ fills: [{ ...sell, pnlPercent: '-6.00' }] });
    expect(frames.size).toBe(1);
    advance(1_200);
    expect(settledBalls()[0][0]).toBeLessThan(previousX);
    expect(frames.size).toBe(0);
  });

  it('avoids clearing the bitmap on redundant or hidden resizes and repaints a real resize immediately', () => {
    const board = mount(QuantLattice, { props: { fills: [sell] } });
    scroll(true);
    advance(1_200);
    const canvas = board.get('canvas').element;
    const setWidth = vi.spyOn(canvas, 'width', 'set');
    const setHeight = vi.spyOn(canvas, 'height', 'set');
    clear.mockClear();
    resize();
    width = 0;
    resize();
    expect(setWidth).not.toHaveBeenCalled();
    expect(setHeight).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
    width = 360;
    resize();
    expect(setWidth).toHaveBeenCalledWith(360);
    expect(setHeight).not.toHaveBeenCalled();
    expect(clear).toHaveBeenCalledOnce();
    expect(settledBalls()).toHaveLength(1);
    expect(frames.size).toBe(0);
    vi.stubGlobal('devicePixelRatio', 3);
    resize();
    expect(canvas.width).toBe(720);
    expect(canvas.height).toBe(500);
    expect(settledBalls()).toHaveLength(1);
    expect(frames.size).toBe(0);
  });

  it('maintains one scan across equivalent empty inputs and stops while paused, hidden or unmounted', async () => {
    const board = mount(QuantLattice, { props: { fills: [], scanning: true } });
    scroll(true);
    expect(board.findAll('.lattice-bins strong').map((bin) => bin.text())).toEqual(Array(9).fill('—'));
    const pending = [...frames.keys()];
    expect(pending).toHaveLength(1);
    await board.setProps({ fills: [] });
    expect([...frames.keys()]).toEqual(pending);
    scroll(false);
    expect(frames.size).toBe(0);
    scroll(true);
    expect(frames.size).toBe(1);
    await board.setProps({ paused: true });
    expect(frames.size).toBe(0);
    await board.setProps({ paused: false });
    expect(frames.size).toBe(1);
    await board.setProps({ scanning: false });
    expect(board.findAll('.lattice-bins strong').map((bin) => bin.text())).toEqual(Array(9).fill('0'));
    expect(frames.size).toBe(0);
    await board.setProps({ fills: [sell] });
    expect(frames.size).toBe(1);
    board.unmount();
    expect(frames.size).toBe(0);
  });

  it('shows only reported worker counters during the scan and releases the field for the first drop', async () => {
    const board = mount(QuantLattice, { props: { fills: [], scanning: true } });
    scroll(true);
    await board.vm.$nextTick();
    expect(board.get('.lattice-total strong').text()).toBe('…');
    expect(board.findAll('.scan-metrics dd').map((node) => node.text())).toEqual(['—', '—', '—']);
    expect(board.get('.sweep').classes()).toContain('waiting');
    expect(arc.mock.calls.length).toBeGreaterThan(1500);
    const progress = {
      market: 'VAL',
      completed: 4,
      total: 16,
      phase: 'backtest' as const,
      candidates: 672,
      backtests: 803,
      fold: 1,
      folds: 4,
      killed: 3,
      robust: 2,
    };
    await board.setProps({ progress });
    expect(board.get('.lattice-total strong').text()).toBe('25%');
    expect(board.get('.sweep').classes()).not.toContain('waiting');
    expect(board.get('.sweep').attributes('stroke-dasharray')).toBe('0.25 1');
    expect(board.findAll('.scan-metrics dd').map((node) => node.text())).toEqual(['VAL', '672', '803']);
    await board.setProps({ progress: { ...progress, total: 0 } });
    expect(board.get('.lattice-total strong').text()).toBe('…');
    advance(1100);
    await board.setProps({ scanning: false, outcomes: [5, -4], progress: null });
    expect(board.find('.scan-metrics').exists()).toBe(false);
    expect(board.get('.lattice-total strong').text()).toBe('2');
    advance(230);
    expect(arc.mock.calls.length).toBeGreaterThan(1500);
    advance(400);
    expect(arc.mock.calls.length).toBeLessThan(90);
    expect(board.findAll('.lattice-rail dd').map((node) => node.text())).toEqual(['0', '0', '0']);
    board.unmount();
  });

  it('fills one dial dot per landing, dims the other ranges on inspection and rewinds exactly', async () => {
    const board = mount(QuantLattice, {
      props: { fills: [sell, { ...sell, pnlPercent: '0' }, { ...sell, pnlPercent: '-9' }, sell] },
    });
    await board.vm.$nextTick();
    const slider = board.get('[data-testid="lattice-seek"]');
    const dots = () =>
      board.findAll('.dial-sample path:not(.track)').map((path) => (path.attributes('d')?.match(/M/g) ?? []).length);
    await slider.setValue('3');
    expect(dots()).toEqual([0, 0, 1, 0, 1, 0, 1, 0, 0]);
    await slider.setValue('4');
    await board.findAll('.lattice-bins button')[6].trigger('pointerenter');
    expect(board.get('.dial-range strong').text()).toBe('2');
    expect(board.findAll('.dial-sample .muted')).toHaveLength(8);
    await slider.setValue('1');
    expect(dots()).toEqual([0, 0, 0, 0, 0, 0, 1, 0, 0]);
    expect(board.get('.dial-range strong').text()).toBe('1');
    await slider.setValue('0');
    expect(board.find('.dial-range').exists()).toBe(false);
    expect(board.get('.lattice-total strong').text()).toBe('4');
    board.unmount();
  });

  it('honors reduced motion and calm mode without replaying a settled drop on wake', async () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    const board = mount(QuantLattice, { props: { fills: [sell] } });
    expect(frames.size).toBe(1);
    motion(true);
    expect(settledBalls()).toHaveLength(1);
    expect(frames.size).toBe(0);
    motion(false);
    expect(frames.size).toBe(0);
    await board.setProps({ paused: true, fills: [sell, { ...sell, timestamp: 2_000 }] });
    expect(board.classes()).toContain('assembled');
    expect(arc.mock.calls.map(([x]) => x)).toEqual([(width * 6.5) / 9, (width * 6.5) / 9]);
    await board.setProps({ paused: false });
    expect(board.classes()).toContain('assembled');
    expect(arc.mock.calls.map(([x]) => x)).toEqual([(width * 6.5) / 9, (width * 6.5) / 9]);
    expect(frames.size).toBe(0);
  });

  it('replays candidate estimates separately from sells and classifies signed threshold boundaries symmetrically', async () => {
    const board = mount(QuantLattice, {
      props: {
        fills: [sell],
        paused: true,
        outcomes: [-20, -10, -5, -0.01, 0, 0, 0.01, 5, 10, 20, Infinity, NaN],
      },
    });
    await board.vm.$nextTick();
    expect(board.get('.lattice-total span').text()).toBe('bots.research.filters.all');
    expect(board.get('.lattice-total strong').text()).toBe('10');
    expect(board.findAll('.lattice-bins strong').map((bin) => bin.text())).toEqual([
      '1',
      '1',
      '1',
      '1',
      '2',
      '1',
      '1',
      '1',
      '1',
    ]);
    expect(board.findAll('.lattice-rail dd').map((stat) => stat.text())).toEqual(['4', '2', '4']);
    expect(board.find('[data-testid="lattice-play"]').exists()).toBe(false);
    await board.setProps({
      outcomes: undefined,
      fills: [sell, { ...sell, pnlPercent: '-0.00' }, { ...sell, pnlPercent: '' }, { ...sell, side: 'buy' }],
    });
    expect(board.get('.lattice-total span').text()).toBe('bots.studio.chart.sells');
    expect(board.get('.lattice-total strong').text()).toBe('2');
    expect(board.findAll('.lattice-rail dd').map((stat) => stat.text())).toEqual(['0', '1', '1']);
    board.unmount();
  });

  it('keeps the full screen in its bins even when all 672 candidates break even on a phone', async () => {
    width = 234;
    const board = mount(QuantLattice, { props: { fills: [], outcomes: Array(672).fill(0) } });
    scroll(true);
    advance(17_000);
    await board.vm.$nextTick();
    expect(frames.size).toBe(0);
    expect(board.findAll('.lattice-rail dd').map((stat) => stat.text())).toEqual(['0', '672', '0']);
    const balls = arc.mock.calls;
    expect(Math.min(...balls.map(([, y]) => y))).toBeLessThan(120);
    expect(balls).toHaveLength(672);
    expect(
      balls.every(([x, y, r]) => x - r > (width * 4) / 9 && x + r < (width * 5) / 9 && y - r >= 104 && y + r <= 250)
    ).toBe(true);
    board.unmount();
  });

  it('compares only landed outcomes in the phone bars and leaves the replay control named', async () => {
    width = 332;
    const fills = ['-11', '0', '8', '12'].map((pnlPercent, timestamp) => ({ ...sell, timestamp, pnlPercent }));
    const board = mount(QuantLattice, { props: { fills } });
    await board.vm.$nextTick();
    const seek = board.get('[data-testid="lattice-seek"]');
    const parts = () =>
      board
        .findAll('.lattice-results > div')
        .map((row) => Number((row.element as HTMLElement).style.getPropertyValue('--share')));
    expect(parts()).toEqual([0, 0, 0]);
    await seek.setValue('2');
    expect(parts()).toEqual([0.5, 0.5, 0]);
    expect(board.get('.play-label').text()).toBe('bots.research.play');
    await seek.setValue('4');
    expect(parts()).toEqual([0.25, 0.25, 0.5]);
    expect(board.get('.play-label').text()).toBe('bots.playground.replay');
    expect(board.get('.lattice-done').attributes('aria-hidden')).toBe('true');
    await seek.setValue('0');
    expect(parts()).toEqual([0, 0, 0]);
    board.unmount();
  });

  it('previews touch columns, pins only on release and leaves scrolling, taps and pinches alone', async () => {
    width = 270;
    const board = mount(QuantLattice, { props: { fills: [], outcomes: [-30, 0, 25], paused: true } });
    await board.vm.$nextTick();
    const field = board.get('.lattice-board');
    vi.spyOn(field.element, 'getBoundingClientRect').mockReturnValue({ left: 20, width } as DOMRect);
    const bins = board.findAll('.lattice-bins button');
    const touch = (clientX: number, clientY = 100) => ({ clientX, clientY });
    const begin = () => field.trigger('touchstart', { touches: [touch(155)] });
    const move = (x: number, y?: number) => field.trigger('touchmove', { touches: [touch(x, y)] });
    await bins[4].trigger('click');
    await begin();
    await move(156);
    await field.trigger('touchend', { touches: [] });
    await begin();
    await move(140, 170);
    await move(45);
    await field.trigger('touchend', { touches: [] });
    expect(bins[4].attributes('aria-pressed')).toBe('true');
    await begin();
    await move(10);
    expect(bins[0].classes()).toContain('selected');
    await field.trigger('touchcancel');
    expect(bins[4].classes()).toContain('selected');
    await begin();
    await move(45);
    await field.trigger('touchstart', { touches: [touch(45), touch(165)] });
    expect(bins[4].classes()).toContain('selected');
    await begin();
    await move(51);
    expect(bins[1].classes()).toContain('selected');
    await move(315);
    expect(bins[8].classes()).toContain('selected');
    expect(bins[4].attributes('aria-pressed')).toBe('true');
    expect(board.emitted('highlight')).toHaveLength(1);
    await field.trigger('touchend', { touches: [] });
    expect(bins[8].attributes('aria-pressed')).toBe('true');
    expect(board.emitted('highlight')?.at(-1)).toEqual([{ label: '≥ 20%', rows: [2] }]);
    await begin();
    await move(50);
    await board.setProps({ outcomes: [0, 1] });
    await field.trigger('touchend', { touches: [] });
    expect(board.find('.lattice-readout').exists()).toBe(false);
    board.unmount();
  });

  it('counts only landed balls, freezes on pause and plays a fresh replay only on request', async () => {
    const board = mount(QuantLattice, { props: { fills: [sell, { ...sell, pnlPercent: '-1' }] } });
    scroll(true);
    advance(1200);
    await board.vm.$nextTick();
    const control = board.get('[data-testid="lattice-play"]');
    const counters = () => board.findAll('.lattice-rail dd').map((stat) => stat.text());
    expect(counters()).toEqual(['0', '0', '1']);
    expect(control.text()).toBe('bots.pause');
    await control.trigger('click');
    expect(control.text()).toBe('bots.research.play');
    advance(10_000);
    expect(frames.size).toBe(0);
    expect(counters()).toEqual(['0', '0', '1']);
    await control.trigger('click');
    advance(400);
    await board.vm.$nextTick();
    expect(counters()).toEqual(['1', '0', '1']);
    expect(control.text()).toBe('bots.playground.replay');
    await control.trigger('click');
    expect(counters()).toEqual(['0', '0', '0']);
    expect(frames.size).toBe(1);
    motion(true);
    await board.vm.$nextTick();
    expect(counters()).toEqual(['1', '0', '1']);
    expect(board.find('[data-testid="lattice-play"]').exists()).toBe(false);
    board.unmount();
  });

  it('jumps past flights, suspends the column transition off screen and returns to pegs on rewind', async () => {
    const board = mount(QuantLattice, { props: { fills: [sell, sell, { ...sell, pnlPercent: '-6' }] } });
    scroll(true);
    advance(300);
    await board.vm.$nextTick();
    await board.get('[data-testid="lattice-play"]').trigger('click');
    await board.get('[data-testid="lattice-finish"]').trigger('click');
    expect(board.find('[data-testid="lattice-finish"]').exists()).toBe(false);
    expect(board.get('.lattice-total strong').text()).toBe('3');
    advance(420);
    await board.vm.$nextTick();
    expect(board.find('.lattice-columns').exists()).toBe(true);
    expect(board.classes()).not.toContain('assembled');
    expect(frames.size).toBe(1);
    scroll(false);
    expect(frames.size).toBe(0);
    advance(3000);
    scroll(true);
    advance(800);
    await board.vm.$nextTick();
    expect(board.classes()).toContain('assembled');
    expect(arc.mock.calls).toHaveLength(3);
    expect(frames.size).toBe(0);
    await board.get('[data-testid="lattice-seek"]').setValue('1');
    expect(board.find('.lattice-columns').exists()).toBe(false);
    expect(board.get('.positive dd').text()).toBe('1');
    expect(arc.mock.calls.length).toBeGreaterThan(36);
    board.unmount();
  });

  it('links only landed sales to their original fill indices as results arrive and rewind', async () => {
    const fills: QuantFill[] = [
      { ...sell, side: 'buy' },
      sell,
      { ...sell, pnlPercent: '' },
      sell,
      { ...sell, pnlPercent: '-2' },
    ];
    const board = mount(QuantLattice, { attachTo: document.body, props: { fills } });
    scroll(true);
    advance(1200);
    await board.vm.$nextTick();
    const bin = board.findAll('.lattice-bins button')[6];
    const selection = () => board.emitted('highlight')?.at(-1)?.[0];
    await bin.trigger('click');
    expect(document.activeElement).toBe(bin.element);
    expect(selection()).toMatchObject({ rows: [1] });
    advance(240);
    await board.vm.$nextTick();
    expect(selection()).toMatchObject({ rows: [1, 3] });
    await board.get('[data-testid="lattice-seek"]').setValue('1');
    expect(selection()).toMatchObject({ rows: [1] });
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await board.vm.$nextTick();
    expect(selection()).toBeNull();
    board.unmount();
  });

  it('links mixed candidate drops to their original atlas rows and clears them on replay', async () => {
    const board = mount(QuantLattice, { props: { fills: [], outcomes: [-25, 0, NaN, -22, 4] } });
    scroll(true);
    await board.vm.$nextTick();
    await board.get('[data-testid="lattice-seek"]').setValue('4');
    await board.findAll('.lattice-bins button')[0].trigger('click');
    const selection = () => board.emitted<[{ label: string; rows: number[] } | null]>('highlight')?.at(-1)?.[0];
    expect(selection()?.label).toBe('≤ −20%');
    expect(new Set(selection()?.rows)).toEqual(new Set([0, 3]));
    await board.get('[data-testid="lattice-play"]').trigger('click');
    expect(selection()).toBeNull();
    board.unmount();
  });

  it('stacks sparse sales vertically in their assigned bins on a wide field', async () => {
    width = 810;
    const board = mount(QuantLattice, {
      props: { fills: [sell, sell, sell, { ...sell, pnlPercent: '-6' }], paused: true },
    });
    await board.vm.$nextTick();
    const balls = arc.mock.calls;
    expect(board.get('canvas').element.height).toBe(308);
    expect(balls.map(([x]) => x)).toEqual([585, 585, 585, 225]);
    expect(balls[0][1]).toEqual(balls[3][1]);
    expect(balls[1][1]).toBeLessThan(balls[0][1]);
    expect(balls[2][1]).toBeLessThan(balls[1][1]);
    board.unmount();
  });

  it('scrubs through the recorded order and fills the corresponding arcs without counting pending balls', async () => {
    const fills = ['-21', '0', '10', '2'].map((pnlPercent, timestamp) => ({ ...sell, timestamp, pnlPercent }));
    const board = mount(QuantLattice, { props: { fills, locale: 'en' } });
    scroll(true);
    await board.vm.$nextTick();
    const slider = board.get('[data-testid="lattice-seek"]');
    const control = board.get('[data-testid="lattice-play"]');
    const dial = () =>
      board
        .findAll('.lattice-dial [stroke-dashoffset]')
        .map((node) => [node.attributes('stroke-dashoffset'), node.attributes('stroke-dasharray')]);
    await slider.setValue('4');
    expect(control.text()).toBe('bots.playground.replay');
    expect(dial()).toEqual([
      ['0', '0.25 1'],
      ['-0.25', '0.25 1'],
      ['-0.5', '0.5 1'],
    ]);
    await slider.setValue('2');
    advance(4_000);
    expect(frames.size).toBe(0);
    expect(dial()[2]).toEqual(['-0.5', '0 1']);
    expect(control.text()).toBe('bots.research.play');
    expect(slider.attributes('aria-valuetext')).toContain('"landed":2');
    await control.trigger('click');
    advance(240);
    await board.vm.$nextTick();
    expect(dial()[2]).toEqual(['-0.5', '0.25 1']);
    await slider.setValue('0');
    expect(board.findAll('.lattice-rail dd').map((n) => n.text())).toEqual(['0', '0', '0']);
    expect(frames.size).toBe(0);
    board.unmount();
  });

  it('draws one illustrative flight to an occupied range before the final landing', async () => {
    const board = mount(QuantLattice, { props: { fills: [sell, sell, sell, sell] } });
    scroll(true);
    advance(1450);
    await board.vm.$nextTick();
    const bin = board.findAll('.lattice-bins button')[6];
    const before = arc.mock.calls.length;
    await bin.trigger('pointerenter');
    expect(arc.mock.calls.length).toBe(before + 180 + 8);
    await bin.trigger('pointerleave');
    expect(arc.mock.calls.length).toBe(before);
    board.unmount();
  });

  it('highlights only the inspected final column on hover, tap or keyboard without changing the distribution', async () => {
    const board = mount(QuantLattice, { props: { fills: [], locale: 'en', outcomes: [-25, 0, 0, 0], paused: true } });
    await board.vm.$nextTick();
    expect(board.find('[data-testid="lattice-seek"]').exists()).toBe(false);
    const bins = board.findAll('.lattice-bins button');
    const readout = '[data-testid="lattice-readout"]';
    expect(bins[0].attributes('aria-label')).toBe('≤ −20% · 1 · 25%');
    await bins[0].trigger('pointerenter');
    expect(board.get(readout).text()).toContain('25%');
    const muted = () => board.findAll('.lattice-columns .muted');
    expect(muted()).toHaveLength(8);
    await bins[0].trigger('pointerleave');
    expect(board.find(readout).exists()).toBe(false);
    expect(muted()).toHaveLength(0);
    await bins[8].trigger('focus');
    expect(board.get(readout).text()).toContain('0%');
    expect(arc.mock.calls).toHaveLength(4);
    await bins[8].trigger('blur');
    await bins[4].trigger('click');
    await bins[4].trigger('pointerleave');
    expect(bins[4].attributes('aria-pressed')).toBe('true');
    expect(board.get(readout).text()).toContain('75%');
    expect(muted()).toHaveLength(8);
    await bins[4].trigger('keydown', { key: 'Escape' });
    expect(board.find(readout).exists()).toBe(false);
    await bins[0].trigger('click');
    await bins[0].trigger('click');
    expect(board.find(readout).exists()).toBe(false);
    await bins[4].trigger('click');
    await board.setProps({ outcomes: [1, 5] });
    expect(board.find(readout).exists()).toBe(false);
    expect(frames.size).toBe(0);
    board.unmount();
  });

  it('varies the initial deflections, lights the contact peg and reproduces each flight on replay', async () => {
    const board = mount(QuantLattice, { props: { fills: [], outcomes: Array(16).fill(0) } });
    scroll(true);
    advance(50);
    const entering = arc.mock.calls.at(-1)!;
    expect(entering[0]).toBe(width / 2);
    expect(entering[1]).toBeLessThan(10);
    advance(100);
    const first = arc.mock.calls.at(-1)!;
    expect(arc.mock.calls.slice(36).some(([x, y, r]) => x === width / 2 && y === 20 && r > 5)).toBe(true);
    const directions = new Set([Math.sign(first[0] - width / 2)]);
    for (let i = 1; i < 16; i++) {
      advance(240);
      directions.add(Math.sign(arc.mock.calls.at(-1)![0] - width / 2));
    }
    expect(directions.has(-1)).toBe(true);
    expect(directions.has(1)).toBe(true);
    advance(1200);
    await board.vm.$nextTick();
    expect(board.findAll('.lattice-bins strong')[4].text()).toBe('16');
    await board.get('[data-testid="lattice-play"]').trigger('click');
    advance(150);
    expect(arc.mock.calls.at(-1)).toEqual(first);
    board.unmount();
  });

  it('tracks the chronological share of landed sales and keeps pending drops out of both percentages', async () => {
    const fills = ['-1', '0', '1', '2'].map((pnlPercent, i) => ({ ...sell, timestamp: i + 1, pnlPercent }));
    const board = mount(QuantLattice, { props: { fills, locale: 'en' } });
    const shares = () => board.findAll('.zone strong').map((zone) => zone.text());
    const segments = () =>
      board.findAll('.lattice-progress i').map((part) => (part.element as HTMLElement).style.flexGrow);
    scroll(true);
    expect(shares()).toEqual([]);
    expect(segments()).toEqual(['0', '0', '0', '4']);
    advance(1200);
    await board.vm.$nextTick();
    expect(shares()).toEqual(['100%', '0%']);
    expect(segments()).toEqual(['1', '0', '0', '3']);
    advance(480);
    await board.vm.$nextTick();
    expect(shares()).toEqual(['33.3%', '33.3%']);
    expect(segments()).toEqual(['1', '1', '1', '1']);
    advance(240);
    await board.vm.$nextTick();
    expect(shares()).toEqual(['25%', '50%', '25%']);
    expect(segments()).toEqual(['1', '1', '2', '0']);
    await board.get('[data-testid="lattice-play"]').trigger('click');
    expect(shares()).toEqual([]);
    expect(segments()).toEqual(['0', '0', '0', '4']);
    board.unmount();
  });

  it('batches the entire field into a WebGL sprite pass and switches to canvas on context loss', async () => {
    const drawArrays = vi.fn();
    const deleteBuffer = vi.fn();
    const deleteProgram = vi.fn();
    const gl = {
      createProgram: () => ({}),
      createShader: () => ({}),
      createBuffer: () => ({}),
      getProgramParameter: () => true,
      shaderSource: vi.fn(),
      compileShader: vi.fn(),
      attachShader: vi.fn(),
      deleteShader: vi.fn(),
      linkProgram: vi.fn(),
      useProgram: vi.fn(),
      bindBuffer: vi.fn(),
      getAttribLocation: () => 0,
      enableVertexAttribArray: vi.fn(),
      vertexAttribPointer: vi.fn(),
      getUniformLocation: () => ({}),
      enable: vi.fn(),
      blendFunc: vi.fn(),
      viewport: vi.fn(),
      uniform3f: vi.fn(),
      clear: vi.fn(),
      bufferData: vi.fn(),
      drawArrays,
      deleteBuffer,
      deleteProgram,
      POINTS: 0,
    };
    vi.stubGlobal('WebGLRenderingContext', class {});
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValueOnce(gl as unknown as WebGLRenderingContext);
    const board = mount(QuantLattice, { props: { fills: [], outcomes: Array(1200).fill(1), paused: true } });
    await board.vm.$nextTick();
    expect(board.attributes('data-renderer')).toBe('webgl');
    expect(drawArrays).toHaveBeenCalledTimes(1);
    expect(drawArrays).toHaveBeenCalledWith(gl.POINTS, 0, 1200);
    expect(gl.bufferData.mock.calls[0][1]).toHaveLength(1200 * 8);
    const materials = () => {
      const data = gl.bufferData.mock.lastCall?.[1] as Float32Array;
      return Array.from(data).filter((_, i) => i % 8 === 3);
    };
    expect(materials()).toEqual(Array(1200).fill(0));
    await board.setProps({ paused: false, outcomes: [-2] });
    expect(materials().slice(0, 36)).toEqual(Array(36).fill(2));
    scroll(true);
    advance(150);
    // A contact ring, pin, glass ball and trail all share one submission.
    expect(new Set(materials())).toEqual(new Set([1, 2, 3, 4]));
    await board.findAll('canvas')[1].trigger('webglcontextlost');
    expect(deleteProgram).toHaveBeenCalledTimes(1);
    expect(deleteBuffer).toHaveBeenCalledTimes(1);
    expect(board.attributes('data-renderer')).toBe('canvas');
    expect(addColorStop).toHaveBeenCalledWith(0, expect.any(String));
    expect(board.get('.negative dd').text()).toBe('0');
    advance(1_000);
    await board.vm.$nextTick();
    expect(board.get('.negative dd').text()).toBe('1');
    await board.setProps({ paused: true, outcomes: Array(1200).fill(1) });
    expect(arc.mock.calls).toHaveLength(1200);
    expect(board.get('.positive dd').text()).toBe('1200');
    board.unmount();
  });

  it('still reports final counts when no canvas backend is available', async () => {
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(null);
    const board = mount(QuantLattice, { props: { fills: [sell] } });
    await board.vm.$nextTick();
    expect(board.attributes('data-renderer')).toBe('static');
    expect(board.get('.positive dd').text()).toBe('1');
    expect(board.find('[data-testid="lattice-play"]').exists()).toBe(false);
    board.unmount();
  });
});
