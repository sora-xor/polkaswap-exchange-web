import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import QuantRidges from '@/features/bot-trading/components/quant/QuantRidges.vue';
import { createRidgeRenderer } from '@/features/bot-trading/quant-ridge-renderer';
import { buildRidges, ridgeHeight, ridgePlane, RIDGE_BANDS, RIDGE_STEPS } from '@/features/bot-trading/quant-ridges';
import type { QuantAtlasEntry, QuantAtlasMarket } from '@/features/bot-trading/quant-loop';

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({ t: (key: string, options?: { value: string }) => options?.value ?? key }),
}));

const entry: QuantAtlasEntry = {
  id: 'a',
  family: 'reversion',
  amount: '2',
  robust: true,
  selected: false,
  first: -35,
  second: 10,
  holding: 10,
  drop: 1,
  trades: 13,
};
const atlas: QuantAtlasMarket = {
  market: 'PSWAP',
  splitAt: 1,
  entries: [
    entry,
    { ...entry, id: 'b', robust: false },
    { ...entry, id: 'c', amount: '3' },
    { ...entry, id: 'd', family: 'trend', first: 0, second: 0 },
  ],
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Strategy return profiles', () => {
  it('places only matching trials in each layer, using a single scale for both test halves', () => {
    const { rows, limit } = buildRidges(atlas);
    expect(rows.map((r) => [r.family, r.amount, r.passed, r.total])).toEqual([
      ['reversion', '2', 1, 2],
      ['reversion', '3', 1, 1],
      ['trend', '2', 1, 1],
    ]);
    expect(limit).toBe(40);
    expect(rows[0].first.indexOf(1)).toBe(12);
    expect(rows[0].second.indexOf(1)).toBe(120);
    expect(rows[2].first.indexOf(1)).toBe(RIDGE_STEPS / 2);
    expect(rows[2].first.every((v) => v >= 0 && v <= 1)).toBe(true);
    expect(ridgePlane(0, 1).base).toBeGreaterThan(0);
    expect(buildRidges({ ...atlas, entries: [] }).rows).toEqual([]);
    expect(buildRidges({ ...atlas, entries: [{ ...entry, first: NaN }] }).rows).toEqual([]);
    expect(buildRidges({ ...atlas, entries: [{ ...entry, first: Number.MAX_VALUE }] }).rows).toEqual([]);
  });

  it('keeps every layer inspectable without WebGL and updates the outline when changing halves', async () => {
    const wrapper = mount(QuantRidges, { props: { atlas } });
    expect(wrapper.attributes('data-renderer')).toBe('svg');
    const plot = wrapper.get('[role="slider"]');
    const paths = wrapper.findAll('.profile');
    expect(paths).toHaveLength(3);
    const before = paths[0].attributes('d');
    await wrapper.get('[data-testid="ridge-first"]').trigger('click');
    expect(paths[0].attributes('d')).not.toEqual(before);
    await plot.trigger('keydown', { key: 'End' });
    expect(plot.attributes('aria-valuetext')).toContain('trend');
    await plot.trigger('keydown', { key: 'ArrowLeft' });
    expect(plot.attributes('aria-valuenow')).toBe('2');
    await wrapper.get('.steps button:last-child').trigger('click');
    expect(plot.attributes('aria-valuenow')).toBe('3');
    vi.spyOn(plot.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 300));
    await plot.trigger('pointermove', { clientX: 900, clientY: 82 });
    expect(plot.attributes('aria-valuenow')).toBe('1');
    await plot.trigger('pointerleave');
    wrapper.unmount();
  });

  it('traces only the obscured portion of the selected ridge and clears it on the front row', async () => {
    const entries = Array.from({ length: 5 }, (_, i) => ({
      ...entry,
      id: String(i),
      amount: String(i + 1),
      first: 0,
      second: i === 0 ? -12 : 0,
    }));
    const wrapper = mount(QuantRidges, { props: { atlas: { ...atlas, entries } } });
    const covered = wrapper.get('.hidden-crest').attributes('d');
    const back = ridgePlane(0, entries.length);
    const near = ridgePlane(1, entries.length);
    const peak = near.x + near.width / 2;
    const nearestSample = Math.round(((peak - back.x) / back.width) * RIDGE_STEPS);
    const expectedX = (back.x + (back.width * nearestSample) / RIDGE_STEPS) * 1000;
    expect(covered).toContain(`L${expectedX.toFixed(2)} ${(back.base * 300).toFixed(2)}`);
    expect(covered).not.toContain(`M${(back.x * 1000).toFixed(2)}`);
    await wrapper.get('[data-testid="ridge-first"]').trigger('click');
    expect(wrapper.find('.hidden-crest').exists()).toBe(false);
    await wrapper.get('[data-testid="ridge-second"]').trigger('click');
    await wrapper.get('[role="slider"]').trigger('keydown', { key: 'End' });
    expect(wrapper.find('.hidden-crest').exists()).toBe(false);
    wrapper.unmount();
  });

  it('counts actual candidates at each interval, including exact boundaries and no-return trials', () => {
    const values = [-10.01, -10, -0.01, 0, 0, 1.99, 2, 3.99, 4, 10];
    const { rows, limit } = buildRidges({
      ...atlas,
      entries: values.map((second, index) => ({ ...entry, id: String(index), first: 0, second })),
    });
    const { bands, first } = rows[0];
    expect(limit).toBe(20);
    expect(bands.second).toHaveLength(RIDGE_BANDS);
    expect(bands.second.slice(4, 16)).toEqual([1, 1, 0, 0, 0, 1, 3, 2, 1, 0, 0, 1]);
    expect(bands.first[10]).toEqual(values.length);
    expect(bands.second.reduce((a, b) => a + b, 0)).toEqual(values.length);
    expect(ridgeHeight(first, 0.5)).toBe(1);
    expect(ridgeHeight(first, 0.5 + 0.5 / RIDGE_STEPS)).toBeCloseTo((1 + first[RIDGE_STEPS / 2 + 1]) / 2);
    expect(ridgeHeight(first, 1)).toBe(first[RIDGE_STEPS]);
  });

  it('pins a tapped interval, steps through bands with the keyboard and returns to the busiest interval on Escape', async () => {
    const wrapper = mount(QuantRidges, { props: { atlas, locale: 'en' } });
    const plot = wrapper.get('[role="slider"]');
    const scope = wrapper.get('[data-testid="ridge-scope"]');
    expect(scope.text()).toContain('[8%, 12%)');
    expect(scope.text()).toContain('2 / 2');
    expect(scope.findAll('b')).toHaveLength(RIDGE_BANDS);
    await plot.trigger('keydown', { key: 'ArrowLeft', shiftKey: true });
    expect(plot.attributes('aria-valuetext')).toContain('[4%, 8%)');
    expect(scope.text()).toContain('0 / 2');
    await plot.trigger('keydown', { key: 'Escape' });
    expect(scope.text()).toContain('2 / 2');
    vi.spyOn(plot.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 300));
    await plot.trigger('pointerdown', { clientX: 990, clientY: 82, pointerType: 'touch' });
    await plot.trigger('pointerleave', { pointerType: 'touch' });
    expect(scope.text()).toContain('[36%, 40%)');
    await plot.trigger('keydown', { key: 'ArrowRight', shiftKey: true });
    expect(scope.text()).toContain('[36%, 40%)');
    await plot.trigger('pointerleave', { pointerType: 'mouse' });
    expect(scope.text()).toContain('[8%, 12%)');
    await wrapper.get('[data-testid="ridge-first"]').trigger('click');
    expect(scope.text()).toContain('[-36%, -32%)');
    wrapper.unmount();
  });

  it('updates shader uniforms without rebuilding vertices and releases failed or retired contexts', () => {
    const canvas = document.createElement('canvas');
    const gl = {
      VERTEX_SHADER: 1,
      FRAGMENT_SHADER: 2,
      FLOAT: 5126,
      createProgram: vi.fn(() => ({})),
      createBuffer: vi.fn(() => ({})),
      createShader: vi.fn(() => ({})),
      shaderSource: vi.fn(),
      compileShader: vi.fn(),
      attachShader: vi.fn(),
      deleteShader: vi.fn(),
      linkProgram: vi.fn(),
      getProgramParameter: vi.fn(() => true),
      useProgram: vi.fn(),
      bindBuffer: vi.fn(),
      bufferData: vi.fn(),
      getAttribLocation: vi.fn((_program: unknown, name: string) =>
        ['samplePoint', 'slopes', 'foreground'].indexOf(name)
      ),
      enableVertexAttribArray: vi.fn(),
      vertexAttribPointer: vi.fn(),
      getUniformLocation: vi.fn((_program: unknown, name: string) => name),
      uniform3fv: vi.fn(),
      viewport: vi.fn(),
      clear: vi.fn(),
      uniform1f: vi.fn(),
      uniform4f: vi.fn(),
      drawArrays: vi.fn(),
      deleteBuffer: vi.fn(),
      deleteProgram: vi.fn(),
    };
    const context = vi.spyOn(canvas, 'getContext').mockReturnValue(gl as unknown as WebGLRenderingContext);
    const { rows } = buildRidges(atlas);
    const renderer = createRidgeRenderer(canvas, rows)!;
    renderer.setPalette({ ink: [0, 0, 0], paper: [1, 1, 1], gain: [0, 1, 0], loss: [1, 0, 0], accent: [1, 0, 1] });
    expect(gl.uniform3fv).toHaveBeenCalledTimes(5);
    renderer.draw(1, 1, 0.2, 300);
    renderer.draw(0, 2, 0.7, 300);
    expect(gl.bufferData).toHaveBeenCalledTimes(1);
    expect(gl.getAttribLocation).toHaveBeenCalledWith(expect.anything(), 'slopes');
    expect(gl.vertexAttribPointer).toHaveBeenCalledWith(1, 2, gl.FLOAT, false, 32, 16);
    expect(gl.vertexAttribPointer).toHaveBeenCalledWith(2, 2, gl.FLOAT, false, 32, 24);
    const data = gl.bufferData.mock.calls[0][1] as Float32Array;
    const stride = (RIDGE_STEPS + 1) * 16;
    const back = ridgePlane(0, rows.length);
    const near = ridgePlane(1, rows.length);
    const x = (back.x + back.width * 0.5 - near.x) / near.width;
    const offset = (RIDGE_STEPS / 2) * 16 + 6;
    expect(data[offset]).toBeCloseTo(near.base - near.height * ridgeHeight(rows[1].first, x));
    expect(data[offset + 1]).toBeCloseTo(near.base - near.height * ridgeHeight(rows[1].second, x));
    expect(data[offset + 8]).toBe(data[offset]);
    expect(data[offset + 2 * stride]).toBeGreaterThan(1);
    expect(gl.drawArrays).toHaveBeenCalledTimes(6);
    expect(gl.uniform4f).toHaveBeenCalledWith('state', 1, 0.5, 1, 0.2);
    renderer.dispose();
    gl.getProgramParameter.mockReturnValue(false);
    expect(createRidgeRenderer(canvas, rows)).toBeNull();
    expect(gl.deleteProgram).toHaveBeenCalledTimes(2);
    expect(gl.deleteBuffer).toHaveBeenCalledTimes(2);
    context.mockReturnValue(null);
    expect(createRidgeRenderer(canvas, rows)).toBeNull();
  });
});
