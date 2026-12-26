<template>
  <section v-if="folds.some((fold) => fold.rejections)" class="selection" data-testid="quant-selection">
    <h4 :id="titleId">{{ t('bots.quant.selection.title') }}</h4>
    <p :id="noteId">{{ t('bots.quant.selection.explanation') }}</p>
    <table :aria-labelledby="titleId" :aria-describedby="noteId">
      <thead>
        <tr>
          <th scope="col">{{ t('bots.quant.mesh.title') }}</th>
          <th
            v-for="(fold, index) in folds"
            :key="fold.startAt"
            scope="col"
            :class="{ inspecting: inspection === index }"
          >
            <span>{{ dates.format(fold.startAt) }}</span> – <span>{{ dates.format(fold.endAt) }}</span>
          </th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="row.key" :data-testid="'selection-' + row.key">
          <th scope="row">{{ row.label }}</th>
          <td v-for="(fold, index) in folds" :key="fold.startAt" :class="{ inspecting: inspection === index }">
            <div v-if="fold.rejections" class="count">
              <span v-if="row.key !== 'tested' && fold.rejections.tested" class="scale" aria-hidden="true">
                <i :style="{ width: (100 * row.values[index]!) / fold.rejections.tested + '%' }" />
              </span>
              <b>{{ row.values[index]?.toLocaleString(locale) }}</b>
            </div>
            <template v-else>—</template>
          </td>
        </tr>
      </tbody>
    </table>
  </section>
</template>

<script setup lang="ts">
import { computed, useId } from 'vue';
import { useTranslation } from '@/composables/useTranslation';
import {
  QUANT_MIN_POSITIVE_QUARTERS,
  QUANT_MIN_TRAIN_TRADES,
  QUANT_TRAIN_SEGMENTS,
  type QuantFold,
} from '@/features/bot-trading/quant-loop';

/** First failure on the training history available before each dated test.
 * Archived runs with no recorded breakdown cannot supply rejection counts. */
const props = defineProps<{ folds: QuantFold[]; inspection: number; locale?: string }>();
const { t } = useTranslation();
const titleId = useId();
const noteId = useId();
const dates = computed(
  () => new Intl.DateTimeFormat(props.locale, { month: 'short', day: 'numeric', timeZone: 'UTC' })
);
const rows = computed(() => [
  { key: 'tested', label: t('orderBook.total'), values: props.folds.map((f) => f.rejections?.tested) },
  {
    key: 'insufficientTrades',
    label: t('bots.quant.selection.activity', { min: QUANT_MIN_TRAIN_TRADES }),
    values: props.folds.map((f) => f.rejections?.insufficientTrades),
  },
  {
    key: 'unprofitable',
    label: t('bots.quant.selection.profit'),
    values: props.folds.map((f) => f.rejections?.unprofitable),
  },
  {
    key: 'inconsistent',
    label: t('bots.quant.selection.consistency', { min: QUANT_MIN_POSITIVE_QUARTERS, total: QUANT_TRAIN_SEGMENTS }),
    values: props.folds.map((f) => f.rejections?.inconsistent),
  },
  { key: 'qualified', label: t('bots.discovery.qualified'), values: props.folds.map((f) => f.robust) },
]);
</script>

<style scoped lang="scss">
.selection {
  border-block-start: 1px solid var(--q-border);
  margin-block-start: 16px;
  padding-block-start: 14px;
  line-height: 1.45;
  font: 12px/1.45 var(--q-mono);
  color: var(--q-muted);
  overflow-wrap: anywhere;
}
h4,
p {
  margin: 0;
}
h4 {
  font-size: 14px;
  color: var(--q-ink);
  margin-block-end: 3px;
}
table {
  width: 100%;
  table-layout: fixed;
  border-spacing: 0;
  margin-block-start: 9px;
  font-size: inherit;
  color: inherit;
}
th,
td {
  text-align: end;
  padding: 6px 10px;
  font-weight: 400;
}
th:first-child {
  width: 31%;
  padding-inline-start: 0;
  text-align: start;
}
thead th {
  font-size: 11px;
  vertical-align: bottom;
  span {
    display: inline-block;
  }
}
tbody tr:first-child > *,
tbody tr:last-child > * {
  border-block-start: 1px solid var(--q-border);
}
tbody tr:last-child > * {
  color: var(--q-ink);
  font-weight: 700;
}
.count {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  b {
    min-width: 3ch;
    color: var(--q-ink);
  }
}
.scale {
  flex: 1;
  height: 4px;
  border-radius: 3px;
  background: var(--q-border);
  i {
    display: block;
    background: var(--q-violet);
    height: 100%;
    border-radius: inherit;
  }
  tr:last-child & i {
    background: var(--q-positive);
  }
}
.inspecting {
  background: color-mix(in srgb, var(--q-pink) 6%, transparent);
}
@container quant-study (max-width: 630px) {
  th,
  td {
    padding: 5px 3px;
  }
  th:first-child {
    width: 36%;
  }
  .scale {
    display: none;
  }
  thead th {
    font-size: 10px;
  }
  thead th span {
    display: block;
  }
}
</style>
