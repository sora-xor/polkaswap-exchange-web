/** WebGL surface for the two historical strategy screens. Each draw composites from back to front. */
import {
  RIDGE_STEPS,
  RIDGE_BANDWIDTH,
  ridgeHeight,
  ridgePlane,
  type StrategyRidge,
} from '@/features/bot-trading/quant-ridges';

const vertex = `
attribute vec4 samplePoint;
attribute vec2 slopes;
attribute vec2 foreground;
uniform vec4 plane;
uniform mediump vec4 state;
uniform mediump float pixel;
varying mediump vec4 v;
varying mediump float slope;
varying mediump float gap;
void main() {
  float rise = plane.w * mix(samplePoint.y, samplePoint.z, state.x);
  float x = plane.x + plane.z * samplePoint.x;
  float span = rise + pixel * 1.3;
  float y = plane.y - span * samplePoint.w;
  gl_Position = vec4(2.0*x-1.0,1.0-2.0*y,0.0,1.0);
  v = vec4(samplePoint.x, samplePoint.w, span * (1.0 - samplePoint.w), rise/plane.w);
  slope = mix(slopes.x, slopes.y, state.x);
  gap = mix(foreground.x, foreground.y, state.x) - y;
}`;
const fragment = `
precision mediump float;
varying mediump vec4 v;
varying mediump float slope;
varying mediump float gap;
uniform mediump vec4 state;
uniform vec3 ink, paper, accent, gain, loss;
uniform mediump float pixel;
void main() {
  float depth = state.y;
  float selected = state.z;
  // Keep the same key light when the theme flips the contrast of paper and ink.
  float day = step(0.0, dot(paper - ink, vec3(0.21, 0.72, 0.07)));
  vec3 light = mix(ink, paper, day);
  vec3 shadow = mix(0.45 * paper, ink, day);
  vec3 normal = normalize(vec3(-slope * 1.65, v.y, 0.85));
  float diffuse = max(dot(normal, normalize(vec3(-1.0, 0.38, 0.51))), 0.0);
  float glint = pow(max(dot(normal, normalize(vec3(-0.72, 0.78, 0.91))), 0.0), 21.0);
  float relief = (0.09 + 0.91 * v.y) * (0.55 + 0.45 * v.w);
  vec3 hue = mix(ink, v.x > 0.5 ? gain : loss, smoothstep(0.12, 0.34, abs(v.x-0.5)) * 0.83);
  vec3 face = mix(paper, mix(hue, accent, selected * 0.73), relief * (0.29 + 0.52 * depth + 0.16 * selected));
  face = mix(face, shadow, (1.0 - diffuse) * 0.46 * relief);
  face = mix(face, light, (0.30 * diffuse + 0.38 * glint) * relief);
  // The ridge in front casts a soft contact shadow into the valley behind it.
  float occlusion = 1.0 - smoothstep(0.0, 0.045, gap);
  face = mix(face, shadow, 0.46 * occlusion * (0.5 + v.w * 0.5));
  // A narrow crest highlight and its wider reflection follow the same return across all rows.
  float distanceX = abs(v.x - state.w);
  float sweep = 1.0 - smoothstep(0.0, 0.038, distanceX);
  float sparkle = 1.0 - smoothstep(0.0, 0.012, distanceX);
  face = mix(face, accent, 0.48 * sweep * v.y);
  face = mix(face, light, 0.78 * sparkle * v.y * v.y);
  float line = 1.0 - smoothstep(pixel * (0.25 + selected), pixel * (1.6 + selected), v.z);
  vec3 edge = mix(hue, accent, max(selected, sweep));
  gl_FragColor = vec4(mix(face, edge, line * min(1.0, 0.32 + depth*0.58 + selected*0.65 + sparkle)), 1.0);
}`;

export interface RidgeRenderer {
  setPalette(colors: Record<'ink' | 'paper' | 'accent' | 'gain' | 'loss', number[]>): void;
  draw(half: number, selected: number, scan: number, height: number): void;
  dispose(): void;
}

/** Upload both sets of profiles once. Uniforms drive the transition, focus and scanning highlight. */
export function createRidgeRenderer(canvas: HTMLCanvasElement, rows: StrategyRidge[]): RidgeRenderer | null {
  const gl = canvas.getContext('webgl', { alpha: true, antialias: true, depth: false });
  if (!gl) return null;
  const program = gl.createProgram();
  if (!program) return null;
  const buffer = gl.createBuffer();
  const dispose = () => {
    gl.deleteBuffer(buffer);
    gl.deleteProgram(program);
  };
  try {
    if (!buffer) throw new Error('Ridge buffer unavailable');
    for (const [type, source] of [
      [gl.VERTEX_SHADER, vertex],
      [gl.FRAGMENT_SHADER, fragment],
    ] as const) {
      const shader = gl.createShader(type);
      if (!shader) throw new Error('Ridge shader unavailable');
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('Ridge shaders unavailable');
    gl.useProgram(program);
    const vertices = new Float32Array(rows.length * (RIDGE_STEPS + 1) * 16);
    let cursor = 0;
    const planes = rows.map((_, i) => ridgePlane(i, rows.length));
    rows.forEach((row, i) => {
      const plane = planes[i];
      const front = planes[i + 1];
      for (let j = 0; j <= RIDGE_STEPS; j++) {
        const left = Math.max(j - 1, 0);
        const right = Math.min(j + 1, RIDGE_STEPS);
        // Scale by the Gaussian bandwidth to keep surface normals stable across sampling resolutions.
        const scale = (RIDGE_STEPS * RIDGE_BANDWIDTH) / (right - left);
        // Sample the next crest at this screen x, accounting for perspective. The last row has clear space.
        const x = j / RIDGE_STEPS;
        const nextX = front ? (plane.x + x * plane.width - front.x) / front.width : 2;
        const overlaps = nextX >= 0 && nextX <= 1;
        const first = overlaps ? front.base - front.height * ridgeHeight(rows[i + 1].first, nextX) : 2;
        const second = overlaps ? front.base - front.height * ridgeHeight(rows[i + 1].second, nextX) : 2;
        for (const end of [0, 1]) {
          vertices[cursor++] = x;
          vertices[cursor++] = row.first[j];
          vertices[cursor++] = row.second[j];
          vertices[cursor++] = end;
          vertices[cursor++] = (row.first[right] - row.first[left]) * scale;
          vertices[cursor++] = (row.second[right] - row.second[left]) * scale;
          vertices[cursor++] = first;
          vertices[cursor++] = second;
        }
      }
    });
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
    const point = gl.getAttribLocation(program, 'samplePoint');
    gl.enableVertexAttribArray(point);
    gl.vertexAttribPointer(point, 4, gl.FLOAT, false, 32, 0);
    const slopes = gl.getAttribLocation(program, 'slopes');
    gl.enableVertexAttribArray(slopes);
    gl.vertexAttribPointer(slopes, 2, gl.FLOAT, false, 32, 16);
    const foreground = gl.getAttribLocation(program, 'foreground');
    gl.enableVertexAttribArray(foreground);
    gl.vertexAttribPointer(foreground, 2, gl.FLOAT, false, 32, 24);
    const plane = gl.getUniformLocation(program, 'plane');
    const state = gl.getUniformLocation(program, 'state');
    const pixel = gl.getUniformLocation(program, 'pixel');
    const size = (RIDGE_STEPS + 1) * 2;
    return {
      setPalette(colors) {
        for (const [name, color] of Object.entries(colors)) gl.uniform3fv(gl.getUniformLocation(program, name), color);
      },
      draw(half, selected, scan, height) {
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.uniform1f(pixel, 1 / height);
        planes.forEach(({ x, base, width, height, depth }, i) => {
          gl.uniform4f(plane, x, base, width, height);
          gl.uniform4f(state, half, depth, i === selected ? 1 : 0, scan);
          gl.drawArrays(gl.TRIANGLE_STRIP, i * size, size);
        });
      },
      dispose,
    };
  } catch {
    dispose();
    return null;
  }
}
