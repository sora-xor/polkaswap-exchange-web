<template>
  <div class="assets-filter-wrapper">
    <div :class="computedClasses">
      <s-popover-panel
        v-model:show="filterOpen"
        :teleport-to="inTokenPicker ? null : 'body'"
        popper-class="assets-filter"
        trigger="click"
        placement="bottom-start"
        :visible-arrow="false"
      >
        <div class="assets-filter__headline">
          <div class="assets-filter__text">{{ t('filter.show') }}</div>
          <div v-button class="assets-filter__text--reset" @click="resetFilter">{{ t('filter.reset') }}</div>
        </div>
        <s-radio-group
          v-model="selectedFilter"
          class="assets-filter-options"
          @click="closePickerFilter"
          @keydown.enter="closePickerFilter"
          @keydown.space="closePickerFilter"
        >
          <s-radio v-for="(filter, index) in filterOptionsText" :key="index" size="small" :label="getLabel(index)">
            {{ filter }}
          </s-radio>
        </s-radio-group>
        <div v-if="showOnlyVerifiedSwitch" class="assets-filter__switch--only-verified">
          <s-divider></s-divider>
          <div class="add-asset-token__switch-btn">
            <s-switch v-model="isVerifiedOnly" :disabled="loading"></s-switch>
            <span>{{ t(`addAsset.${AddAssetTabs.Token}.switchBtn`) }}</span>
          </div>
        </div>
        <template #reference>
          <div ref="trigger" v-button class="assets-filter__button" :aria-expanded="filterOpen">
            {{ showText }}:
            <span class="assets-filter__button-option">{{ chosenOptionText }}</span>
            <s-icon class="assets-filter__button-icon" name="basic-settings-24" size="14px"></s-icon>
          </div>
        </template>
      </s-popover-panel>
    </div>
  </div>
</template>

<script lang="ts" setup>
import { computed, nextTick, ref } from 'vue';

import { useTranslation } from '@/composables/useTranslation';
import { AddAssetTabs } from '@/consts';
import { useSettingsStore } from '@/stores/settings';
import { FilterOptions } from '@/types/common';

const props = withDefaults(
  defineProps<{
    modelValue?: boolean;
    showOnlyVerifiedSwitch?: boolean;
    /** Keep options beside the trigger inside the dialog and uncover the list after selection. */
    inTokenPicker?: boolean;
  }>(),
  {
    modelValue: false,
    showOnlyVerifiedSwitch: false,
    inTokenPicker: false,
  }
);

const emit = defineEmits<{
  (event: 'update:modelValue', value: boolean): void;
}>();

const { t, TranslationConsts } = useTranslation();
const settingsStore = useSettingsStore();

const loading = ref(false);
const filterOpen = ref(false);
const trigger = ref<HTMLElement | null>(null);

const assetsFilter = computed<FilterOptions>(() => settingsStore.assetsFilter ?? FilterOptions.All);

const selectedFilter = computed<FilterOptions>({
  get: () => assetsFilter.value,
  set: (value: FilterOptions) => {
    settingsStore.setAssetsFilter(value);
  },
});

const isVerifiedOnly = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
});

const computedClasses = computed(() => ['assets-filter-wrapper__content'].join(' '));

const getLabel = (index: number) => Object.values(FilterOptions)[index];

/** Allow the radio group to emit its pending model update before unmounting it. */
const closePickerFilter = async () => {
  if (!props.inTokenPicker) return;
  await nextTick();
  filterOpen.value = false;
  trigger.value?.focus({ preventScroll: true });
};

const resetFilter = () => {
  selectedFilter.value = FilterOptions.All;
  isVerifiedOnly.value = true;
  void closePickerFilter();
};

const filterOptionsText = computed(() => [
  t('filter.all'),
  t('filter.native'),
  TranslationConsts.Kensetsu,
  t('filter.synthetics'),
  TranslationConsts.Ceres,
]);

const chosenOptionText = computed(() => {
  switch (assetsFilter.value) {
    case FilterOptions.Native:
      return t('filter.native').toUpperCase();
    case FilterOptions.Kensetsu:
      return TranslationConsts.Kensetsu.toUpperCase();
    case FilterOptions.Synthetics:
      return t('filter.synthetics').toUpperCase();
    case FilterOptions.Ceres:
      return TranslationConsts.Ceres.toUpperCase();
    default:
      return t('filter.all').toUpperCase();
  }
});

const showText = computed(() => t('filter.show').toUpperCase());

defineExpose({
  resetFilter,
  selectedFilter,
});
</script>

<style lang="scss" scoped>
.assets-filter-wrapper {
  &__content {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    flex-wrap: wrap;
    text-align: center;
    font-size: var(--s-font-size-mini);
  }
}

.add-asset-token {
  &__switch-btn {
    display: flex;
    margin-bottom: 14px;
    .s-switch {
      margin-right: 12px;
    }
  }
}
</style>

<style lang="scss">
$size-px: 16px;

.assets-filter {
  &.el-popover {
    background-color: var(--s-color-utility-surface);
    box-shadow: var(--s-shadow-dialog);
    border-radius: $size-px;
    color: var(--s-color-base-content-primary);
    border: none;
    padding: $size-px $size-px 0 $size-px;
    font-size: var(--s-font-size-small);
    .s-radio {
      display: flex;
      align-items: center;
      min-height: 32px;
    }
  }

  &__headline {
    display: flex;
    justify-content: space-between;
    gap: $inner-spacing-big;

    .assets-filter__text--reset {
      color: var(--s-color-theme-accent);

      &:hover {
        cursor: pointer;
      }
    }
  }

  &-options {
    display: flex !important;
    flex-direction: column;
    margin-bottom: $inner-spacing-medium;
  }

  &__text {
    margin-bottom: 4px;
  }

  &__button {
    background-color: var(--s-color-base-border-primary);
    padding: 3px 8px;
    border-radius: 10px;
    transition: 0s background-color;

    color: var(--s-color-base-content-primary);
    font-weight: 300;
    &-option {
      color: var(--s-color-theme-accent);
    }

    & &-icon {
      color: var(--s-color-base-content-tertiary);
      margin-left: 6px;
    }

    &:hover {
      cursor: pointer;
      background-color: var(--s-color-base-border-secondary);
      transition-delay: 0.05s;
    }
  }

  .el-divider--horizontal {
    margin: 16px 0;
  }
}
</style>
