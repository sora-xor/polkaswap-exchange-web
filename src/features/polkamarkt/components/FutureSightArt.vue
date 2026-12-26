<template>
  <div
    ref="root"
    :class="['future-sight', `future-sight--${renderer}`]"
    :data-renderer="renderer"
    data-testid="polkamarkt-future-sight"
    aria-hidden="true"
  >
    <svg
      v-if="renderer !== 'webgl' || !settled"
      class="future-sight__still"
      :viewBox="`0 0 ${size.width} ${size.height}`"
    >
      <defs>
        <radialGradient :id="`${uid}-glass`" cx="0.36" cy="0.3" r="0.8">
          <stop offset="0" stop-color="#8d5cff" />
          <stop offset="0.45" stop-color="#e0257f" />
          <stop offset="0.8" stop-color="#3b1266" />
          <stop offset="1" stop-color="#1a0833" />
        </radialGradient>
        <radialGradient :id="`${uid}-glow`">
          <stop offset="0.55" stop-color="#e0257f" stop-opacity="0.45" />
          <stop offset="1" stop-color="#7a3cff" stop-opacity="0" />
        </radialGradient>
      </defs>
      <circle :cx="orb.x" :cy="orb.y" :r="orb.r * 1.4" :fill="`url(#${uid}-glow)`" />
      <circle :cx="orb.x" :cy="orb.y" :r="orb.r" :fill="`url(#${uid}-glass)`" />
      <ellipse :cx="orb.x + orb.r * 0.12" :cy="orb.y" :rx="orb.r * 0.16" :ry="orb.r * 0.72" fill="#12041f" />
      <template v-if="renderer === 'static'">
        <path
          v-for="thread in stillThreads"
          :key="thread.id"
          class="future-sight__thread"
          :class="{ 'future-sight__thread--dim': isDimmed(thread.outcome) }"
          :data-future="thread.outcome ?? 'UNKNOWN'"
          :d="thread.path"
        />
      </template>
    </svg>
    <canvas ref="canvas" class="future-sight__canvas"></canvas>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue';

import { FUTURE_COUNT, canAnimateFutures, futureThreads, yesFutures } from '../lib/futures';

import type { FutureSightFrame, FutureSightRenderer } from '../lib/futureSightRenderer';
import type { TicketOutcome } from '../types';

defineOptions({ name: 'FutureSightArt' });

/**
 * Decorative art: a cat's-eye crystal ball with one hundred threads of light. Each thread is a possible future, and as
 * many of them reach YES as the market gives YES percent. The eye follows the pointer, and looking at a spot clears
 * its mist.
 *
 * The WebGL code loads after first paint. The art pauses off-screen, in a hidden tab and after two minutes without
 * input, draws one still frame for reduced motion or small devices, and falls back to SVG without WebGL. It receives a
 * display percentage only; the numbers beside it carry the information for screen readers.
 */
const props = defineProps<{
  /** YES chance from 0 to 100. Missing means unknown: the threads then stay unsorted. */
  probability?: number;
  /** -1 lights the NO futures, 1 the YES futures, 0 both alike. */
  focus?: number;
  /** Every change sends one wave of light through all futures. */
  pulse?: number;
}>();

const FRAME_MS = 1000 / 30;
const IDLE_MS = 120_000;
/** The eye looks ahead again this long after the pointer rests. */
const GAZE_MS = 4_000;
/** This many frames in a row this far apart mean the device cannot keep up, so the art goes still. */
const SLOW_GAP_MS = 150;
const SLOW_FRAMES = 12;
const WAVE_SECONDS = 1.5;
const REVEAL_SECONDS = 1.6;
const WAKE_EVENTS = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll'] as const;

const uid = useId();
const root = ref<HTMLElement | null>(null);
const canvas = ref<HTMLCanvasElement | null>(null);
/** `pending` until WebGL is tried after first paint, then `webgl` or `static`. */
const renderer = ref<'pending' | 'webgl' | 'static'>('pending');
/** The still orb leaves the page once the canvas has faded in over it. */
const settled = ref(false);
const size = ref({ width: 600, height: 320 });

/** The same orb place and size as the shader's `orbCenter` and `orbRadius`. */
const orb = computed(() => {
  const { width, height } = size.value;
  const r = Math.min(height * 0.32, width * 0.2);
  return { x: r * 1.22, y: height / 2, r };
});
const stillThreads = computed(() =>
  futureThreads({
    probability: props.probability,
    count: FUTURE_COUNT / 2,
    width: size.value.width,
    height: size.value.height,
    startX: orb.value.x + orb.value.r * 0.16,
  })
);
const isDimmed = (outcome?: TicketOutcome): boolean =>
  Boolean(outcome && props.focus && props.focus > 0 !== (outcome === 'YES'));

let gpu: FutureSightRenderer | null = null;
let frame = 0;
let lastTick = 0;
let lastDraw = 0;
let lastInput = 0;
let lastGaze = Number.NEGATIVE_INFINITY;
let slowFrames = 0;
let tooSlow = false;
let visible = true;
let animate = false;
let disposed = false;
let cancelInit: (() => void) | undefined;
let settleTimer = 0;
let motion: MediaQueryList | null = null;
let resizeObserver: ResizeObserver | null = null;
let intersection: IntersectionObserver | null = null;
const gazeGoal = { x: 0, y: 0 };
/** What is on screen right now; every value glides toward its goal. */
const shown: FutureSightFrame = {
  time: 2.5,
  yes: 0.5,
  known: 0,
  focus: 0,
  gazeX: 0,
  gazeY: 0,
  gaze: 0,
  wave: 1,
  reveal: 0,
};

function readPolicy(): boolean {
  const device = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
  return (
    !tooSlow &&
    canAnimateFutures({
      reducedMotion: motion?.matches ?? false,
      saveData: device.connection?.saveData,
      hardwareConcurrency: device.hardwareConcurrency,
      deviceMemory: device.deviceMemory,
    })
  );
}

const running = (now: number): boolean => animate && visible && !document.hidden && now - lastInput < IDLE_MS;

/** Moves the picture toward the current odds and attention; `seconds` of Infinity jumps straight there. */
function ease(seconds: number, now: number): void {
  // The last step is too small to see, except in the odds: there it would hold back a final thread for seconds.
  const toward = (from: number, to: number, pace: number): number =>
    Math.abs(from - to) < 0.005 ? to : to + (from - to) * Math.exp(-seconds / pace);
  const count = yesFutures(props.probability);
  if (count !== undefined) {
    const yes = count / FUTURE_COUNT;
    // An unknown market has no position to glide from.
    shown.yes = shown.known < 0.02 ? yes : toward(shown.yes, yes, 0.7);
  }
  shown.known = toward(shown.known, count === undefined ? 0 : 1, 0.6);
  shown.focus = toward(shown.focus, Math.max(-1, Math.min(1, props.focus ?? 0)), 0.18);
  shown.gaze = toward(shown.gaze, now - lastGaze < GAZE_MS ? 1 : 0, 0.35);
  shown.gazeX = toward(shown.gazeX, gazeGoal.x, 0.12);
  shown.gazeY = toward(shown.gazeY, gazeGoal.y, 0.12);
}

function draw(): void {
  if (gpu && !gpu.draw(shown)) useStill();
}

/** Used for reduced motion, slow devices and pauses: the finished picture without movement. */
function drawStill(): void {
  ease(Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY);
  shown.reveal = 1;
  shown.wave = 1;
  draw();
}

function tick(now: number): void {
  frame = 0;
  if (!running(now)) return;
  frame = requestAnimationFrame(tick);

  // Thirty frames a second is enough for drifting light; following the pointer and the wave get every frame.
  const lively = shown.wave < 1 || shown.reveal < 1 || now - lastGaze < 1_200;
  if (!lively && now - lastDraw < FRAME_MS - 2) return;

  const gap = now - lastTick;
  slowFrames = lastTick && gap > SLOW_GAP_MS ? slowFrames + 1 : 0;
  if (slowFrames >= SLOW_FRAMES) {
    tooSlow = true;
    apply();
    return;
  }
  const seconds = lastTick ? Math.min(gap / 1000, 0.1) : 1 / 60;
  lastTick = now;
  lastDraw = now;

  shown.time += seconds;
  shown.reveal = Math.min(1, shown.reveal + seconds / REVEAL_SECONDS);
  shown.wave = Math.min(1, shown.wave + seconds / WAVE_SECONDS);
  ease(seconds, now);
  draw();
}

/** Starts, resumes or stills the art after anything that decides whether it may move. */
function apply(): void {
  if (!gpu) return;
  animate = readPolicy();
  if (!animate) {
    cancelAnimationFrame(frame);
    frame = 0;
    drawStill();
    return;
  }
  if (!frame && running(performance.now())) {
    lastTick = 0;
    frame = requestAnimationFrame(tick);
  }
}

function useStill(): void {
  cancelAnimationFrame(frame);
  frame = 0;
  gpu?.dispose();
  gpu = null;
  settled.value = false;
  renderer.value = 'static';
}

function measure(): void {
  const width = root.value?.clientWidth ?? 0;
  const height = root.value?.clientHeight ?? 0;
  if (!width || !height) return;
  size.value = { width, height };
  if (!gpu) return;
  gpu.resize(width, height, window.devicePixelRatio || 1);
  // Resizing clears the drawing buffer; repaint before the browser shows it.
  if (animate) draw();
  else drawStill();
}

function wake(): void {
  const slept = performance.now() - lastInput >= IDLE_MS;
  lastInput = performance.now();
  if (slept) apply();
}

/** Turns the eye toward the pointer, wherever it is on the page. */
function look(event: PointerEvent): void {
  if (!animate || !visible || !root.value) return;
  const box = root.value.getBoundingClientRect();
  if (!box.width || !box.height) return;
  const clamp = (value: number): number => Math.max(-3, Math.min(3, value));
  const x = ((event.clientX - box.left) / box.width) * 2 - 1;
  // Right-to-left pages mirror the art with CSS.
  gazeGoal.x = clamp(document.documentElement.dir === 'rtl' ? -x : x);
  gazeGoal.y = clamp(1 - ((event.clientY - box.top) / box.height) * 2);
  lastGaze = performance.now();
}

async function start(): Promise<void> {
  try {
    const { createFutureSightRenderer } = await import('../lib/futureSightRenderer');
    if (disposed || !canvas.value) return;
    gpu = createFutureSightRenderer(canvas.value, useStill);
  } catch {
    // The chunk could not be loaded; the still art says the same thing.
    gpu = null;
  }
  if (disposed) return;
  if (!gpu) {
    useStill();
    return;
  }
  renderer.value = 'webgl';
  settleTimer = window.setTimeout(() => (settled.value = true), 900);
  lastInput = performance.now();
  animate = readPolicy();
  measure();
  apply();
}

watch(
  () => [props.probability, props.focus] as const,
  () => {
    if (gpu && !animate) drawStill();
  }
);
watch(
  () => props.pulse,
  () => {
    if (!animate) return;
    shown.wave = 0;
    wake();
  }
);

onMounted(() => {
  measure();
  if (typeof ResizeObserver !== 'undefined' && root.value) {
    resizeObserver = new ResizeObserver(measure);
    resizeObserver.observe(root.value);
  }
  if (typeof WebGLRenderingContext === 'undefined') {
    renderer.value = 'static';
    return;
  }

  if (typeof window.matchMedia === 'function') {
    motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    motion.addEventListener?.('change', apply);
  }
  if (typeof IntersectionObserver !== 'undefined' && root.value) {
    intersection = new IntersectionObserver((entries) => {
      visible = entries.at(-1)?.isIntersecting ?? true;
      apply();
    });
    intersection.observe(root.value);
  }
  document.addEventListener('visibilitychange', apply);
  window.addEventListener('pointermove', look, { passive: true });
  WAKE_EVENTS.forEach((name) => window.addEventListener(name, wake, { passive: true, capture: true }));

  // The page's text and buttons come first; the art can wait for a quiet moment.
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(() => void start(), { timeout: 1_200 });
    cancelInit = () => window.cancelIdleCallback(id);
  } else {
    const id = window.setTimeout(() => void start(), 200);
    cancelInit = () => window.clearTimeout(id);
  }
});

onBeforeUnmount(() => {
  disposed = true;
  cancelInit?.();
  window.clearTimeout(settleTimer);
  cancelAnimationFrame(frame);
  motion?.removeEventListener?.('change', apply);
  resizeObserver?.disconnect();
  intersection?.disconnect();
  document.removeEventListener('visibilitychange', apply);
  window.removeEventListener('pointermove', look);
  WAKE_EVENTS.forEach((name) => window.removeEventListener(name, wake, { capture: true }));
  gpu?.dispose();
  gpu = null;
});
</script>

<style lang="scss" scoped>
.future-sight {
  position: relative;
  min-width: 0;
  overflow: hidden;
  pointer-events: none;

  html[dir='rtl'] & {
    transform: scaleX(-1);
  }

  &__still,
  &__canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }

  &__still {
    transition: opacity 500ms ease 300ms;
  }

  &__canvas {
    opacity: 0;
    transition: opacity 700ms ease;
  }

  &--webgl &__canvas {
    opacity: 1;
  }

  &--webgl &__still {
    opacity: 0;
  }

  &__thread {
    fill: none;
    stroke: #a98bff;
    stroke-width: 1.4;
    stroke-opacity: 0.6;
    transition: stroke-opacity 200ms ease;

    &[data-future='YES'] {
      stroke: #58e6a0;
    }

    &[data-future='NO'] {
      stroke: #ff8079;
    }

    &--dim {
      stroke-opacity: 0.14;
    }
  }
}

@media (prefers-reduced-motion: reduce) {
  .future-sight__still,
  .future-sight__canvas,
  .future-sight__thread {
    transition: none;
  }
}
</style>
