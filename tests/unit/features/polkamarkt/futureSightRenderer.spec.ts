import { describe, expect, it, vi } from 'vitest';

import { createFutureSightRenderer } from '@/features/polkamarkt/lib/futureSightRenderer';
import type { FutureSightFrame } from '@/features/polkamarkt/lib/futureSightRenderer';

const frame: FutureSightFrame = {
  time: 1,
  yes: 0.6,
  known: 1,
  focus: 0,
  gazeX: 0.5,
  gazeY: -0.5,
  gaze: 1,
  wave: 0.4,
  reveal: 1,
};

/** A stand-in for the graphics driver: it records calls and draws nothing. */
function createGl(overrides: Record<string, unknown> = {}) {
  let id = 0;
  const make = (kind: string) => vi.fn(() => ({ kind, id: (id += 1) }));
  return {
    VERTEX_SHADER: 1,
    FRAGMENT_SHADER: 2,
    COMPILE_STATUS: 3,
    LINK_STATUS: 4,
    ARRAY_BUFFER: 5,
    STATIC_DRAW: 6,
    FLOAT: 7,
    BLEND: 8,
    ONE: 9,
    ONE_MINUS_SRC_ALPHA: 10,
    COLOR_BUFFER_BIT: 11,
    TRIANGLE_STRIP: 12,
    createProgram: make('program'),
    createShader: make('shader'),
    createBuffer: make('buffer'),
    shaderSource: vi.fn(),
    compileShader: vi.fn(),
    attachShader: vi.fn(),
    linkProgram: vi.fn(),
    getShaderParameter: vi.fn(() => true),
    getProgramParameter: vi.fn(() => true),
    getShaderInfoLog: vi.fn(() => 'shader log'),
    getProgramInfoLog: vi.fn(() => 'program log'),
    getUniformLocation: vi.fn((_program: unknown, name: string) => name),
    getAttribLocation: vi.fn((_program: unknown, name: string) => name),
    bindBuffer: vi.fn(),
    bufferData: vi.fn(),
    enable: vi.fn(),
    clearColor: vi.fn(),
    clear: vi.fn(),
    viewport: vi.fn(),
    useProgram: vi.fn(),
    blendFunc: vi.fn(),
    blendFuncSeparate: vi.fn(),
    enableVertexAttribArray: vi.fn(),
    vertexAttribPointer: vi.fn(),
    uniform1f: vi.fn(),
    uniform2f: vi.fn(),
    drawArrays: vi.fn(),
    isContextLost: vi.fn(() => false),
    deleteBuffer: vi.fn(),
    deleteProgram: vi.fn(),
    deleteShader: vi.fn(),
    ...overrides,
  };
}

function createCanvas(gl: ReturnType<typeof createGl> | null): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  Object.defineProperty(canvas, 'getContext', { value: vi.fn(() => gl) });
  return canvas;
}

describe('future sight renderer', () => {
  it('draws the ball and the hundred futures with the given odds', () => {
    const gl = createGl();
    const renderer = createFutureSightRenderer(createCanvas(gl), vi.fn())!;
    renderer.resize(600, 300, 1);

    expect(renderer.draw(frame)).toBe(true);
    expect(gl.drawArrays).toHaveBeenCalledTimes(2);
    const uploads = gl.bufferData.mock.calls.map(([, data]) => data as Float32Array);
    const ribbons = uploads.at(-1)!;
    expect(gl.drawArrays.mock.calls[1]).toEqual([gl.TRIANGLE_STRIP, 0, ribbons.length / 8]);
    expect(ribbons.every((value) => Number.isFinite(value))).toBe(true);
    expect(gl.uniform1f).toHaveBeenCalledWith('u_yes', 0.6);
    expect(gl.uniform2f).toHaveBeenCalledWith('u_gaze', 1, -0.5);
  });

  it('limits the number of pixels on large and dense screens', () => {
    const gl = createGl();
    const canvas = createCanvas(gl);
    const renderer = createFutureSightRenderer(canvas, vi.fn())!;
    renderer.resize(600, 300, 1);
    expect([canvas.width, canvas.height]).toEqual([600, 300]);

    renderer.resize(4_000, 2_000, 3);
    expect(canvas.width * canvas.height).toBeLessThan(4_000 * 2_000);
    expect(canvas.width / canvas.height).toBeCloseTo(2, 1);
    expect(gl.viewport).toHaveBeenLastCalledWith(0, 0, canvas.width, canvas.height);
  });

  it('gives up quietly without WebGL or when a shader does not compile, and frees what it made', () => {
    expect(createFutureSightRenderer(createCanvas(null), vi.fn())).toBeNull();

    const gl = createGl({ getShaderParameter: vi.fn(() => false) });
    expect(createFutureSightRenderer(createCanvas(gl), vi.fn())).toBeNull();
    expect(gl.deleteShader).toHaveBeenCalledTimes(gl.createShader.mock.calls.length);
  });

  it('reports a lost context once and stops drawing', () => {
    const gl = createGl();
    const canvas = createCanvas(gl);
    const onLost = vi.fn();
    const renderer = createFutureSightRenderer(canvas, onLost)!;

    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    expect(onLost).toHaveBeenCalledOnce();
    gl.isContextLost.mockReturnValue(true);
    expect(renderer.draw(frame)).toBe(false);

    renderer.dispose();
    renderer.dispose();
    canvas.dispatchEvent(new Event('webglcontextlost'));
    expect(onLost).toHaveBeenCalledOnce();
    expect(gl.deleteProgram).toHaveBeenCalledTimes(2);
    expect(gl.deleteBuffer).toHaveBeenCalledTimes(2);
  });
});
