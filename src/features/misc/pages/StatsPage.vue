<template>
  <div class="stats-container">
    <stats-network-stats class="grid-item" :parent-loading="parentLoading" pip-disabled>
      <template #actions>
        <button
          type="button"
          class="chart-link"
          :aria-pressed="linked"
          :title="t('chartStatistics.linkHint')"
          :aria-description="t('chartStatistics.linkHint')"
          @click="link.toggle"
        >
          <svg
            width="17"
            height="17"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.3"
            stroke-linecap="round"
            aria-hidden="true"
          >
            <path d="M10 8l3-3a4.25 4.25 0 0 1 6 6l-3 3M14 16l-3 3a4.25 4.25 0 0 1-6-6l3-3M9 15l6-6" />
          </svg>
          {{ t('chartStatistics.linked') }}
          <span class="switch-track" aria-hidden="true"></span>
        </button>
      </template>
    </stats-network-stats>

    <stats-relationships class="grid-item" />

    <stats-tvl-chart class="grid-item grid-item--50" :parent-loading="parentLoading" pip-disabled></stats-tvl-chart>

    <stats-bar-chart class="grid-item grid-item--50" :parent-loading="parentLoading" pip-disabled></stats-bar-chart>

    <stats-bar-chart
      class="grid-item grid-item--50"
      fees
      :parent-loading="parentLoading"
      pip-disabled
    ></stats-bar-chart>

    <supply-chart-widget
      statistics
      class="grid-item grid-item--50"
      :parent-loading="parentLoading"
      pip-disabled
    ></supply-chart-widget>
    <p class="sample-note">{{ t('chartStatistics.sampleNote') }}</p>
  </div>
</template>

<script lang="ts" setup>
import { computed, provide } from 'vue';

import { chartLinkKey, createChartLink } from '@/components/shared/Chart/chartInspection';
import { createRelationshipSources, relationshipKey } from '@/components/shared/Chart/relationshipSources';
import StatsRelationships from '@/features/misc/components/stats/StatsRelationships.vue';
import { useTranslation } from '@/composables/useTranslation';
import SupplyChartWidget from '@/components/shared/Widget/SupplyChart.vue';
import StatsBarChart from '@/features/misc/components/stats/BarChart.vue';
import StatsNetworkStats from '@/features/misc/components/stats/NetworkStats.vue';
import StatsTvlChart from '@/features/misc/components/stats/TvlChart.vue';

/**
 * Hover, click or tap a chart to inspect readings without extra indexer requests.
 * Focus the chart to step with the arrow keys, jump with Home/End or clear with Escape.
 * Toggle the five-point mean to compare consecutive UTC buckets. Distribution
 * groups the observed levels by value. Focus a column for its interval and share.
 * Chart analysis starts with volatility of consecutive changes in one metric.
 * Select a heatmap row to compare volatility percentile or downside share at the same UTC time.
 * Shifts compares adjacent volatility windows and links sustained increases or decreases to their signed changes.
 * Anomalies compares each level with the preceding window using IQR limits or a modified z-score.
 * Shocks tests each change against prior RMS and attributes weighted squared movement by direction.
 * Joint shocks compares independent flags for two metrics over seven UTC offsets.
 * Select Peak, Flagged or a ranked deviation to inspect a reading. The other views add a second metric.
 * Rolling correlation compares consecutive windows. Trends fits each metric against UTC time.
 * Scatter plot switches between observed values and midranks.
 * Linked inspection highlights matching UTC buckets across the visible timelines.
 * Preview a summary statistic on hover, or pin its highlighted observations by pressing it.
 * Supply also serves the dashboard, so only this page opts into its Statistics layout.
 */
defineOptions({
  name: 'StatsPage',
});

const props = withDefaults(defineProps<{ parentLoading?: boolean }>(), { parentLoading: false });
const { t } = useTranslation();
const link = createChartLink();
const linked = link.enabled;
provide(chartLinkKey, link);
provide(relationshipKey, createRelationshipSources());

const parentLoading = computed(() => props.parentLoading);
</script>

<style lang="scss" scoped>
$container-max-width: 989px;
$container-width: 75vw;
$gap: $inner-spacing-medium;

.stats-container {
  max-width: $container-max-width;
  margin: auto;
  display: flex;
  flex-flow: row wrap;
  justify-content: space-between;
  gap: $gap;

  @include large-mobile {
    width: $container-width;
  }
}

.chart-link {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 28px;
  margin-inline-start: auto;
  padding: 0;
  border: none;
  background: transparent;
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  color: var(--s-color-base-content-secondary);
  cursor: pointer;
  &:focus-visible {
    outline: 2px solid var(--s-color-theme-accent);
    outline-offset: 2px;
  }
  .switch-track {
    display: flex;
    direction: ltr;
    flex-shrink: 0;
    width: 30px;
    padding: 3px;
    border-radius: 20px;
    background: var(--s-color-base-content-secondary);
    &::before {
      content: '';
      width: 12px;
      height: 12px;
      background: white;
      border-radius: 50%;
    }
  }
  &[aria-pressed='true'] {
    svg {
      color: var(--s-color-theme-accent);
    }
    .switch-track {
      background: var(--s-color-theme-accent);
      &::before {
        transform: translateX(12px);
      }
    }
  }
  @media (prefers-reduced-motion: no-preference) {
    .switch-track,
    .switch-track::before {
      transition:
        background-color 0.2s,
        transform 0.2s;
    }
  }
}

.sample-note {
  margin: 0 auto;
  color: var(--s-color-base-content-secondary);
  font-size: 12px;
  text-align: center;
}

.grid-item {
  width: 100%;

  &--50 {
    @media (min-width: 1160px) {
      @include columns(2, $gap);
    }
  }
}
</style>
