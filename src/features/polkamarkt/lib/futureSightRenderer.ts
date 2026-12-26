/**
 * WebGL drawing of the Polkamarkt oracle: a glass cat's-eye orb with one hundred threads of light streaming out of it.
 * Each thread is a possible future that lands on YES or NO, in proportion to the market's chance.
 *
 * Decorative only. It receives a display percentage and pointer positions, never prices, balances or addresses.
 */
import { FUTURE_COUNT, NO_PORT, PORT_SPREAD, YES_PORT, futureSeed } from './futures';

/** Everything that changes from frame to frame. All values are already eased by the caller. */
export interface FutureSightFrame {
  /** Seconds since the art started. */
  time: number;
  /** Share of futures that end in YES, 0 to 1. */
  yes: number;
  /** 0 while the chance is unknown (threads stay violet and unsorted), 1 once it is known. */
  known: number;
  /** Attention: 1 lights the YES futures, -1 the NO futures, 0 both. */
  focus: number;
  /** Pointer in art coordinates: x and y from -1 to 1, y up. */
  gazeX: number;
  gazeY: number;
  /** How strongly the pointer clears the mist, 0 to 1. */
  gaze: number;
  /** Progress of a one-off wave through all futures, 0 to 1; 1 or more means none. */
  wave: number;
  /** 0 at the start, 1 when the threads have grown to full length. */
  reveal: number;
}

export interface FutureSightRenderer {
  resize(width: number, height: number, pixelRatio: number): void;
  /** Draws one frame; false means the context is gone and the still art should take over. */
  draw(frame: FutureSightFrame): boolean;
  dispose(): void;
}

/** Points along each thread; enough for smooth curves at hero size. */
const SEGMENTS = 72;
/** Drawing-buffer limit, so large high-density screens do not multiply the work. */
const MAX_PIXELS = 1_100_000;
const MAX_PIXEL_RATIO = 2;

const LAYOUT = `
uniform float u_aspect;
float orbRadius() { return min(.64, u_aspect * .4); }
vec2 orbCenter() { return vec2(-u_aspect + orbRadius() * 1.22, 0.); }
`;

const ORB_VERTEX = `
attribute vec2 a_position;
uniform float u_aspect;
varying vec2 v_point;
void main() {
  v_point = vec2(a_position.x * u_aspect, a_position.y);
  gl_Position = vec4(a_position, 0., 1.);
}
`;

const ORB_FRAGMENT = `
precision highp float;
varying vec2 v_point;
uniform float u_time;
uniform float u_focus;
uniform float u_known;
uniform vec2 u_gaze;
uniform float u_gazeStrength;
uniform float u_wave;
uniform float u_pixel;
${LAYOUT}
const vec3 PINK = vec3(1., .16, .55);
const vec3 VIOLET = vec3(.5, .24, 1.);
const vec3 ICE = vec3(.62, .84, 1.);
const vec3 GOLD = vec3(1., .74, .42);
const vec3 YES = vec3(.3, .93, .62);
const vec3 NO = vec3(1., .45, .42);

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1., 0.)), f.x), mix(hash(i + vec2(0., 1.)), hash(i + vec2(1.)), f.x), f.y);
}
float fbm(vec2 p) {
  float sum = 0., weight = .5;
  for (int i = 0; i < 4; i++) { sum += weight * noise(p); p = p * 2.03 + 7.1; weight *= .5; }
  return sum;
}

/* Dust that streams away from the orb, faster in front than behind. */
float dust(vec2 p, float scale, float speed, float seed) {
  vec2 grid = vec2(p.x - u_time * speed, p.y) * scale;
  vec2 cell = floor(grid);
  float pick = hash(cell + seed);
  vec2 offset = vec2(hash(cell + seed + 3.1), hash(cell + seed + 9.7)) * .7 + .15;
  float distance = length((fract(grid) - offset) / vec2(1.8, 1.));
  float twinkle = .55 + .45 * sin(u_time * (1. + pick * 2.) + pick * 40.);
  return step(.84, pick) * smoothstep(.09, 0., distance) * twinkle;
}

void main() {
  float radius = orbRadius();
  vec2 center = orbCenter();
  vec2 p = (v_point - center) / radius;
  float r = length(p);
  float edge = u_pixel / radius;
  vec3 color = vec3(0.);
  float alpha = 0.;

  float right = smoothstep(-.2, 1.2, p.x);
  float stars = dust(v_point, 9., .05, 1.) * .5 + dust(v_point, 5., .11, 5.) * .8;
  vec3 light = mix(ICE, PINK, .25) * stars * right * .55;

  /* Glow around the glass, leaning toward the futures. */
  float outside = max(r - 1., 0.);
  float lean = .7 + .5 * dot(normalize(p + 1e-4), vec2(1., 0.));
  light += mix(VIOLET, PINK, .35) * exp(-outside * 4.2) * .3 * lean * step(1., r);
  light += PINK * exp(-outside * 18.) * .28 * step(1., r);

  /* A ring of light leaves the orb whenever it looks ahead. */
  float period = 6.5;
  float ringAge = mod(u_time, period) / period;
  float ring = exp(-pow((r - 1. - ringAge * 4.5) * 5., 2.)) * (1. - ringAge) * step(1., r);
  light += mix(ICE, VIOLET, .6) * ring * .1 * right;

  float inside = smoothstep(1. + edge, 1. - edge, r);
  if (r < 1. + edge) {
    float z = sqrt(max(1. - r * r, 0.));
    /* The glass magnifies what is inside it. */
    vec2 lens = p * (.72 + .28 * (1. - z));
    vec2 look = vec2(.1, 0.) + (u_gaze - center) / (vec2(u_aspect, 1.) + 1.) * .3 * u_gazeStrength;
    look = clamp(look, vec2(-.16), vec2(.22));
    vec2 q = lens - look * z;
    float iris = length(q);
    float angle = atan(q.y, q.x);

    vec3 body = vec3(.045, .015, .1);
    float mist = fbm(q * 2.6 + vec2(u_time * .06, -u_time * .04) + fbm(q * 3.1 - u_time * .05));
    body += mix(VIOLET, PINK, mist) * mist * mist * .45;

    /* Iris fibres: fine radial streaks that drift slowly, gold by the pupil and violet at the rim. */
    vec2 around = vec2(cos(angle), sin(angle));
    float fibre = noise(around * 15. + iris * 1.4) * .55 + noise(around * 37. - iris * 2.6 + u_time * .08) * .45;
    fibre = pow(fibre, 1.7) * 1.9;
    float band = smoothstep(.86, .5, iris) * smoothstep(.02, .2, iris);
    vec3 irisColor = mix(GOLD, PINK, smoothstep(.12, .4, iris));
    irisColor = mix(irisColor, VIOLET, smoothstep(.36, .74, iris));
    irisColor = mix(irisColor, ICE, smoothstep(.7, .85, iris) * .4);
    body = mix(body, irisColor * (.22 + fibre), band * .86);

    /* The pupil is a cat's slit. It opens when the visitor weighs an outcome and breathes on its own. */
    float attention = max(abs(u_focus), u_gazeStrength * .4);
    float open = .1 + .035 * sin(u_time * .9) + .2 * attention;
    float tall = .62;
    float slit = open * pow(max(1. - pow(q.y / tall, 2.), 0.), .8);
    float gap = abs(q.x) - slit;
    float pupil = smoothstep(.012, -.012, gap) * step(abs(q.y), tall);

    /* Through the slit: stars rushing past, the way things look when travelling forward. */
    float depth = log(iris + .02) * 2.4 - u_time * .9;
    float lane = floor(angle * 9.549);
    float streak = step(.55, hash(vec2(lane, floor(depth)))) * smoothstep(.5, .0, abs(fract(depth) - .5));
    streak *= smoothstep(.5, .1, abs(fract(angle * 9.549) - .5));
    vec3 beyond = vec3(.03, .0, .07) + mix(ICE, vec3(1.), .5) * streak * (.35 + iris);
    vec3 wanted = mix(NO, YES, step(0., u_focus));
    beyond += mix(mix(ICE, PINK, .4), wanted, abs(u_focus) * u_known) * exp(-iris * 5.5) * (.55 + .35 * attention);
    body = mix(body, beyond, pupil);
    float rim = exp(-abs(gap) * 34.) * step(abs(q.y), tall + .05) * smoothstep(tall + .06, tall - .12, abs(q.y));
    body += mix(GOLD, vec3(1.), .4) * rim * .75;

    /* Glass: a darker shoulder, a bright rim and two soft reflections. */
    body *= mix(1., .28, pow(r, 5.));
    float fresnel = pow(1. - z, 3.);
    vec3 rimColor = mix(VIOLET, PINK, smoothstep(-.8, .8, p.x + p.y * .5));
    body += rimColor * fresnel * 1.05;
    body += ICE * pow(fresnel, 3.) * .4;
    vec2 spot = (p - vec2(-.42, .52)) * mat2(.77, .64, -.64, .77);
    body += vec3(1.) * smoothstep(.3, .0, length(spot / vec2(1.45, .5))) * .5;
    body += vec3(1.) * smoothstep(.06, .0, length(p - vec2(-.18, .68))) * .55;
    body += mix(PINK, GOLD, .4) * smoothstep(.55, 0., length((p - vec2(.34, -.66)) / vec2(1.3, .55))) * .3;

    float flash = u_wave < 1. ? exp(-pow((u_wave * 1.6 - r) * 4., 2.)) * (1. - u_wave) : 0.;
    body += mix(ICE, wanted, .5) * flash * .5;

    color = body;
    alpha = inside;
  }

  vec3 total = color * alpha + light * (1. - alpha);
  float cover = max(alpha, clamp(max(light.r, max(light.g, light.b)), 0., 1.));
  gl_FragColor = vec4(total, cover);
}
`;

const THREAD_VERTEX = `
precision highp float;
attribute vec4 a_shape; /* position along the thread, side, rank, spare */
attribute vec4 a_seed;
uniform float u_time;
uniform float u_yes;
uniform float u_known;
uniform float u_focus;
uniform vec2 u_gaze;
uniform float u_gazeStrength;
uniform float u_wave;
uniform float u_reveal;
uniform float u_pixel;
varying float v_side;
varying vec3 v_color;
varying float v_soft;
${LAYOUT}
const vec3 PINK = vec3(1., .22, .6);
const vec3 VIOLET = vec3(.56, .36, 1.);
const vec3 ICE = vec3(.72, .88, 1.);
const vec3 YES = vec3(.26, .92, .58);
const vec3 NO = vec3(1., .4, .38);
const float COUNT = ${FUTURE_COUNT.toFixed(1)};
const float YES_Y = ${(1 - YES_PORT * 2).toFixed(3)};
const float NO_Y = ${(1 - NO_PORT * 2).toFixed(3)};
const float SPREAD = ${(PORT_SPREAD * 2).toFixed(3)};

float ends() { return clamp((u_yes - a_shape.z) * COUNT + .5, 0., 1.); }

vec2 thread(float t, out float depth) {
  float radius = orbRadius();
  vec2 center = orbCenter();
  float yes = ends();
  float yesPlace = a_shape.z / max(u_yes, .001);
  float noPlace = (a_shape.z - u_yes) / max(1. - u_yes, .001);
  float sorted = mix(NO_Y + (.5 - noPlace) * SPREAD, YES_Y + (.5 - yesPlace) * SPREAD, yes);
  float unsorted = (.5 - a_seed.x) * 1.7;
  float end = mix(unsorted, sorted, u_known);

  float start = (.5 - mix(a_shape.z, a_seed.x, .5)) * radius * .9;
  float branch = .26 + .26 * a_seed.y;
  float settled = smoothstep(branch - .26, branch + .42, t);
  float swell = sin(3.14159 * t);
  float y = mix(start, end, settled);
  /* Neighbours wander together, so the bundle parts into strands before it reaches an outcome. */
  float strand = floor(a_shape.z * 11.);
  y += sin(strand * 2.4 + t * 3.4 + u_time * .22) * .13 * swell * swell;
  y += sin(a_seed.z * 6.283 + t * (5. + 4. * a_seed.w) - u_time * (.35 + .3 * a_seed.x)) * .045 * swell;
  depth = sin(a_seed.w * 6.283 + t * 3. + u_time * .3) * swell;
  float x = mix(center.x + radius * .16, u_aspect, t);
  vec2 point = vec2(x, y * (1. - depth * .07));
  return point;
}

void main() {
  float t = a_shape.x;
  float depth, ignored;
  vec2 here = thread(t, depth);
  vec2 ahead = thread(t + .01, ignored);
  vec2 direction = normalize(ahead - here);
  vec2 normal = vec2(-direction.y, direction.x);

  float yes = ends();
  float settled = smoothstep(.16, .7, t);

  /* Mist: the further ahead, the harder to see. Looking at a spot, or a passing ring of light, clears it. */
  float clear = mix(.75, .2, smoothstep(.1, .62, t));
  clear = max(clear, smoothstep(.8, 1., t) * .85);
  vec2 toGaze = (here - u_gaze) * vec2(1., 1.1);
  clear = max(clear, exp(-dot(toGaze, toGaze) * 7.) * u_gazeStrength);
  float ringAge = mod(u_time, 6.5) / 6.5;
  float ringFront = orbRadius() * (1. + ringAge * 4.5);
  float fromOrb = length(here - orbCenter());
  float ring = exp(-pow((fromOrb - ringFront) * 4.2, 2.)) * (1. - ringAge * .6);
  clear = max(clear, ring);
  float wave = u_wave < 1. ? exp(-pow((t - u_wave * 1.25) * 7., 2.)) : 0.;
  clear = max(clear, wave);
  clear *= 1. - abs(depth) * .3;

  float attention = 1. + abs(u_focus) * mix(-.84, .22, u_focus > 0. ? yes : 1. - yes) * u_known;
  /* Small art packs the same hundred threads into less room, so each one is finer and dimmer. */
  float room = clamp(2. / u_pixel / 320., .4, 1.);
  float halfWidth = mix(6.5, 1.35, clear) * mix(.45, 1., room) * (1. + wave * .4);

  /* Sparks travel from the orb into the future. */
  float trip = fract(a_seed.z + u_time * (.07 + .08 * a_seed.w)) * 1.35;
  float behind = trip - t;
  float spark = behind > 0. ? exp(-behind * 16.) : exp(behind * 90.);
  halfWidth += spark * .9;

  vec3 outcome = mix(NO, YES, yes);
  outcome = mix(mix(VIOLET, ICE, a_seed.y * .6), outcome, u_known);
  vec3 color = mix(mix(PINK, VIOLET, a_seed.x), outcome, settled);
  float strength = mix(.055, .5, clear) * (.55 + .6 * a_seed.w);
  strength += spark * .7 + wave * .22 + ring * .12;
  strength *= attention * mix(.5, 1., room);
  strength *= smoothstep(.0, .1, t) * smoothstep(u_reveal * 1.15, u_reveal * 1.15 - .15, t);
  color = mix(color, vec3(1.), clamp(spark * .6 + ring * .12, 0., .8));

  here += normal * a_shape.y * halfWidth * u_pixel;
  v_side = a_shape.y;
  v_soft = clear;
  v_color = color * strength;
  gl_Position = vec4(here.x / u_aspect, here.y, 0., 1.);
}
`;

const THREAD_FRAGMENT = `
precision highp float;
varying float v_side;
varying vec3 v_color;
varying float v_soft;
void main() {
  float across = 1. - v_side * v_side;
  float shape = across * across;
  vec3 color = v_color * shape;
  gl_FragColor = vec4(color, max(color.r, max(color.g, color.b)) * .7);
}
`;

const UNIFORMS = [
  'u_aspect',
  'u_time',
  'u_yes',
  'u_known',
  'u_focus',
  'u_gaze',
  'u_gazeStrength',
  'u_wave',
  'u_reveal',
  'u_pixel',
] as const;
type UniformName = (typeof UNIFORMS)[number];

interface Program {
  handle: WebGLProgram;
  uniforms: Record<UniformName, WebGLUniformLocation | null>;
}

/** Builds the ribbons once; the vertex shader bends them, so nothing is uploaded per frame. */
function threadVertices(): Float32Array {
  const stride = 8;
  // Degenerate vertices join the strips so one draw call covers every thread.
  const perThread = (SEGMENTS + 1) * 2 + 2;
  const data = new Float32Array(FUTURE_COUNT * perThread * stride);
  let cursor = 0;

  for (let index = 0; index < FUTURE_COUNT; index += 1) {
    const rank = (index + 0.5) / FUTURE_COUNT;
    const seeds = [1, 2, 3, 4].map((salt) => futureSeed(index, salt));
    const push = (t: number, side: number): void => {
      data.set([t, side, rank, 0, ...seeds], cursor);
      cursor += stride;
    };

    push(0, -1);
    for (let segment = 0; segment <= SEGMENTS; segment += 1) {
      push(segment / SEGMENTS, -1);
      push(segment / SEGMENTS, 1);
    }
    push(1, 1);
  }

  return data;
}

/**
 * Prepares the orb and its threads on a canvas. Returns null when WebGL is missing, slow or refuses the shaders;
 * the caller then keeps the still SVG art.
 */
export function createFutureSightRenderer(canvas: HTMLCanvasElement, onLost: () => void): FutureSightRenderer | null {
  let gl: WebGLRenderingContext | null = null;
  const programs: Program[] = [];
  const shaders: WebGLShader[] = [];
  const buffers: WebGLBuffer[] = [];
  let disposed = false;
  let pixelsPerUnit = 1;

  const handleLost = (event: Event): void => {
    event.preventDefault();
    if (!disposed) onLost();
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    canvas.removeEventListener('webglcontextlost', handleLost);
    buffers.forEach((buffer) => gl?.deleteBuffer(buffer));
    programs.forEach(({ handle }) => gl?.deleteProgram(handle));
    shaders.forEach((shader) => gl?.deleteShader(shader));
  };

  const link = (context: WebGLRenderingContext, vertex: string, fragment: string): Program => {
    const handle = context.createProgram();
    if (!handle) throw new Error('No oracle program');
    for (const [type, source] of [
      [context.VERTEX_SHADER, vertex],
      [context.FRAGMENT_SHADER, fragment],
    ] as const) {
      const shader = context.createShader(type);
      if (!shader) throw new Error('No oracle shader');
      shaders.push(shader);
      context.shaderSource(shader, source);
      context.compileShader(shader);
      if (!context.getShaderParameter(shader, context.COMPILE_STATUS)) {
        throw new Error(context.getShaderInfoLog(shader) ?? 'Unsupported oracle shader');
      }
      context.attachShader(handle, shader);
    }
    context.linkProgram(handle);
    if (!context.getProgramParameter(handle, context.LINK_STATUS)) {
      throw new Error(context.getProgramInfoLog(handle) ?? 'Unsupported oracle program');
    }
    const uniforms = Object.fromEntries(
      UNIFORMS.map((name) => [name, context.getUniformLocation(handle, name)])
    ) as Program['uniforms'];
    const program = { handle, uniforms };
    programs.push(program);
    return program;
  };

  const upload = (context: WebGLRenderingContext, data: Float32Array): WebGLBuffer => {
    const buffer = context.createBuffer();
    if (!buffer) throw new Error('No oracle buffer');
    buffers.push(buffer);
    context.bindBuffer(context.ARRAY_BUFFER, buffer);
    context.bufferData(context.ARRAY_BUFFER, data, context.STATIC_DRAW);
    return buffer;
  };

  try {
    gl = canvas.getContext('webgl', {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: true,
      powerPreference: 'low-power',
      failIfMajorPerformanceCaveat: true,
    });
    if (!gl) return null;
    const context = gl;
    const orb = link(context, ORB_VERTEX, ORB_FRAGMENT);
    const threads = link(context, THREAD_VERTEX, THREAD_FRAGMENT);
    const quad = upload(context, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]));
    const vertices = threadVertices();
    const ribbons = upload(context, vertices);
    const orbPosition = context.getAttribLocation(orb.handle, 'a_position');
    const shape = context.getAttribLocation(threads.handle, 'a_shape');
    const seed = context.getAttribLocation(threads.handle, 'a_seed');
    context.enable(context.BLEND);
    context.clearColor(0, 0, 0, 0);
    canvas.addEventListener('webglcontextlost', handleLost);

    const setUniforms = ({ uniforms }: Program, frame: FutureSightFrame): void => {
      const aspect = canvas.width / Math.max(canvas.height, 1);
      context.uniform1f(uniforms.u_aspect, aspect);
      context.uniform1f(uniforms.u_time, frame.time);
      context.uniform1f(uniforms.u_yes, frame.yes);
      context.uniform1f(uniforms.u_known, frame.known);
      context.uniform1f(uniforms.u_focus, frame.focus);
      context.uniform2f(uniforms.u_gaze, frame.gazeX * aspect, frame.gazeY);
      context.uniform1f(uniforms.u_gazeStrength, frame.gaze);
      context.uniform1f(uniforms.u_wave, frame.wave);
      context.uniform1f(uniforms.u_reveal, frame.reveal);
      // One CSS pixel in art units, so threads keep their weight at every size and density.
      context.uniform1f(uniforms.u_pixel, (2 * pixelsPerUnit) / Math.max(canvas.height, 1));
    };

    return {
      resize(width, height, pixelRatio) {
        const wanted = Math.min(Math.max(pixelRatio, 1), MAX_PIXEL_RATIO);
        const limit = Math.sqrt(MAX_PIXELS / Math.max(width * height, 1));
        pixelsPerUnit = Math.min(wanted, limit);
        const nextWidth = Math.max(1, Math.round(width * pixelsPerUnit));
        const nextHeight = Math.max(1, Math.round(height * pixelsPerUnit));
        if (canvas.width !== nextWidth || canvas.height !== nextHeight) {
          canvas.width = nextWidth;
          canvas.height = nextHeight;
        }
        context.viewport(0, 0, nextWidth, nextHeight);
      },
      draw(frame) {
        if (disposed || context.isContextLost()) return false;
        context.clear(context.COLOR_BUFFER_BIT);

        context.useProgram(orb.handle);
        context.blendFunc(context.ONE, context.ONE_MINUS_SRC_ALPHA);
        setUniforms(orb, frame);
        context.bindBuffer(context.ARRAY_BUFFER, quad);
        context.enableVertexAttribArray(orbPosition);
        context.vertexAttribPointer(orbPosition, 2, context.FLOAT, false, 0, 0);
        context.drawArrays(context.TRIANGLE_STRIP, 0, 4);

        // Light adds up where threads cross; coverage does not go past opaque.
        context.useProgram(threads.handle);
        context.blendFuncSeparate(context.ONE, context.ONE, context.ONE, context.ONE_MINUS_SRC_ALPHA);
        setUniforms(threads, frame);
        context.bindBuffer(context.ARRAY_BUFFER, ribbons);
        context.enableVertexAttribArray(shape);
        context.vertexAttribPointer(shape, 4, context.FLOAT, false, 32, 0);
        context.enableVertexAttribArray(seed);
        context.vertexAttribPointer(seed, 4, context.FLOAT, false, 32, 16);
        context.drawArrays(context.TRIANGLE_STRIP, 0, vertices.length / 8);
        return true;
      },
      dispose,
    };
  } catch {
    dispose();
    return null;
  }
}
