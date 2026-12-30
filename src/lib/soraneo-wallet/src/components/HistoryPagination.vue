<template>
  <s-pagination class="history-pagination" layout="slot" :current-page="currentPage" :page-size="pageAmount">
    <span class="el-pagination__total">{{ totalText }}</span>
    <s-button
      v-for="{ button, label, icon, back } in controls"
      :key="button"
      type="link"
      :tooltip="t(label)"
      :aria-label="t(label)"
      :disabled="loading || !total || (back ? currentPage === 1 : currentPage >= lastPage)"
      @click="handlePaginationClick(button)"
    >
      <s-icon :name="icon" size="14" />
    </s-button>
  </s-pagination>
</template>

<script lang="ts" setup>
import { computed } from 'vue';

import { useTranslation } from '@/composables/useTranslation';
import { PaginationButton } from '@/consts';

const props = withDefaults(
  defineProps<{
    currentPage?: number;
    pageAmount?: number;
    total?: number;
    loading?: boolean;
    lastPage?: number;
  }>(),
  {
    currentPage: 1,
    pageAmount: 10,
    total: 0,
    loading: false,
    lastPage: 1,
  }
);

const emit = defineEmits<{
  (event: 'pagination-click', value: PaginationButton): void;
}>();

const { t } = useTranslation();

const controls = [
  { button: PaginationButton.First, label: 'firstText', icon: 'chevrons-left-16', back: true },
  { button: PaginationButton.Prev, label: 'prevText', icon: 'chevron-left-16', back: true },
  { button: PaginationButton.Next, label: 'nextText', icon: 'chevron-right-16', back: false },
  { button: PaginationButton.Last, label: 'lastText', icon: 'chevrons-right-16', back: false },
] as const;

const totalText = computed(() => {
  const end = props.pageAmount * props.currentPage;
  return t('ofText', {
    first: props.total ? `${end - props.pageAmount + 1}-${Math.min(end, props.total)}` : '0',
    second: props.total,
  });
});

const handlePaginationClick = (button: PaginationButton) => {
  emit('pagination-click', button);
};

defineExpose({
  handlePaginationClick,
});
</script>

<style lang="scss">
.history-pagination.el-pagination {
  margin-top: #{$basic-spacing-medium};
  display: flex;
  justify-content: flex-end;
  align-items: baseline;
  padding-left: 0;
  padding-right: 0;
  .el-pagination__total {
    margin-right: auto;
    letter-spacing: var(--s-letter-spacing-small);
    color: var(--s-color-base-content-secondary);
  }
  .el-button.neumorphic {
    margin-left: 0;
    height: var(--s-small-medium);
    padding: 0;
    &:not(:hover):not(:active) {
      color: var(--s-color-base-content-tertiary);
    }
    span {
      min-width: calc(var(--s-basic-spacing) * 2.5);
    }
  }
}
</style>
