<template>
  <history-frame
    v-slot="{ slots, index, slot, scrub }"
    :series="matched"
    :windowed="rolling"
    :options="options"
    :size="size"
    :playable="correlations"
    :description="description"
    :label="labels.join(' × ')"
    :method="rolling ? t('chartStatistics.rollingHint', { count: size }) : t('chartStatistics.trendHint')"
    @choose="chosen = $event"
  >
    <rolling-lines
      v-if="correlations"
      :matched="matched"
      :slots="slots"
      :slot="slot"
      :index="index"
      :size="size"
      :values="correlations"
      :labels="labels"
      :colors="colors"
      @inspect="scrub"
    />
    <trend-lines
      v-else
      :matched="matched"
      :slots="slots"
      :slot="slot"
      :index="index"
      :labels="labels"
      :colors="colors"
      @inspect="scrub"
    />
  </history-frame>
</template>

<script setup lang="ts">
import { computed, toRef } from 'vue';

import HistoryFrame from '@/components/shared/Chart/HistoryFrame.vue';
import RollingLines from '@/components/shared/Chart/RollingLines.vue';
import TrendLines from '@/components/shared/Chart/TrendLines.vue';
import type { MatchedSeries } from '@/components/shared/Chart/relationshipSources';
import { rollingCorrelations } from '@/components/shared/Chart/rollingCorrelation';
import { formatCoefficient, formatStatistic } from '@/components/shared/Chart/statisticFormat';
import { useHistoryWindow } from '@/components/shared/Chart/useHistoryCursor';
import { useTranslation } from '@/composables/useTranslation';

/** Both time views inspect the same raw pairs, preserving true UTC distances through gaps. */
const props = defineProps<{
  matched: MatchedSeries;
  rolling: boolean;
  labels: [string, string];
  colors: [string, string];
}>();
const { t } = useTranslation();
const { chosen, options, size } = useHistoryWindow(toRef(props, 'matched'));
const correlations = computed(() => (props.rolling ? rollingCorrelations(props.matched, size.value) : undefined));

/** Summarize the original pair and both coefficients at the inspected interval. */
function description(index: number) {
  const { pairs, xUnit, yUnit } = props.matched;
  const pair = pairs[index];
  const text: string[] = [];
  if (pair)
    text.push(
      props.labels[0] + ' ' + formatStatistic(pair.x, xUnit, true),
      props.labels[1] + ' ' + formatStatistic(pair.y, yUnit, true)
    );
  const value = correlations.value?.[index];
  if (value)
    text.push(
      t('chartStatistics.pearson') + ' ' + formatCoefficient(value.pearson),
      t('chartStatistics.spearman') + ' ' + formatCoefficient(value.spearman)
    );
  if (!pair || (props.rolling && !value)) text.push(t('footer.statistics.title.unavailable'));
  return text.join(' · ');
}
</script>
