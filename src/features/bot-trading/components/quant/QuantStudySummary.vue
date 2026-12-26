<template>
  <div v-if="run" class="study" :class="{ paused }" data-testid="quant-study-summary">
    <div class="study-grid">
      <div class="study-ledger" :data-testid="watchId('test')">
        <div class="study-overview">
          <dl class="study-total" :class="{ wide: !hours.columns }">
            <div class="study-main">
              <dt>
                {{ t('bots.playground.return') }} <span>XOR / {{ market.asset.symbol }}</span>
              </dt>
              <dd data-testid="quant-study-return" :class="tone(run.returnPercent)" dir="ltr">
                <span :class="{ 'study-accessible': matrix }" :data-testid="watchId('return')">{{ headline }}</span>
                <svg
                  v-if="matrix"
                  :key="market.asset.address + headline"
                  class="study-matrix"
                  :viewBox="`0 0 ${matrix.width} 8`"
                  preserveAspectRatio="xMinYMid meet"
                  aria-hidden="true"
                >
                  <defs>
                    <pattern :id="gridId" width="1" height="1" patternUnits="userSpaceOnUse">
                      <circle cx=".5" cy=".5" r=".26" fill="currentColor" />
                    </pattern>
                  </defs>
                  <rect width="100%" height="7" :fill="`url(#${gridId})`" opacity=".08" />
                  <g
                    v-for="(glyph, index) in matrix.glyphs"
                    :key="index"
                    :class="{ accent: glyph.accent }"
                    :style="{ '--delay': `${index * 65}ms` }"
                  >
                    <circle v-for="(dot, i) in glyph.dots" :key="i" :cx="dot.x" :cy="dot.y" r=".35" />
                  </g>
                </svg>
              </dd>
            </div>
          </dl>
          <div v-if="hours.columns" class="study-hours" data-testid="study-hours">
            <span class="hour-label">
              {{ t('bots.calmSetup.hourlyCloses') }} <b>{{ closes?.length.toLocaleString(locale) }}</b>
            </span>
            <div
              class="hour-grid"
              :class="{ dense: hours.rows === 24 }"
              data-testid="hour-grid"
              role="slider"
              tabindex="0"
              dir="ltr"
              :aria-label="t('bots.calmSetup.hourlyCloses')"
              :aria-valuemin="0"
              :aria-valuemax="lastHour"
              :aria-valuenow="hourIndex"
              :aria-valuetext="hourLabel"
              @pointerdown="inspectHour"
              @pointermove="inspectHour"
              @pointerleave="leaveHours"
              @pointercancel="probe = null"
              @blur="probe = null"
              @keydown="navigateHours"
            >
              <svg aria-hidden="true" :viewBox="`0 0 ${hours.columns} ${hours.rows}`" preserveAspectRatio="none">
                <g :id="cellsId">
                  <path
                    v-for="(d, key) in hours.paths"
                    :key="key"
                    :class="key"
                    :d="d"
                    :fill="cellColor[key]"
                    :opacity="key === 'flat' ? 0.115 : 1"
                  />
                </g>
                <g v-if="cell" fill="var(--q-ink)">
                  <rect :x="cell.x" width="1" :height="hours.rows" opacity=".5" />
                  <rect :y="cell.y" height="1" :width="hours.columns" opacity=".18" />
                </g>
              </svg>
              <i v-if="cell" class="hour-marker" :style="cell.style" aria-hidden="true" />
            </div>
            <div v-if="probe !== null && cell" class="hour-lens" data-testid="hour-lens" aria-hidden="true">
              <svg :viewBox="`${cell.x - 2} ${cell.y - 2} 4.78 4.78`">
                <use :href="`#${cellsId}`" />
                <rect :x="cell.x - 0.08" :y="cell.y - 0.08" width=".94" height=".94" fill="none" />
              </svg>
              <div>
                <time>{{ hourTime }}</time>
                <strong>{{ hourPrice }} XOR</strong>
              </div>
            </div>
            <div class="hour-counts">
              <span class="up">↑ {{ hours.counts.up.toLocaleString(locale) }}</span>
              <span class="flat">→ {{ hours.counts.flat.toLocaleString(locale) }}</span>
              <span class="down">↓ {{ hours.counts.down.toLocaleString(locale) }}</span>
            </div>
          </div>
          <dl class="study-metrics">
            <div class="study-metric">
              <dt>{{ t('bots.quant.priceChange', { symbol: market.asset.symbol }) }}</dt>
              <dd :class="tone(run.priceChangePercent)" :data-testid="watchId('hold')" dir="ltr">
                {{ signed(run.priceChangePercent) }}
              </dd>
            </div>
            <div class="study-metric">
              <dt>{{ t('bots.quant.trades') }}</dt>
              <dd>{{ run.trades.toLocaleString(locale) }}</dd>
            </div>
            <div class="study-metric">
              <dt>{{ t('bots.quant.drawdown') }}</dt>
              <dd dir="ltr">{{ signed(run.drawdownPercent, false) }}</dd>
            </div>
          </dl>
        </div>
        <ol v-if="market.folds.length" class="quant-folds">
          <li
            v-for="(fold, i) in market.folds"
            :key="fold.startAt"
            :class="[tone(fold.returnPercent), { inspecting: inspection === i }]"
          >
            <button
              type="button"
              :data-testid="'study-period-' + i"
              :aria-pressed="inspection === i"
              @click="equity?.seekPeriod(fold)"
            >
              <strong :class="{ idle: !fold.family }">{{
                fold.family ? signed(fold.returnPercent) : t('bots.quant.equity.idle')
              }}</strong>
              <time>{{ dates.format(fold.startAt) }} – {{ dates.format(fold.endAt) }}</time>
              <span v-if="fold.family" class="study-trades">{{
                t('bots.quant.equity.trades', { count: fold.trades })
              }}</span>
              <span v-if="candles[i].length" class="study-close" :class="tone(fold.priceChangePercent)">
                <svg aria-hidden="true" viewBox="0 -2 100 33" preserveAspectRatio="none">
                  <g v-for="(candle, n) in candles[i]" :key="n" :class="candle.tone">
                    <path :d="`M${candle.x} ${candle.high}V${candle.low}`" stroke="currentColor" stroke-width="1" />
                    <rect
                      :x="candle.x - 1.5"
                      :y="candle.top"
                      width="3"
                      :height="candle.height"
                      rx=".4"
                      fill="currentColor"
                    />
                  </g>
                </svg>
                <span
                  >{{ market.asset.symbol }} <b dir="ltr">{{ signed(fold.priceChangePercent) }}</b></span
                >
              </span>
            </button>
          </li>
        </ol>
        <h4 class="study-window">{{ period }}</h4>
      </div>
      <QuantEquity
        :key="market.asset.address"
        ref="equity"
        :points="timeline"
        :probe-at="probeAt"
        :paused="paused"
        :replay="replay"
        @inspect-close="timestamp = $event"
        :highlight="linkedSales"
        @clear-highlight="emit('clearHighlight')"
        :folds="market.folds"
        :fills="run.fills"
        :capital="QUANT_CAPITAL_XOR"
        :locale="locale"
        :strategy-label="t('bots.quant.equity.strategy')"
        :price-label="t('bots.quant.priceChange', { symbol: market.asset.symbol })"
        :aria-label="t('bots.quant.equity.title')"
        :class="[tone(run.returnPercent), 'hold-' + tone(run.priceChangePercent)]"
      />
    </div>
    <QuantSelectionSummary :folds="market.folds" :inspection="inspection" :locale="locale" />
  </div>
</template>

<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import { fromCodec } from '@/features/bot-trading/amounts';
import { hourMatrix, periodCandles, studyTimeline } from '@/features/bot-trading/quant-study-display';
import { useTranslation } from '@/composables/useTranslation';
import { QUANT_CAPITAL_XOR, type QuantMarketResult } from '@/features/bot-trading/quant-loop';
import { FPNumber } from '@/lib/substrate/math';
import QuantEquity from './QuantEquity.vue';
import QuantSelectionSummary from './QuantSelectionSummary.vue';

defineOptions({ name: 'QuantStudySummary' });

/**
 * Pair one market's blind simulation with its four test periods and exact sampled curve.
 * The headline always describes the full test. The sampled legend and period highlight follow the replay.
 */
const props = defineProps<{
  market: QuantMarketResult;
  closes?: readonly bigint[];
  locale?: string;
  paused?: boolean;
  /** Receipt indexes in the full replay, including the intervening buys. */
  highlight?: { label: string; rows: readonly number[] } | null;
}>();
const emit = defineEmits<{ clearHighlight: [] }>();
const { t } = useTranslation();
const run = computed(() => props.market.walkForward);
/** A board range has one sign, independent of the return on the whole portfolio. */
const linkedSales = computed(() => {
  if (!props.highlight) return null;
  const fills = run.value?.fills;
  const sale = props.highlight.rows.find((row) => fills?.[row]?.side === 'sell');
  return {
    ...props.highlight,
    tone: fills && sale !== undefined ? tone(fills[sale].pnlPercent) : 'flat',
    sells: t('bots.studio.chart.sells'),
    clear: t('bots.studio.parallel.clear'),
  };
});
const equity = ref<InstanceType<typeof QuantEquity> | null>(null);
const gridId = useId();
const replay = computed(() => ({
  play: t('bots.playground.replay'),
  pause: t('bots.pause'),
  resume: t('bots.research.play'),
}));
const timestamp = ref<number | null>(null);
const hours = computed(() => hourMatrix(props.closes ?? []));
const cellsId = useId();
// Presentation attributes travel with the geometry into the magnifier's SVG use tree.
const cellColor = { up: 'var(--q-positive)', flat: 'var(--q-ink)', down: 'var(--q-negative)' };
const HOUR = 3_600_000;
const lastHour = computed(() => (props.closes?.length ?? 0) - 1);
const probe = ref<number | null>(null);
const probeAt = computed(() => (probe.value === null || !run.value ? null : run.value.startAt + probe.value * HOUR));
watch([hours, run], () => {
  probe.value = timestamp.value = null;
});

/** Follow the chart during replay and magnify one exact grid cell during manual inspection. */
const cell = computed(() => {
  const at = probeAt.value ?? timestamp.value;
  if (at === null || !run.value) return null;
  const index = (at - run.value.startAt) / HOUR;
  if (!Number.isInteger(index) || index < 0 || index > lastHour.value) return null;
  const { rows, columns } = hours.value;
  const x = Math.floor(index / rows);
  const y = index % rows;
  return {
    index,
    x,
    y,
    style: { left: ((x + 0.39) * 100) / columns + '%', top: ((y + 0.39) * 100) / rows + '%' },
  };
});
const hourIndex = computed(() => cell.value?.index ?? lastHour.value);
const hourFormat = computed(
  () =>
    new Intl.DateTimeFormat(props.locale, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone: 'UTC',
      timeZoneName: 'short',
    })
);
const hourTime = computed(() => (run.value ? hourFormat.value.format(run.value.startAt + hourIndex.value * HOUR) : ''));
/** Seven significant digits, rounded half up only for display, including very small positive closes. */
const hourPrice = computed(() => {
  const close = props.closes?.[hourIndex.value];
  if (!close || close < 0n) return '—';
  const amount = new FPNumber(fromCodec(close.toString(), 36), 36);
  return amount.value.precision(7, 4).toString().replace('.', FPNumber.DELIMITERS_CONFIG.decimal);
});
const hourLabel = computed(() => `${hourTime.value} · ${hourPrice.value} XOR / ${props.market.asset.symbol}`);

/** Hours read down each column. Empty cells at the end of a partial column have no close. */
function inspectHour(event: PointerEvent): void {
  const grid = event.currentTarget as HTMLElement;
  const rect = grid.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  if (event.type === 'pointerdown') grid.focus({ preventScroll: true });
  const { columns, rows } = hours.value;
  const x = Math.floor(((event.clientX - rect.left) * columns) / rect.width);
  const y = Math.floor(((event.clientY - rect.top) * rows) / rect.height);
  const index = x * rows + y;
  probe.value = x >= 0 && y >= 0 && y < rows && index <= lastHour.value ? index : null;
}

/** Leave a tapped close visible when the finger lifts. */
function leaveHours(event: PointerEvent): void {
  if (event.pointerType !== 'touch') probe.value = null;
}

/** Step by one hour or by a whole column. Escape restores the timeline's previous position. */
function navigateHours(event: KeyboardEvent): void {
  const at = hourIndex.value;
  const targets: Record<string, number> = {
    ArrowRight: at + 1,
    ArrowUp: at + 1,
    ArrowLeft: at - 1,
    ArrowDown: at - 1,
    PageUp: at + hours.value.rows,
    PageDown: at - hours.value.rows,
    Home: 0,
    End: lastHour.value,
  };
  if (event.key === 'Escape') probe.value = null;
  else if (Object.hasOwn(targets, event.key)) probe.value = Math.max(0, Math.min(lastHour.value, targets[event.key]));
  else return;
  event.preventDefault();
}

const inspection = computed(() => {
  const at = probeAt.value ?? timestamp.value;
  return at === null ? -1 : props.market.folds.findIndex((fold) => at >= fold.startAt && at <= fold.endAt);
});
const timeline = computed(() => studyTimeline(props.market, props.closes ?? []));
const candles = computed(() => {
  const start = run.value?.startAt;
  return props.market.folds.map((fold) =>
    start != null && props.closes ? periodCandles(props.closes, fold.startAt - start, fold.endAt - start) : []
  );
});
const dates = computed(
  () => new Intl.DateTimeFormat(props.locale, { month: 'short', day: 'numeric', timeZone: 'UTC' })
);
const period = computed(() => {
  const test = run.value;
  if (!test) return '';
  return t('bots.quant.test.title', {
    start: dates.value.format(test.startAt),
    end: dates.value.format(test.endAt),
    days: Math.round((test.endAt - test.startAt) / 86_400_000),
  });
});

/** Only a watch market needs the test identifiers here. Deployable markets own them on their cards. */
function watchId(metric: 'test' | 'hold' | 'return'): string | undefined {
  return props.market.status === 'watch' ? `quant-${metric}-${props.market.asset.symbol}` : undefined;
}

/** Match the replay cards' half-up percentages, retaining the sign of small nonzero results. */
function signed(raw: string, showSign = true): string {
  const value = new FPNumber(raw);
  const digits = !value.isZero() && value.dp(1, 4).isZero() ? 2 : 1;
  const sign = !showSign || value.isZero() ? '' : value.isGtZero() ? '+' : '-';
  return `${sign}${value.abs().dp(digits, 4).toLocaleString(digits, true)}%`;
}

/** True zero gets neutral ink, including inactive periods. */
function tone(raw: string): string {
  const value = new FPNumber(raw);
  return value.isZero() ? 'flat' : value.isGtZero() ? 'up' : 'down';
}

// Seven rows per character with each lit dot encoded as 1. Separators get their own tighter spacing.
const font: Record<string, string> = {
  '0': '01110/10001/10001/10001/10001/10001/01110',
  '1': '00100/01100/00100/00100/00100/00100/01110',
  '2': '01110/10001/00001/00010/00100/01000/11111',
  '3': '11110/00001/00001/01110/00001/00001/11110',
  '4': '00010/00110/01010/10010/11111/00010/00010',
  '5': '11111/10000/10000/11110/00001/00001/11110',
  '6': '00110/01000/10000/11110/10001/10001/01110',
  '7': '11111/00001/00010/00100/00100/01000/01000',
  '8': '01110/10001/10001/01110/10001/10001/01110',
  '9': '01110/10001/10001/01111/00001/00010/01100',
  '%': '0100001/1010010/0100100/0001000/0010010/0100101/1000010',
  '+': '00000/00100/00100/11111/00100/00100/00000',
  '-': '00000/00000/00000/11111/00000/00000/00000',
  '.': '0/0/0/0/0/0/1',
  ',': '00/00/00/00/00/01/01/10',
  ' ': '00',
};

const headline = computed(() => (run.value ? signed(run.value.returnPercent) : ''));

/** Lay out a compact SVG. Use the normal text if the locale uses an unsupported separator. */
const matrix = computed(() => {
  let width = 0;
  const glyphs: { accent: boolean; dots: { x: number; y: number }[] }[] = [];
  for (const symbol of headline.value.replace(/\s/g, ' ')) {
    const rows = font[symbol]?.split('/');
    if (!rows) return null;
    const dots: { x: number; y: number }[] = [];
    for (const [y, row] of rows.entries()) {
      for (const [x, bit] of [...row].entries()) if (bit === '1') dots.push({ x: width + x + 0.5, y: y + 0.5 });
    }
    glyphs.push({ accent: '+-%'.includes(symbol), dots });
    width += rows[0].length + 1;
  }
  return { glyphs, width: width - 1 };
});
</script>

<style scoped lang="scss">
.study {
  container-type: inline-size;
  container-name: quant-study;
  min-width: 0;
  font-family: var(--q-mono);
  font-variant-numeric: tabular-nums;
  color: var(--q-ink);
  --study-accent: var(--q-ink);
}
.flat {
  --study-accent: var(--q-ink);
}
.up {
  --study-accent: var(--q-positive);
}
.down {
  --study-accent: var(--q-negative);
}
.study-grid {
  display: grid;
  grid-template-columns: #{'minmax(0, 1fr) minmax(0, 1.08fr)'};
  align-items: center;
  gap: 28px;
}
.study-ledger {
  min-width: 0;
  display: grid;
  gap: 11px;
  overflow-wrap: anywhere;
}
.study-overview {
  display: grid;
  align-items: center;
  gap: 9px 12px;
  grid-template-columns: #{'minmax(0,1fr) minmax(0,32%)'};
}
.study-total {
  min-width: 0;
  margin: 0;
  dd {
    margin: 0;
  }
}
.study-hours {
  position: relative;
  display: grid;
  min-width: 0;
  gap: 6px;
  .hour-label,
  .hour-counts {
    text-transform: uppercase;
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 2px 5px;
    font-size: 10px;
    letter-spacing: 0.02em;
    color: var(--q-muted);
  }
  .hour-counts span {
    color: var(--study-accent);
    font-weight: 600;
  }
  .hour-counts .flat {
    color: var(--q-muted);
  }
  b {
    font-size: 12px;
    color: var(--q-ink);
  }
}
.hour-grid {
  position: relative;
  cursor: crosshair;
  touch-action: pan-y;
  height: 52px;
  min-width: 0;
  &:focus-visible {
    outline: 2px solid var(--q-pink);
    outline-offset: 3px;
    border-radius: 2px;
  }
  > svg {
    width: 100%;
    height: 100%;
  }
}
.hour-marker {
  position: absolute;
  translate: -50% -50%;
  pointer-events: none;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  border: 2px solid var(--q-panel);
  background: var(--q-ink);
  box-shadow: 0 0 0 1px var(--q-ink);
}
.hour-lens {
  position: absolute;
  z-index: 1;
  pointer-events: none;
  right: 0;
  bottom: calc(100% + 6px);
  display: flex;
  align-items: center;
  gap: 10px;
  width: max-content;
  max-width: min(100cqi, 240px);
  padding: 8px 10px;
  background: var(--q-surface);
  box-shadow: 0 3px 14px var(--q-dark);
  border-radius: 9px;
  border: 1px solid var(--q-border);
  font-size: 11px;
  line-height: 1.4;
  color: var(--q-muted);
  .study-hours:dir(rtl) & {
    right: auto;
    left: 0;
  }
  svg {
    flex: none;
    width: 43px;
    height: 43px;
    overflow: hidden;
  }
  rect {
    stroke: var(--q-ink);
    stroke-width: 0.16;
  }
  strong {
    display: block;
    margin-top: 3px;
    font-size: 13px;
    color: var(--q-ink);
  }
}
.study-total.wide,
.study-metrics {
  grid-column: 1 / -1;
}
.study-metrics {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 9px 12px;
  margin: 0;
  dd {
    margin: 0;
  }
}
.study-main {
  min-width: 0;
  dt {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 12px;
    font-size: 11px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.075em;
    color: var(--q-muted);
  }
  dt span {
    border: 1px solid color-mix(in srgb, var(--q-negative) 38%, transparent);
    color: var(--q-negative);
    border-radius: 16px;
    padding: 3px 8px;
    font-size: 10px;
    line-height: 1.15;
  }
  dd {
    position: relative;
    margin-top: 10px;
    font-size: 46px;
    font-weight: 700;
  }
}
.study-accessible {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}
.study-matrix {
  display: block;
  width: auto;
  max-width: 100%;
  height: 68px;
  overflow: visible;
  g {
    fill: var(--q-ink);
  }
  .accent {
    fill: var(--study-accent);
  }
}
.study-metric {
  display: flex;
  align-items: baseline;
  gap: 6px;
  background: color-mix(in srgb, var(--q-muted) 7%, transparent);
  padding: 2px 7px;
  border-radius: 5px;
  color: var(--q-muted);
  font-size: 11px;
  line-height: 1.4;
  dd {
    font-size: 12px;
    font-weight: 700;
    color: var(--study-accent);
  }
}
.quant-folds {
  display: grid;
  grid-template-columns: repeat(4, #{'minmax(0, 1fr)'});
  list-style: none;
  margin: 0;
  padding: 0;
  border-block: 1px solid var(--q-border);
  li {
    display: grid;
    min-width: 0;
    color: var(--q-muted);
    font-size: 10px;
    line-height: 1.25;
    border-inline-start: 1px solid var(--q-border);
    &:first-child {
      border: none;
    }
    &.inspecting {
      background: color-mix(in srgb, var(--q-pink) 5%, transparent);
      box-shadow: inset 0 2px var(--q-pink);
    }
  }
  button {
    display: grid;
    grid-template-rows: auto auto 1fr;
    text-align: start;
    padding: 10px 9px 8px;
    border: none;
    background: transparent;
    cursor: pointer;
    font: inherit;
    color: inherit;
    gap: 4px;
    &:hover {
      background: color-mix(in srgb, var(--q-muted) 6%, transparent);
    }
    &:focus-visible {
      outline: 2px solid var(--q-pink);
      outline-offset: -2px;
    }
  }
  .study-close {
    display: block;
    grid-row: 4;
    font-size: 10px;
    margin-top: 4px;
    b {
      color: var(--study-accent);
    }
    svg {
      display: block;
      width: 100%;
      height: 30px;
      margin-bottom: 4px;
    }
    g {
      color: var(--study-accent);
    }
    .flat {
      color: var(--q-muted);
    }
  }
  strong {
    font-size: 16px;
    line-height: 1.2;
    color: var(--study-accent);
    &.idle {
      font-size: 13px;
      line-height: 1.48;
    }
  }
}
.study-window {
  margin: 0;
  font: inherit;
  color: var(--q-muted);
  font-size: 11px;
}
.study :deep(.equity) {
  --equity-pink: var(--study-accent);
  --equity-blue: var(--q-muted);
  --equity-muted: var(--q-muted);
  --equity-guide: var(--q-border);
  --equity-base: var(--q-panel, var(--q-surface));
  box-shadow: none;
  border: 1px solid var(--q-border);
  border-radius: 14px;
  padding: 0;
}
.study :deep(.equity.flat.hold-up) {
  --equity-blue: var(--q-positive);
}
.study :deep(.equity.flat.hold-down) {
  --equity-blue: var(--q-negative);
}
.study :deep(.equity-legend) {
  background: color-mix(in srgb, var(--q-muted) 7%, transparent);
  border-radius: 13px 13px 0 0;
  padding: 10px 14px;
  justify-content: space-between;
  gap: 8px;
  font-size: 11px;
  align-items: center;
  display: grid;
  grid-template-columns: #{'minmax(0, 1fr) auto minmax(0, 1fr)'};
}
.study :deep(.equity-legend strong) {
  font-size: 17px;
  color: var(--q-ink);
}
.study :deep(.equity-legend .up) {
  color: var(--q-positive);
}
.study :deep(.equity-legend .down) {
  color: var(--q-negative);
}
.study :deep(.equity-plot) {
  margin: 16px 20px 12px 12px;
  row-gap: 10px;
  font-size: 10px;
}
.study :deep(.equity-track) {
  height: 186px;
}
.study :deep(.equity-time) {
  color: var(--q-ink);
}
.study :deep(.equity-legend span) {
  min-width: 0;
}
.study :deep(.equity-legend .legend-price) {
  text-align: end;
  grid-column: -2;
}
@container (min-width: 420px) {
  .study :deep(.equity-legend.linked) {
    grid-template-columns: #{'minmax(0, 1fr) auto auto minmax(0, 1fr)'};
  }
}
.study.paused :deep(.equity-track),
.study.paused :deep(.equity-dot) {
  animation: none;
}
@container (max-width: 850px) {
  .study-grid {
    grid-template-columns: #{'minmax(0, 1fr)'};
    gap: 18px;
  }
}
@container (max-width: 480px) {
  .study-grid {
    gap: 12px;
  }
  .study-overview {
    grid-template-columns: #{'minmax(0,1fr)'};
    gap: 12px;
  }
  .study-main {
    display: grid;
    grid-template-columns: #{'minmax(0, 39%) minmax(0, 1fr)'};
    align-items: center;
    gap: 8px;
    dt {
      font-size: 11px;
      line-height: 1.35;
      letter-spacing: 0.025em;
    }
    dt span {
      color: var(--q-ink);
      border-color: var(--q-border);
      background: var(--q-recess);
      letter-spacing: 0;
    }
    dd {
      margin: 0;
      text-align: right;
      font-size: clamp(24px, 10cqi, 40px);
    }
  }
  .study-matrix {
    margin-inline-start: auto;
    height: clamp(44px, 16cqi, 60px);
  }
  .study-metrics {
    grid-row: 2;
    display: grid;
    grid-template-columns: #{'minmax(0, 1.3fr) minmax(0, 0.85fr) minmax(0, 1.2fr)'};
    align-items: stretch;
    gap: 0;
  }
  .study-metric {
    display: grid;
    grid-template-rows: 1fr auto;
    gap: 2px;
    background: none;
    padding: 0;
    border-radius: 0;
    font-size: clamp(10px, 3.4cqi, 12px);
    &:nth-child(2) {
      text-align: center;
      border-inline: 1px solid var(--q-border);
    }
    &:last-child {
      text-align: end;
    }
    dd {
      font-size: clamp(14px, 4.8cqi, 18px);
    }
  }
  // Reserve the entire width for interaction, even with a long translated heading.
  .study-hours {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    border-top: 1px solid var(--q-border);
    padding-top: 9px;
    .hour-label,
    .hour-counts {
      font-size: clamp(10px, 3.3cqi, 12px);
      letter-spacing: 0;
      gap: 3px 7px;
    }
    .hour-grid {
      order: 1;
      flex: 0 0 100%;
      height: clamp(50px, 16cqi, 68px);
      &.dense {
        height: clamp(66px, 22cqi, 92px);
      }
    }
    .hour-marker {
      width: 11px;
      height: 11px;
      box-shadow:
        0 0 0 1px var(--q-ink),
        0 0 0 5px color-mix(in srgb, var(--q-ink) 14%, transparent);
    }
  }
  .quant-folds {
    grid-template-columns: repeat(2, #{'minmax(0, 1fr)'});
    button {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      justify-content: space-between;
      gap: 4px;
      padding: 10px clamp(6px, 2.3cqi, 12px);
      min-width: 0;
    }
    strong {
      font-size: clamp(15px, 5cqi, 18px);
    }
    .study-trades {
      order: 1;
    }
    time,
    .study-close {
      order: 2;
      width: 100%;
    }
    .study-close {
      margin-top: auto;
      svg {
        height: 26px;
      }
    }
    li:nth-child(odd) {
      border-inline-start: 0;
      padding-inline-start: 0;
    }
    li:nth-child(n + 3) {
      border-top: 1px solid var(--q-border);
    }
  }
  .study :deep(.equity-track) {
    height: 145px;
  }
  .study :deep(.equity-plot) {
    margin-inline: 8px 12px;
    column-gap: 6px;
  }
  .study :deep(.equity-legend) {
    padding: 9px 10px;
    font-size: clamp(10px, 3.4cqi, 12px);
    gap: 5px;
  }
  .study :deep(.equity-legend strong) {
    font-size: clamp(14px, 5.3cqi, 18px);
  }
}
@media (prefers-reduced-motion: no-preference) {
  .study:not(.paused) .study-matrix g {
    animation:
      study-arrive 420ms ease-out var(--delay) backwards,
      study-light 6s ease-in-out calc(1.4s + var(--delay)) infinite;
  }
}
@keyframes study-arrive {
  from {
    opacity: 0.42;
    transform: translateY(1.5px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}
@keyframes study-light {
  0%,
  13%,
  100% {
    opacity: 1;
  }
  6% {
    opacity: 0.62;
  }
}
</style>
