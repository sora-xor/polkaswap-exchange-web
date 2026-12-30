<template>
  <div class="slippage-tolerance" :class="{ 'is-collapsed': collapsed }">
    <s-collapse @change="handleCollapseChange">
      <s-collapse-item>
        <template #title>
          <wallet-info-line
            :label="t('dexSettings.slippageTolerance')"
            :label-tooltip="t('dexSettings.slippageToleranceHint')"
            :value="percentage"
          ></wallet-info-line>
        </template>
        <div
          class="slippage-tolerance s-flex"
          :class="{
            'slippage-tolerance--error': validation === 'error',
            'slippage-tolerance--warning': validation === 'warning' || validation === 'frontrun',
          }"
        >
          <div class="slippage-tolerance-default">
            <settings-tabs
              allow-empty
              :value="selectedTab"
              :tabs="tabs"
              @update:model-value="selectTab"
            ></settings-tabs>
          </div>
          <div class="slippage-tolerance-custom">
            <s-float-input
              class="slippage-tolerance-custom_input"
              dir="ltr"
              inputmode="decimal"
              :aria-label="t('dexSettings.slippageTolerance')"
              :placeholder="placeholder"
              size="small"
              :decimals="2"
              has-locale-string
              :delimiters="delimiters"
              :max="slippageToleranceExtremeValues.max"
              v-model="customSlippage"
              @blur="handleSlippageToleranceOnBlur"
              @focus="handleSlippageToleranceOnFocus"
            ></s-float-input>
          </div>
          <div v-if="validation" class="slippage-tolerance_validation">
            {{ t(`dexSettings.slippageToleranceValidation.${validation}`) }}
          </div>
        </div>
      </s-collapse-item>
    </s-collapse>
  </div>
</template>

<script lang="ts" setup>
import { ref } from 'vue';

import SettingsTabs from '@/components/shared/Settings/Tabs.vue';
import { useTranslation } from '@/composables/useTranslation';
import WalletInfoLine from '@/lib/soraneo-wallet/src/components/InfoLine.vue';

import { slippageToleranceExtremeValues, useSlippageToleranceModel } from './useSlippageToleranceModel';

defineOptions({ name: 'SlippageTolerance' });

const { t } = useTranslation();
const {
  delimiters,
  placeholder,
  percentage,
  tabs,
  selectedTab,
  customSlippage,
  validation,
  selectTab,
  handleSlippageToleranceOnBlur,
  handleSlippageToleranceOnFocus,
  handleSetTransactionDeadline,
} = useSlippageToleranceModel();
const collapsed = ref(true);

function handleCollapseChange(): void {
  collapsed.value = !collapsed.value;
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
    min-height: 36px;
    height: auto;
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
}

.is-collapsed .el-collapse {
  background: linear-gradient(0deg, var(--s-color-base-border-secondary) 1px, transparent 1px);
}
</style>
