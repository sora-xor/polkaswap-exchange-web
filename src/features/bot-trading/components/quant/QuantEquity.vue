<template>
  <figure
    ref="root"
    class="equity"
    :class="[{ replaying: playing && probeAt == null }, highlight && 'linked-' + highlight.tone]"
    data-testid="quant-equity"
  >
    <figcaption class="equity-legend" :class="{ linked: highlight }">
      <span class="legend-strategy"
        >{{ strategyLabel }}
        <strong dir="auto" :class="sign(current?.strategy)">{{ formatPercent(current?.strategy) }}</strong></span
      >
      <button
        v-if="replay && series.length > 1"
        type="button"
        class="equity-play"
        data-testid="equity-replay"
        :aria-label="playLabel"
        :title="playLabel"
        @click="toggle"
      >
        <svg v-if="elapsed !== null" class="equity-elapsed" viewBox="0 0 44 44" aria-hidden="true">
          <circle cx="22" cy="22" r="20" pathLength="100" :stroke-dasharray="`${elapsed} 100`" />
        </svg>
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
          <path v-if="playing" d="M4 3h3v10H4zM9 3h3v10H9z" fill="currentColor" />
          <path v-else d="M4 2 14 8 4 14Z" fill="currentColor" />
        </svg>
      </button>
      <button
        v-if="highlight"
        class="equity-highlight"
        type="button"
        data-testid="equity-clear-highlight"
        :aria-label="
          [highlight.clear, highlight.label, highlight.sells, matched.size.toLocaleString(locale)].join(' · ')
        "
        :title="highlight.clear"
        @click="emit('clearHighlight')"
      >
        <bdi dir="ltr">{{ highlight.label }}</bdi>
        <bdi>{{ highlight.sells }} {{ matched.size.toLocaleString(locale) }}</bdi>
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
          <path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
        </svg>
      </button>
      <span class="legend-price"
        >{{ priceLabel }}
        <strong dir="auto" :class="sign(current?.price)">{{ formatPercent(current?.price) }}</strong></span
      >
    </figcaption>

    <div
      v-if="series.length"
      class="equity-plot"
      role="slider"
      tabindex="0"
      :aria-label="ariaLabel"
      :aria-valuemin="0"
      :aria-valuemax="series.length - 1"
      :aria-valuenow="index"
      :aria-valuetext="readout"
      @pointerdown="inspect"
      @pointermove="inspect"
      @pointerleave="leave"
      @pointercancel="reset"
      @blur="reset"
      @keydown="navigate"
    >
      <div class="equity-y" aria-hidden="true">
        <span>{{ formatPercent(scale.max) }}</span>
        <span>{{ formatPercent(scale.min) }}</span>
      </div>
      <div ref="track" class="equity-track" :class="{ linked: highlight, calm: paused }" aria-hidden="true">
        <svg viewBox="0 0 1000 100" preserveAspectRatio="none">
          <defs>
            <linearGradient
              v-for="key in keys"
              :id="ids[key]"
              :key="key"
              :class="key"
              gradientUnits="userSpaceOnUse"
              spreadMethod="reflect"
              x1="0"
              x2="0"
              :y1="zero"
              :y2="zero + 100"
            >
              <stop offset="0" stop-color="currentColor" stop-opacity="0.035" />
              <stop offset="1" stop-color="currentColor" stop-opacity="0.48" />
            </linearGradient>
          </defs>
          <path class="equity-zero" :d="`M0 ${zero} H1000`" />
          <g v-for="key in keys" :key="key" :class="key">
            <path :d="paths[key].area" :fill="`url(#${ids[key]})`" />
            <path :class="key === 'price' ? 'equity-price' : 'equity-line'" :d="paths[key].line" />
          </g>
        </svg>

        <i
          v-for="mark in fillMarks"
          :key="mark.key"
          class="equity-fill"
          :class="[mark.side, { matched: matched.has(mark.row) }]"
          :style="mark.style"
        />
        <template v-if="current">
          <i
            v-if="playing && probeAt == null"
            class="equity-future"
            :style="{ left: position(current.timestamp) + '%' }"
          />
          <i v-if="shown !== null" class="equity-cursor" :style="{ left: position(current.timestamp) + '%' }" />
          <i v-if="current.price !== null" class="equity-dot price" :style="marker(current.timestamp, current.price)" />
          <i class="equity-dot strategy" :style="marker(current.timestamp, current.strategy)" />
        </template>
        <i
          v-else-if="probeAt != null && probeAt >= domain.first && probeAt <= domain.last"
          class="equity-gap"
          :style="{ left: position(probeAt) + '%' }"
        />
        <i v-for="at in boundaries" :key="at" class="equity-tick" :style="{ left: position(at) + '%' }" />
      </div>
      <div class="equity-dates" dir="ltr" aria-hidden="true">
        <time v-if="shown !== null" class="equity-time">{{ sampleTime }}</time>
        <template v-else>
          <time>{{ dateFormat.format(domain.first) }}</time>
          <time v-if="domain.last !== domain.first">{{ dateFormat.format(domain.last) }}</time>
        </template>
      </div>
    </div>
  </figure>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue';
import { toCodec } from '@/features/bot-trading/amounts';
import { percentOf, type QuantEquityPoint, type QuantFill, type QuantFold } from '@/features/bot-trading/quant-loop';

defineOptions({ name: 'QuantEquity' });

/**
 * Compare simulated portfolio and holding returns on a shared linear scale.
 * The legend follows the nearest recorded close while scrubbing and shows the latest close at rest.
 */
const props = defineProps<{
  points: QuantEquityPoint[];
  folds: QuantFold[];
  fills: QuantFill[];
  capital: string;
  strategyLabel: string;
  priceLabel: string;
  ariaLabel: string;
  /** Intl locale for the UTC timeline and percentage labels. */
  locale?: string;
  /** The historical dashboard opts into time playback. Other charts remain manually scrubbed. */
  replay?: { play: string; pause: string; resume: string };
  paused?: boolean;
  /** Temporarily inspect a specific UTC close without seeking the underlying replay. */
  probeAt?: number | null;
  /** The distribution provides original receipt indexes and the localized filter labels. */
  highlight?: { label: string; rows: readonly number[]; tone: string; sells: string; clear: string } | null;
}>();

const emit = defineEmits<{ inspectClose: [timestamp: number | null]; clearHighlight: [] }>();
const root = ref<HTMLElement | null>(null);
const base = useId();
const keys = ['price', 'strategy'] as const;
const ids = { price: `${base}-price`, strategy: `${base}-strategy` };
const track = ref<HTMLElement | null>(null);
const cursor = ref<number | null>(null);

/** Convert exact XOR values and hourly prices to base units. Missing or malformed data has no mark. */
function units(value: string | undefined, decimals: number): bigint | null {
  if (!value) return null;
  try {
    return BigInt(toCodec(value, decimals));
  } catch {
    return null;
  }
}

/** Only percentages from exact integer arithmetic reach the drawing and formatting code. */
const series = computed(() => {
  const capital = units(props.capital, 18);
  const opening = units(props.points[0]?.price, 36);
  if (!capital) return [];
  const samples: { timestamp: number; strategy: number; price: number | null }[] = [];
  for (const [i, { timestamp, value, price }] of props.points.entries()) {
    // The replay may repeat its last sample at a fold boundary. It is still one close.
    const previous = props.points[i - 1];
    if (timestamp === previous?.timestamp && value === previous.value && price === previous.price) continue;
    if (!Number.isFinite(new Date(timestamp).getTime()) || (previous && timestamp <= previous.timestamp)) return [];
    const portfolio = units(value, 18);
    const close = units(price, 36);
    if (portfolio === null) return [];
    samples.push({
      timestamp,
      strategy: Number(percentOf(portfolio - capital, capital)),
      price: opening && close !== null ? Number(percentOf(close - opening, opening)) : null,
    });
  }
  return samples;
});
watch(series, reset);
/** A grid cell can lie between sampled portfolio valuations. Never snap it to a different hour. */
const shown = computed(() => {
  if (props.probeAt == null) return cursor.value;
  const sample = nearest(props.probeAt);
  return series.value[sample]?.timestamp === props.probeAt ? sample : null;
});
const index = computed(() => shown.value ?? cursor.value ?? series.value.length - 1);
const current = computed(() => (props.probeAt != null && shown.value === null ? undefined : series.value[index.value]));
const domain = computed(() => ({
  first: series.value[0]?.timestamp ?? 0,
  last: series.value.at(-1)?.timestamp ?? 0,
}));
const boundaries = computed(() =>
  props.folds
    .slice(1)
    .map((fold) => fold.startAt)
    .filter((at) => at > domain.value.first && at < domain.value.last)
);

/** Preserve all spikes. Label the limits outside the plotting area so a peak cannot hide them. */
const scale = computed(() => {
  let min = -1;
  let max = 1;
  for (const sample of series.value) {
    max = Math.max(max, sample.strategy, sample.price ?? 0);
    min = Math.min(min, sample.strategy, sample.price ?? 0);
  }
  return { min: Math.floor(min), max: Math.ceil(max) };
});

/** Horizontal distance in percent follows elapsed time, even for sparsely sampled histories. */
function position(timestamp: number): number {
  const { first, last } = domain.value;
  return last === first ? 50 : ((timestamp - first) * 100) / (last - first);
}

/** The replay control follows elapsed market time, including during a manual seek. */
const elapsed = computed(() => (shown.value === null || !current.value ? null : position(current.value.timestamp)));

/** Both returns use the same top, bottom and zero position. */
function level(value: number): number {
  return ((scale.value.max - value) * 100) / (scale.value.max - scale.value.min);
}
const zero = computed(() => level(0));

/** Close each area at the zero baseline. A missing price starts a gap in both the trace and the fill. */
function trace(key: (typeof keys)[number]) {
  const lines: string[] = [];
  const areas: string[] = [];
  let segment: string[] = [];
  let startX = '';
  for (let i = 0; i < series.value.length; i++) {
    const point = series.value[i];
    const value = point[key];
    if (value === null) continue;
    const x = (position(point.timestamp) * 10).toFixed(2);
    if (!segment.length) startX = x;
    segment.push(`${x} ${level(value).toFixed(2)}`);
    if (series.value[i + 1]?.[key] == null) {
      const line = 'M' + segment.join(' L');
      lines.push(line);
      areas.push(`${line} V${zero.value} H${startX} Z`);
      segment = [];
    }
  }
  return { line: lines.join(' '), area: areas.join(' ') };
}
const paths = computed(() => ({ strategy: trace('strategy'), price: trace('price') }));

/** Keep the marker circular at any chart aspect ratio. */
function marker(timestamp: number, value: number) {
  return { left: position(timestamp) + '%', top: level(value) + '%' };
}

/** Align trades to the rendered segment at their receipt time, even between reduced samples. */
const fillMarks = computed(() =>
  props.fills.flatMap(({ timestamp, side }, i) => {
    if (!Number.isFinite(timestamp) || timestamp < domain.value.first || timestamp > domain.value.last) return [];
    const next = series.value.findIndex((point) => point.timestamp >= timestamp);
    const end = series.value[next];
    if (!end) return [];
    const start = series.value[next - 1];
    const weight =
      start && end.timestamp > start.timestamp ? (end.timestamp - timestamp) / (end.timestamp - start.timestamp) : 0;
    const value = end.strategy + weight * ((start?.strategy ?? end.strategy) - end.strategy);
    return [{ key: `${timestamp}-${i}`, row: i, side, style: marker(timestamp, value) }];
  })
);

/** Only count receipts actually shown. Even two sales in the same close keep distinct identities. */
const matched = computed(() => {
  const rows = new Set<number>();
  if (!props.highlight) return rows;
  const requested = new Set(props.highlight.rows);
  for (const mark of fillMarks.value) {
    if (mark.side === 'sell' && requested.has(mark.row)) rows.add(mark.row);
  }
  return rows;
});

/** Binary search keeps the playhead on a recorded sample even on sparse or irregular histories. */
function nearest(timestamp: number): number {
  const samples = series.value;
  let low = 0;
  let high = samples.length - 1;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (samples[mid].timestamp < timestamp) low = mid + 1;
    else high = mid;
  }
  return low > 0 && timestamp - samples[low - 1].timestamp <= samples[low].timestamp - timestamp ? low - 1 : low;
}

/** The readout follows the selected close even when its sign differs from the final result. */
function sign(value?: number | null) {
  return !value ? '' : value > 0 ? 'up' : 'down';
}

watch(cursor, (value) => {
  if (props.replay) emit('inspectClose', value === null ? null : (series.value[value]?.timestamp ?? null));
});
const playing = ref(false);
const playLabel = computed(() =>
  playing.value
    ? props.replay?.pause
    : cursor.value !== null && cursor.value < series.value.length - 1
      ? props.replay?.resume
      : props.replay?.play
);
let frame = 0;
let previous: number | null = null;
let progress = 0;
let inView = true;
let autoStart = true;
let observer: IntersectionObserver | undefined;
let reduced: MediaQueryList | undefined;

/** Stop scheduling when outside the viewport without counting hidden time. */
function schedule() {
  cancelAnimationFrame(frame);
  previous = null;
  if (playing.value && props.probeAt == null && inView && !document.hidden) frame = requestAnimationFrame(advance);
}
watch(() => props.probeAt != null, schedule);

/** Cover the recorded time interval once, then return to the complete results. */
function advance(now: number) {
  if (previous !== null) progress += (now - previous) / 12000;
  previous = now;
  if (progress >= 1) return reset();
  const { first, last } = domain.value;
  cursor.value = nearest(first + progress * (last - first));
  frame = requestAnimationFrame(advance);
}

/** A user's selection always takes priority over playback. */
function stop() {
  autoStart = false;
  playing.value = false;
  if (frame) cancelAnimationFrame(frame);
  frame = 0;
}

/** Restore the latest comparison on Escape, idle timeout or a changed study. */
function reset() {
  stop();
  cursor.value = null;
}

/** Resume at the inspected close or restart after reaching the last point. */
function toggle() {
  if (playing.value) return stop();
  autoStart = false;
  if (cursor.value === null || cursor.value === series.value.length - 1) cursor.value = 0;
  progress = position(series.value[cursor.value].timestamp) / 100;
  playing.value = true;
  schedule();
}

/** Jump to a selected period's last recorded close. Selecting the same period again restores the overview. */
function seekPeriod(fold: QuantFold) {
  let last = series.value.length - 1;
  while (last >= 0 && series.value[last].timestamp > fold.endAt) last--;
  if (last >= 0 && series.value[last].timestamp < fold.startAt) last = -1;
  stop();
  cursor.value = last < 0 || cursor.value === last ? null : last;
}
defineExpose({ seekPeriod });

onMounted(() => {
  if (!props.replay) return;
  reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  reduced?.addEventListener?.('change', reset);
  document.addEventListener('visibilitychange', schedule);
  if (typeof IntersectionObserver === 'undefined' || !root.value) return;
  observer = new IntersectionObserver(
    ([entry]) => {
      inView = entry.isIntersecting && entry.intersectionRatio >= 0.4;
      if (inView && autoStart && series.value.length > 1 && !reduced?.matches && !props.paused) toggle();
      else schedule();
    },
    { threshold: [0, 0.4] }
  );
  observer.observe(root.value);
});
watch(
  () => props.paused,
  (paused) => {
    if (paused) reset();
  }
);
onBeforeUnmount(() => {
  stop();
  observer?.disconnect();
  reduced?.removeEventListener?.('change', reset);
  document.removeEventListener('visibilitychange', schedule);
});

/** Snap to an actual sample on touch down or pointer motion. */
function inspect(event: PointerEvent): void {
  const rect = track.value?.getBoundingClientRect();
  if (!rect?.width) return;
  // Release a pinned hourly probe before scrubbing. Touch browsers can leave the grid focused.
  if (props.replay && event.type === 'pointerdown' && event.pointerType === 'touch') {
    (event.currentTarget as HTMLElement).focus({ preventScroll: true });
  }
  stop();
  const { first, last } = domain.value;
  cursor.value = nearest(first + ((event.clientX - rect.left) / rect.width) * (last - first));
}

/** A tapped sample stays readable after the finger lifts. */
function leave(event: PointerEvent): void {
  if (!playing.value && event.pointerType !== 'touch') cursor.value = null;
}

/** Move by recorded samples on the left-to-right timeline and let Escape restore the summary. */
function navigate(event: KeyboardEvent): void {
  const end = series.value.length - 1;
  const targets: Record<string, number> = {
    Home: 0,
    End: end,
    ArrowRight: index.value + 1,
    ArrowUp: index.value + 1,
    ArrowLeft: index.value - 1,
    ArrowDown: index.value - 1,
    PageUp: index.value + 10,
    PageDown: index.value - 10,
  };
  if (event.key === 'Escape') cursor.value = null;
  else if (Object.hasOwn(targets, event.key)) cursor.value = Math.max(0, Math.min(end, targets[event.key]));
  else return;
  stop();
  event.preventDefault();
}
const dateOptions = { month: 'short', day: 'numeric', timeZone: 'UTC' } as const;
const dateFormat = computed(() => new Intl.DateTimeFormat(props.locale, dateOptions));
const timeFormat = computed(
  () =>
    new Intl.DateTimeFormat(props.locale, {
      ...dateOptions,
      hour: '2-digit',
      minute: '2-digit',
      timeZoneName: 'short',
    })
);
const percentFormat = computed(
  () =>
    new Intl.NumberFormat(props.locale, {
      style: 'percent',
      signDisplay: 'exceptZero',
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    })
);

/** Show real zero separately from an unavailable holding comparison. */
function formatPercent(value?: number | null): string {
  return value == null ? '—' : percentFormat.value.format(value / 100);
}

const sampleTime = computed(() => (current.value ? timeFormat.value.format(current.value.timestamp) : ''));
const readout = computed(() =>
  [
    sampleTime.value,
    `${props.strategyLabel} ${formatPercent(current.value?.strategy)}`,
    `${props.priceLabel} ${formatPercent(current.value?.price)}`,
  ].join(', ')
);
</script>

<style scoped lang="scss">
.equity {
  --equity-pink: var(--s-color-theme-accent, #f8087b);
  --equity-blue: color-mix(in srgb, var(--s-color-status-info, #479aef) 84%, var(--equity-pink));
  --equity-muted: var(--s-color-base-content-secondary, #6e6168);
  --equity-base: var(--s-color-base-background, #faf4f8);
  --equity-guide: color-mix(in srgb, var(--equity-muted) 18%, transparent);
  min-width: 0;
  margin: 0;
  padding: 16px;
  border-radius: 18px;
  background: var(--equity-base);
  box-shadow: var(--q-inset);
  font-variant-numeric: tabular-nums;
}
.equity-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 24px;
  color: var(--equity-muted);
  font-size: 12px;
  line-height: 1.3;
  span {
    min-width: 84px;
    max-width: 100%;
    overflow-wrap: anywhere;
  }
  span::before {
    content: '';
    display: inline-block;
    width: 9px;
    height: 9px;
    margin-inline-end: 6px;
    border-radius: 50%;
    background: var(--equity-pink);
  }
  .legend-price::before {
    background: var(--equity-blue);
    border-radius: 2px;
  }
  strong {
    display: block;
    font-size: 21px;
    letter-spacing: -0.025em;
    color: var(--s-color-base-content-primary, #2a171f);
  }
}
.equity-play {
  display: grid;
  place-items: center;
  color: var(--q-ink);
  background: var(--q-panel, var(--equity-base));
  border: 1px solid var(--equity-guide);
  border-radius: 50%;
  width: 36px;
  height: 36px;
  padding: 0;
  cursor: pointer;
  &:hover {
    color: var(--q-action);
  }
  &:focus-visible {
    outline: 2px solid var(--q-pink);
    outline-offset: 2px;
  }
}
.equity-elapsed {
  display: none;
}
@container quant-study (max-width: 480px) {
  .equity-play {
    position: relative;
    width: 44px;
    height: 44px;
    color: var(--q-action);
    box-shadow: 0 2px 5px var(--q-dark);
  }
  .equity-elapsed {
    display: block;
    position: absolute;
    inset: -1px;
    width: 44px;
    height: 44px;
    fill: none;
    stroke: var(--q-pink);
    stroke-width: 2.5;
    transform: rotate(-90deg);
  }
}
.linked-up {
  --receipt: var(--q-positive);
}
.linked-down {
  --receipt: var(--q-negative);
}
.linked-flat {
  --receipt: var(--q-ink);
}
.equity-highlight {
  display: flex;
  gap: 7px;
  justify-self: center;
  align-items: center;
  padding: 6px 8px;
  max-width: 100%;
  min-height: 32px;
  border: 1px solid color-mix(in srgb, var(--receipt) 30%, transparent);
  border-radius: 8px;
  color: var(--receipt);
  background: var(--equity-base);
  font: 600 11px/1.25 var(--q-mono);
  cursor: pointer;
  bdi:last-of-type {
    color: var(--q-ink);
    overflow-wrap: anywhere;
  }
  svg {
    flex: none;
  }
  &:hover {
    border-color: currentColor;
  }
  &:focus-visible {
    outline: 2px solid var(--q-pink);
    outline-offset: 2px;
  }
}
@container (width < 420px) {
  .equity-highlight {
    grid-column: 1 / -1;
    grid-row: 2;
  }
}
.equity-plot {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 12px 9px;
  margin: 16px 5px 0 0;
  direction: ltr;
  color: var(--equity-muted);
  font-size: 11px;
  line-height: 1.25;
  touch-action: pan-y;
  cursor: crosshair;
  &:focus-visible {
    outline: 2px solid var(--s-color-focus-ring, #ab0555);
    outline-offset: 6px;
    border-radius: 4px;
  }
}
.equity-y {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  align-items: flex-end;
  margin-block: -6px;
}
.equity-track {
  position: relative;
  height: 146px;
  border-block: 1px solid var(--equity-guide);
  svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    overflow: visible;
  }
  i {
    position: absolute;
    pointer-events: none;
  }
}
.strategy {
  color: var(--equity-pink);
}
.price {
  color: var(--equity-blue);
}
.equity-zero,
.equity-line,
.equity-price {
  vector-effect: non-scaling-stroke;
  fill: none;
  stroke: currentColor;
  stroke-linejoin: round;
  stroke-linecap: round;
}
.equity-line {
  stroke-width: 2.8;
}
.equity-price {
  stroke-width: 1.65;
}
.equity-zero {
  stroke: var(--equity-muted);
  opacity: 0.32;
}
.equity-tick {
  bottom: -5px;
  height: 5px;
  border-inline-start: 1px solid var(--equity-guide);
}
.equity-future {
  inset: -1px -5px;
  background: color-mix(in srgb, var(--equity-base) 70%, transparent);
}
.replaying .equity-cursor {
  border-color: var(--q-pink);
  box-shadow: -7px 0 12px 2px color-mix(in srgb, var(--q-pink) 20%, transparent);
}
.equity-cursor,
.equity-gap {
  inset-block: -4px;
  border-inline-start: 1px solid var(--equity-muted);
}
.equity-gap {
  border-inline-start-style: dashed;
}
.equity-fill,
.equity-dot {
  width: 6px;
  height: 6px;
  transform: translate(-50%, -50%);
  background: currentColor;
  border: 1px solid var(--equity-base);
  border-radius: 50%;
  &.buy {
    color: var(--equity-pink);
  }
  &.sell {
    color: var(--equity-blue);
  }
}
.equity-track.linked {
  isolation: isolate;
  .equity-fill:not(.matched) {
    opacity: 0.35;
  }
  .equity-fill.matched {
    z-index: 1;
    width: 10px;
    height: 10px;
    color: var(--receipt);
    box-shadow: 0 0 0 4px color-mix(in srgb, currentColor 22%, transparent);
  }
  .equity-dot,
  .equity-cursor {
    z-index: 2;
  }
}
.equity-dot {
  width: 11px;
  height: 11px;
  border-width: 2px;
  box-shadow: 0 0 0 4px color-mix(in srgb, currentColor 16%, transparent);
  &.price {
    border-radius: 3px;
  }
}
.equity-dates {
  grid-column: 2;
  display: flex;
  justify-content: space-between;
  gap: 8px;
}
.equity-time {
  margin-inline: auto;
  color: var(--s-color-base-content-primary, #2a171f);
  font-weight: 700;
}
@container quant-study (max-width: 480px) {
  .equity-track .equity-tick {
    inset-block: 0 -4px;
    height: auto;
    border-inline-start-style: dashed;
  }
  .equity .equity-cursor {
    border-inline-start: 2px solid var(--q-pink);
    translate: -1px 0;
  }
  .equity .equity-fill:not(.matched) {
    width: 5px;
    height: 5px;
  }
}
@media (prefers-reduced-motion: no-preference) {
  .equity-track:not(.calm) .matched::after {
    content: '';
    position: absolute;
    inset: -2px;
    border: 1px solid currentColor;
    border-radius: 50%;
    animation: receipt-pulse 720ms ease-out forwards;
  }
  .equity-track {
    animation: equity-reveal 1.15s cubic-bezier(0.25, 0.75, 0.25, 1) both;
  }
  .replaying .equity-track,
  .equity-plot:is(:hover, :focus) .equity-track {
    clip-path: none !important;
  }
  .equity-dot.strategy {
    animation: equity-pulse 1.1s 1s ease-out 2;
  }
}
@keyframes receipt-pulse {
  to {
    opacity: 0;
    transform: scale(2.5);
  }
}
@keyframes equity-reveal {
  from {
    clip-path: inset(-10px 100% -10px -10px);
  }
  to {
    clip-path: inset(-10px);
  }
}
@keyframes equity-pulse {
  0% {
    box-shadow: 0 0 0 3px color-mix(in srgb, currentColor 32%, transparent);
  }
  100% {
    box-shadow: 0 0 0 12px transparent;
  }
}
</style>
