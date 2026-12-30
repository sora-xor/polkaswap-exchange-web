<template>
  <div v-if="current" class="ridges" data-testid="quant-ridges" :data-renderer="renderer">
    <header>
      <h3>{{ t('bots.studio.landscape.title') }}</h3>
      <div role="group" :aria-label="t('bots.research.testPeriod')">
        <button
          v-for="key in halves"
          :key="key"
          type="button"
          :data-testid="'ridge-' + key"
          :aria-pressed="half === key"
          @click="half = key"
        >
          {{ t('bots.studio.outcomes.' + key) }}
        </button>
      </div>
    </header>
    <div class="terrain">
      <div class="rail">
        <div class="idea">
          <small>{{ t('bots.studio.outcomes.idea') }} · {{ number(active + 1) }} / {{ number(rows.length) }}</small>
          <strong>{{ family }}</strong>
        </div>
        <dl>
          <div>
            <dt>{{ t('bots.studio.params.amount') }}</dt>
            <dd>{{ t('bots.studio.units.xor', { value: current.amount }) }}</dd>
          </div>
          <div>
            <dt>{{ t('bots.quant.mesh.title') }}</dt>
            <dd>{{ number(current.total) }}</dd>
          </div>
          <div>
            <dt>{{ t('bots.research.passed') }}</dt>
            <dd class="passed">{{ number(current.passed) }}</dd>
          </div>
        </dl>
        <div class="steps">
          <button type="button" :aria-label="t('prevText')" :disabled="active === 0" @click="focusRow(active - 1)">
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m10 3-5 5 5 5" /></svg>
          </button>
          <span aria-hidden="true"><i v-for="(_, i) in rows" :key="i" :class="{ hot: i === active }" /></span>
          <button
            type="button"
            :aria-label="t('nextText')"
            :disabled="active === rows.length - 1"
            @click="focusRow(active + 1)"
          >
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m5 3 5 5-5 5" /></svg>
          </button>
        </div>
      </div>
      <div
        class="ridge-chart"
        ref="plot"
        role="slider"
        tabindex="0"
        dir="ltr"
        :style="{ '--probe-x': probe.x * 100 + '%', '--probe-y': probe.y * 100 + '%' }"
        :aria-label="t('bots.studio.landscape.title')"
        :aria-valuemin="1"
        :aria-valuemax="rows.length"
        :aria-valuenow="active + 1"
        :aria-valuetext="[family, t('bots.studio.units.xor', { value: current.amount }), range, sample].join(' · ')"
        aria-keyshortcuts="Shift+ArrowLeft Shift+ArrowRight Escape"
        @keydown="navigate"
        @pointermove="inspect"
        @pointerdown="inspect"
        @pointerleave="release"
        @pointercancel="pointer = null"
      >
        <canvas ref="canvas" aria-hidden="true" @webglcontextlost.prevent="fallback" />
        <svg aria-hidden="true" viewBox="0 0 1000 300" preserveAspectRatio="none">
          <g v-if="renderer === 'svg'">
            <defs>
              <linearGradient :id="uid" x2="0" y2="1">
                <stop stop-color="var(--q-muted)" />
                <stop offset="1" stop-color="var(--q-surface)" />
              </linearGradient>
              <linearGradient :id="uid + '-hot'" x2="0" y2="1">
                <stop stop-color="color-mix(in srgb, var(--q-pink) 40%, var(--q-surface))" />
                <stop offset="1" stop-color="var(--q-surface)" />
              </linearGradient>
            </defs>
            <path
              v-for="(row, i) in rows"
              :key="i"
              class="profile"
              :d="trace(row, i)"
              :fill="'url(#' + uid + (i === active ? '-hot' : '') + ')'"
              :class="{ hot: i === active }"
            />
          </g>
          <path class="guide" :d="guides" />
          <path class="ticks" :d="ticks" />
          <path class="band" :d="probe.band" />
          <path class="foot" :d="probe.foot" />
          <path v-if="hiddenCrest" class="hidden-crest" :d="hiddenCrest" />
          <path class="stem" :d="probe.stem" />
        </svg>
        <div class="axis">
          <span v-for="mark in [-1, -0.5, 0, 0.5, 1]" :key="mark"
            >{{ mark > 0 ? '+' : '' }}{{ number(mark * limit) }}%</span
          >
        </div>
        <span class="axis-label">{{ t('bots.netReturn') }}</span>
        <span class="bead" aria-hidden="true" />
        <div class="readout" :class="{ flip: probe.x > 0.63 }" data-testid="ridge-scope" aria-hidden="true">
          <strong>{{ range }}</strong>
          <span>{{ sample }}</span>
          <div class="spectrum">
            <b
              v-for="(count, i) in bands"
              :key="i"
              :class="{ hot: i === band }"
              :style="{ height: (100 * count) / maxCount + '%' }"
            />
          </div>
        </div>
        <i ref="paper" class="paper" /><i ref="accent" class="accent" /><i ref="gain" class="gain" /><i
          ref="loss"
          class="loss"
        />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue';
import { useTranslation } from '@/composables/useTranslation';
import {
  buildRidges,
  ridgeHeight,
  ridgePlane,
  RIDGE_STEPS,
  RIDGE_BANDS,
  type StrategyRidge,
} from '@/features/bot-trading/quant-ridges';
import { createRidgeRenderer, type RidgeRenderer } from '@/features/bot-trading/quant-ridge-renderer';
import type { QuantAtlasMarket } from '@/features/bot-trading/quant-loop';
import { readProbe } from './studio/studio-colors';

defineOptions({ name: 'QuantRidges' });
/** One normalized distribution per family and order size. Market changes remount the chart. */
const props = defineProps<{ atlas: QuantAtlasMarket; locale?: string; paused?: boolean }>();
const { t } = useTranslation();
const uid = useId();
const halves = ['first', 'second'] as const;
const half = ref<(typeof halves)[number]>('second');
const terrain = computed(() => buildRidges(props.atlas));
const rows = computed(() => terrain.value.rows);
const limit = computed(() => terrain.value.limit);
const active = ref(0);
const current = computed(() => rows.value[active.value]);
const family = computed(() => t('bots.quant.families.' + current.value.family));
const number = (value: number) => value.toLocaleString(props.locale);
const renderer = ref<'svg' | 'webgl'>('svg');
const canvas = ref<HTMLCanvasElement | null>(null);
const plot = ref<HTMLElement | null>(null);
const paper = ref<HTMLElement | null>(null);
const accent = ref<HTMLElement | null>(null);
const loss = ref<HTMLElement | null>(null);
const gain = ref<HTMLElement | null>(null);
const pointer = ref<number | null>(null);
const blend = ref(1);
const bands = computed(() => current.value.bands[half.value]);
const maxCount = computed(() => Math.max(...bands.value));
const band = computed(() => pointer.value ?? bands.value.indexOf(maxCount.value));
const sample = computed(() => number(bands.value[band.value]) + ' / ' + number(current.value.total));
const range = computed(() => {
  const step = (2 * limit.value) / RIDGE_BANDS;
  const start = band.value * step - limit.value;
  const end = start + step;
  return `[${number(start)}%, ${number(end)}%)`;
});

/** Project a normalized position onto the footprint of a layer in the SVG coordinate system. */
function floorPoint(plane: ReturnType<typeof ridgePlane>, x: number): string {
  return `${(plane.x + plane.width * x) * 1000} ${plane.base * 300}`;
}
const front = ridgePlane(1, 2);
const back = ridgePlane(0, 2);
const guides = [0.25, 0.5, 0.75].map((x) => 'M' + floorPoint(back, x) + 'L' + floorPoint(front, x)).join('');
const ticks = Array.from(
  { length: RIDGE_BANDS + 1 },
  (_, i) => 'M' + floorPoint(front, i / RIDGE_BANDS) + 'v' + (i % 5 ? 3 : 6)
).join('');

/** Match the period interpolation in the GPU. The SVG shows the newly selected half immediately. */
function elevation(row: StrategyRidge, x: number): number {
  const ratio = renderer.value === 'webgl' ? blend.value : Number(half.value === 'second');
  return ridgeHeight(row.first, x) * (1 - ratio) + ridgeHeight(row.second, x) * ratio;
}

/** Continue the selected profile with dots only where a nearer layer covers its crest. */
const hiddenCrest = computed(() => {
  const index = active.value;
  const count = rows.value.length;
  if (index >= count - 1) return '';
  const p = ridgePlane(index, count);
  const nearer = rows.value.slice(index + 1).map((row, i) => ({ row, plane: ridgePlane(index + 1 + i, count) }));
  let drawing = false;
  let path = '';
  for (let i = 0; i <= RIDGE_STEPS; i++) {
    const u = i / RIDGE_STEPS;
    const x = p.x + p.width * u;
    const y = p.base - p.height * elevation(current.value, u);
    const covered = nearer.some(({ row, plane }) => {
      const position = (x - plane.x) / plane.width;
      return position >= 0 && position <= 1 && y > plane.base - plane.height * elevation(row, position);
    });
    if (covered) path += `${drawing ? 'L' : 'M'}${(x * 1000).toFixed(2)} ${(y * 300).toFixed(2)}`;
    drawing = covered;
  }
  return path;
});

/** Keep the bead on the rendered profile through period changes and project its interval onto the common axis. */
const probe = computed(() => {
  const p = ridgePlane(active.value, rows.value.length);
  const left = band.value / RIDGE_BANDS;
  const right = (band.value + 1) / RIDGE_BANDS;
  const middle = (left + right) / 2;
  const x = p.x + p.width * middle;
  const y = p.base - elevation(current.value, middle) * p.height;
  return {
    x,
    y,
    band: `M${floorPoint(p, left)}L${floorPoint(p, right)}L${floorPoint(front, right)}L${floorPoint(front, left)}Z`,
    foot: `M${floorPoint(front, left)}L${floorPoint(front, right)}`,
    stem: `M${x * 1000} ${y * 300}V${p.base * 300}`,
  };
});

/** Build an opaque, layered SVG equivalent for devices where a GPU context is unavailable. */
function trace(row: StrategyRidge, index: number): string {
  const p = ridgePlane(index, rows.value.length);
  return (
    row[half.value]
      .map(
        (weight, i) =>
          `${i ? 'L' : 'M'}${((p.x + (p.width * i) / RIDGE_STEPS) * 1000).toFixed(2)} ${((p.base - p.height * weight) * 300).toFixed(2)}`
      )
      .join(' ') + ` V${p.base * 300} H${p.x * 1000}Z`
  );
}

/** Select a layer using the nearest projected ridge, even when the cursor is over a peak. */
function inspect(event: PointerEvent): void {
  const rect = plot.value?.getBoundingClientRect();
  if (!rect?.width || !rect.height) return;
  const x = (event.clientX - rect.left) / rect.width;
  const y = (event.clientY - rect.top) / rect.height;
  let distance = Infinity;
  let nearest = 0;
  let offset = 0;
  rows.value.forEach((row, index) => {
    const p = ridgePlane(index, rows.value.length);
    const position = Math.min(1, Math.max(0, (x - p.x) / p.width));
    const delta = Math.abs(y - p.base + p.height * elevation(row, position));
    if (delta <= distance) {
      distance = delta;
      nearest = index;
      offset = position;
    }
  });
  active.value = nearest;
  pointer.value = Math.min(RIDGE_BANDS - 1, Math.floor(offset * RIDGE_BANDS));
}

/** A tap remains inspectable once the finger lifts. A mouse leaving the scene returns to the busiest band. */
function release(event: PointerEvent): void {
  if (event.pointerType !== 'touch') pointer.value = null;
}

/** Move by whole profiles. Both step buttons and the keyboard share these bounds. */
function focusRow(index: number): void {
  active.value = Math.min(rows.value.length - 1, Math.max(0, index));
  pointer.value = null;
}
/** Top-to-bottom profile order is also the keyboard order. */
function navigate(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    pointer.value = null;
    return;
  }
  if (event.shiftKey && (event.key === 'ArrowRight' || event.key === 'ArrowLeft')) {
    event.preventDefault();
    const next = band.value + (event.key === 'ArrowRight' ? 1 : -1);
    pointer.value = Math.min(RIDGE_BANDS - 1, Math.max(0, next));
    return;
  }
  const targets: Record<string, number> = {
    ArrowUp: active.value - 1,
    ArrowDown: active.value + 1,
    ArrowLeft: active.value - 1,
    ArrowRight: active.value + 1,
    Home: 0,
    End: rows.value.length - 1,
  };
  if (!Object.hasOwn(targets, event.key)) return;
  event.preventDefault();
  focusRow(targets[event.key]);
}

let gpu: RidgeRenderer | null = null;
let frame = 0;
let visible = false;
let motion: MediaQueryList | undefined;
let observer: IntersectionObserver | undefined;
let size: ResizeObserver | undefined;
let theme: MutationObserver | undefined;
let last = 0;
let elapsed = 0;

/** Render only the visible study, capping the idle scanning light at 30 fps. */
function draw(time: number): void {
  frame = 0;
  if (!gpu || !visible || document.hidden || !canvas.value) return;
  const still = motion?.matches || props.paused;
  const target = half.value === 'first' ? 0 : 1;
  const step = last ? Math.min(64, time - last) : 34;
  if (step >= 32 || still) {
    last = time;
    elapsed += step;
    blend.value = still
      ? target
      : blend.value + Math.sign(target - blend.value) * Math.min(step / 580, Math.abs(target - blend.value));
    const scan =
      pointer.value === null ? (still ? -1 : (elapsed % 6500) / 5000 - 0.15) : (band.value + 0.5) / RIDGE_BANDS;
    gpu.draw(blend.value, active.value, scan, canvas.value.clientHeight || 300);
  }
  if (!still && (pointer.value === null || blend.value !== target || step < 32)) frame = requestAnimationFrame(draw);
}
/** Coalesce pointer, chart, theme and visibility changes into a single frame. */
function schedule(): void {
  if (frame) cancelAnimationFrame(frame);
  frame = 0;
  last = 0;
  if (gpu && visible && !document.hidden) frame = requestAnimationFrame(draw);
}
/** Match display density without allocating an unbounded GPU surface. */
function resize(): void {
  const el = canvas.value;
  if (!el || !gpu) return;
  const scale = Math.min(2, window.devicePixelRatio || 1);
  el.width = Math.min(3200, Math.max(1, Math.round(el.clientWidth * scale)));
  el.height = Math.min(1200, Math.max(1, Math.round(el.clientHeight * scale)));
  schedule();
}
/** Read the active theme rather than hard-coding a light or dark shader. */
function palette(): void {
  gpu?.setPalette({
    ink: readProbe(plot.value, [0.16, 0.12, 0.16]),
    paper: readProbe(paper.value, [1, 1, 1]),
    accent: readProbe(accent.value, [0.86, 0.03, 0.29]),
    gain: readProbe(gain.value, [0.11, 0.5, 0.34]),
    loss: readProbe(loss.value, [0.69, 0.1, 0.25]),
  });
  schedule();
}
/** Keep all profiles interactive after GPU exhaustion or context loss. */
function fallback(): void {
  if (frame) cancelAnimationFrame(frame);
  frame = 0;
  gpu?.dispose();
  gpu = null;
  renderer.value = 'svg';
}
/** Attach fresh buffers when an hourly refresh replaces the same market. */
function initialize(): void {
  fallback();
  if (!canvas.value || !rows.value.length || typeof WebGLRenderingContext === 'undefined') return;
  try {
    gpu = createRidgeRenderer(canvas.value, rows.value);
  } catch {
    // A browser may refuse canvas creation entirely after reaching its context limit.
    return;
  }
  if (!gpu) return;
  renderer.value = 'webgl';
  palette();
  resize();
}
watch([half, active, pointer, () => props.paused], schedule);
watch(
  terrain,
  () => {
    active.value = 0;
    pointer.value = null;
    initialize();
  },
  { flush: 'post' }
);
onMounted(() => {
  if (!plot.value) return;
  motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  motion?.addEventListener?.('change', schedule);
  document.addEventListener('visibilitychange', schedule);
  if (typeof IntersectionObserver !== 'undefined') {
    observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      schedule();
    });
    observer.observe(plot.value);
  } else visible = true;
  if (typeof ResizeObserver !== 'undefined') {
    size = new ResizeObserver(resize);
    size.observe(plot.value);
  }
  theme = new MutationObserver(palette);
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'design-system-theme'] });
  initialize();
});
onBeforeUnmount(() => {
  motion?.removeEventListener?.('change', schedule);
  document.removeEventListener('visibilitychange', schedule);
  observer?.disconnect();
  size?.disconnect();
  theme?.disconnect();
  fallback();
});
</script>
<style scoped lang="scss">
.ridges {
  container-type: inline-size;
  display: grid;
  gap: 16px;
  min-width: 0;
  grid-template-columns: #{'minmax(0, 1fr)'};
}
header,
header div,
.steps,
.steps span,
dl div {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
header {
  flex-wrap: wrap;
}
h3 {
  font-size: 16px;
  font-weight: 800;
  margin: 0;
  letter-spacing: -0.01em;
}
button {
  cursor: pointer;
  border: 0;
  background: none;
  color: var(--q-muted);
  font: 600 12px/1.5 var(--q-mono);
  min-height: 34px;
  &:hover:not(:disabled),
  &[aria-pressed='true'] {
    color: var(--q-ink);
  }
  &:focus-visible {
    outline: 2px solid var(--q-pink);
    outline-offset: 2px;
  }
  &:disabled {
    cursor: default;
    opacity: 0.4;
  }
}
header div {
  gap: 0;
  border-radius: 9px;
  background: var(--q-recess);
  padding: 3px;
  button {
    padding: 5px 12px;
    border-radius: 7px;
    min-height: 30px;
    &[aria-pressed='true'] {
      background: var(--q-surface);
      box-shadow: 0 1px 4px var(--q-dark);
    }
  }
}
.terrain {
  display: grid;
  grid-template-columns: var(--q-rail) #{'minmax(0, 1fr)'};
  gap: 18px;
}
.rail {
  display: flex;
  flex-direction: column;
  justify-content: space-evenly;
  border-inline-end: 1px dashed var(--q-border);
  padding-inline-end: 20px;
  font: 12px/1.45 var(--q-mono);
}
.idea {
  display: grid;
  gap: 6px;
  small {
    font-size: 11px;
    color: var(--q-muted);
    text-transform: uppercase;
    letter-spacing: 0.08em;
  }
  strong {
    font-size: 15px;
  }
}
dl {
  display: grid;
  gap: 10px;
  margin: 14px 0;
  dt {
    color: var(--q-muted);
  }
  dd {
    font-weight: 700;
    margin: 0;
    text-align: end;
  }
}
.steps {
  span {
    flex: 1;
    gap: 3px;
  }
  i {
    display: block;
    flex: 1;
    height: 10px;
    border-radius: 1px;
    background: var(--q-border);
  }
  i.hot {
    background: var(--q-pink);
    height: 16px;
  }
  button {
    display: grid;
    place-items: center;
    min-width: 32px;
    padding: 0;
  }
  svg {
    width: 16px;
    height: 16px;
    stroke: currentColor;
    stroke-width: 1.8;
    fill: none;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
}
.ridge-chart {
  min-width: 0;
  height: clamp(260px, 27cqi, 330px);
  position: relative;
  color: var(--q-ink);
  font: 11px/1.3 var(--q-mono);
  touch-action: pan-y;
  cursor: crosshair;
  &:focus-visible {
    outline: 2px solid var(--q-pink);
    outline-offset: 3px;
  }
  canvas,
  svg {
    display: block;
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
  i {
    position: absolute;
    visibility: hidden;
  }
}
.axis-label {
  position: absolute;
  inset-inline-start: 3.5%;
  top: 3%;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.06em;
}
.axis {
  position: absolute;
  top: 93%;
  left: 3.5%;
  width: 86.5%;
  display: flex;
  justify-content: space-between;
  color: var(--q-muted);
  span {
    width: 0;
    display: flex;
    justify-content: center;
    white-space: nowrap;
  }
}
.bead,
.readout {
  position: absolute;
  left: var(--probe-x);
  top: var(--probe-y);
  pointer-events: none;
}
.bead {
  transform: translate(-50%, -50%);
  width: 11px;
  height: 11px;
  border-radius: 50%;
  background: var(--q-action);
  border: 2px solid var(--q-surface);
  box-shadow:
    0 0 0 1px var(--q-pink),
    0 0 12px var(--q-pink);
  &::before {
    content: '';
    position: absolute;
    inset: -4px;
    border: 1px solid var(--q-pink);
    border-radius: inherit;
  }
}
@media (prefers-reduced-motion: no-preference) {
  .bead::before {
    animation: echo 2.8s ease-out infinite;
    animation-play-state: var(--quant-motion, running);
  }
}
@keyframes echo {
  0% {
    opacity: 0.85;
    transform: scale(0.9);
  }
  65%,
  100% {
    opacity: 0;
    transform: scale(2.2);
  }
}
.readout {
  top: clamp(33px, var(--probe-y), calc(100% - 58px));
  transform: translate(18px, -50%);
  display: grid;
  grid-template-columns: 1fr 60px;
  align-items: center;
  gap: 2px 10px;
  padding: 7px 9px;
  border-radius: 6px;
  border: 1px solid var(--q-border);
  box-shadow: 0 3px 9px var(--q-dark);
  background: var(--q-surface);
  white-space: nowrap;
  &.flip {
    transform: translate(calc(-100% - 18px), -50%);
  }
  span {
    color: var(--q-muted);
  }
}
.spectrum {
  display: flex;
  align-items: end;
  gap: 1px;
  height: 28px;
  grid-column: 2;
  grid-row: 1/3;
  b {
    flex: 1;
    min-height: 1px;
    background: color-mix(in srgb, var(--q-ink) 60%, transparent);
    &.hot {
      background: var(--q-pink);
    }
  }
}
.band {
  fill: var(--q-pink);
  opacity: 0.11;
}
.foot,
.stem,
.hidden-crest,
.ticks,
.guide {
  fill: none;
  stroke: var(--q-pink);
  stroke-width: 1;
  vector-effect: non-scaling-stroke;
}
.foot {
  stroke-width: 3;
}
.hidden-crest {
  stroke-linecap: round;
  stroke-width: 2;
  stroke-dasharray: 0.1 5;
}
.guide {
  stroke-dasharray: 3 5;
  stroke: var(--q-ink);
  opacity: 0.45;
}
.ticks {
  stroke: var(--q-muted);
  opacity: 0.68;
}
.profile {
  stroke: var(--q-muted);
  stroke-width: 1;
  vector-effect: non-scaling-stroke;
}
.profile.hot {
  stroke: var(--q-pink);
  stroke-width: 2;
}
.gain,
.passed {
  color: var(--q-positive);
}
.paper {
  color: var(--q-surface);
}
.loss {
  color: var(--q-negative);
}
.accent {
  color: var(--q-pink);
}
@container (max-width:740px) {
  .terrain {
    grid-template-columns: #{'minmax(0, 1fr)'};
    gap: 4px;
  }
  .rail {
    border: 0;
    padding: 0;
    font-size: 11px;
  }
  .idea {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    justify-content: space-between;
  }
  dl {
    grid-template-columns: 1fr 1.4fr 1fr;
    gap: 7px;
    margin: 10px 0 0;
    div {
      display: grid;
      gap: 3px;
      align-content: start;
    }
    dd {
      text-align: start;
    }
  }
  .steps {
    max-width: 220px;
    width: 100%;
    align-self: center;
  }
  .ridge-chart {
    height: 236px;
    font-size: 10px;
    margin: 42px 6px 0;
  }
  .readout,
  .readout.flip {
    top: -40px;
    left: auto;
    right: 0;
    transform: none;
    background: transparent;
    border: none;
    box-shadow: none;
    padding: 0;
    text-align: right;
  }
  .axis-label {
    top: -40px;
    left: 0;
    max-width: 38%;
    overflow-wrap: anywhere;
  }
}
@container (max-width: 264px) {
  .readout {
    grid-template-columns: auto;
  }
  .spectrum {
    display: none;
  }
}
</style>
