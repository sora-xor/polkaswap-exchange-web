<template>
  <section
    v-if="market"
    :class="['market-share', { 'market-share--compact': compact }]"
    :data-testid="compact ? 'market-share-actions' : 'market-share-widget'"
  >
    <template v-if="!compact">
      <header class="market-share__header">
        <div class="market-share__brand">
          <img class="market-share__logo" :src="polkamarktLogoUrl" alt="" aria-hidden="true" />
          <div>
            <span>{{ t('polkamarkt.share.kicker') }}</span>
            <h3>{{ t('polkamarkt.share.title') }}</h3>
          </div>
        </div>
        <a class="market-share__trade-link" :href="tradeLink" data-testid="market-share-trade-link">
          {{ t('polkamarkt.share.tradeLink') }}
        </a>
      </header>

      <div class="market-share__snapshot">
        <span class="market-share__meta">{{ market.category }} · {{ marketStatus }}</span>
        <strong>{{ market.title }}</strong>

        <div class="market-share__outcomes">
          <div
            v-for="side in outcomes"
            :key="side.outcome"
            class="market-share__outcome"
            :data-polkamarkt-outcome="side.outcome"
          >
            <span>{{ side.label }}</span>
            <strong>{{ side.percent }}</strong>
            <small>{{ side.price }}</small>
          </div>
        </div>

        <div class="market-share__split" :aria-label="splitLabel">
          <span
            v-for="side in outcomes"
            :key="side.outcome"
            class="market-share__split-segment"
            :data-polkamarkt-outcome="side.outcome"
            :style="{ width: side.width }"
          />
        </div>

        <div class="market-share__chart-header">
          <span
            v-for="side in outcomes"
            :key="side.outcome"
            class="market-share__chart-pill"
            :data-polkamarkt-outcome="side.outcome"
          >
            {{ side.label }} {{ side.percent }}
          </span>
        </div>

        <div class="market-share__chart" data-testid="market-share-chart">
          <svg
            role="img"
            :aria-label="splitLabel"
            :viewBox="`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`"
            preserveAspectRatio="none"
          >
            <g v-for="value in chartGridValues" :key="value">
              <line
                class="market-share__chart-grid"
                :x1="CHART_PADDING"
                :x2="CHART_WIDTH - CHART_PADDING"
                :y1="chartY(value)"
                :y2="chartY(value)"
              />
            </g>
            <path
              v-for="line in series"
              :key="line.outcome"
              class="market-share__chart-line"
              :data-polkamarkt-outcome="line.outcome"
              :data-testid="line.outcome === 'YES' ? 'market-share-chart-line' : 'market-share-chart-no-line'"
              :d="line.path"
              fill="none"
            />
            <circle
              v-for="line in series"
              :key="line.outcome + '-dot'"
              class="market-share__chart-dot"
              :data-polkamarkt-outcome="line.outcome"
              :cx="line.current.x"
              :cy="line.current.y"
              r="5"
            />
          </svg>
          <span
            v-for="value in chartGridValues"
            :key="`share-grid-label-${value}`"
            class="market-share__chart-label"
            :data-testid="`market-share-grid-label-${value}`"
            :style="chartGridLabelStyle(value)"
            aria-hidden="true"
          >
            {{ value }}%
          </span>
        </div>

        <dl>
          <div v-for="metric in metrics" :key="metric.label">
            <dt>{{ metric.label }}</dt>
            <dd>{{ metric.value }}</dd>
          </div>
        </dl>
      </div>
    </template>

    <div class="market-share__actions">
      <button v-if="!compact" type="button" data-testid="market-share-copy" @click="copySnapshot">
        {{ copied ? t('polkamarkt.share.copied') : t('polkamarkt.share.copySummary') }}
      </button>
      <button type="button" :disabled="sharing" data-testid="market-share-native" @click="exportPng('share')">
        {{ sharing ? t('polkamarkt.share.preparing') : t('polkamarkt.share.shareImage') }}
      </button>
      <button type="button" :disabled="sharing" data-testid="market-share-png" @click="exportPng('download')">
        {{ t('polkamarkt.share.downloadPng') }}
      </button>
      <a
        v-for="target in shareTargets"
        :key="target"
        :href="buildMarketShareUrl(target, snapshot, tradeLink)"
        target="_blank"
        rel="nofollow noopener noreferrer"
        :data-testid="`market-share-${target}`"
        @click="shareStatus = ''"
      >
        {{ t(`polkamarkt.share.${target}`) }}
      </a>
    </div>
    <p
      v-if="shareStatus"
      :class="['market-share__status', `market-share__status--${shareStatus === 'imageFailed' ? 'error' : 'success'}`]"
      data-testid="market-share-status"
    >
      {{ t(`polkamarkt.share.${shareStatus}`) }}
    </p>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';

import polkamarktLogoUrl from '@/assets/img/polkamarkt/pm_logo.svg?url';
import { useTranslation } from '@/composables/useTranslation';
import { getMarketDisplayStatus } from '../lib/markets';
import {
  buildMarketShareSnapshot,
  buildMarketShareText,
  buildMarketShareUrl,
  buildPolkamarktTradeLink,
  formatMarketShareValues,
} from '../lib/share';
import '../outcomes.css';

import type { MarketHistoryPoint, PolkamarktMarket } from '../types';

const props = defineProps<{
  market?: PolkamarktMarket;
  history?: MarketHistoryPoint[];
  baseUrl?: string;
  compact?: boolean;
  currentBlock?: number;
}>();

const { t } = useTranslation();
const copied = ref(false);
const sharing = ref(false);
type ShareStatus = '' | 'imageShared' | 'imageDownloaded' | 'imageCopied' | 'imageFailed';
const shareStatus = ref<ShareStatus>('');
const shareTargets = ['telegram', 'x'] as const;

const currentHref = computed(() => props.baseUrl ?? (typeof window === 'undefined' ? '' : window.location.href));
const tradeLink = computed(() => (props.market ? buildPolkamarktTradeLink(props.market, currentHref.value) : ''));
const marketStatus = computed(() => {
  const status = getMarketDisplayStatus(props.market, props.currentBlock);
  if (status?.toLowerCase() === 'closed') return t('polkamarkt.status.closed');
  if (status?.toLowerCase() === 'early report locked') return t('polkamarkt.status.earlyReportLocked');
  return status || t('polkamarkt.status.active');
});
const snapshot = computed(() => (props.market ? buildMarketShareSnapshot(props.market, props.currentBlock) : ''));

const SHARE_IMAGE_WIDTH = 1337;
const SHARE_IMAGE_HEIGHT = 753;
// The PNG always has a dark plot, regardless of the viewer's app theme.
const SNAPSHOT_OUTCOME_COLORS = { YES: '#54df96', NO: '#ff7272' } as const;
const CHART_WIDTH = 640;
const CHART_HEIGHT = 180;
const CHART_PADDING = 24;
const chartGridValues = [25, 50, 75] as const;
const values = computed(() => formatMarketShareValues(props.market, t('polkamarkt.notIndexed')));
const outcomes = computed(() =>
  values.value.outcomes.map((side) => ({
    ...side,
    label: side.outcome === 'YES' ? t('polkamarkt.outcomes.yes') : t('polkamarkt.outcomes.no'),
    color: SNAPSHOT_OUTCOME_COLORS[side.outcome],
  }))
);
const splitLabel = computed(() => outcomes.value.map(({ label, percent }) => `${label} ${percent}`).join(', '));
const metrics = computed(() => [
  { label: t('polkamarkt.metrics.liquidity'), value: values.value.liquidity },
  { label: t('polkamarkt.metrics.volume'), value: values.value.volume },
  { label: t('polkamarkt.metrics.closeBlock'), value: values.value.closeBlock },
]);

const chartX = (index: number, count: number): number =>
  count <= 1 ? CHART_WIDTH - CHART_PADDING : CHART_PADDING + (index / (count - 1)) * (CHART_WIDTH - CHART_PADDING * 2);

const chartY = (probability: number): number =>
  CHART_PADDING + ((100 - Math.max(0, Math.min(100, probability))) / 100) * (CHART_HEIGHT - CHART_PADDING * 2);

/** Maps SVG user coordinates to percentage offsets for non-scaling HTML chart labels. */
const chartPercent = (coordinate: number, total: number): string => `${(coordinate / total) * 100}%`;

const chartGridLabelStyle = (value: (typeof chartGridValues)[number]): Record<string, string> => ({
  right: chartPercent(CHART_PADDING, CHART_WIDTH),
  top: chartPercent(chartY(value) - 6, CHART_HEIGHT),
});

// The plot uses the same ordered observations and endpoints in the preview and exported image.
const series = computed(() => {
  const probabilities = (props.history ?? [])
    .filter((point) => Number.isFinite(point.probability))
    .sort((a, b) => (a.timestamp ?? 0) - (b.timestamp ?? 0) || String(a.id).localeCompare(String(b.id)))
    .map((point) => point.probability);
  const current = props.market?.probability;
  if (!probabilities.length && current !== undefined && Number.isFinite(current)) probabilities.push(current);
  if (!probabilities.length) return [];

  return outcomes.value.map(({ outcome, color }) => {
    const points = probabilities.map((probability, index) => ({
      x: chartX(index, probabilities.length),
      y: chartY(outcome === 'YES' ? probability : 100 - probability),
    }));
    return { outcome, color, points, current: points[points.length - 1], path: buildChartPath(points) };
  });
});

/** Builds a compact SVG path for the indexed probability history line. */
function buildChartPath(coordinates: Array<{ x: number; y: number }>): string {
  if (coordinates.length === 1) {
    const point = coordinates[0];
    return `M ${CHART_PADDING} ${point.y} L ${CHART_WIDTH - CHART_PADDING} ${point.y}`;
  }

  return coordinates
    .map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x.toFixed(2)} ${point.y.toFixed(2)}`)
    .join(' ');
}

let copyTimer: ReturnType<typeof setTimeout> | undefined;
onBeforeUnmount(() => clearTimeout(copyTimer));

/** Copy the text with the trade URL, including the fallback for browsers without Clipboard API support. */
async function copySnapshot(): Promise<void> {
  if (!props.market) return;
  const text = buildMarketShareText(props.market, tradeLink.value, props.currentBlock);
  if (typeof navigator.clipboard?.writeText === 'function') {
    await navigator.clipboard.writeText(text);
  } else {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.readOnly = true;
    textarea.style.cssText = 'position:fixed;opacity:0';
    document.body.appendChild(textarea);
    try {
      textarea.select();
      document.execCommand('copy');
    } finally {
      textarea.remove();
    }
  }
  copied.value = true;
  clearTimeout(copyTimer);
  copyTimer = setTimeout(() => {
    copied.value = false;
  }, 1_500);
}

/** Fill a rounded panel on browsers with and without Canvas roundRect. */
function fillPanel(
  context: CanvasRenderingContext2D,
  color: string,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
): void {
  context.beginPath();
  context.moveTo(x + radius, y);
  context.lineTo(x + width - radius, y);
  context.quadraticCurveTo(x + width, y, x + width, y + radius);
  context.lineTo(x + width, y + height - radius);
  context.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
  context.lineTo(x + radius, y + height);
  context.quadraticCurveTo(x, y + height, x, y + height - radius);
  context.lineTo(x, y + radius);
  context.quadraticCurveTo(x, y, x + radius, y);
  context.closePath();
  context.fillStyle = color;
  context.fill();
}

const SHARE_CARD_FONT = 'Sora, Arial, sans-serif';
let logoImagePromise: Promise<HTMLImageElement | undefined> | undefined;

function setCanvasFont(context: CanvasRenderingContext2D, weight: number, size: number): void {
  context.font = `${weight} ${size}px ${SHARE_CARD_FONT}`;
}

/** Keeps single-line canvas text inside its allocated box by shrinking and truncating as needed. */
function drawFittedText(
  context: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  weight: number,
  size: number,
  minSize = 16
): void {
  const value = text.trim();
  let fontSize = size;
  while (fontSize > minSize) {
    setCanvasFont(context, weight, fontSize);
    if (context.measureText(value).width <= maxWidth) {
      context.fillText(value, x, y);
      return;
    }
    fontSize -= 2;
  }

  setCanvasFont(context, weight, minSize);
  context.fillText(truncateCanvasText(context, value, maxWidth), x, y);
}

function truncateCanvasText(context: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (context.measureText(text).width <= maxWidth) return text;
  if (context.measureText('...').width > maxWidth) return '';

  let low = 0;
  let high = text.length;
  let best = '';
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const candidate = `${text.slice(0, middle).trimEnd()}...`;
    if (context.measureText(candidate).width <= maxWidth) {
      best = candidate;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }

  return best;
}

function wrapCanvasText(context: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';

  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (context.measureText(candidate).width <= maxWidth) {
      line = candidate;
      continue;
    }

    if (line) lines.push(line);
    line = truncateCanvasText(context, word, maxWidth);
  }

  if (line) lines.push(line);
  return lines;
}

/** Keep the question inside the three-line area above the graph. Return the next text baseline. */
function drawTitle(context: CanvasRenderingContext2D, title: string): number {
  const width = 828;
  let lines: string[] = [];
  for (let size = 40; size >= 30; size -= 2) {
    setCanvasFont(context, 800, size);
    lines = wrapCanvasText(context, title, width);
    if (lines.length <= 3) break;
  }
  if (lines.length > 3) lines.splice(2, lines.length, truncateCanvasText(context, lines.slice(2).join(' '), width));
  lines.forEach((line, index) => context.fillText(line, 72, 218 + index * 44));
  return 218 + lines.length * 44;
}

/** Loads the Polkamarkt SVG mark for the generated PNG while falling back to a drawn mark if unavailable. */
function loadPolkamarktLogoImage(): Promise<HTMLImageElement | undefined> {
  const existing = document.querySelector<HTMLImageElement>('.market-share__logo');
  if (existing?.complete && existing.naturalWidth > 0) return Promise.resolve(existing);
  if (typeof Image === 'undefined') return Promise.resolve(undefined);
  if (logoImagePromise) return logoImagePromise;

  logoImagePromise = new Promise((resolve) => {
    const image = new Image();
    const timeout = window.setTimeout(() => resolve(undefined), 1_000);
    image.onload = () => {
      window.clearTimeout(timeout);
      resolve(image);
    };
    image.onerror = () => {
      window.clearTimeout(timeout);
      resolve(undefined);
    };
    image.src = polkamarktLogoUrl;
  });

  return logoImagePromise;
}

/** Use the same brand mark as the preview or a text badge if the image failed to load. */
function drawLogoMark(context: CanvasRenderingContext2D, image?: HTMLImageElement): void {
  fillPanel(context, '#f7edf4', 72, 68, 86, 86, 26);
  if (image) {
    const height = 72 * (793 / 1133);
    context.drawImage(image, 79, 68 + (86 - height) / 2, 72, height);
  } else {
    fillPanel(context, '#e3242d', 88, 88, 54, 46, 16);
    context.fillStyle = '#ffffff';
    drawFittedText(context, 'PM', 100, 122, 30, 800, 22);
  }
}

/** Draw the plot using the SVG coordinates, keeping YES on top where series cross. */
function drawCanvasTrendChart(context: CanvasRenderingContext2D, top: number, lines: typeof series.value): void {
  const left = 72;
  const width = 828;
  const height = 214;
  fillPanel(context, '#2f104a', left, top, width, height, 24);
  context.strokeStyle = 'rgba(247, 237, 244, 0.18)';
  context.lineWidth = 2;
  context.fillStyle = '#d8c7d9';
  setCanvasFont(context, 700, 22);
  context.setLineDash([6, 10]);
  for (const value of chartGridValues) {
    const y = top + ((100 - value) / 100) * height;
    context.beginPath();
    context.moveTo(left + 28, y);
    context.lineTo(left + width - 86, y);
    context.stroke();
    context.fillText(`${value}%`, left + width - 70, y + 7);
  }
  context.setLineDash([]);
  context.lineWidth = 7;
  context.lineCap = 'round';
  context.lineJoin = 'round';
  const x = (point: number) => left + 20 + (point / CHART_WIDTH) * (width - 100);
  const y = (point: number) => top + 12 + (point / CHART_HEIGHT) * (height - 24);
  for (const { outcome, color, points, current } of [...lines].reverse()) {
    context.strokeStyle = color;
    context.beginPath();
    points.forEach((point, index) => {
      if (index === 0) context.moveTo(x(point.x), y(point.y));
      else context.lineTo(x(point.x), y(point.y));
    });
    context.stroke();
    context.fillStyle = color;
    context.beginPath();
    context.arc(x(current.x), y(current.y), outcome === 'YES' ? 12 : 10, 0, Math.PI * 2);
    context.fill();
  }
}

// Keep the image, text and filename tied to the same market while the logo and PNG load.
const card = computed(() => {
  const market = props.market;
  if (!market) return;
  return {
    title: market.title,
    category: `${market.category} · ${marketStatus.value}`,
    kicker: t('polkamarkt.share.kicker').toUpperCase(),
    filename: `polkamarkt-market-${market.chainId ?? market.id ?? 'snapshot'}.png`,
    text: snapshot.value,
    url: tradeLink.value,
    outcomes: outcomes.value,
    metrics: metrics.value,
    series: series.value,
  };
});
type ShareCard = NonNullable<typeof card.value>;

/** Render the static card at the exact dimensions used by social previews. */
async function createPng(data: ShareCard): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = SHARE_IMAGE_WIDTH;
  canvas.height = SHARE_IMAGE_HEIGHT;
  const context = canvas.getContext('2d');
  const failed = new Error('Unable to create Polkamarkt share image.');
  if (!context) throw failed;

  const logo = await loadPolkamarktLogoImage();
  context.fillStyle = '#2f104a';
  context.fillRect(0, 0, canvas.width, canvas.height);
  fillPanel(context, '#5a2d72', 34, 34, canvas.width - 68, canvas.height - 68, 36);
  drawLogoMark(context, logo);

  context.fillStyle = '#f7edf4';
  drawFittedText(context, 'Polkamarkt', 196, 98, 340, 800, 36, 24);
  context.fillStyle = '#f8087b';
  drawFittedText(context, data.kicker, 196, 132, 340, 800, 22);
  context.fillStyle = '#f7edf4';
  const titleBottom = drawTitle(context, data.title);
  context.fillStyle = '#d8c7d9';
  drawFittedText(context, data.category, 72, titleBottom + 18, 828, 600, 24);
  const graphLabelY = Math.max(titleBottom + 58, 342);
  drawFittedText(context, data.outcomes.map((side) => side.label).join(' / '), 72, graphLabelY, 828, 700, 24);
  drawCanvasTrendChart(context, graphLabelY + 18, data.series);

  const sideLeft = 940;
  for (const [index, side] of data.outcomes.entries()) {
    const y = 176 + index * 136;
    fillPanel(context, side.color, sideLeft, y, 312, 112, 24);
    context.fillStyle = '#2f104a';
    drawFittedText(context, `${side.label} ${side.percent}`, sideLeft + 24, y + 48, 264, 800, 32, 20);
    drawFittedText(context, side.price, sideLeft + 24, y + 84, 264, 700, 24);
  }
  fillPanel(context, '#3a1557', sideLeft, 456, 312, 156, 22);
  for (const [index, metric] of data.metrics.entries()) {
    const y = 492 + index * 44;
    context.fillStyle = '#d8c7d9';
    drawFittedText(context, metric.label, sideLeft + 24, y, 132, 600, 21, 15);
    context.fillStyle = '#f7edf4';
    drawFittedText(context, metric.value, sideLeft + 164, y, 124, 800, 23, 15);
  }
  drawFittedText(context, data.url, 72, 696, 860, 700, 23, 15);

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(failed)), 'image/png');
  });
}

/** An explicit download skips sharing and clipboard access. Always release the local URL. */
function downloadPng(blob: Blob, filename: string): ShareStatus {
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  try {
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    return 'imageDownloaded';
  } finally {
    link.remove();
    URL.revokeObjectURL(url);
  }
}

/** Stop on user cancellation. Otherwise try the device, image clipboard, then a download. */
async function sharePng(blob: Blob, data: ShareCard): Promise<ShareStatus> {
  if (typeof navigator.share === 'function' && typeof navigator.canShare === 'function') {
    try {
      const files = [new File([blob], data.filename, { type: 'image/png' })];
      if (navigator.canShare({ files })) {
        await navigator.share({ title: data.title, text: data.text, url: data.url, files });
        return 'imageShared';
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return '';
    }
  }
  if (typeof navigator.clipboard?.write === 'function' && typeof ClipboardItem !== 'undefined') {
    try {
      await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })]);
      return 'imageCopied';
    } catch {
      // A denied clipboard permission still allows a download.
    }
  }
  return downloadPng(blob, data.filename);
}

/** A single in-flight render serves both image actions. */
async function exportPng(action: 'share' | 'download'): Promise<void> {
  const data = card.value;
  if (sharing.value || !data) return;
  sharing.value = true;
  shareStatus.value = '';
  try {
    const blob = await createPng(data);
    shareStatus.value = action === 'share' ? await sharePng(blob, data) : downloadPng(blob, data.filename);
  } catch {
    shareStatus.value = 'imageFailed';
  } finally {
    sharing.value = false;
  }
}
</script>

<style lang="scss" scoped>
.market-share {
  display: grid;
  gap: $inner-spacing-small;
  margin-bottom: $inner-spacing-big;
  border: 1px solid var(--s-color-base-border-secondary);
  border-radius: var(--s-border-radius-small);
  background: var(--s-color-utility-surface);
  padding: $inner-spacing-medium;

  &--compact {
    display: block;
    margin-bottom: 0;
    border: 0;
    border-radius: 0;
    background: transparent;
    padding: 0;
  }

  &__header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: $inner-spacing-mini;
    min-width: 0;

    span {
      color: var(--s-color-theme-accent);
      font-size: var(--s-font-size-mini);
      font-weight: 700;
      text-transform: uppercase;
    }

    h3 {
      margin: $inner-spacing-tiny 0 0;
      font-size: var(--s-heading6-font-size);
      line-height: var(--s-line-height-small);
      overflow-wrap: anywhere;
    }
  }

  &__brand {
    display: flex;
    align-items: center;
    gap: $inner-spacing-mini;
    min-width: 0;

    > div {
      min-width: 0;
    }
  }

  &__logo {
    flex: 0 0 40px;
    width: 40px;
    height: 40px;
    object-fit: contain;
  }

  &__trade-link {
    flex: 0 0 auto;
    color: var(--s-color-theme-accent);
    font-size: var(--s-font-size-mini);
    font-weight: 700;
    text-decoration: none;

    &:hover,
    &:focus {
      text-decoration: underline;
    }
  }

  &__snapshot {
    display: grid;
    gap: $inner-spacing-small;
    min-width: 0;

    > strong {
      font-size: var(--s-font-size-medium);
      line-height: var(--s-line-height-medium);
      overflow-wrap: anywhere;
    }

    dl {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: $inner-spacing-mini;
      margin: 0;

      @include tablet(true) {
        grid-template-columns: 1fr;
      }
    }

    dt {
      color: var(--s-color-base-content-secondary);
      font-size: var(--s-font-size-mini);
    }

    dd {
      margin: $inner-spacing-tiny 0 0;
      font-weight: 700;
    }
  }

  &__meta {
    color: var(--s-color-base-content-secondary);
    font-size: var(--s-font-size-mini);
  }

  &__outcomes {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: $inner-spacing-mini;
  }

  &__outcome {
    min-width: 0;
    border: 1px solid var(--s-color-base-border-secondary);
    border-radius: var(--s-border-radius-mini);
    background: var(--s-color-utility-body);
    padding: $inner-spacing-mini;

    span,
    small {
      display: block;
      font-size: var(--s-font-size-mini);
      font-weight: 600;
    }

    strong {
      display: block;
      margin-top: $inner-spacing-tiny;
      font-size: var(--s-heading5-font-size);
      line-height: var(--s-line-height-small);
      overflow-wrap: anywhere;
    }
  }

  &__split {
    display: flex;
    min-height: 8px;
    overflow: hidden;
    border-radius: var(--s-border-radius-mini);
    background: var(--s-color-base-border-secondary);
  }

  &__split-segment {
    min-width: 0;
    background: currentColor;
  }

  &__chart-header {
    display: flex;
    flex-wrap: wrap;
    gap: $inner-spacing-mini;
  }

  &__chart-pill {
    min-width: 0;
    border: 1px solid currentColor;
    border-radius: var(--s-border-radius-mini);
    font-size: var(--s-font-size-mini);
    font-weight: 800;
    line-height: 28px;
    padding: 0 $inner-spacing-small;
    overflow-wrap: anywhere;
  }

  &__chart {
    position: relative;
    min-height: 156px;
    overflow: hidden;
    border: 1px solid var(--s-color-base-border-secondary);
    border-radius: var(--s-border-radius-mini);
    background: var(--s-color-utility-body);

    svg {
      display: block;
      width: 100%;
      height: 156px;
    }
  }

  &__chart-grid {
    stroke: var(--s-color-base-border-secondary);
    stroke-dasharray: 4 8;
    stroke-width: 1.5;
  }

  &__chart-label {
    position: absolute;
    color: var(--s-color-base-content-secondary);
    font-size: 13px;
    font-weight: 700;
    line-height: 1;
    letter-spacing: 0;
    pointer-events: none;
    text-align: right;
    transform: translateY(-50%);
    white-space: nowrap;
  }

  &__chart-line {
    stroke: currentColor;
    stroke-linecap: round;
    stroke-linejoin: round;
    stroke-width: 5;
  }

  &__chart-dot {
    fill: currentColor;
  }

  &__actions {
    display: flex;
    flex-wrap: wrap;
    gap: $inner-spacing-mini;

    button,
    a {
      min-height: 34px;
      border: 1px solid var(--s-color-base-border-secondary);
      border-radius: var(--s-border-radius-mini);
      background: var(--s-color-utility-body);
      color: var(--s-color-base-content-primary);
      cursor: pointer;
      font: inherit;
      font-size: var(--s-font-size-small);
      font-weight: 700;
      line-height: 34px;
      padding: 0 $inner-spacing-medium;
      text-decoration: none;

      &:hover,
      &:focus {
        border-color: var(--s-color-theme-accent);
        color: var(--s-color-theme-accent);
      }

      &:disabled {
        cursor: progress;
        opacity: 0.62;
      }
    }
  }

  &__status {
    margin: $inner-spacing-tiny 0 0;
    color: var(--s-color-base-content-secondary);
    font-size: var(--s-font-size-mini);
    font-weight: 600;
    line-height: var(--s-line-height-small);

    &--error {
      color: var(--s-color-status-error);
    }
  }

  &--compact &__actions {
    margin-top: 0;

    button,
    a {
      min-height: 32px;
      line-height: 32px;
      padding: 0 $inner-spacing-small;
    }
  }
}
</style>
