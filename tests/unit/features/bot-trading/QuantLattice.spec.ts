import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import QuantLattice from '@/features/bot-trading/components/quant/QuantLattice.vue';
import type { QuantFill } from '@/features/bot-trading/quant-loop';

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

/** A settled ball is below every peg, within the histogram bin. */
function settledBalls() {
  return arc.mock.calls.filter(([, y]) => y > 200);
}

beforeEach(() => {
  width = 480;
  now = 1_000;
  frames.clear();
  clear.mockReset().mockImplementation(() => arc.mockClear());
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(() => width);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    setTransform: vi.fn(),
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
    expect(frames.size).toBe(0);
    await board.setProps({ fills: [sell] });
    expect(frames.size).toBe(1);
    board.unmount();
    expect(frames.size).toBe(0);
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
    expect(settledBalls()).toHaveLength(2);
    await board.setProps({ paused: false });
    expect(settledBalls()).toHaveLength(2);
    expect(frames.size).toBe(0);
  });
});
