<template>
  <div v-if="atlas.entries.length" class="graph" data-testid="strategy-graph" role="group" :aria-label="ariaLabel">
    <div class="families">
      <div class="family-heading">
        <span>{{ t('bots.studio.outcomes.idea') }}</span>
        <span>{{ t('bots.research.passed') }} / {{ t('bots.rules.all') }}</span>
      </div>
      <button
        v-for="group in groups"
        :key="group.family"
        type="button"
        class="family"
        :class="{ bright: focused === group.index }"
        :aria-expanded="chosen === group"
        :data-testid="'strategy-family-' + group.family"
        :aria-label="
          group.label +
          ' · ' +
          t('bots.research.gateCount', { count: number(group.passed), total: number(group.rows.length) }) +
          ' · ' +
          breakdown(group)
        "
        @pointerenter="previewFamily($event, group.index)"
        @pointerleave="overFamily = -1"
        @focus="overFamily = group.index"
        @blur="overFamily = -1"
        @click="select(group)"
      >
        <b aria-hidden="true">{{ group.index + 1 }}</b>
        <span class="family-name">{{ group.label }}</span>
        <span class="counts" :style="{ '--passed': (100 * group.passed) / group.rows.length + '%' }">
          <strong :class="{ gain: group.passed }">{{ number(group.passed) }}</strong>
          / {{ number(group.rows.length) }}
        </span>
      </button>
    </div>

    <div class="visual">
      <div class="key">
        <span>
          {{ t('bots.studio.outcomes.second') }}
          <b class="scope">{{ focused >= 0 ? '#' + number(focused + 1) : '' }}</b>
        </span>
        <span class="metric"
          ><i ref="up" class="gain" />{{ t('bots.research.profit') }} <b>{{ number(outcomes.gains) }}</b></span
        >
        <span class="metric"
          ><i ref="down" class="loss" />{{ t('bots.research.loss') }} <b>{{ number(outcomes.losses) }}</b></span
        >
        <span class="metric">
          <i ref="flat" />
          <span class="break-even">{{ t('bots.insights.breakEven') }}</span>
          <span class="zero">{{ (0).toLocaleString(locale, { style: 'percent' }) }}</span>
          <b>{{ number(outcomes.flat) }}</b>
        </span>
        <div class="distribution" aria-hidden="true">
          <i class="gain" :style="{ flexGrow: outcomes.gains }" />
          <i class="loss" :style="{ flexGrow: outcomes.losses }" />
          <i :style="{ flexGrow: outcomes.flat }" />
        </div>
        <div v-if="highlight && matches" class="range" data-testid="strategy-highlight">
          <span
            >{{ t('bots.netReturn') }} <bdi dir="ltr">{{ highlight.label }}</bdi></span
          >
          <span>{{
            t('bots.decisionReview.binCount', { count: number(matches.size), group: t('bots.research.filters.all') })
          }}</span>
          <button
            type="button"
            data-testid="strategy-clear-highlight"
            :aria-label="t('bots.studio.parallel.clear')"
            @click="emit('clearHighlight')"
          >
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 4 8 8m-8 0 8-8" /></svg>
          </button>
        </div>
      </div>
      <div
        ref="stage"
        class="stage"
        :class="{ moving, picking: hover }"
        data-testid="strategy-network"
        :data-renderer="rendered ? 'webgl' : 'svg'"
        :data-count="atlas.entries.length"
        aria-hidden="true"
        dir="ltr"
        @pointermove="hover = canHover($event) ? pick($event) : null"
        @pointerleave="hover = null"
        @pointercancel="hover = null"
        @click="pinPoint"
      >
        <svg :viewBox="'0 0 ' + width + ' ' + height" preserveAspectRatio="none">
          <g v-for="cluster in scene.clusters" :key="cluster.group.family" :class="{ dim: dim(cluster.group) }">
            <path :d="cluster.spokes" class="spokes" />
            <!-- Same positions and hit targets even when the GPU is unavailable. -->
            <template v-if="!rendered">
              <circle
                v-for="point in cluster.points"
                :key="point.row"
                :cx="point.x"
                :cy="point.y"
                :r="point.size"
                :class="[tone(point.direction), matches && (matches.has(point.row) ? 'match' : 'outside')]"
                :stroke-width="point.size * 1.8"
                class="node"
              />
            </template>
          </g>
          <path :d="scene.route" class="route" :class="{ inspecting: focused >= 0 }" />
        </svg>
        <canvas ref="canvas" v-show="rendered" @webglcontextlost="fallback" />
        <svg :viewBox="'0 0 ' + width + ' ' + height" preserveAspectRatio="none">
          <g class="signal">
            <ellipse ref="wave" class="wave" />
            <g ref="beacon" class="beacon">
              <circle r="11" opacity=".14" />
              <circle r="6" opacity=".3" />
              <circle r="3.5" stroke="var(--q-surface)" stroke-width="1.5" />
            </g>
          </g>
          <g v-if="marked" :class="tone(marked.direction)">
            <path :d="marked.spoke" class="trace-back" />
            <path :d="marked.spoke" class="trace" />
          </g>
        </svg>
        <div
          v-for="cluster in scene.clusters"
          :key="cluster.group.family"
          class="hub"
          :class="{ active: focused === cluster.group.index, dim: dim(cluster.group) }"
          :style="{ ...at(cluster), ...cluster.ring }"
          @pointerenter="previewFamily($event, cluster.group.index)"
          @pointerleave="overFamily = -1"
          @pointermove.stop="hover = null"
          @click.stop="select(cluster.group)"
        >
          <span>{{ cluster.group.index + 1 }}</span>
        </div>
        <div v-if="marked" class="target" :class="tone(marked.direction)" :style="at(marked)" />
        <div
          v-if="hover"
          class="hint"
          :style="{
            left: Math.max(0, Math.min(width - 198, hover.x - 99)) + 'px',
            top: hover.y > height / 2 ? '8px' : 'auto',
            bottom: hover.y > height / 2 ? 'auto' : '8px',
          }"
          dir="auto"
        >
          <strong
            >{{ hover.group.label }} ·
            {{ t('bots.studio.units.xor', { value: atlas.entries[hover.row].amount }) }}</strong
          >
          <span>{{ badge(hover.row) }}</span>
        </div>
      </div>
    </div>

    <div v-if="chosen && chosen.rows.length > 1" class="scrub">
      <button
        type="button"
        :aria-label="t('prevText')"
        :disabled="position <= 0"
        @click="emit('pin', chosen.rows[position - 1])"
      >
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m10 3-5 5 5 5" /></svg>
      </button>
      <input
        type="range"
        min="0"
        :max="chosen.rows.length - 1"
        :value="position"
        :aria-label="t('bots.uxWorkspace.inspectStrategy')"
        :aria-valuetext="counter"
        data-testid="strategy-index"
        @input="inspect"
      />
      <span>{{ counter }}</span>
      <button
        type="button"
        :aria-label="t('nextText')"
        :disabled="position >= chosen.rows.length - 1"
        @click="emit('pin', chosen.rows[position + 1])"
      >
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m5 3 5 5-5 5" /></svg>
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { useTranslation } from '@/composables/useTranslation';
import { QUANT_FAMILIES, type QuantAtlasMarket } from '@/features/bot-trading/quant-loop';
import { readProbe } from './studio/studio-colors';

defineOptions({ name: 'QuantStrategyGraph' });

/**
 * One satellite per tested configuration, grouped by shared idea. The sign of the second
 * half colours the node. Only the actual selection and check results feed the inspector.
 */
const props = defineProps<{
  atlas: QuantAtlasMarket;
  pinned: number;
  ariaLabel: string;
  locale?: string;
  paused?: boolean;
  /** Original atlas rows landed in the board's pinned second-half return range. */
  highlight?: { label: string; rows: readonly number[] } | null;
}>();
const emit = defineEmits<{ pin: [row: number]; clearHighlight: [] }>();
const { t } = useTranslation();
const width = ref(850);
const height = ref(305);
const canvas = ref<HTMLCanvasElement>();
const stage = ref<HTMLElement>();
const wave = ref<SVGEllipseElement>();
const beacon = ref<SVGGElement>();
const up = ref<HTMLElement>();
const down = ref<HTMLElement>();
const flat = ref<HTMLElement>();
const rendered = ref(false);
const moving = ref(false);

const number = (value: number) => value.toLocaleString(props.locale);
const tone = (sign: number) => (sign > 0 ? 'gain' : sign < 0 ? 'loss' : '');
const at = ({ x, y }: XY) => ({ left: (100 * x) / width.value + '%', top: (100 * y) / height.value + '%' });

/** Original row indices survive family sorting, including the chosen rule at the front. */
const groups = computed(() => {
  const { entries } = props.atlas;
  const rank = (i: number) => (entries[i].selected ? 2 : entries[i].robust ? 1 : 0);
  return QUANT_FAMILIES.map((family) => ({
    family,
    rows: entries.flatMap((entry, i) => (entry.family === family ? [i] : [])),
  }))
    .filter((g) => g.rows.length)
    .sort((a, b) => b.rows.length - a.rows.length)
    .map(({ family, rows }, index) => {
      const gains = rows.filter((i) => entries[i].second > 0).length;
      const losses = rows.filter((i) => entries[i].second < 0).length;
      return {
        family,
        label: t('bots.quant.families.' + family),
        index,
        rows: rows.sort((a, b) => rank(b) - rank(a)),
        passed: rows.filter((i) => entries[i].robust).length,
        gains,
        losses,
        flat: rows.length - gains - losses,
      };
    });
});
type Group = (typeof groups.value)[number];
type XY = { x: number; y: number };
type NodePoint = XY & { row: number; group: Group; direction: number; size: number; radius: number; spoke: string };

const hover = shallowRef<NodePoint | null>(null);
const overFamily = ref(-1);
const chosen = computed(() => groups.value.find((group) => group.rows.includes(props.pinned)));
const position = computed(() => chosen.value?.rows.indexOf(props.pinned) ?? -1);
const counter = computed(() => `${number(position.value + 1)} / ${number(chosen.value?.rows.length ?? 0)}`);
const focused = computed(
  () => hover.value?.group.index ?? (overFamily.value >= 0 ? overFamily.value : (chosen.value?.index ?? -1))
);
const dim = (group: Group) => focused.value >= 0 && focused.value !== group.index;
const totals = computed(() =>
  groups.value.reduce(
    (sum, group) => ({
      gains: sum.gains + group.gains,
      losses: sum.losses + group.losses,
      flat: sum.flat + group.flat,
    }),
    { gains: 0, losses: 0, flat: 0 }
  )
);
const outcomes = computed(() => groups.value[focused.value] ?? totals.value);
/** A pinned empty range dims the whole graph. Null leaves the original display untouched. */
const matches = computed(() => {
  if (!props.highlight) return null;
  const count = props.atlas.entries.length;
  return new Set(props.highlight.rows.filter((row) => Number.isInteger(row) && row >= 0 && row < count));
});

/** The rings encode sign counts, independently of the stricter pass flags in the table. */
function breakdown(group: Group): string {
  return [
    t('bots.studio.outcomes.second'),
    t('bots.research.profit') + ' ' + number(group.gains),
    t('bots.research.loss') + ' ' + number(group.losses),
    t('bots.insights.breakEven') + ' ' + number(group.flat),
  ].join(' · ');
}

/** Fill a square phone plot clockwise, keeping the largest families near the top. */
const phonePlot = computed(() => width.value <= 460);

/** Each region supplies the centre and radii as fractions of the plot. */
function region(index: number, count: number): number[] {
  const narrow = width.value < 570;
  if (count === 1) return [0.5, 0.5, 0.42, 0.42];
  if (count === 2)
    return narrow
      ? [
          [0.5, 0.25, 0.43, 0.23],
          [0.5, 0.75, 0.43, 0.23],
        ][index]
      : [
          [0.25, 0.45, 0.22, 0.4],
          [0.75, 0.55, 0.22, 0.4],
        ][index];
  if (phonePlot.value) {
    return [
      [0.29, 0.295, 0.26, 0.26],
      [0.765, 0.255, 0.207, 0.207],
      [count === 3 ? 0.5 : 0.763, 0.724, 0.207, 0.207],
      [count === 4 ? 0.28 : 0.401, 0.804, 0.145, 0.145],
      [0.151, 0.666, 0.114, 0.114],
    ][index];
  }
  const wide = [
    [0.16, 0.415, 0.148, 0.365],
    [0.41, 0.655, 0.114, 0.29],
    [0.63, 0.35, 0.104, 0.28],
    [0.8, 0.695, 0.081, 0.213],
    [0.92, 0.3, 0.063, 0.179],
  ];
  const compact = [
    [0.285, 0.227, 0.261, 0.21],
    [0.75, 0.355, 0.222, 0.182],
    [0.26, 0.606, 0.22, 0.161],
    [0.735, 0.706, 0.175, 0.135],
    [0.27, 0.885, 0.13, 0.103],
  ];
  return (narrow ? compact : wide)[index];
}

/** A sunflower spiral keeps neighbours apart. Sparse arcs link representative nodes to their family. */
const scene = computed(() => {
  const entries = props.atlas.entries;
  const clusters = groups.value.map((group) => {
    const [cx, cy, rx, ry] = region(group.index, groups.value.length);
    const x = width.value * cx;
    const y = height.value * cy;
    const spanX = width.value * rx;
    const spanY = height.value * ry;
    const clearance = phonePlot.value ? 24 : width.value < 570 ? 20 : 26;
    const hole = Math.min(0.8, clearance / Math.min(spanX, spanY));
    const size = Math.max(1.2, Math.min(3.7, Math.sqrt((spanX * spanY) / group.rows.length) * 0.38));
    const points = group.rows.map((row, i) => {
      const angle = i * Math.PI * (3 - Math.sqrt(5)) + group.index;
      const radius = Math.sqrt(hole * hole + ((i + 0.5) / group.rows.length) * (1 - hole * hole));
      const dx = spanX * radius * Math.cos(angle);
      const dy = spanY * radius * Math.sin(angle);
      return {
        x: x + dx,
        y: y + dy,
        row,
        group,
        radius,
        direction: Math.sign(entries[row].second),
        size: size * (entries[row].robust ? 1.22 : 1),
        spoke: `M${x} ${y} q${dx * 0.53 - dy * 0.12} ${dy * 0.53 + dx * 0.12} ${dx} ${dy}`,
      };
    });
    const stride = Math.ceil(points.length / (phonePlot.value ? 12 : 44));
    const spokes = points
      .filter((_, i) => i % stride === 0)
      .map((p) => p.spoke)
      .join(' ');
    const ring = {
      '--profit-end': (100 * group.gains) / group.rows.length + '%',
      '--loss-end': (100 * (group.gains + group.losses)) / group.rows.length + '%',
    };
    return { x, y, spanX, spanY, group, points, spokes, ring };
  });
  const route = clusters
    .map(({ x, y }, i) => {
      if (!i) return `M${x} ${y}`;
      const prev = clusters[i - 1];
      const mid = (prev.x + x) / 2;
      return `C${mid} ${prev.y} ${mid} ${y} ${x} ${y}`;
    })
    .join(' ');
  return { clusters, route, points: clusters.flatMap((c) => c.points) };
});
const marked = computed(
  () =>
    hover.value ??
    scene.value.points.find(
      (p) =>
        !dim(p.group) &&
        (p.row === props.pinned ||
          (props.pinned < 0 && props.atlas.entries[p.row].selected && (!matches.value || matches.value.has(p.row))))
    )
);

/** Use only verified flags for the status of the hovered configuration. */
function badge(row: number): string {
  const entry = props.atlas.entries[row];
  return t(
    entry.selected ? 'bots.quant.atlas.used' : entry.robust ? 'bots.quant.atlas.passed' : 'bots.quant.atlas.rejected'
  );
}

const touchOnly = window.matchMedia?.('(any-hover: none)');

/** Mobile WebKit can send a synthetic mouse enter as the last tap scrolls over a new panel. */
function canHover(event: PointerEvent): boolean {
  return event.pointerType !== 'touch' && !touchOnly?.matches;
}

/** Let taps select a group explicitly and keep the overview moving during a swipe. */
function previewFamily(event: PointerEvent, index: number): void {
  if (!canHover(event)) return;
  hover.value = null;
  overFamily.value = index;
}

/** Pick in CSS pixels so high-DPI, WebGL and SVG have the same targets. */
function pick(event: MouseEvent): NodePoint | null {
  const box = stage.value?.getBoundingClientRect();
  if (!box?.width || !box.height) return null;
  const x = ((event.clientX - box.left) / box.width) * width.value;
  const y = ((event.clientY - box.top) / box.height) * height.value;
  let distance = 10 ** 2;
  let nearest: NodePoint | null = null;
  for (const point of scene.value.points) {
    const d = (point.x - x) ** 2 + (point.y - y) ** 2;
    if (d < distance) {
      nearest = point;
      distance = d;
    }
  }
  return nearest;
}

/** Toggle a candidate independently of the family legend. */
function pinPoint(event: MouseEvent): void {
  const point = pick(event);
  hover.value = null;
  if (point) emit('pin', props.pinned === point.row ? -1 : point.row);
}

/** Enter a family at its selected or first passing rule, or close a previously opened family. */
function select(group: Group): void {
  overFamily.value = -1;
  hover.value = null;
  emit('pin', chosen.value === group ? -1 : group.rows[0]);
}

/** Translate the family slider into its original market row. */
function inspect(event: Event): void {
  const row = chosen.value?.rows[(event.target as HTMLInputElement).valueAsNumber];
  if (row !== undefined) emit('pin', row);
}

const HOP_SECONDS = 1.6;
const WAVE_SECONDS = 1.2;
const FLOATS_PER_NODE = 7;

/** Draw all satellites in one GPU pass. The wave changes light, leaving the hit targets fixed. */
const vertex = `
  attribute vec4 point;
  attribute vec3 family;
  uniform vec3 positive, negative, neutral;
  uniform float focus, phase, pixelRatio;
  varying vec3 ink;
  varying float alpha, light, edge, halo;
  void main() {
    gl_Position = vec4(point.xy, 0., 1.);
    ink = point.z > 0. ? positive : point.z < 0. ? negative : neutral;
    float wave = (phase - family.x * ${HOP_SECONDS}) / ${WAVE_SECONDS};
    halo = max(0., family.z);
    light = max(.45 * halo, 1. - smoothstep(.01, .18, abs(wave - family.y)));
    alpha = focus < 0. || abs(focus - family.x) < .5 ? 1. : .22;
    if (family.z < 0.) alpha *= .14;
    gl_PointSize = 4. * point.w * pixelRatio;
    edge = 1. / gl_PointSize;
  }`;
const fragment = `
  precision mediump float;
  varying vec3 ink;
  varying float alpha, light, edge, halo;
  void main() {
    float d = distance(gl_PointCoord, vec2(.5));
    float radius = .24 + .1 * light;
    float core = 1. - smoothstep(radius - edge * .5, radius + edge * .5, d);
    float shine = max(light, halo) * (1. - smoothstep(.24, .5, d));
    float a = max(core * (.89 + .11 * light), shine * .45) * alpha;
    float glint = light * (1. - smoothstep(.02, .2, distance(gl_PointCoord, vec2(.42, .4))));
    gl_FragColor = vec4(a * mix(ink, vec3(1.), glint * .65), a);
  }`;

/** Own the program and vertex buffer for this chart only. Fall back on any unavailable resource. */
function createRenderer(element: HTMLCanvasElement) {
  if (typeof WebGLRenderingContext === 'undefined') return null;
  const gl = element.getContext('webgl', { alpha: true, antialias: false, depth: false, powerPreference: 'low-power' });
  if (!gl) return null;
  const program = gl.createProgram();
  const buffer = gl.createBuffer();
  /** Resource release also covers partial initialization and token changes. */
  const dispose = () => {
    gl.deleteBuffer(buffer);
    gl.deleteProgram(program);
    if (!gl.isContextLost()) gl.getExtension('WEBGL_lose_context')?.loseContext();
  };
  try {
    if (!program || !buffer) throw new Error();
    for (const [type, source] of [
      [gl.VERTEX_SHADER, vertex],
      [gl.FRAGMENT_SHADER, fragment],
    ] as const) {
      const shader = gl.createShader(type);
      if (!shader) throw new Error();
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error();
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    for (const [name, size, offset] of [
      ['point', 4, 0],
      ['family', 3, 16],
    ] as const) {
      const location = gl.getAttribLocation(program, name);
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, FLOATS_PER_NODE * Float32Array.BYTES_PER_ELEMENT, offset);
    }
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const focus = gl.getUniformLocation(program, 'focus');
    const phase = gl.getUniformLocation(program, 'phase');
    const scale = gl.getUniformLocation(program, 'pixelRatio');
    let vertices = new Float32Array(0);
    let applied: Set<number> | null | undefined;
    return {
      dispose,
      /** Read theme colours from real legend swatches, including when dark mode changes. */
      palette() {
        gl.uniform3fv(gl.getUniformLocation(program, 'positive'), readProbe(up.value, [0.08, 0.5, 0.33]));
        gl.uniform3fv(gl.getUniformLocation(program, 'negative'), readProbe(down.value, [0.76, 0.08, 0.2]));
        gl.uniform3fv(gl.getUniformLocation(program, 'neutral'), readProbe(flat.value, [0.43, 0.45, 0.49]));
      },
      /** Only a resize or new market study changes positions and hit targets. */
      upload() {
        const ratio = Math.min(window.devicePixelRatio || 1, 2);
        element.width = Math.round(width.value * ratio);
        element.height = Math.round(height.value * ratio);
        gl.viewport(0, 0, element.width, element.height);
        gl.uniform1f(scale, ratio);
        vertices = new Float32Array(
          scene.value.points.flatMap((p) => [
            (2 * p.x) / width.value - 1,
            1 - (2 * p.y) / height.value,
            p.direction,
            p.size,
            p.group.index,
            p.radius,
            0,
          ])
        );
        applied = undefined;
      },
      /** A negative phase requests the still view for reduced motion. */
      draw(time: number) {
        // Leave the buffer untouched during the pulse. Only the final float records range membership.
        const rows = matches.value;
        if (applied !== rows) {
          scene.value.points.forEach((point, i) => {
            vertices[(i + 1) * FLOATS_PER_NODE - 1] = !rows ? 0 : rows.has(point.row) ? 1 : -1;
          });
          gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.DYNAMIC_DRAW);
          applied = rows;
        }
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.uniform1f(phase, time);
        gl.uniform1f(focus, focused.value);
        gl.drawArrays(gl.POINTS, 0, scene.value.points.length);
      },
    };
  } catch {
    dispose();
    return null;
  }
}

let gpu: ReturnType<typeof createRenderer> = null;
let resize: ResizeObserver | undefined;
let observer: IntersectionObserver | undefined;
let theme: MutationObserver | undefined;
let media: MediaQueryList | undefined;
let frame = 0;
let clock = 0;
let previous = 0;
let visible = false;

/** Match the SVG wave to the GPU's normalized radius, then follow the route's midpoint cubic to the next hub. */
function paintPulse(): void {
  const { clusters } = scene.value;
  const index = Math.floor(clock / HOP_SECONDS);
  const from = clusters[index];
  if (!from || !wave.value || !beacon.value) return;
  const seconds = clock - index * HOP_SECONDS;
  const radius = seconds / WAVE_SECONDS;
  wave.value.setAttribute('transform', `translate(${from.x} ${from.y})`);
  wave.value.setAttribute('rx', String(from.spanX * radius));
  wave.value.setAttribute('ry', String(from.spanY * radius));
  wave.value.setAttribute('opacity', String(Math.min(1, Math.max(0, (1.1 - radius) * 4))));
  const to = clusters[index + 1];
  if (!to) {
    beacon.value.setAttribute('opacity', '0');
    return;
  }
  const t = seconds / HOP_SECONDS;
  const x = from.x + (to.x - from.x) * t * (1.5 - 1.5 * t + t * t);
  const y = from.y + (to.y - from.y) * t * t * (3 - 2 * t);
  beacon.value.setAttribute('transform', `translate(${x} ${y})`);
  beacon.value.setAttribute('opacity', '1');
}

/** Throttle the pulse to 24 Hz independently of the display refresh rate. */
function tick(now: number): void {
  frame = 0;
  if (!moving.value) return;
  if (!previous || now - previous >= 1000 / 24 - 1) {
    if (previous) clock = (clock + (now - previous) / 1000) % (HOP_SECONDS * groups.value.length);
    previous = now;
    paintPulse();
    gpu?.draw(clock);
  }
  frame = requestAnimationFrame(tick);
}

/** Freeze the pulse during inspection, while offscreen and when the user disables motion. */
function sync(): void {
  if (!observer) visible = !!stage.value?.getClientRects().length;
  moving.value =
    visible && groups.value.length > 0 && focused.value < 0 && !props.paused && !media?.matches && !document.hidden;
  if (moving.value && !frame) {
    previous = 0;
    frame = requestAnimationFrame(tick);
  } else if (!moving.value && frame) {
    cancelAnimationFrame(frame);
    frame = 0;
  }
  gpu?.draw(moving.value ? clock : -1);
}

/** Preserve the full interactive plot on context loss. */
function fallback(): void {
  gpu?.dispose();
  gpu = null;
  rendered.value = false;
}

watch(scene, () => {
  hover.value = null;
  overFamily.value = -1;
  clock = 0;
  gpu?.upload();
  sync();
});
watch([focused, () => props.paused], sync);
watch(matches, () => {
  // A replay can land many candidates while the graph is below the viewport.
  if (!observer || visible) sync();
});
onMounted(() => {
  if (!canvas.value || !stage.value) return;
  media = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  media?.addEventListener?.('change', sync);
  document.addEventListener('visibilitychange', sync);
  if (typeof ResizeObserver !== 'undefined') {
    resize = new ResizeObserver(([entry]) => {
      if (!entry?.contentRect.width || !entry.contentRect.height) return;
      width.value = entry.contentRect.width;
      height.value = entry.contentRect.height;
    });
    resize.observe(stage.value);
  }
  if (typeof IntersectionObserver !== 'undefined') {
    observer = new IntersectionObserver(([entry]) => {
      visible = !!entry?.isIntersecting;
      sync();
    });
    observer.observe(stage.value);
  }
  try {
    gpu = createRenderer(canvas.value);
    if (gpu) {
      gpu.upload();
      gpu.palette();
      rendered.value = true;
      theme = new MutationObserver(() => {
        gpu?.palette();
        sync();
      });
      theme.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-theme', 'design-system-theme'],
      });
    }
  } catch {
    fallback();
  }
  sync();
});
onBeforeUnmount(() => {
  if (frame) cancelAnimationFrame(frame);
  media?.removeEventListener?.('change', sync);
  document.removeEventListener('visibilitychange', sync);
  observer?.disconnect();
  resize?.disconnect();
  theme?.disconnect();
  fallback();
});
</script>

<style scoped lang="scss">
.graph {
  display: grid;
  grid-template-columns: var(--q-rail) #{'minmax(0, 1fr)'};
  font-size: 13px;
  color: var(--q-ink);
  gap: 12px 20px;
  min-width: 0;
}
.graph .gain {
  color: var(--q-positive);
}
.graph .loss {
  color: var(--q-negative);
}
.families {
  display: flex;
  flex-direction: column;
  border-inline-end: 1px dashed var(--q-border);
  padding-inline-end: 14px;
}
.family-heading,
.key {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 4px 12px;
  min-height: 24px;
  color: var(--q-muted);
  font: 600 11px/1.4 var(--q-mono);
  letter-spacing: 0.04em;
  text-transform: uppercase;
}
.graph button {
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  cursor: pointer;
  &:focus-visible {
    outline: 2px solid var(--q-pink);
    outline-offset: 1px;
  }
  &.bright {
    background: color-mix(in srgb, var(--q-ink) 6%, transparent);
  }
  @media (any-hover: hover) {
    &:hover:enabled {
      background: color-mix(in srgb, var(--q-ink) 6%, transparent);
    }
  }
}
.family {
  display: grid;
  flex: 1;
  grid-template-columns: 22px 1fr;
  text-align: start;
  align-items: center;
  gap: 2px 9px;
  padding: 7px 4px;
  font: inherit;
  line-height: 1.25;
  font-weight: 600;
  min-height: 44px;
  b {
    grid-row: span 2;
    align-self: start;
    display: grid;
    place-items: center;
    aspect-ratio: 1;
    background: var(--q-ink);
    border-radius: 50%;
    color: var(--q-surface);
    font: 700 12px var(--q-mono);
  }
  &.bright b,
  &[aria-expanded='true'] b {
    background: var(--q-action);
    color: var(--q-on-action);
  }
  .counts {
    font: 12px var(--q-mono);
    color: var(--q-muted);
  }
}
.visual {
  min-width: 0;
  container-type: inline-size;
  display: grid;
  grid-template-columns: #{'minmax(0, 1fr)'};
  grid-template-rows: auto 1fr;
}
.key {
  justify-content: flex-end;
  font-variant-numeric: tabular-nums;
  > span:first-child {
    margin-inline-end: auto;
  }
  span {
    display: inline-flex;
    gap: 5px;
    align-items: center;
  }
  i {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: currentColor;
  }
  b {
    color: var(--q-ink);
    min-inline-size: 3ch;
  }
}
.distribution {
  display: none;
}
.range {
  width: 100%;
  display: grid;
  grid-template-columns: auto 1fr auto;
  align-items: center;
  gap: 0 12px;
  border-top: 1px dashed var(--q-border);
  padding-block: 4px;
  span {
    min-width: 0;
    flex-wrap: wrap;
    overflow-wrap: anywhere;
  }
  bdi {
    white-space: nowrap;
    color: var(--q-action);
    font-weight: 700;
  }
  button {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    svg {
      width: 18px;
      stroke: currentColor;
      stroke-width: 1.6;
      stroke-linecap: round;
    }
  }
}
.stage {
  position: relative;
  min-height: clamp(280px, 34cqi, 366px);
  background: radial-gradient(circle, color-mix(in srgb, var(--q-muted) 15%, transparent) 0.7px, transparent 0.9px)
    center/15px 15px;
  box-shadow:
    inset 0 1px var(--q-border),
    inset 0 -1px var(--q-border);
  &.picking {
    cursor: pointer;
  }
  svg,
  canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
}
.route,
.spokes,
.trace,
.trace-back {
  fill: none;
  stroke: var(--q-ink);
  stroke-linecap: round;
  vector-effect: non-scaling-stroke;
}
.route {
  stroke-width: 1.6;
  stroke-dasharray: 4 7;
  opacity: 0.43;
  &.inspecting {
    opacity: 0.14;
  }
}
.spokes {
  stroke-width: 0.8;
  opacity: 0.15;
}
.node {
  color: var(--q-muted);
  fill: currentColor;
  &.match {
    stroke: currentColor;
    stroke-opacity: 0.26;
    paint-order: stroke fill;
  }
  &.outside {
    opacity: 0.14;
  }
}
.trace-back {
  stroke: var(--q-surface);
  stroke-width: 4;
}
.trace {
  stroke: currentColor;
  stroke-width: 1.8;
}
.signal {
  display: none;
}
.moving .signal {
  display: block;
}
.wave {
  fill: none;
  stroke: color-mix(in srgb, var(--q-pink) 40%, transparent);
  stroke-width: 1;
}
.beacon {
  fill: var(--q-pink);
}
.dim {
  opacity: 0.26;
}
.hub,
.target {
  position: absolute;
  transform: translate(-50%, -50%);
  border-radius: 50%;
}
.hub {
  display: grid;
  width: 38px;
  box-sizing: border-box;
  padding: 2.5px;
  aspect-ratio: 1;
  cursor: pointer;
  font: 700 15px var(--q-mono);
  color: var(--q-surface);
  background: conic-gradient(
    var(--q-positive) 0 var(--profit-end),
    var(--q-negative) var(--profit-end) var(--loss-end),
    var(--q-muted) var(--loss-end) 100%
  );
  box-shadow: 0 0 0 2px var(--q-surface);
  span {
    display: grid;
    place-items: center;
    background: var(--q-ink);
    border: 2px solid var(--q-surface);
    border-radius: 50%;
  }
  &.active {
    box-shadow:
      0 0 0 2px var(--q-surface),
      0 0 0 6px color-mix(in srgb, var(--q-pink) 16%, transparent);
    span {
      background: var(--q-action);
      color: var(--q-on-action);
    }
  }
}
.target {
  pointer-events: none;
  height: 13px;
  width: 13px;
  border: 2px solid currentColor;
  box-shadow: 0 0 0 1px var(--q-surface);
}
.hint {
  position: absolute;
  display: grid;
  width: 198px;
  max-width: 100%;
  box-sizing: border-box;
  gap: 3px;
  border: 1px solid var(--q-border);
  padding: 8px 10px;
  background: var(--q-surface);
  box-shadow: 0 4px 16px color-mix(in srgb, var(--q-ink) 10%, transparent);
  border-radius: 6px;
  pointer-events: none;
  font-size: 12px;
  span {
    color: var(--q-muted);
  }
}
.scrub {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  gap: 10px;
  font: 12px var(--q-mono);
  button {
    width: 40px;
    height: 40px;
    display: grid;
    place-items: center;
    &:disabled {
      cursor: default;
      opacity: 0.4;
    }
    svg {
      stroke: currentColor;
      stroke-width: 1.7;
      width: 16px;
      fill: none;
    }
    &:dir(rtl) svg {
      transform: scaleX(-1);
    }
  }
  input {
    min-width: 0;
    flex: 1;
    appearance: none;
    background: linear-gradient(var(--q-border) 0 0) center / 100% 4px no-repeat;
    border-radius: 8px;
    height: 38px;
    cursor: pointer;
    @mixin thumb {
      appearance: none;
      background: var(--q-pink);
      border: 2px solid var(--q-surface);
      border-radius: 50%;
      width: 18px;
      height: 18px;
    }
    &::-webkit-slider-thumb {
      @include thumb;
    }
    &::-moz-range-thumb {
      @include thumb;
    }
    &:focus-visible {
      outline: 2px solid var(--q-pink);
    }
  }
}
@container (max-width:740px) {
  .graph {
    grid-template-columns: #{'minmax(0, 1fr)'};
  }
  .visual {
    grid-row: 1;
  }
  .families {
    border: none;
    padding: 0;
  }
}
@container (max-width: 740px) or (min-width: 1000px) {
  .family {
    grid-template-columns: 22px #{'minmax(0, 1fr)'} auto;
    b {
      grid-row: auto;
      align-self: center;
    }
  }
}
@container (max-width:569px) {
  .stage {
    min-height: 400px;
  }
  .hub {
    width: 30px;
    padding: 2px;
    font-size: 13px;
  }
  .key {
    padding-bottom: 6px;
    justify-content: space-between;
    gap: 4px 8px;
    > span:first-child {
      width: 100%;
    }
  }
  .range {
    grid-template-columns: #{'minmax(0, 1fr)'} auto;
    button {
      grid-row: 1 / 3;
      grid-column: 2;
    }
  }
}
@container (max-width: 460px) {
  .stage {
    min-height: clamp(278px, 100cqi, 380px);
    background: none;
    box-shadow: inset 0 -1px var(--q-border);
  }
  .hub {
    width: 34px;
    // Let a thumb hit the hub without obscuring the first band of dots.
    &::before {
      content: '';
      position: absolute;
      inset: -5px;
      border-radius: 50%;
    }
  }
  .spokes {
    opacity: 0.09;
  }
  .key {
    display: grid;
    grid-template-columns: repeat(3, #{'minmax(0, 1fr)'});
    align-items: stretch;
    padding-bottom: 0;
    gap: 6px 4px;
    > span:first-child,
    .range,
    .distribution {
      grid-column: 1 / -1;
    }
    .scope {
      color: var(--q-action);
    }
    .metric {
      display: grid;
      grid-template-columns: 7px #{'minmax(0, 1fr)'};
      grid-template-rows: 1fr auto;
      align-items: start;
      gap: 2px 5px;
      font-size: 10px;
      letter-spacing: 0;
      overflow-wrap: anywhere;
      i {
        margin-block-start: 3px;
      }
      b {
        grid-column: 1 / -1;
        font: 700 17px/1.1 var(--q-mono);
      }
    }
    .distribution {
      display: flex;
      overflow: hidden;
      border-radius: 4px;
      i {
        height: 4px;
        width: 0;
        border-radius: 0;
      }
    }
  }
  .range {
    border-top: none;
    padding: 0;
    button {
      width: 44px;
      height: 44px;
    }
  }
  .family-name {
    overflow-wrap: anywhere;
  }
  .counts {
    min-width: 9ch;
    text-align: end;
    &::after {
      content: '';
      display: block;
      margin-top: 4px;
      height: 3px;
      background: linear-gradient(to right, var(--q-positive) var(--passed), var(--q-border) var(--passed));
      border-radius: 3px;
    }
    &:dir(rtl)::after {
      transform: scaleX(-1);
    }
  }
  .scrub {
    gap: 6px;
    button {
      width: 44px;
      height: 44px;
    }
  }
}
/* Choose the label before measuring the stage so switching markets cannot reflow the legend during resize. */
.key .zero {
  display: none;
}
@container (width < 280px) {
  .key .break-even {
    display: none;
  }
  .key .zero {
    display: inline;
  }
}
@container (max-width: 264px) {
  .key {
    font-size: 10px;
    gap: 5px 7px;
    letter-spacing: 0;
    span {
      gap: 3px;
    }
  }
}
</style>
