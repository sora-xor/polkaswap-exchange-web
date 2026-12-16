<template>
  <div class="slippage-tolerance" :class="computedClasses">
    <s-collapse @change="handleCollapseChange">
      <s-collapse-item>
        <template #title>
          <info-line
            :label="t('dexSettings.slippageTolerance')"
            :label-tooltip="t('dexSettings.slippageToleranceHint')"
            :value="localeFormattedSlippageTolerance"
          ></info-line>
        </template>
        <div :class="slippageToleranceClasses">
          <div class="slippage-tolerance-default">
            <settings-tabs
              allow-empty
              :value="selectedSlippageTab"
              :tabs="slippageToleranceTabs"
              @update:model-value="selectTab"
            ></settings-tabs>
          </div>
          <div class="slippage-tolerance-custom">
            <s-float-input
              class="slippage-tolerance-custom_input"
              dir="ltr"
              inputmode="decimal"
              :aria-label="t('dexSettings.slippageTolerance')"
              :placeholder="customSlippagePlaceholder"
              size="small"
              :decimals="2"
              has-locale-string
              :delimiters="delimiters"
              :max="slippageToleranceExtremeValues.max"
              v-model="customSlippageTolerance"
              @blur="handleSlippageToleranceOnBlur"
              @focus="handleSlippageToleranceOnFocus"
            ></s-float-input>
          </div>
          <div v-if="slippageToleranceValidation" class="slippage-tolerance_validation">
            {{ t(`dexSettings.slippageToleranceValidation.${slippageToleranceValidation}`) }}
          </div>
        </div>
      </s-collapse-item>
    </s-collapse>
  </div>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';

import SettingsTabs from '@/components/shared/Settings/Tabs.vue';
import { useNumberFormatter } from '@/composables/useNumberFormatter';
import { useTranslation } from '@/composables/useTranslation';
import WalletInfoLine from '@/lib/soraneo-wallet/src/components/InfoLine.vue';
import { formatDecimalDisplay } from '@/lib/soramitsu-ui/components/Input/amountDisplay';
import { FPNumber } from '@/lib/substrate/sdk';
import { useSettingsStore } from '@/stores/settings';
import type { TabItem } from '@/types/tabs';

import { DEFAULT_SLIPPAGE_TABS_LIST, getTabName, slippageToleranceExtremeValues } from './useSlippageToleranceModel';

defineOptions({
  name: 'SlippageTolerance',
  components: {
    SettingsTabs,
    InfoLine: WalletInfoLine,
  },
});

const { t } = useTranslation();
const { getFPNumber } = useNumberFormatter();
const settingsStore = useSettingsStore();

const editingCustomSlippage = ref(false);
const slippageToleranceOpened = ref(true);

/** Derive separators at first render and on language changes, even before wallet initialization. */
const delimiters = computed(() => {
  const parts = new Intl.NumberFormat(settingsStore.language).formatToParts(12345.6);
  return {
    decimal: parts.find((part) => part.type === 'decimal')?.value ?? '.',
    thousand: parts.find((part) => part.type === 'group')?.value ?? '',
  };
});

/** Keep the editable and stored percentage in canonical decimal notation. */
function formatSlippage(value: string | number): string {
  return formatDecimalDisplay(String(value), delimiters.value.decimal, '');
}

const slippageTolerance = computed({
  get: () => settingsStore.slippageTolerance,
  set: (value: string) => {
    settingsStore.setSlippageTolerance(value);
  },
});

const transactionDeadline = computed({
  get: () => settingsStore.transactionDeadline,
  set: (value: number) => {
    settingsStore.setTransactionDeadline(value);
  },
});

const slippageToleranceTabs = computed<TabItem[]>(() =>
  DEFAULT_SLIPPAGE_TABS_LIST.map((value) => ({
    name: getTabName(value),
    label: `${formatSlippage(value)}%`,
  }))
);

const selectedSlippageTab = computed(() => {
  const match = DEFAULT_SLIPPAGE_TABS_LIST.find((value) => value === slippageTolerance.value);
  return match ? getTabName(match) : '';
});

const localeFormattedSlippageTolerance = computed(() => `${formatSlippage(slippageTolerance.value || '0')}%`);

/** Show the allowed range without putting a preset or hint in the editable value. */
const customSlippagePlaceholder = computed(() => {
  const { min, max } = slippageToleranceExtremeValues;
  return `${formatSlippage(min)}–${formatSlippage(max)}%`;
});

const customSlippageTolerance = computed({
  get: () => {
    if (editingCustomSlippage.value) return slippageTolerance.value;
    return selectedSlippageTab.value ? '' : localeFormattedSlippageTolerance.value;
  },
  set: (value: string) => {
    // Keep intermediate preset matches visible while typing, e.g. 1 in 1.25.
    editingCustomSlippage.value = true;
    slippageTolerance.value = prepareInputValue(value);
  },
});

const slippageToleranceValidation = computed(() => {
  const tolerance = Number(slippageTolerance.value);

  if (tolerance >= slippageToleranceExtremeValues.min && tolerance <= 0.1) {
    return 'warning';
  }
  if (tolerance >= 5 && tolerance <= slippageToleranceExtremeValues.max) {
    return 'frontrun';
  }
  if (isErrorValue.value) {
    return 'error';
  }
  return '';
});

const isErrorValue = computed(() => {
  const tolerance = Number(slippageTolerance.value);
  return tolerance < slippageToleranceExtremeValues.min || tolerance > slippageToleranceExtremeValues.max;
});

const slippageToleranceClasses = computed(() => {
  const defaultClass = 'slippage-tolerance';
  const classes = [defaultClass, 's-flex'];

  if (slippageToleranceValidation.value) {
    classes.push(
      `${defaultClass}--${
        slippageToleranceValidation.value === 'frontrun' ? 'warning' : slippageToleranceValidation.value
      }`
    );
  }

  return classes.join(' ');
});

const computedClasses = computed(() => (slippageToleranceOpened.value ? 'is-collapsed' : ''));

function selectTab(name: string): void {
  const match = DEFAULT_SLIPPAGE_TABS_LIST.find((value) => getTabName(value) === name);
  if (match) {
    slippageTolerance.value = match;
  }
}

function prepareInputValue(value: string): string {
  let sanitized = value.replace('%', '');
  if (sanitized.length && sanitized.startsWith('0') && sanitized[1] === '0') {
    sanitized = sanitized.replace(/^0+(?=\d)/, '');
  }
  return sanitized;
}

function handleSlippageToleranceOnBlur(): void {
  if (FPNumber.lt(getFPNumber(slippageTolerance.value), getFPNumber(slippageToleranceExtremeValues.min))) {
    slippageTolerance.value = `${slippageToleranceExtremeValues.min}`;
  }
  editingCustomSlippage.value = false;
}

function handleSlippageToleranceOnFocus(): void {
  editingCustomSlippage.value = !selectedSlippageTab.value;
}

function handleSetTransactionDeadline(value: number): void {
  transactionDeadline.value = value;
}

function handleCollapseChange(): void {
  slippageToleranceOpened.value = !slippageToleranceOpened.value;
}

defineExpose({
  selectTab,
  handleSlippageToleranceOnBlur,
  handleSlippageToleranceOnFocus,
  handleSetTransactionDeadline,
  handleCollapseChange,
});
</script>

<style lang="scss">
.slippage-tolerance .s-flex {
  margin-top: 0px !important;
}
.slippage-tolerance {
  &-default .settings-tabs.s-tabs.s-rounded .el-tabs__nav-wrap .el-tabs__item {
    padding-inline: $inner-spacing-mini;
  }

  &-custom_input.s-float-input.s-input {
    min-height: var(--s-size-small);
    height: var(--s-size-small);
    padding: 0;
    box-shadow: var(--s-shadow-element);

    @include focus-outline($focusWithin: true, $withOffset: true);

    &.s-focused {
      .el-input__inner {
        color: var(--s-color-action-text);
      }
    }

    .s-input__content {
      padding: 0;
    }

    .el-input,
    .el-input__inner {
      height: var(--s-size-small);
      line-height: var(--s-size-small);
    }

    .el-input > input {
      @include slippage-tolerance-tabs;
      padding-inline: $inner-spacing-mini;

      &::placeholder {
        color: var(--s-color-base-content-tertiary);
        opacity: 1;
      }
    }
  }

  &--error &-custom_input.s-input .el-input > input {
    &,
    &:focus {
      border-color: var(--s-color-status-error-text);
    }
  }

  .el-collapse.neumorphic .el-icon-arrow-right {
    margin-left: 6px;
    height: var(--s-icon-font-size-medium);
    line-height: 1;
    width: var(--s-icon-font-size-medium);
    padding: 0;
    position: relative;

    background-color: transparent;
    color: var(--s-color-base-content-tertiary) !important;
    border-radius: 0;
    font-size: var(--s-icon-font-size-mini);
    font-weight: 300;
    font-family: var(--s-font-family-icons) !important;
    box-shadow: none;
  }

  .el-collapse-item__header {
    justify-content: normal;
    font-size: 13px;
    font-weight: 500;
    line-height: 48px;
  }

  .el-collapse-item__arrow {
    margin: 0 0 0 auto;
  }

  .el-collapse-item__header .el-icon-arrow-right {
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .el-collapse-item__header .el-icon-arrow-right::before {
    position: absolute;
  }

  .info-line .s-icon-info-16 {
    color: var(--s-color-base-content-tertiary);
  }

  .el-collapse-item__header {
    min-height: 36px;
    height: auto;
  }

  .el-collapse-item__content {
    padding: 0 !important;
    line-height: inherit;
  }

  .el-collapse--item .is-active .el-collapse {
    background: none;
  }

  .info-line {
    font-size: 14px !important;
    font-weight: 300;
    border: none !important;

    &-content {
      padding-inline-start: $inner-spacing-mini;
    }

    &-value {
      white-space: nowrap;
      flex-shrink: 0;
      color: var(--s-color-action-text);
    }

    .el-tooltip {
      margin-bottom: 2px;
    }
  }
}
</style>

<style lang="scss" scoped>
.slippage-tolerance {
  width: 100%;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: $inner-spacing-mini;

  &-default {
    flex: 1.6 1 156px;
    min-width: 0;
  }

  &-custom {
    flex: 1 1 100px;
    min-width: 0;
  }

  &_validation {
    margin-top: $inner-spacing-mini;
    width: 100%;
    font-size: var(--s-font-size-mini);
    line-height: var(--s-line-height-big);
  }
  &--warning {
    color: var(--s-color-status-warning-text);
  }
  &--error {
    color: var(--s-color-status-error-text);
  }

  .value {
    display: flex;
    &-container {
      flex: 1;
      height: var(--s-size-small);
      line-height: var(--s-size-small);
      background-color: var(--s-color-base-background);
      border-radius: var(--s-border-radius-mini);
      font-size: var(--s-font-size-mini);
      text-align: center;
      font-weight: 700;
      &_label {
        color: var(--s-color-base-content-tertiary);
      }
      &:not(:last-child) {
        margin-right: $inner-spacing-medium;
      }
    }
    &-slider {
      flex: 2;
    }
  }
}

.is-collapsed .el-collapse {
  background: linear-gradient(0deg, var(--s-color-base-border-secondary) 1px, transparent 1px);
}
</style>
