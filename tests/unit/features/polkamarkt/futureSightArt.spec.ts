import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FutureSightFrame } from '@/features/polkamarkt/lib/futureSightRenderer';

const gpu = vi.hoisted(() => ({
  create: vi.fn(),
  draw: vi.fn(),
  resize: vi.fn(),
  dispose: vi.fn(),
  lose: undefined as undefined | (() => void),
}));

vi.mock('@/features/polkamarkt/lib/futureSightRenderer', () => ({ createFutureSightRenderer: gpu.create }));

import FutureSightArt from '@/features/polkamarkt/components/FutureSightArt.vue';

/** Runs queued animation frames by hand, each `gap` milliseconds after the last one. */
let frames: FrameRequestCallback[] = [];
let now = 0;
function runFrames(count: number, gap = 33): void {
  for (let index = 0; index < count; index += 1) {
    now += gap;
    const due = frames;
    frames = [];
    due.forEach((callback) => callback(now));
  }
}
const lastFrame = (): FutureSightFrame => gpu.draw.mock.calls.at(-1)![0];

describe('FutureSightArt', () => {
  let reduced = false;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    frames = [];
    now = 1_000;
    reduced = false;
    gpu.draw.mockReset().mockReturnValue(true);
    gpu.resize.mockReset();
    gpu.dispose.mockReset();
    gpu.create.mockReset().mockImplementation((_canvas: HTMLCanvasElement, onLost: () => void) => {
      gpu.lose = onLost;
      return { draw: gpu.draw, resize: gpu.resize, dispose: gpu.dispose };
    });
    vi.stubGlobal('WebGLRenderingContext', class {});
    vi.stubGlobal('ResizeObserver', undefined);
    vi.stubGlobal('IntersectionObserver', undefined);
    vi.stubGlobal('requestIdleCallback', undefined);
    vi.stubGlobal('matchMedia', () => ({
      get matches() {
        return reduced;
      },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
    vi.stubGlobal('cancelAnimationFrame', () => (frames = []));
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(600);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(320);
    vi.spyOn(navigator, 'hardwareConcurrency', 'get').mockReturnValue(8);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** Mounts the art and lets its delayed WebGL start finish. */
  async function mountArt(props: Record<string, unknown> = {}) {
    const wrapper = mount(FutureSightArt, { props: { probability: 60, ...props } });
    await vi.advanceTimersByTimeAsync(300);
    await flushPromises();
    return wrapper;
  }

  it('is hidden from screen readers and starts WebGL only after the first paint', async () => {
    const wrapper = mount(FutureSightArt, { props: { probability: 60 } });
    expect(wrapper.attributes('aria-hidden')).toBe('true');
    expect(wrapper.attributes('data-renderer')).toBe('pending');
    expect(gpu.create).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(300);
    await flushPromises();
    expect(wrapper.attributes('data-renderer')).toBe('webgl');
    wrapper.unmount();
  });

  it('draws the same picture as SVG without WebGL', async () => {
    vi.stubGlobal('WebGLRenderingContext', undefined);
    const wrapper = mount(FutureSightArt, { props: { probability: 60, focus: 1 } });
    await flushPromises();
    expect(wrapper.attributes('data-renderer')).toBe('static');
    expect(wrapper.findAll('[data-future="YES"]')).toHaveLength(30);
    expect(wrapper.findAll('[data-future="NO"]')).toHaveLength(20);
    // Looking at YES dims the other futures.
    expect(wrapper.findAll('.future-sight__thread--dim')).toHaveLength(20);
  });

  it('keeps unknown odds unsorted', async () => {
    vi.stubGlobal('WebGLRenderingContext', undefined);
    const wrapper = mount(FutureSightArt);
    await flushPromises();
    expect(wrapper.findAll('[data-future="UNKNOWN"]')).toHaveLength(50);
  });

  it('glides to new odds, side and pulse', async () => {
    const wrapper = await mountArt();
    runFrames(120);
    expect(lastFrame()).toMatchObject({ reveal: 1, wave: 1 });
    expect(lastFrame().yes).toBeCloseTo(0.6);
    expect(lastFrame().known).toBeCloseTo(1, 1);

    await wrapper.setProps({ probability: 30, focus: -1, pulse: 1 });
    runFrames(3);
    expect(lastFrame().yes).toBeLessThan(0.6);
    expect(lastFrame().yes).toBeGreaterThan(0.3);
    expect(lastFrame().wave).toBeLessThan(0.2);
    runFrames(200);
    // It arrives instead of creeping: the last thread must not switch sides seconds later.
    expect(lastFrame().yes).toBe(0.3);
    expect(lastFrame().focus).toBeCloseTo(-1, 1);
    expect(lastFrame().wave).toBe(1);
    wrapper.unmount();
  });

  it('draws one finished frame for reduced motion and updates it with the odds', async () => {
    reduced = true;
    const wrapper = await mountArt();
    expect(frames).toHaveLength(0);
    expect(lastFrame()).toMatchObject({ yes: 0.6, known: 1, reveal: 1, wave: 1, gaze: 0 });

    await wrapper.setProps({ probability: 25, pulse: 1 });
    expect(frames).toHaveLength(0);
    expect(lastFrame()).toMatchObject({ yes: 0.25, wave: 1 });
    wrapper.unmount();
  });

  it('rests after two minutes without input and wakes up again', async () => {
    const wrapper = await mountArt();
    runFrames(5);
    now += 120_000;
    runFrames(1);
    expect(frames).toHaveLength(0);

    window.dispatchEvent(new Event('keydown'));
    expect(frames).toHaveLength(1);
    wrapper.unmount();
  });

  it('goes still on a device that cannot keep up', async () => {
    const wrapper = await mountArt();
    runFrames(20, 300);
    expect(frames).toHaveLength(0);
    expect(lastFrame()).toMatchObject({ yes: 0.6, reveal: 1 });
    wrapper.unmount();
  });

  it('falls back to the still picture when the graphics context is lost', async () => {
    const wrapper = await mountArt();
    gpu.lose!();
    await flushPromises();
    expect(wrapper.attributes('data-renderer')).toBe('static');
    expect(wrapper.findAll('.future-sight__thread')).toHaveLength(50);
    expect(gpu.dispose).toHaveBeenCalledOnce();
    expect(frames).toHaveLength(0);
    wrapper.unmount();
  });

  it('stops everything when it leaves the page, also before WebGL has started', async () => {
    const early = mount(FutureSightArt, { props: { probability: 60 } });
    early.unmount();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(gpu.create).not.toHaveBeenCalled();

    const wrapper = await mountArt();
    wrapper.unmount();
    expect(gpu.dispose).toHaveBeenCalledOnce();
    expect(frames).toHaveLength(0);
    const draws = gpu.draw.mock.calls.length;
    window.dispatchEvent(new Event('keydown'));
    runFrames(3);
    expect(gpu.draw).toHaveBeenCalledTimes(draws);
  });
});
