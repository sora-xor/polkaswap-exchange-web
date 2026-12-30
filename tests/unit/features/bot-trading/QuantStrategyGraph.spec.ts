import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import QuantStrategyGraph from '@/features/bot-trading/components/quant/QuantStrategyGraph.vue';
import { QUANT_FAMILIES, type QuantAtlasEntry, type QuantAtlasMarket } from '@/features/bot-trading/quant-loop';

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) => (values ? `${key} ${JSON.stringify(values)}` : key),
  }),
}));

const base: QuantAtlasEntry = {
  family: 'guarded',
  amount: '2',
  id: 'guarded:24/15/-5/-15:2',
  trades: 1,
  drop: 0,
  first: -1,
  second: 0,
  holding: 0,
  robust: false,
  selected: false,
};

const atlas: QuantAtlasMarket = {
  market: 'DAI',
  splitAt: 1,
  entries: [
    base,
    { ...base, family: 'trend', id: 'trend:24/2:2', second: -1.75 },
    { ...base, id: 'guarded:168/40/-5/-15:2', second: -1.5, robust: true },
    { ...base, id: 'guarded:24/15/-5/-15:3', amount: '3', second: 1.2, robust: true, selected: true },
  ],
};
const slider = '[data-testid="strategy-index"]';
const firstFamily = '[data-testid="strategy-family-guarded"]';
const network = '[data-testid="strategy-network"]';

/** Mount one market with a deliberately interleaved original order. */
function render(source = atlas) {
  return mount(QuantStrategyGraph, {
    props: { atlas: source, ariaLabel: 'Strategies tested', pinned: -1, locale: 'en-US' },
  });
}

/** Small WebGL test double records draw calls, size and lifecycle without a graphics driver. */
function mockGPU(success = true) {
  const gl = {
    createProgram: () => ({}),
    createBuffer: () => ({}),
    createShader: () => ({}),
    shaderSource: vi.fn(),
    compileShader: vi.fn(),
    attachShader: vi.fn(),
    deleteShader: vi.fn(),
    linkProgram: vi.fn(),
    getProgramParameter: () => success,
    useProgram: vi.fn(),
    bindBuffer: vi.fn(),
    getAttribLocation: () => 0,
    enableVertexAttribArray: vi.fn(),
    vertexAttribPointer: vi.fn(),
    enable: vi.fn(),
    blendFunc: vi.fn(),
    getUniformLocation: (_program: unknown, key: string) => key,
    uniform3fv: vi.fn(),
    uniform1f: vi.fn(),
    viewport: vi.fn(),
    bufferData: vi.fn(),
    clear: vi.fn(),
    drawArrays: vi.fn(),
    deleteBuffer: vi.fn(),
    deleteProgram: vi.fn(),
    isContextLost: () => false,
    getExtension: () => null,
    POINTS: 0,
  };
  vi.stubGlobal('WebGLRenderingContext', class {});
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(gl as unknown as WebGLRenderingContext);
  return gl;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('QuantStrategyGraph', () => {
  it('lights only landed atlas rows while keeping every rule selectable and pass counts intact', async () => {
    const wrapper = render();
    await wrapper.setProps({ highlight: { label: '−5…0%', rows: [1, 1, 2, -1, 7, 1.5] } });
    const range = wrapper.get('[data-testid="strategy-highlight"]');
    expect(range.text()).toContain('−5…0%');
    expect(range.text()).toContain('bots.decisionReview.binCount {"count":"2","group":"bots.research.filters.all"}');
    expect(wrapper.findAll('.node.match.loss')).toHaveLength(2);
    expect(wrapper.findAll('.node.outside')).toHaveLength(2);
    expect(wrapper.get('.counts').text()).toBe('2 / 3');
    expect(wrapper.find('.trace').exists()).toBe(false);
    await wrapper.get(firstFamily).trigger('click');
    expect(wrapper.emitted('pin')).toEqual([[3]]);
    await wrapper.setProps({ pinned: 3, highlight: { label: '≥ 20%', rows: [] } });
    expect(wrapper.findAll('.node.outside')).toHaveLength(4);
    expect(wrapper.get(slider).attributes('aria-valuetext')).toBe('1 / 3');
    expect(wrapper.find('.trace').exists()).toBe(true);
    const clear = range.get('button');
    expect(clear.attributes('aria-label')).toBe('bots.studio.parallel.clear');
    await clear.trigger('click');
    expect(wrapper.emitted('clearHighlight')).toEqual([[]]);
    await wrapper.setProps({ highlight: null });
    expect(wrapper.find('[data-testid="strategy-highlight"]').exists()).toBe(false);
    expect(wrapper.findAll('.node.outside, .node.match')).toHaveLength(0);
    expect(wrapper.findAll('.node')).toHaveLength(4);
    expect(wrapper.get(slider).attributes('aria-valuetext')).toBe('1 / 3');
    wrapper.unmount();
  });

  it('uses original row identity in the GPU buffer, including after a rewind or context loss', async () => {
    const gl = mockGPU();
    const wrapper = render();
    const membership = () =>
      Array.from(gl.bufferData.mock.calls.at(-1)![1] as Float32Array).filter((_, index) => index % 7 === 6);
    expect(membership()).toEqual([0, 0, 0, 0]);
    // Family order and selection rank put atlas rows [3, 2, 0, 1] into the vertex buffer.
    await wrapper.setProps({ highlight: { label: '−5…0%', rows: [1, 2] } });
    expect(membership()).toEqual([-1, 1, -1, 1]);
    await wrapper.setProps({ pinned: 1 });
    expect(gl.bufferData).toHaveBeenCalledTimes(2);
    await wrapper.setProps({ highlight: { label: '−5…0%', rows: [2] } });
    expect(membership()).toEqual([-1, 1, -1, -1]);
    expect(gl.viewport).toHaveBeenCalledOnce();
    expect(gl.drawArrays).toHaveBeenLastCalledWith(gl.POINTS, 0, 4);
    await wrapper.get('canvas').trigger('webglcontextlost');
    expect(wrapper.findAll('.node.match.loss')).toHaveLength(1);
    expect(wrapper.findAll('.node.outside')).toHaveLength(3);
    wrapper.unmount();
  });

  it('keeps the overview on touch-only screens when scrolling fires synthetic mouse events', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(any-hover: none)' }));
    const wrapper = render();
    const family = wrapper.get(firstFamily);
    const hub = wrapper.get('.hub');
    await family.trigger('pointerenter', { pointerType: 'mouse' });
    expect(wrapper.get('.scope').text()).toBe('');
    await hub.trigger('pointerenter', { pointerType: 'touch' });
    expect(wrapper.get('.scope').text()).toBe('');
    await hub.trigger('click');
    expect(wrapper.emitted('pin')).toEqual([[3]]);
    await family.trigger('focus');
    expect(wrapper.get('.scope').text()).toBe('#1');
    wrapper.unmount();
  });

  it('links the sign counts and ring to the focused family, independently of its pass count', async () => {
    const wrapper = render();
    const counts = () => wrapper.findAll('.key b:not(.scope)').map((value) => value.text());
    const distribution = () =>
      wrapper.findAll('.distribution i').map((segment) => Number((segment.element as HTMLElement).style.flexGrow));
    expect(counts()).toEqual(['1', '2', '1']);
    expect(distribution()).toEqual([1, 2, 1]);
    expect(wrapper.get('.key .break-even').text()).toBe('bots.insights.breakEven');
    expect(wrapper.get('.key .zero').text()).toBe('0%');
    const rates = wrapper
      .findAll('.counts')
      .map(({ element }) => (element as HTMLElement).style.getPropertyValue('--passed'));
    expect(parseFloat(rates[0])).toBeCloseTo(200 / 3);
    expect(rates[1]).toBe('0%');
    const [guarded, trend] = wrapper.findAll('.hub');
    const ring = (hub: Element) => (hub as HTMLElement).style;
    expect(parseFloat(ring(guarded.element).getPropertyValue('--profit-end'))).toBeCloseTo(100 / 3);
    expect(parseFloat(ring(guarded.element).getPropertyValue('--loss-end'))).toBeCloseTo(200 / 3);
    expect(ring(trend.element).getPropertyValue('--profit-end')).toBe('0%');
    expect(ring(trend.element).getPropertyValue('--loss-end')).toBe('100%');
    expect(wrapper.get(firstFamily).attributes('aria-label')).toContain(
      'bots.research.profit 1 · bots.research.loss 1 · bots.insights.breakEven 1'
    );
    await wrapper.get(firstFamily).trigger('focus');
    expect(wrapper.get('.scope').text()).toBe('#1');
    expect(counts()).toEqual(['1', '1', '1']);
    await wrapper.get(firstFamily).trigger('blur');
    await trend.trigger('pointerenter');
    expect(wrapper.get('.scope').text()).toBe('#2');
    expect(counts()).toEqual(['0', '1', '0']);
    expect(distribution()).toEqual([0, 1, 0]);
    expect(wrapper.find('.trace').exists()).toBe(false);
    await trend.trigger('pointerleave');
    expect(wrapper.get('.scope').text()).toBe('');
    expect(counts()).toEqual(['1', '2', '1']);
    expect(wrapper.find('.trace').exists()).toBe(true);
    wrapper.unmount();
  });

  it('sends a pulse along the same cubic as the dashed route, holding position during inspection in SVG', async () => {
    let frame!: FrameRequestCallback;
    vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => {
      frame = fn;
      return 3;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([
      new DOMRect(0, 0, 850, 305),
    ] as unknown as DOMRectList);
    const wrapper = render();
    frame(100);
    frame(900);
    const beacon = wrapper.get('.beacon');
    const wave = wrapper.get('.wave');
    expect(beacon.attributes('transform')).toBe('translate(425 152.5)');
    expect(Number(wave.attributes('rx'))).toBeCloseTo((850 * 0.22 * 2) / 3);
    await wrapper.get(firstFamily).trigger('focus');
    expect(cancelAnimationFrame).toHaveBeenCalledWith(3);
    expect(wrapper.get(network).classes()).not.toContain('moving');
    await wrapper.get(firstFamily).trigger('blur');
    frame(5000);
    expect(beacon.attributes('transform')).toBe('translate(425 152.5)');
    frame(5800);
    expect(beacon.attributes('opacity')).toBe('0');
    expect(Number(wave.attributes('rx'))).toBeCloseTo(0);
    frame(7400);
    expect(beacon.attributes('opacity')).toBe('1');
    expect(beacon.attributes('transform')).toBe('translate(212.5 137.25)');
    wrapper.unmount();
    expect(cancelAnimationFrame).toHaveBeenCalledTimes(2);
  });

  it('maps each rule once in SVG, separating its second-half direction from check status', async () => {
    const wrapper = render();
    expect(wrapper.get(network).attributes('data-renderer')).toBe('svg');
    expect(wrapper.get(network).attributes('data-count')).toBe('4');
    expect(wrapper.findAll('.node')).toHaveLength(4);
    expect(wrapper.findAll('.node.gain')).toHaveLength(1);
    expect(wrapper.findAll('.node.loss')).toHaveLength(2);
    expect(wrapper.findAll('.hub')).toHaveLength(2);
    expect(wrapper.get('.route').attributes('d')).toContain('C');
    expect(wrapper.get(firstFamily).attributes('aria-label')).toContain(
      'bots.research.gateCount {"count":"2","total":"3"}'
    );
    expect(wrapper.get('.counts').text()).toBe('2 / 3');
    expect(wrapper.get('.trace').attributes('d')).not.toMatch(/NaN|Infinity/);
    expect(wrapper.text()).not.toContain('1.75');
    expect(wrapper.find(slider).exists()).toBe(false);
    await wrapper.get(firstFamily).trigger('focus');
    expect(wrapper.findAll('.hub.dim')).toHaveLength(1);
    await wrapper.get(firstFamily).trigger('blur');
    expect(wrapper.findAll('.hub.dim')).toHaveLength(0);
    await wrapper.get('.hub').trigger('click');
    expect(wrapper.emitted('pin')).toEqual([[3]]);
    await wrapper.setProps({ atlas: { ...atlas, entries: [] } });
    expect(wrapper.find(network).exists()).toBe(false);
    wrapper.unmount();
  });

  it('keeps exact row identity while stepping from the bot choice through passed and rejected rules', async () => {
    const wrapper = render();
    await wrapper.get(firstFamily).trigger('click');
    expect(wrapper.emitted('pin')).toEqual([[3]]);
    await wrapper.setProps({ pinned: 3 });
    const [prev, next] = wrapper.findAll('.scrub button');
    expect(wrapper.get(firstFamily).attributes('aria-expanded')).toBe('true');
    expect(wrapper.get(slider).attributes('aria-valuetext')).toBe('1 / 3');
    expect(prev.attributes('disabled')).toBeDefined();
    await next.trigger('click');
    await wrapper.setProps({ pinned: 2 });
    await prev.trigger('click');
    await wrapper.get(slider).setValue('2');
    await wrapper.setProps({ pinned: 0 });
    expect(wrapper.get(slider).attributes('aria-valuetext')).toBe('3 / 3');
    expect(next.attributes('disabled')).toBeDefined();
    await wrapper.get(firstFamily).trigger('click');
    expect(wrapper.emitted('pin')).toEqual([[3], [2], [3], [0], [-1]]);
    await wrapper.setProps({ pinned: -1 });
    expect(wrapper.findAll('.hub.dim')).toHaveLength(0);
    wrapper.unmount();
  });

  it('previews and pins the closest CSS-space mark, ignoring blank space and stale previews', async () => {
    const wrapper = render();
    const stage = wrapper.get(network);
    vi.spyOn(stage.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(25, 40, 425, 152.5));
    const marks = wrapper.findAll('.node');
    const pointer = (index: number) => ({
      clientX: 25 + Number(marks[index].attributes('cx')) / 2,
      clientY: 40 + Number(marks[index].attributes('cy')) / 2,
    });
    await stage.trigger('pointermove', pointer(0));
    expect(wrapper.get('.hint').text()).toContain('bots.quant.atlas.used');
    expect(wrapper.emitted('pin')).toBeUndefined();
    await stage.trigger('pointermove', pointer(1));
    expect(wrapper.get('.hint').text()).toContain('bots.quant.atlas.passed');
    await stage.trigger('pointermove', pointer(3));
    expect(wrapper.get('.hint').text()).toContain('bots.quant.atlas.rejected');
    await stage.trigger('click', pointer(3));
    await wrapper.setProps({ pinned: 1 });
    expect(wrapper.find(slider).exists()).toBe(false);
    await stage.trigger('click', pointer(3));
    await stage.trigger('click', { clientX: 25, clientY: 40 });
    expect(wrapper.emitted('pin')).toEqual([[1], [-1]]);
    await stage.trigger('pointermove', pointer(3));
    await wrapper.setProps({ atlas: { ...atlas, entries: [base] }, pinned: -1 });
    expect(wrapper.find('.hint').exists()).toBe(false);
    expect(wrapper.findAll('.node')).toHaveLength(1);
    wrapper.unmount();
  });

  it('keeps every phone mark inside the plot and clear of the hub tap targets as the phone resizes', async () => {
    let resize!: ResizeObserverCallback;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: ResizeObserverCallback) {
          resize = callback;
        }
        observe = vi.fn();
        disconnect = vi.fn();
      }
    );
    const entries = QUANT_FAMILIES.flatMap((family, index) =>
      Array.from({ length: [160, 320, 144, 32, 16][index] }, (_, i) => ({ ...base, id: family + i, family }))
    );
    const wrapper = render({ ...atlas, entries });
    const stage = wrapper.get(network);
    for (const [width, height] of [
      [264, 278],
      [330, 330],
    ]) {
      const contentRect = new DOMRect(0, 0, width, height);
      resize([{ contentRect } as ResizeObserverEntry], {} as ResizeObserver);
      await nextTick();
      const hubs = wrapper.findAll('.hub').map(({ element }) => {
        const { left, top } = (element as HTMLElement).style;
        return { x: (parseFloat(left) * width) / 100, y: (parseFloat(top) * height) / 100 };
      });
      const nodes = wrapper.findAll('.node').map((node) => ({
        x: Number(node.attributes('cx')),
        y: Number(node.attributes('cy')),
        r: Number(node.attributes('r')),
      }));
      expect(nodes).toHaveLength(672);
      expect(nodes.every(({ x, y, r }) => Math.min(x, y, width - x, height - y) >= r)).toBe(true);
      expect(nodes.every(({ x, y }) => hubs.every((h) => Math.hypot(x - h.x, y - h.y) >= 22))).toBe(true);
      vi.spyOn(stage.element, 'getBoundingClientRect').mockReturnValue(contentRect);
      const touch = { clientX: nodes[0].x, clientY: nodes[0].y, pointerType: 'touch' };
      await stage.trigger('pointermove', touch);
      expect(wrapper.find('.hint').exists()).toBe(false);
      await stage.trigger('click', touch);
    }
    expect(wrapper.emitted('pin')).toEqual([[160], [160]]);
    wrapper.unmount();
  });

  it('draws all 672 nodes in a single point pass, respects visibility and disposes on WebGL loss', async () => {
    const gl = mockGPU();
    const entries = QUANT_FAMILIES.flatMap((family, index) =>
      Array.from({ length: [160, 320, 144, 32, 16][index] }, (_, i) => ({ ...base, id: family + i, family }))
    );
    let seen!: IntersectionObserverCallback;
    let resized!: ResizeObserverCallback;
    let motionChange!: () => void;
    let frame!: FrameRequestCallback;
    const disconnect = vi.fn();
    const media = {
      matches: false,
      addEventListener: (_name: string, fn: () => void) => {
        motionChange = fn;
      },
      removeEventListener: vi.fn(),
    };
    vi.stubGlobal('matchMedia', () => media);
    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn((fn: FrameRequestCallback) => {
        frame = fn;
        return 9;
      })
    );
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(cb: IntersectionObserverCallback) {
          seen = cb;
        }
        observe = vi.fn();
        disconnect = disconnect;
      }
    );
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: ResizeObserverCallback) {
          resized = cb;
        }
        observe = vi.fn();
        disconnect = disconnect;
      }
    );
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    const wrapper = render({ ...atlas, entries });
    await nextTick();
    expect(wrapper.get(network).attributes('data-renderer')).toBe('webgl');
    expect(wrapper.findAll('.node')).toHaveLength(0);
    expect(wrapper.findAll('.hub')).toHaveLength(5);
    expect(requestAnimationFrame).not.toHaveBeenCalled();
    await wrapper.setProps({ highlight: { label: '0%', rows: [2] } });
    await wrapper.setProps({ highlight: { label: '0%', rows: [2, 3] } });
    expect(gl.bufferData).toHaveBeenCalledTimes(1);
    seen([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);
    frame(100);
    frame(160);
    expect(gl.drawArrays).toHaveBeenLastCalledWith(gl.POINTS, 0, 672);
    expect(gl.uniform1f).toHaveBeenCalledWith('phase', 0.06);
    expect(gl.bufferData).toHaveBeenCalledTimes(2);
    resized([{ contentRect: new DOMRect(0, 0, 280, 400) } as ResizeObserverEntry], {} as ResizeObserver);
    await nextTick();
    const vertices = gl.bufferData.mock.calls.at(-1)![1] as Float32Array;
    expect(vertices.length).toBe(672 * 7);
    expect(vertices.every((v, i) => i % 7 > 1 || Math.abs(v) <= 1)).toBe(true);
    expect(vertices.filter((v, i) => i % 7 === 6 && v > 0)).toHaveLength(2);
    await wrapper.setProps({ paused: true });
    expect(cancelAnimationFrame).toHaveBeenCalledWith(9);
    expect(wrapper.get(network).classes()).not.toContain('moving');
    await wrapper.setProps({ paused: false });
    media.matches = true;
    motionChange();
    await nextTick();
    expect(wrapper.get(network).classes()).not.toContain('moving');
    expect(gl.uniform1f).toHaveBeenCalledWith('phase', -1);
    await wrapper.get('canvas').trigger('webglcontextlost');
    expect(wrapper.get(network).attributes('data-renderer')).toBe('svg');
    expect(wrapper.findAll('.node')).toHaveLength(672);
    expect(gl.deleteBuffer).toHaveBeenCalledTimes(1);
    wrapper.unmount();
    expect(gl.deleteProgram).toHaveBeenCalledTimes(1);
    expect(disconnect).toHaveBeenCalledTimes(2);
    expect(media.removeEventListener).toHaveBeenCalled();
  });

  it('retains selectable marks when the graphics driver cannot link the program', async () => {
    const gl = mockGPU(false);
    const wrapper = render();
    await nextTick();
    expect(gl.deleteProgram).toHaveBeenCalledTimes(1);
    expect(wrapper.get(network).attributes('data-renderer')).toBe('svg');
    expect(wrapper.findAll('.node')).toHaveLength(4);
    await wrapper.get('.hub').trigger('click');
    expect(wrapper.emitted('pin')).toEqual([[3]]);
    wrapper.unmount();
  });
});
