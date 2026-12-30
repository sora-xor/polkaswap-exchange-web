<template>
  <figure
    ref="root"
    class="lattice"
    data-testid="quant-lattice"
    :data-renderer="renderer"
    :class="{ assembled: assembly === 1, scanning, still: reduced || paused }"
    @keydown.esc="clearBin"
  >
    <figcaption class="lattice-rail">
      <div class="lattice-total">
        <span>{{
          t(scanning ? 'bots.quant.progress' : outcomes ? 'bots.research.filters.all' : 'bots.studio.chart.sells')
        }}</span>
        <div class="lattice-dial" dir="ltr">
          <svg viewBox="-22 -22 164 164" aria-hidden="true">
            <circle class="scale" cx="60" cy="60" r="81" pathLength="60" stroke-dasharray=".25 .75" />
            <g v-if="!scanning" class="dial-sample" :stroke-width="seats.diameter" stroke-linecap="round">
              <path class="track" :d="seats.path" />
              <path
                v-for="(d, index) in arcs"
                :key="index"
                :d="d"
                :class="[tone(index), { muted: inspected !== null && inspected !== index }]"
              />
            </g>
            <g transform="rotate(-90 60 60)">
              <circle class="track" cx="60" cy="60" r="48" />
              <circle
                v-if="scanning"
                class="sweep"
                :class="{ waiting: fraction === null }"
                cx="60"
                cy="60"
                r="48"
                pathLength="1"
                :stroke-dasharray="(fraction ?? 0.23) + ' 1'"
              />
              <circle
                v-for="segment in dial"
                :key="segment.tone"
                :class="segment.tone"
                cx="60"
                cy="60"
                r="48"
                pathLength="1"
                :stroke-dasharray="segment.size + ' 1'"
                :stroke-dashoffset="-segment.start"
              />
              <g v-if="landed && !complete" :transform="`rotate(${(360 * landed) / drops.length} 60 60)`">
                <circle cx="108" cy="60" r="8" class="dial-glow" />
                <circle cx="108" cy="60" r="4.5" class="dial-tip" />
              </g>
            </g>
          </svg>
          <div v-if="inspected !== null" class="dial-range" :class="tone(inspected)">
            <strong>{{ number.format(counts[inspected]) }}</strong>
            <small>{{ BINS[inspected] }}</small>
          </div>
          <strong class="sample-total">{{
            scanning ? (fraction === null ? '…' : share.format(fraction)) : number.format(drops.length)
          }}</strong>
        </div>
      </div>
      <dl v-if="scanning" class="scan-metrics">
        <div>
          <dt>{{ t('bots.lab.market') }}</dt>
          <dd>{{ progress?.market || '—' }}</dd>
        </div>
        <div>
          <dt>{{ t('bots.discovery.candidates') }}</dt>
          <dd>{{ progress ? number.format(progress.candidates) : '—' }}</dd>
        </div>
        <div>
          <dt>{{ t('bots.research.title') }}</dt>
          <dd>{{ progress ? number.format(progress.backtests) : '—' }}</dd>
        </div>
      </dl>
      <dl v-else class="lattice-results">
        <div v-for="row in breakdown" :key="row.tone" :class="row.tone" :style="{ '--share': row.share }">
          <dt>{{ row.label }}</dt>
          <dd>{{ row.count }}</dd>
        </div>
      </dl>
      <div v-if="drops.length && !scanning" class="lattice-playback" :class="{ interactive: canReplay }">
        <div class="lattice-controls">
          <button v-if="canReplay" type="button" data-testid="lattice-play" @click="toggle">
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path v-if="complete" d="M3 4v5h5 M3 9a7 7 0 1 1 1.3 5" />
              <path v-else-if="frozen" d="M6 3 16 10 6 17Z" />
              <path v-else d="M7 4v12 M13 4v12" />
            </svg>
            <span class="play-label">{{
              t(complete ? 'bots.playground.replay' : frozen ? 'bots.research.play' : 'bots.pause')
            }}</span>
          </button>
          <button
            v-if="canReplay && !complete"
            class="lattice-finish"
            type="button"
            data-testid="lattice-finish"
            :title="t('bots.tradeFlow.finish')"
            :aria-label="t('bots.tradeFlow.finish')"
            @click="finish"
          >
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="M3 16v-4 M6.5 16V8 M10 16V3 M13.5 16V6 M17 16v-6" />
            </svg>
          </button>
          <svg v-if="canReplay && complete" class="lattice-done" viewBox="0 0 20 20" aria-hidden="true">
            <path d="m3 10 5 5 9-10" />
          </svg>
          <span class="lattice-landed" data-testid="lattice-landed">{{ landing }}</span>
        </div>
        <div class="lattice-progress" dir="ltr">
          <div class="meter" aria-hidden="true">
            <i class="negative" :style="{ flexGrow: losses }" />
            <i class="pearl" :style="{ flexGrow: counts[ZERO] }" />
            <i class="positive" :style="{ flexGrow: gains }" />
            <i class="pending" :style="{ flexGrow: drops.length - landed }" />
          </div>
          <input
            v-if="canReplay"
            type="range"
            min="0"
            :max="drops.length"
            :value="landed"
            data-testid="lattice-seek"
            :aria-label="t('bots.playground.replay')"
            :aria-valuetext="landing"
            @input="seek"
          />
        </div>
      </div>
    </figcaption>

    <div
      ref="stage"
      class="lattice-board"
      dir="ltr"
      @touchstart.passive="startSlide"
      @touchmove.passive="slide"
      @touchend="finishSlide"
      @touchcancel="cancelSlide"
    >
      <div class="lattice-field" :style="{ height: height + 'px', '--rise': assembly }">
        <span ref="probeInk" class="lattice-probe" />
        <span ref="probeNegative" class="lattice-probe negative" />
        <span ref="probePositive" class="lattice-probe positive" />
        <span ref="probePearl" class="lattice-probe pearl" />
        <span ref="probeAccent" class="lattice-probe accent" />
        <span ref="probeSurface" class="lattice-probe surface" />
        <div class="lattice-wells" aria-hidden="true">
          <i
            v-for="(count, i) in counts"
            :key="i"
            :class="[tone(i), { selected: inspected === i }]"
            :style="{ '--level': count / peak }"
          />
        </div>
        <div v-if="assembly" class="lattice-columns" aria-hidden="true">
          <div
            v-for="(count, index) in counts"
            :key="index"
            :class="[tone(index), { muted: inspected !== null && inspected !== index }]"
          >
            <i v-if="count" :style="{ height: (count / peak) * 100 + '%' }">
              <b v-if="inspected !== index">{{ share.format(count / landed) }}</b>
            </i>
          </div>
        </div>
        <canvas v-show="renderer === 'canvas'" ref="canvas" aria-hidden="true" />
        <canvas v-show="renderer === 'webgl'" ref="webgl" aria-hidden="true" @webglcontextlost="fallback" />
        <span class="zone negative">
          {{ t('bots.research.loss') }}
          <strong v-if="landed && !scanning">{{ share.format(losses / landed) }}</strong>
        </span>
        <span class="zone positive">
          {{ t('bots.research.profit') }}
          <strong v-if="landed && !scanning">{{ share.format(gains / landed) }}</strong>
        </span>
        <span v-if="assembly" class="zone pearl">
          {{ t('bots.insights.breakEven') }}
          <strong>{{ share.format(counts[ZERO] / landed) }}</strong>
        </span>
        <div
          v-if="inspected !== null"
          class="lattice-readout"
          data-testid="lattice-readout"
          aria-hidden="true"
          :class="tone(inspected)"
          :style="{
            '--position': ((inspected + 0.5) / BINS.length) * 100 + '%',
            '--top': ((height - headroom) * counts[inspected]) / peak + 'px',
          }"
        >
          <b>{{ share.format(counts[inspected] / landed) }}</b>
          <span>{{ BINS[inspected] }}</span>
        </div>
      </div>
      <ol class="lattice-bins" :style="{ '--field': height - 65 + 'px' }">
        <li v-for="(label, index) in BINS" :key="label" :class="tone(index)">
          <button
            type="button"
            :disabled="scanning || !landed"
            :aria-pressed="pinned === index"
            :aria-label="
              landed ? [label, number.format(counts[index]), share.format(counts[index] / landed)].join(' · ') : label
            "
            :class="{ selected: inspected === index }"
            @pointerenter="hovered = $event.pointerType === 'touch' ? null : index"
            @pointerleave="hovered = null"
            @focus="focused = index"
            @blur="focused = null"
            @click="pinBin(index, $event)"
          >
            <strong>{{ scanning ? '—' : counts[index] }}</strong>
            <span>{{ label }}</span>
          </button>
        </li>
      </ol>
      <div class="lattice-ruler" aria-hidden="true">
        <span v-for="tick in TICKS" :key="tick.value" :style="{ left: tick.x + '%' }">{{ tick.value }}</span>
      </div>
    </div>
  </figure>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useTranslation } from '@/composables/useTranslation';
import { cssColor, readProbe, type Rgb } from './studio/studio-colors';
import { drawScanner } from '@/features/bot-trading/quant-scanner';
import type { QuantFill, QuantProgress } from '@/features/bot-trading/quant-loop';

defineOptions({ name: 'QuantLattice' });

/**
 * Each ball represents either a simulated sale after fees or one candidate's second-half
 * screening result. Paths illustrate known bins, never a random prediction. Keep zeros
 * separate so inactive candidates don't count as winners or losses.
 */
const props = defineProps<{
  fills: QuantFill[];
  /** Alternative distribution of screening estimates, in percentage points. */
  outcomes?: readonly number[];
  locale?: string;
  scanning?: boolean;
  progress?: QuantProgress | null;
  paused?: boolean;
}>();
const emit = defineEmits<{ highlight: [selection: { label: string; rows: readonly number[] } | null] }>();
const { t } = useTranslation();
const number = computed(() => new Intl.NumberFormat(props.locale));
const share = computed(() => new Intl.NumberFormat(props.locale, { style: 'percent', maximumFractionDigits: 1 }));
const fraction = computed(() => {
  const p = props.progress;
  return p && p.total > 0 && p.completed >= 0 && p.completed <= p.total ? p.completed / p.total : null;
});
const BINS = ['≤ −20%', '−20…−10%', '−10…−5%', '−5…0%', '0%', '0…5%', '5…10%', '10…20%', '≥ 20%'];
const ROWS = BINS.length - 1;
const ZERO = ROWS / 2;
// On narrow screens label shared thresholds once, directly below the bin walls.
const TICKS = ['−20%', '−10%', '−5%', '0%', '5%', '10%', '20%'].map((value, index) => ({
  value,
  x: 50 + ((index - 3) * 100) / BINS.length + (Math.sign(index - 3) * 50) / BINS.length,
}));
const height = ref(250);
const firstPeg = 20;
const launch = 0.08;
const lastPeg = 0.8;
const flightMs = 1150;
const assemblyMs = 940;
const headroom = 108;
const assembly = ref(0);
const root = ref<HTMLElement | null>(null);
const stage = ref<HTMLElement | null>(null);
const canvas = ref<HTMLCanvasElement | null>(null);
const webgl = ref<HTMLCanvasElement | null>(null);
const renderer = ref<'webgl' | 'canvas' | 'static'>('static');
const probeInk = ref<HTMLElement | null>(null);
const probeNegative = ref<HTMLElement | null>(null);
const probePositive = ref<HTMLElement | null>(null);
const probePearl = ref<HTMLElement | null>(null);
const probeAccent = ref<HTMLElement | null>(null);
const probeSurface = ref<HTMLElement | null>(null);
let accent: Rgb = [0.95, 0.05, 0.45];
let surface: Rgb = [1, 0.99, 1];
let ink: Rgb = [0.12, 0.1, 0.12];
let loss: Rgb = [0.7, 0.13, 0.23];
let profit: Rgb = [0.1, 0.5, 0.35];
let pearl: Rgb = [0.32, 0.24, 0.46];

/** Keep the centre column distinct from both signed outcomes. */
function tone(index: number): string {
  return index < ZERO ? 'negative' : index > ZERO ? 'positive' : 'pearl';
}

/** Resolve a signed percentage to a bucket. Thresholds belong to the more extreme bucket. */
function bucket(value: number): number {
  const magnitude = Math.abs(value);
  const distance = magnitude >= 20 ? 4 : magnitude >= 10 ? 3 : magnitude >= 5 ? 2 : 1;
  return ZERO + Math.sign(value) * distance;
}

/** Stable bounce order makes replays repeatable without changing the landing column. */
function hash(text: string, salt: number): number {
  let value = 2166136261 ^ salt;
  for (let index = 0; index < text.length; index++) value = Math.imul(value ^ text.charCodeAt(index), 16777619);
  // Scramble the high bits too. Consecutive trial identifiers otherwise favour the same deflections.
  value = Math.imul(value ^ (value >>> 16), 0x85ebca6b);
  value = Math.imul(value ^ (value >>> 13), 0xc2b2ae35);
  return ((value ^ (value >>> 16)) >>> 0) / 4294967296;
}

/** Keep the exact count of right deflections while varying path, speed and bounce height. */
function bounces(key: string, bin: number) {
  const order = Array.from({ length: ROWS }, (_, index) => ({ index, rank: hash(key, index) })).sort(
    (a, b) => a.rank - b.rank
  );
  const rights = new Set(order.slice(0, bin).map((item) => item.index));
  let offset = 0;
  return Array.from({ length: ROWS }, (_, row) => {
    const jitter = !row || row === ROWS - 1 ? 0 : (hash(key, row + ROWS) - 0.5) * 0.4;
    const at = launch + ((row + jitter) / (ROWS - 1)) * (lastPeg - launch);
    const peg = { offset, at, lift: 34 + 20 * hash(key, row + ROWS * 2) };
    offset += rights.has(row) ? 0.5 : -0.5;
    return peg;
  });
}

const drops = computed(() => {
  const sample =
    props.outcomes?.map((value, row) => ({ value, key: 'trial-' + row, row })) ??
    props.fills
      .map((fill, row) => ({ fill, row }))
      .filter(({ fill }) => fill.side === 'sell')
      .map(({ fill, row }, i) => ({
        row,
        value: /^-?\d+(?:\.\d+)?$/.test(fill.pnlPercent) ? Number(fill.pnlPercent) : NaN,
        key: fill.timestamp + '-' + i,
      }));
  // Fixed-parameter tests have no time order. Interleave adjacent groups for a representative replay.
  // Simulated sales always retain the order in which they happened.
  if (props.outcomes) sample.sort((a, b) => hash(a.key, 91) - hash(b.key, 91));
  const slots = BINS.map(() => 0);
  return sample
    .filter(({ value }) => Number.isFinite(value))
    .map(({ value, key, row }) => {
      const bin = bucket(value);
      return { key, bin, row, slot: slots[bin]++, path: bounces(key, bin) };
    });
});
/** Final geometry is available on the first frame even when reduced motion skips the replay. */
const totals = computed(() => {
  const bins = BINS.map(() => 0);
  for (const drop of drops.value) bins[drop.bin]++;
  return bins;
});
const peak = computed(() => Math.max(1, ...totals.value));
const landed = ref(0);
const counts = computed(() => {
  const bins = BINS.map(() => 0);
  const sample = drops.value;
  const end = Math.min(landed.value, sample.length);
  for (let i = 0; i < end; i++) bins[sample[i].bin]++;
  return bins;
});
const losses = computed(() => counts.value.slice(0, ZERO).reduce((sum, n) => n + sum, 0));
const gains = computed(() => landed.value - losses.value - counts.value[ZERO]);
/** The three bars compare landed results only, matching the percentages on the board. */
const breakdown = computed(() => {
  const total = landed.value || 1;
  return [
    { tone: 'negative', label: t('bots.research.loss'), count: losses.value },
    { tone: 'pearl', label: t('bots.insights.breakEven'), count: counts.value[ZERO] },
    { tone: 'positive', label: t('bots.research.profit'), count: gains.value },
  ].map((row) => ({ ...row, share: row.count / total }));
});
/** Circle segments share one denominator. The unfilled part is still airborne or queued. */
const dial = computed(() => {
  const total = drops.value.length || 1;
  return [
    { tone: 'negative', start: 0, size: losses.value / total },
    { tone: 'pearl', start: losses.value / total, size: counts.value[ZERO] / total },
    { tone: 'positive', start: (landed.value - gains.value) / total, size: gains.value / total },
  ];
});
/** Arrange a radial dot per result, filling each spoke outwards before moving clockwise.
 * Cache geometry so new landings only split the path at the nine bin boundaries.
 */
const seats = computed(() => {
  const total = drops.value.length;
  const rings = Math.max(1, Math.ceil(total / 106));
  const spokes = Math.ceil(total / rings);
  const diameter = Math.min(6, 20 / rings, 285 / spokes);
  const offsets = [0];
  let path = '';
  for (let i = 0; i < total; i++) {
    const angle = ((Math.floor(i / rings) + 0.5) * 2 * Math.PI) / spokes;
    const radius = 54 + (((i % rings) + 0.5) * 24) / rings;
    const x = (60 + radius * Math.sin(angle)).toFixed(2);
    const y = (60 - radius * Math.cos(angle)).toFixed(2);
    path += `M${x} ${y}h.01`;
    offsets.push(path.length);
  }
  return { diameter, path, offsets };
});
const arcs = computed(() => {
  const { path, offsets } = seats.value;
  let start = 0;
  return counts.value.map((count) => {
    const end = start + count;
    const segment = path.slice(offsets[start], offsets[end]);
    start = end;
    return segment;
  });
});
const hovered = ref<number | null>(null);
const focused = ref<number | null>(null);
const pinned = ref<number | null>(null);
const sliding = ref<number | null>(null);
let origin: { x: number; y: number; left: number; width: number } | null = null;
const inspected = computed(() =>
  landed.value && !props.scanning ? (sliding.value ?? pinned.value ?? hovered.value ?? focused.value) : null
);

/** Leave a tap to the bin button and a vertical gesture to the page scroller. */
function startSlide(event: TouchEvent): void {
  cancelSlide();
  if (event.touches.length !== 1 || !landed.value || props.scanning) return;
  const rect = stage.value?.getBoundingClientRect();
  if (!rect?.width) return;
  const touch = event.touches[0];
  origin = { x: touch.clientX, y: touch.clientY, left: rect.left, width: rect.width };
}

/** Preview only the column beneath the finger. The linked chart keeps its selection until release. */
function slide(event: TouchEvent): void {
  if (!origin || event.touches.length !== 1) return;
  const { clientX, clientY } = event.touches[0];
  if (sliding.value === null) {
    const dx = Math.abs(clientX - origin.x);
    const dy = Math.abs(clientY - origin.y);
    if (Math.max(dx, dy) < 8) return;
    if (dy >= dx) return cancelSlide();
  }
  const index = Math.floor(((clientX - origin.left) / origin.width) * BINS.length);
  sliding.value = Math.max(0, Math.min(BINS.length - 1, index));
}

/** Suppress the synthesized tap after a drag so its starting bin cannot replace the final one. */
function finishSlide(event: TouchEvent): void {
  if (sliding.value !== null && !event.touches.length && landed.value) {
    if (event.cancelable) event.preventDefault();
    pinned.value = sliding.value;
  }
  cancelSlide();
}

/** A cancelled swipe or pinch must preserve the last deliberate choice. */
function cancelSlide(): void {
  origin = null;
  sliding.value = null;
}

/** Release the inspection when the user dismisses it or the sample changes. */
function clearBin(): void {
  cancelSlide();
  pinned.value = hovered.value = focused.value = null;
}
defineExpose({ clearBin });

/** Link only landed results to their original atlas rows or receipts, before sorting and filtering. */
const pinnedCount = computed(() => (pinned.value === null ? 0 : counts.value[pinned.value]));
watch([pinned, pinnedCount, drops], ([index, count]) => {
  if (index === null || !count) {
    emit('highlight', null);
    return;
  }
  const rows = drops.value.filter((drop) => drop.bin === index && drop.slot < count).map((drop) => drop.row);
  emit('highlight', { label: BINS[index], rows });
});

/** Keep Escape local to the board even in browsers that don't focus buttons on click. */
function pinBin(index: number, event: MouseEvent): void {
  if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus({ preventScroll: true });
  if (pinned.value === index) clearBin();
  else pinned.value = index;
}
const complete = computed(() => landed.value === drops.value.length);
const frozen = ref(false);
const reduced = ref(false);
const canReplay = computed(() => !reduced.value && !props.paused && renderer.value !== 'static');
const landing = computed(() => t('bots.tradeFlow.landing', { landed: landed.value, total: drops.value.length }));
const delay = computed(() => Math.min(240, 14500 / Math.max(drops.value.length - 1, 1)));
const lastLanding = computed(() => flightMs + delay.value * Math.max(0, drops.value.length - 1));

// The fourth component of a point selects its material in the single sprite pass.
const material = { bead: 0, ring: 1, peg: 2, orb: 3, trail: 4 } as const;
type Material = keyof typeof material;
/** One packed WebGL point per peg, ball or trail sample, all submitted in one draw. */
type Points = {
  draw: (vertices: Float32Array, ratio: number) => void;
  dispose: () => void;
};
/** Build an antialiased, premultiplied sprite pass and release GPU resources on unmount. */
function createPoints(target: HTMLCanvasElement): Points | null {
  const gl = target.getContext('webgl', { alpha: true, antialias: false, depth: false });
  if (!gl) return null;
  const program = gl.createProgram();
  if (!program) return null;
  const attach = (type: number, code: string) => {
    const shader = gl.createShader(type);
    if (!shader) return;
    gl.shaderSource(shader, code);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  };
  attach(
    gl.VERTEX_SHADER,
    `
    attribute vec4 point;
    attribute vec4 tint;
    uniform vec3 view;
    varying lowp vec4 colour;
    varying mediump vec3 sprite;
    void main(){
      gl_Position = vec4(point.xy / view.xy * vec2(2., -2.) + vec2(-1., 1.), 0., 1.);
      float radius = point.z * view.z;
      // Include the contact shadow in the moving ball and peg sprites.
      float spread = point.w > 1.5 && point.w < 3.5 ? 2.15 : 1.;
      gl_PointSize = 2. * radius * spread + 2.;
      sprite = vec3(radius, point.w, gl_PointSize * .5);
      colour = tint;
    }`
  );
  attach(
    gl.FRAGMENT_SHADER,
    `
    precision mediump float;
    varying lowp vec4 colour;
    varying mediump vec3 sprite;
    void main(){
      vec2 p = (gl_PointCoord * 2. - 1.) * sprite.z;
      float d = length(p);
      float edge = d - sprite.x;
      float alpha = 1. - smoothstep(-.7, .7, edge);
      vec3 rgb = colour.rgb;
      float shadow = 0.;
      if (sprite.y > 3.5) {
        alpha *= 1. - smoothstep(0., 1., d / sprite.x);
      } else if (sprite.y > .5 && sprite.y < 1.5) {
        alpha *= smoothstep(-2.1, -.8, edge);
      } else {
        vec2 xy = p / sprite.x;
        vec3 n = vec3(xy, sqrt(max(0., 1. - dot(xy, xy))));
        float light = dot(n, vec3(-.44, -.6, .67));
        float rim = 1. - n.z;
        if (sprite.y > 1.5) {
          shadow = .32 * (1. - smoothstep(.45, 1.56, length(xy - vec2(.22, .48))));
          if (sprite.y < 2.5) {
            // Bevelled metal pin with a narrow reflective collar.
            float collar = smoothstep(.6, .82, length(xy));
            rgb = mix(rgb, vec3(1.), .22 + .52 * max(0., light));
            rgb *= .72 + .26 * light;
            rgb += collar * (.18 - .58 * light);
          } else {
            // Coloured glass with a dark rim, a softbox, and a refracted lower crescent.
            float lens = smoothstep(.05, .95, n.y - .15 * n.x);
            float softbox = 1. - smoothstep(.08, .47, length((xy + vec2(.26,.45)) * vec2(.81, 1.5)));
            float glint = 1. - smoothstep(.02, .20, length(xy - vec2(.35,-.32)));
            rgb = mix(rgb * (.89 + .25 * light), vec3(1.), .14 * max(0., light));
            rgb += lens * (1. - smoothstep(.7, 1., length(xy))) * (.28 + .19 * rgb);
            rgb = mix(rgb * (1. - .57 * rim), vec3(1.), clamp(softbox + .76 * glint, 0., 1.));
          }
        } else {
          rgb *= .89 + .21 * light;
        }
      }
      gl_FragColor = vec4(rgb * alpha, alpha + shadow * (1. - alpha)) * colour.a;
    }`
  );
  gl.linkProgram(program);
  const buffer = gl.getProgramParameter(program, gl.LINK_STATUS) && gl.createBuffer();
  if (!buffer) {
    gl.deleteProgram(program);
    return null;
  }
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  for (const [name, size, offset] of [
    ['point', 4, 0],
    ['tint', 4, 16],
  ] as const) {
    const location = gl.getAttribLocation(program, name);
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, size, gl.FLOAT, false, 32, offset);
  }
  const view = gl.getUniformLocation(program, 'view');
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  return {
    draw(vertices, ratio) {
      gl.viewport(0, 0, target.width, target.height);
      gl.uniform3f(view, target.width / ratio, target.height / ratio, ratio);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.DYNAMIC_DRAW);
      gl.drawArrays(gl.POINTS, 0, vertices.length / 8);
    },
    dispose() {
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
    },
  };
}

let width = 0;
let rowSpacing = 20;
let pegRadius = 3;
let ratio = 1;
let frame = 0;
let previous: number | null = null;
let elapsed = 0;
let scanTime: number | null = null;
let visible = false;
let gpu: Points | null = null;
let context: CanvasRenderingContext2D | null = null;
let vertices = new Float32Array(1024 * 8);
let used = 0;
let resize: ResizeObserver | null = null;
let intersection: IntersectionObserver | null = null;
let theme: MutationObserver | null = null;
let motionQuery: MediaQueryList | null = null;

/** Both backends consume the same geometry. Reuse the GPU staging buffer between frames. */
function dot(x: number, y: number, radius: number, color: Rgb, opacity: number, kind: Material = 'bead'): void {
  if (gpu) {
    if (used === vertices.length) {
      const larger = new Float32Array(used * 2);
      larger.set(vertices);
      vertices = larger;
    }
    vertices[used++] = x;
    vertices[used++] = y;
    vertices[used++] = radius;
    vertices[used++] = material[kind];
    vertices[used++] = color[0];
    vertices[used++] = color[1];
    vertices[used++] = color[2];
    vertices[used++] = opacity;
  } else if (context) {
    context.beginPath();
    context.arc(x, y, radius, 0, 2 * Math.PI);
    if (kind === 'ring') {
      context.strokeStyle = cssColor(color, opacity);
      context.stroke();
    } else {
      const paint = cssColor(color, opacity);
      if (kind === 'trail' && context.createRadialGradient) {
        const brush = context.createRadialGradient(x, y, 0, x, y, radius);
        brush.addColorStop(0, paint);
        brush.addColorStop(1, cssColor(color, 0));
        context.fillStyle = brush;
      } else if ((kind === 'peg' || kind === 'orb') && context.createRadialGradient) {
        const brush = context.createRadialGradient(x - radius * 0.3, y - radius * 0.45, 0, x, y, radius);
        brush.addColorStop(0, cssColor([1, 1, 1], opacity));
        brush.addColorStop(0.32, paint);
        brush.addColorStop(0.92, paint);
        brush.addColorStop(1, cssColor(ink, opacity));
        context.fillStyle = brush;
      } else context.fillStyle = paint;
      context.fill();
    }
  }
}

/** Fit the densest bin without overwriting adjacent columns or hiding thin tails. */
function packing(spacing: number) {
  const inside = Math.max(1, spacing - 4);
  // Stack sparse results vertically so three sales are visibly higher than one even on a wide board.
  const columns = Math.min(Math.ceil(peak.value / 5), Math.ceil(Math.sqrt((peak.value * inside) / 62)));
  const step = Math.min(11, inside / columns, 62 / Math.ceil(peak.value / columns));
  return { columns, step };
}

/** Give each bin the same linear count scale, with one bead per observation inside its column. */
function histogram(spacing: number) {
  const span = spacing * 0.78;
  const rise = height.value - headroom;
  const columns = peak.value <= 12 ? 1 : Math.ceil(Math.sqrt((peak.value * span) / rise));
  const pitch = Math.min(span / columns, rise / Math.ceil(peak.value / columns));
  return { columns, pitch, rise, radius: Math.min(8, pitch * 0.4) };
}

/** Gravity brings each ball onto the peg tops. After the last deflection it lands on its own stack. */
function flight(path: ReturnType<typeof bounces>, time: number, spacing: number, radius: number, x: number, y: number) {
  const top = firstPeg - pegRadius - radius;
  if (time < launch) {
    const t = time / launch;
    return { x: width / 2, y: -radius + (top + radius) * t * t, row: -1 };
  }
  let row = 0;
  while (row + 1 < path.length && time >= path[row + 1].at) row++;
  const peg = path[row];
  const next = path[row + 1];
  const t = (time - peg.at) / ((next?.at ?? 1) - peg.at);
  const fromX = width / 2 + peg.offset * spacing;
  const fromY = top + row * rowSpacing;
  const toX = next ? width / 2 + next.offset * spacing : x;
  const toY = next ? fromY + rowSpacing : y;
  const arc = next ? peg.lift : toY - fromY + 30;
  return { x: fromX + t * (toX - fromX), y: fromY + t * (toY - fromY) - arc * t * (1 - t), row };
}

/** Advance only while visible. Settled points stay painted until the underlying bins change. */
function draw(time: number): void {
  frame = 0;
  if (!width) return;
  if (!gpu && !context) {
    landed.value = drops.value.length;
    assembly.value = landed.value ? 1 : 0;
    return;
  }
  const still = reduced.value || props.paused;
  const playing = visible && !document.hidden && !still && !frozen.value;
  if (playing && previous !== null) elapsed += Math.max(0, time - previous);
  previous = playing ? time : null;
  context?.clearRect(0, 0, width, height.value);
  used = 0;
  const spacing = width / BINS.length;
  const scanning = props.scanning && !drops.value.length;
  if (scanning) scanTime = elapsed;
  else if (!drops.value.length || still || elapsed >= 480) scanTime = null;
  const transition = scanning ? 0 : scanTime === null ? 1 : elapsed / 480;
  if (scanTime !== null) {
    drawScanner(
      width,
      height.value,
      (scanTime + (scanning ? 0 : elapsed)) / 1000,
      transition,
      { ink, accent, violet: pearl, surface },
      dot
    );
  }
  const progress =
    still || (frozen.value && complete.value) || assembly.value === 1
      ? 1
      : Math.max(0, Math.min(1, (elapsed - lastLanding.value) / assemblyMs));
  const expanded = !scanning && drops.value.length > 1;
  const lift = expanded ? progress * progress * (3 - 2 * progress) : 0;
  assembly.value = lift;
  const focus = inspected.value;
  const pinAlpha = transition * Math.max(0, 1 - 3 * lift);
  for (let row = 0; row < ROWS && pinAlpha; row++) {
    for (let peg = 0; peg <= row; peg++) {
      const x = width / 2 + (peg - row / 2) * spacing;
      const y = firstPeg + row * rowSpacing;
      dot(x, y, pegRadius, ink, 0.87 * pinAlpha, 'peg');
    }
  }
  const { columns, step } = packing(spacing);
  const chart = lift ? histogram(spacing) : null;
  const clock = still || complete.value ? Infinity : elapsed;
  // A sparse sale replay can carry longer trails than a full candidate screen.
  const interval = delay.value;
  const dense = interval < 50;
  const radius = Math.min(dense ? 5.5 : 6.5, spacing / 6);
  let finished = 0;
  // Only one illustrative path is ever shown, even for a bin with hundreds of results.
  let example: { path: ReturnType<typeof bounces>; x: number; y: number; color: Rgb } | undefined;
  for (const [index, drop] of drops.value.entries()) {
    const local = (clock - index * interval) / flightMs;
    if (local <= 0) break;
    const column = drop.slot % columns;
    const offset = column === 0 ? 0 : Math.ceil(column / 2) * (column % 2 ? 1 : -1);
    const x = (drop.bin + 0.5) * spacing + (offset - (columns % 2 ? 0 : 0.5)) * step;
    const y = height.value - 4 - (Math.floor(drop.slot / columns) + 0.5) * step;
    const color = drop.bin < ZERO ? loss : drop.bin > ZERO ? profit : pearl;
    const opacity = focus === null || focus === drop.bin ? 1 : 0.17;
    if (local >= 1) {
      finished++;
      if (chart) {
        const column = drop.slot % chart.columns;
        const layer = Math.floor(drop.slot / chart.columns);
        const count = totals.value[drop.bin];
        const layerWidth = Math.min(chart.columns, count - layer * chart.columns);
        const dx = (column - (layerWidth - 1) / 2) * chart.pitch;
        const level = ((layer + 0.5) * count) / Math.ceil(count / chart.columns);
        const targetX = (drop.bin + 0.5) * spacing + dx;
        const targetY = height.value - 4 - ((chart.rise - 4) * level) / peak.value;
        // A short ripple through each row reveals the distribution from the centre out.
        const phase =
          lift + lift * (1 - lift) * (0.8 - Math.abs(drop.bin - ZERO) * 0.28 - (column * 0.6) / chart.columns);
        const radiusLimit = ((chart.rise - 4) * count) / Math.ceil(count / chart.columns) / peak.value;
        const size = step * 0.43 + phase * (Math.min(chart.radius, Math.max(1, radiusLimit * 0.46)) - step * 0.43);
        dot(x + phase * (targetX - x), y + phase * (targetY - y), size, color, opacity, size >= 3 ? 'orb' : 'bead');
      } else {
        if (drop.bin === focus && !example) example = { path: drop.path, x, y, color };
        dot(x, y, step * 0.43, color, opacity);
      }
      continue;
    }
    const ball = flight(drop.path, local, spacing, radius, x, y);
    const peg = drop.path[ball.row];
    if (peg) {
      const impact = 1 - (local - peg.at) / 0.09;
      if (impact > 0) {
        const px = width / 2 + peg.offset * spacing;
        const py = firstPeg + rowSpacing * ball.row;
        dot(px, py, 5 * pegRadius, color, 0.22 * impact * opacity, 'trail');
        dot(px, py, pegRadius + 11 * (1 - impact), color, 0.5 * impact * opacity, 'ring');
        dot(px, py, pegRadius + 1.5 * impact, color, opacity, 'peg');
      }
    }
    const length = dense ? 6 : 9;
    for (let i = length; i > 0; i--) {
      const tail = local - i * 0.006;
      if (tail < 0) continue;
      const point = flight(drop.path, tail, spacing, radius, x, y);
      const weight = 1 - i / (length + 1);
      dot(point.x, point.y, radius * (0.4 + weight * 0.62), color, opacity * weight * 0.56, 'trail');
    }
    const size = radius + (step * 0.43 - radius) * Math.max(0, (local - lastPeg) / (1 - lastPeg));
    dot(ball.x, ball.y, size, color, opacity, 'orb');
  }
  if (example) {
    const { path, x, y, color } = example;
    for (let i = 0; i < 180; i++) {
      const point = flight(path, i / 180, spacing, radius, x, y);
      dot(point.x, point.y, 1.35, color, 0.78);
    }
    path.forEach((peg, i) => {
      dot(width / 2 + peg.offset * spacing, firstPeg + i * rowSpacing, pegRadius + 1.5, color, 1, 'orb');
    });
  }
  landed.value = finished;
  gpu?.draw(vertices.subarray(0, used), ratio);
  if (playing && (scanning || !complete.value || (expanded && lift < 1))) frame = requestAnimationFrame(draw);
}

/** Skip the remaining flights while preserving the short transition into the final distribution. */
function finish(): void {
  scanTime = null;
  elapsed = lastLanding.value;
  previous = null;
  frozen.value = false;
  landed.value = drops.value.length;
  repaint();
}

/** Stop just after the requested landing, between consecutive drops even at the fastest cadence. */
function seek(event: Event): void {
  const target = (event.currentTarget as HTMLInputElement).valueAsNumber;
  if (!Number.isInteger(target) || target < 0 || target > drops.value.length) return;
  scanTime = null;
  frozen.value = true;
  previous = null;
  assembly.value = 0;
  elapsed = target ? flightMs + (target - 1) * delay.value + Math.min(1, delay.value / 2) : 0;
  landed.value = target;
  repaint();
}

/** Pause the current drop, resume it, or explicitly start another replay of the same evidence. */
function toggle(): void {
  if (complete.value) {
    clearBin();
    assembly.value = 0;
    landed.value = 0;
    elapsed = 0;
    frozen.value = false;
  } else frozen.value = !frozen.value;
  previous = null;
  repaint();
}

/** Read the theme once per change rather than causing layout work on every animation frame. */
function readColors(): void {
  ink = readProbe(probeInk.value, ink);
  loss = readProbe(probeNegative.value, loss);
  profit = readProbe(probePositive.value, profit);
  pearl = readProbe(probePearl.value, pearl);
  accent = readProbe(probeAccent.value, accent);
  surface = readProbe(probeSurface.value, surface);
}

/** Never clear the bitmap on a redundant resize. */
function size(): void {
  const element = gpu ? webgl.value : canvas.value;
  const nextWidth = stage.value?.clientWidth;
  if (!element || !nextWidth) return;
  const nextRatio = Math.min(2, window.devicePixelRatio || 1);
  const pixelsWide = Math.round(nextWidth * nextRatio);
  // Give wide boards taller arcs, keeping the histogram clear of the last row of pins.
  const nextHeight = Math.round(Math.min(308, Math.max(250, nextWidth * 0.38)));
  const pixelsHigh = Math.round(nextHeight * nextRatio);
  if (width === nextWidth && element.width === pixelsWide && element.height === pixelsHigh && ratio === nextRatio)
    return;
  width = nextWidth;
  height.value = nextHeight;
  rowSpacing = (nextHeight - 110) / (ROWS - 1);
  pegRadius = Math.min(4.1, Math.max(2.6, width / 165));
  ratio = nextRatio;
  if (element.width !== pixelsWide) element.width = pixelsWide;
  if (element.height !== pixelsHigh) element.height = pixelsHigh;
  context?.setTransform(ratio, 0, 0, ratio, 0, 0);
  repaint();
}

/** Preserve the timeline on GPU context loss. Counts remain available even without Canvas2D. */
function fallback(): void {
  gpu?.dispose();
  gpu = null;
  context = canvas.value?.getContext('2d') ?? null;
  renderer.value = context ? 'canvas' : 'static';
  width = 0;
  size();
}

/** Keep a single pending callback across observer and input changes. */
function stop(): void {
  if (frame) cancelAnimationFrame(frame);
  frame = 0;
}

/** A synchronous repaint avoids presenting a blank frame after a resize. */
function repaint(): void {
  stop();
  draw(performance.now());
}

/** Respect reduced-motion changes during a running replay. */
function onMotion(event: MediaQueryListEvent): void {
  reduced.value = event.matches;
  repaint();
}

/** Freeze an unfinished board while off screen and preserve the settled image. */
function visibility(): void {
  previous = null;
  if (!visible || document.hidden) stop();
  else if (!complete.value || props.scanning || (drops.value.length > 1 && assembly.value < 1)) repaint();
}

onMounted(() => {
  motionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)') ?? null;
  reduced.value = motionQuery?.matches ?? false;
  motionQuery?.addEventListener?.('change', onMotion);
  readColors();
  visible = typeof IntersectionObserver === 'undefined';
  if (typeof WebGLRenderingContext !== 'undefined' && webgl.value) gpu = createPoints(webgl.value);
  if (gpu) {
    renderer.value = 'webgl';
    size();
  } else fallback();
  if (typeof ResizeObserver !== 'undefined' && stage.value) {
    resize = new ResizeObserver(size);
    resize.observe(stage.value);
  }
  if (typeof IntersectionObserver !== 'undefined' && root.value) {
    intersection = new IntersectionObserver(([entry]) => {
      const next = entry?.isIntersecting ?? true;
      if (visible === next) return;
      visible = next;
      visibility();
    });
    intersection.observe(root.value);
  }
  document.addEventListener('visibilitychange', visibility);
  theme = new MutationObserver(() => {
    readColors();
    repaint();
  });
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'design-system-theme'] });
});
watch(inspected, repaint);
watch(
  [() => drops.value.map((item) => item.key + ':' + item.bin).join(), () => props.scanning, () => props.paused],
  ([result], [previousResult]) => {
    if (result !== previousResult) {
      clearBin();
      assembly.value = 0;
      previous = null;
      elapsed = 0;
      landed.value = 0;
      frozen.value = false;
    }
    repaint();
  }
);
onBeforeUnmount(() => {
  stop();
  resize?.disconnect();
  intersection?.disconnect();
  theme?.disconnect();
  document.removeEventListener('visibilitychange', visibility);
  motionQuery?.removeEventListener?.('change', onMotion);
  gpu?.dispose();
});
</script>

<style scoped lang="scss">
.lattice {
  position: relative;
  display: grid;
  grid-template-columns: var(--q-rail) #{'minmax(0, 1fr)'};
  margin: 0;
  min-width: 0;
  gap: 24px;
  color: var(--q-ink);
  font-family: var(--q-mono);
  font-variant-numeric: tabular-nums;
  container-type: inline-size;
}
.negative {
  color: var(--q-negative);
}
.positive {
  color: var(--q-positive);
}
.pearl {
  color: color-mix(in srgb, var(--q-ink) 61%, var(--q-violet));
}
.accent {
  color: var(--q-pink);
}
.surface {
  color: var(--q-surface);
}
.scanning {
  .lattice-wells,
  .zone,
  .lattice-bins,
  .lattice-ruler {
    visibility: hidden;
  }
  .lattice-field {
    background: radial-gradient(ellipse at center, var(--q-panel), var(--q-recess));
  }
  .sweep {
    color: var(--q-pink);
  }
  &.still .waiting {
    display: none;
  }
  &:not(.still) .waiting {
    // WebKit otherwise rotates around the offset viewBox and sweeps across the count.
    transform-box: fill-box;
    transform-origin: center;
    animation: lattice-wait 1.6s linear infinite;
  }
}
@keyframes lattice-wait {
  to {
    transform: rotate(360deg);
  }
}
.lattice-rail {
  min-width: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 12px;
  border-inline-end: 1px dashed var(--q-border);
  padding-inline-end: 22px;
  font-size: 11px;
  line-height: 1.35;
  dl,
  dd {
    margin: 0;
  }
  dl {
    display: grid;
    gap: 10px;
    border-block: 1px dashed var(--q-border);
    padding-block: 15px;
  }
  dl > div,
  .lattice-controls {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 5px;
  }
  dt,
  .lattice-total span {
    color: var(--q-muted);
    text-transform: uppercase;
    letter-spacing: 0.05em;
  }
  dd {
    font-weight: 700;
    font-size: 15px;
  }
  dl > div::before {
    content: '';
    display: inline-block;
    width: 7px;
    height: 7px;
    margin-inline-end: 2px;
    border-radius: 50%;
    background: currentColor;
  }
  dt {
    margin-inline-end: auto;
  }
}
.lattice-total {
  display: grid;
  gap: 7px;
  justify-items: center;
  text-align: center;
  strong {
    font-size: 29px;
    letter-spacing: -0.06em;
    line-height: 1.1;
  }
}
.lattice-dial {
  display: grid;
  place-items: center;
  svg,
  > strong,
  .dial-range {
    grid-area: 1 / 1;
  }
  .dial-range {
    display: grid;
    gap: 2px;
    text-align: center;
    font-weight: 700;
  }
  .dial-range + .sample-total {
    visibility: hidden;
  }
  .dial-sample .muted {
    opacity: 0.12;
  }
  svg {
    width: clamp(148px, 16cqi, 168px);
    fill: none;
    stroke: currentColor;
    stroke-width: 6;
  }
  .track {
    color: var(--q-border);
  }
  .dial-glow {
    stroke: none;
    fill: var(--q-pink);
    opacity: 0.2;
  }
  .dial-tip {
    fill: var(--q-pink);
    stroke: var(--q-surface);
    stroke-width: 2;
  }
  .scale {
    color: var(--q-muted);
    stroke-width: 2;
    opacity: 0.65;
  }
}
.lattice-playback {
  display: contents;
}
.lattice-done {
  display: none;
}
.lattice-controls {
  color: var(--q-muted);
  .lattice-landed {
    font-size: 10px;
    margin-inline-start: auto;
  }
  .lattice-finish {
    padding-inline: 7px;
  }
  button {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-height: 38px;
    padding: 0 10px;
    border: 0;
    border-radius: 10px;
    background: var(--q-surface);
    box-shadow: 0 1px 4px var(--q-dark);
    color: var(--q-ink);
    font-weight: 600;
    font-size: 12px;
    cursor: pointer;
    svg {
      width: 16px;
      height: 16px;
      stroke: currentColor;
      stroke-linecap: round;
      stroke-linejoin: round;
      stroke-width: 1.8;
      fill: none;
    }
    &:hover {
      color: var(--q-pink);
    }
    &:focus-visible {
      outline: 2px solid var(--q-pink);
      outline-offset: 3px;
    }
  }
}
@mixin scrub-thumb {
  box-sizing: border-box;
  height: 16px;
  width: 10px;
  border-radius: 4px;
  border: 2px solid var(--q-surface);
  background: var(--q-ink);
  box-shadow: 0 1px 4px var(--q-dark);
}
.lattice-progress {
  position: relative;
  margin: -6px 0;
  display: grid;
  align-items: center;
  height: 24px;
  .meter {
    height: 7px;
    display: flex;
    mask: repeating-linear-gradient(90deg, black 0 4px, transparent 4px 5px);
  }
  input {
    position: absolute;
    inset: 0;
    height: 100%;
    width: 100%;
    margin: 0;
    cursor: ew-resize;
    background: transparent;
    appearance: none;
    &:focus-visible {
      outline: 2px solid var(--q-pink);
      outline-offset: 2px;
      border-radius: 3px;
    }
    &::-webkit-slider-thumb {
      appearance: none;
      @include scrub-thumb;
    }
    &::-moz-range-thumb {
      @include scrub-thumb;
    }
  }
  i {
    flex-basis: 0;
    background: currentColor;
    &.pending {
      background: var(--q-border);
    }
  }
}
.lattice-board {
  touch-action: pan-y pinch-zoom;
  min-width: 0;
  width: 100%;
  max-width: 980px;
  justify-self: center;
  container-type: inline-size;
}
.lattice-field {
  position: relative;
  border-radius: 12px;
  overflow: hidden;
  box-shadow:
    inset 0 1px 5px var(--q-dark),
    inset 0 0 0 1px var(--q-border);
  background:
    radial-gradient(ellipse at 50% 0%, var(--q-panel), transparent 73%),
    linear-gradient(
      90deg,
      color-mix(in srgb, var(--q-negative) 11%, transparent),
      color-mix(in srgb, var(--q-negative) 3%, transparent) 49%,
      color-mix(in srgb, var(--q-positive) 3%, transparent) 51%,
      color-mix(in srgb, var(--q-positive) 13%, transparent)
    );
  &::before {
    position: absolute;
    content: '';
    inset: 0;
    background: radial-gradient(circle, var(--q-border) 0.75px, transparent 0.9px) center / 15px 15px;
    mask: linear-gradient(transparent 6%, black 74%);
  }
  .zone {
    position: absolute;
    top: clamp(13px, 3cqi, 26px);
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    max-width: 34%;
    strong {
      display: block;
      margin-top: 4px;
      font-size: clamp(15px, 4cqi, 30px);
      line-height: 1;
      letter-spacing: -0.04em;
    }
    &.negative {
      left: 5%;
    }
    &.positive {
      right: 5%;
      text-align: end;
    }
    &.pearl {
      left: 50%;
      translate: -50% 0;
      text-align: center;
      opacity: var(--rise);
    }
  }
  canvas {
    display: block;
    position: relative;
    width: 100%;
    height: 100%;
  }
}
.lattice-columns {
  display: flex;
  position: absolute;
  inset: 104px 0 4px;
  opacity: var(--rise);
  background: repeating-linear-gradient(to top, var(--q-border) 0 1px, transparent 1px 25%);
  > div {
    flex: 1;
    min-width: 0;
    display: flex;
    justify-content: center;
    align-items: end;
    &.muted {
      opacity: 0.32;
    }
  }
  i {
    position: relative;
    width: 86%;
    transform-origin: bottom;
    scale: 1 var(--rise);
    border-radius: 6px 6px 0 0;
    background: linear-gradient(
      to top,
      color-mix(in srgb, currentColor 6%, transparent),
      color-mix(in srgb, currentColor 20%, transparent)
    );
    box-shadow:
      inset 0 1.5px currentColor,
      inset 0 0 0 1px color-mix(in srgb, currentColor 16%, transparent);
  }
  b {
    position: absolute;
    bottom: calc(100% + 6px);
    left: 50%;
    translate: -50% 0;
    font: 600 clamp(10px, 1.5cqi, 13px)/1 var(--q-mono);
    opacity: calc(4 * var(--rise) - 3);
  }
}
.lattice-wells {
  position: absolute;
  inset: 0;
  display: flex;
  i {
    flex: 1;
    position: relative;
    &::before {
      position: absolute;
      content: '';
      inset: auto 0 0;
      height: 79px;
      border-left: 1px solid var(--q-border);
      background: linear-gradient(transparent, currentColor);
      opacity: calc(0.04 + var(--level) * 0.17);
    }
    &::after {
      content: '';
      position: absolute;
      inset: auto 1px 0;
      height: 3px;
      border-radius: 2px;
      background: currentColor;
      opacity: calc(0.2 + min(1, var(--level) * 28) * 0.65);
    }
    &.selected {
      background: linear-gradient(transparent 24%, color-mix(in srgb, currentColor 15%, transparent));
    }
  }
}
.lattice-readout {
  position: absolute;
  bottom: calc(72px + var(--rise) * (var(--top) - 66px));
  left: clamp(41px, var(--position), 100% - 41px);
  translate: -50% 0;
  display: grid;
  gap: 2px;
  place-items: center;
  background: var(--q-surface);
  box-shadow: 0 2px 10px var(--q-dark);
  border: 1px solid var(--q-border);
  padding: 6px 9px;
  border-radius: 7px;
  font-size: 10px;
  white-space: nowrap;
  b {
    font-size: 14px;
  }
}
@container (min-width: 511px) {
  // The range is already visible below its column on wide boards.
  .lattice-columns ~ .lattice-readout {
    padding: 4px 7px;
    line-height: 1.1;
    span {
      display: none;
    }
  }
}
.assembled {
  .lattice-bins button {
    position: relative;
    &::before {
      content: '';
      position: absolute;
      inset: calc(-1 * var(--field)) 0 100%;
    }
  }
}
.lattice-probe {
  position: absolute;
  width: 0;
  height: 0;
  overflow: hidden;
}
.lattice-bins {
  display: grid;
  grid-template-columns: repeat(9, #{'minmax(0, 1fr)'});
  margin: 0;
  padding: 0;
  list-style: none;
  text-align: center;
  li {
    min-width: 0;
  }
  button {
    display: grid;
    border: 0;
    background: transparent;
    border-radius: 0 0 8px 8px;
    font: inherit;
    color: inherit;
    width: 100%;
    padding: 8px 0 5px;
    gap: 3px;
    align-content: start;
    min-width: 0;
    &:enabled {
      cursor: pointer;
    }
    &.selected {
      background: color-mix(in srgb, currentColor 10%, transparent);
    }
    &:focus-visible {
      outline: 2px solid var(--q-pink);
      outline-offset: -1px;
    }
  }
  strong {
    font-size: 14px;
    line-height: 1.1;
  }
  span {
    color: var(--q-muted);
    font-size: 10px;
    line-height: 1.25;
    overflow-wrap: anywhere;
  }
}
.lattice-ruler {
  display: none;
}
@container (max-width: 740px) {
  .lattice-rail,
  .lattice-board {
    grid-column: 1 / -1;
  }
  .lattice-board {
    grid-row: 1;
  }
  .lattice-rail {
    display: grid;
    grid-template-columns: clamp(92px, 28cqi, 108px) #{'minmax(0, 1fr)'};
    align-items: center;
    gap: 10px clamp(12px, 5cqi, 26px);
    border: 0;
    padding: 0;
    margin-top: -12px;
    dl {
      border: 0;
      padding: 0;
      gap: 8px;
    }
    dt,
    .lattice-total span {
      font-size: clamp(10px, 3.2cqi, 12px);
      letter-spacing: 0.015em;
    }
    dd {
      font-size: 14px;
    }
  }
  .lattice-total {
    gap: 4px;
    > span {
      order: 1;
    }
    strong {
      font-size: clamp(15px, 5cqi, 20px);
    }
    svg {
      width: clamp(80px, 28cqi, 108px);
    }
    .dial-range {
      font-size: 10px;
      small {
        font-size: inherit;
      }
    }
  }
  .lattice-rail .lattice-results {
    > div {
      flex-wrap: nowrap;
      gap: 7px;
      &::after {
        content: '';
        flex: 1;
        height: 6px;
        border-radius: 3px;
        background: linear-gradient(to right, currentColor calc(100% * var(--share)), var(--q-border) 0);
      }
    }
    dt {
      flex-basis: 11ch;
    }
    dd {
      order: 1;
      min-width: 3ch;
      text-align: end;
    }
  }
  .lattice-playback {
    grid-column: 1 / -1;
    display: grid;
    grid-template-columns: #{'minmax(0, 1fr)'};
    align-items: center;
    gap: 0 12px;
    grid-row: 1;
    min-height: 55px;
    padding-bottom: 10px;
    border-bottom: 1px solid var(--q-border);
    &.interactive {
      grid-template-columns: 44px #{'minmax(0, 1fr)'} 44px;
      .lattice-landed,
      .lattice-progress {
        grid-column: 2;
      }
    }
  }
  .lattice-rail .lattice-controls {
    display: contents;
    .play-label {
      position: absolute;
      width: 1px;
      height: 1px;
      clip-path: inset(50%);
      overflow: hidden;
    }
    button,
    .lattice-done {
      grid-row: 1 / 3;
      width: 44px;
      height: 44px;
      border-radius: 50%;
      justify-content: center;
      padding: 0;
    }
    button svg {
      width: 20px;
      height: 20px;
    }
    button:first-child {
      background: var(--q-action);
      color: var(--q-on-action);
    }
    .lattice-finish,
    .lattice-done {
      grid-column: 3;
    }
    .lattice-done {
      display: block;
      padding: 12px;
      stroke: var(--q-positive);
      stroke-width: 2;
      fill: none;
    }
    .lattice-landed {
      text-align: center;
      margin: 0;
      font-size: 11px;
      grid-row: 1;
    }
  }
  .lattice-progress {
    grid-row: 2;
    height: 20px;
    margin: 0;
    input {
      height: 44px;
      top: 50%;
      translate: 0 -50%;
      &::-webkit-slider-thumb {
        width: 16px;
        border-radius: 50%;
      }
      &::-moz-range-thumb {
        width: 16px;
        border-radius: 50%;
      }
    }
  }
  .scanning .lattice-bins,
  .scanning .lattice-ruler {
    display: none;
  }
}
@container (max-width: 510px) {
  .lattice-columns b {
    display: none;
  }
  .lattice-field .zone {
    font-size: 10px;
  }
  .lattice-bins {
    button {
      position: relative;
      &::after {
        content: '';
        position: absolute;
        inset: 0 0 auto;
        height: 44px;
      }
    }
    strong {
      font-size: 12px;
    }
    span {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
  }
  .lattice-ruler {
    display: block;
    position: relative;
    height: 14px;
    color: var(--q-muted);
    font-size: clamp(9px, 3cqi, 11px);
    margin-top: 5px;
    pointer-events: none;
    span {
      position: absolute;
      transform: translateX(-50%);
      white-space: nowrap;
    }
  }
}
</style>
