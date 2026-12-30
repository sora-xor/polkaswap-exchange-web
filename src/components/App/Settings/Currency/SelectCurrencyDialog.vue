<template>
  <dialog-base
    :visible="isVisible"
    :title="t('currencyDialog.currency')"
    class="select-currency-dialog"
    @update:visible="updateVisibility"
  >
    <search-input
      ref="search"
      v-model="query"
      class="select-currency__search"
      :placeholder="t('currencyDialog.searchPlaceholder')"
      @clear="handleClearSearch"
    ></search-input>
    <s-scrollbar class="select-currency-scrollbar">
      <s-radio-group
        :model-value="settingsStore.currency"
        class="select-currency-list s-flex"
        @update:model-value="settingsStore.setFiatCurrency"
      >
        <s-radio
          v-for="currency in filteredCurrencies"
          :key="currency.key"
          :label="currency.key"
          :value="currency.key"
          :disabled="currency.disabled"
          size="medium"
          class="select-currency-list__item s-flex"
        >
          <div
            :ref="(el) => setSelectedEl(el, currency.key === settingsStore.currency)"
            class="select-currency-item s-flex"
          >
            <div class="select-currency-item__value">
              {{ currency.name }}
            </div>
            <div class="select-currency-item__name">
              {{ currency.symbol }}
            </div>
          </div>
        </s-radio>
      </s-radio-group>
    </s-scrollbar>
  </dialog-base>
</template>

<script setup lang="ts">
import { computed } from 'vue';

import { useSettingsSearch } from '@/components/App/Settings/useSettingsSearch';
import { useTranslation } from '@/composables/useTranslation';
import DialogBase from '@/lib/soraneo-wallet/src/components/DialogBase.vue';
import SearchInput from '@/lib/soraneo-wallet/src/components/Input/SearchInput.vue';
import { useSettingsStore } from '@/stores/settings';

const { t } = useTranslation();
const settingsStore = useSettingsStore();

const { isVisible, search, query, handleClearSearch, matchesSearch, setSelectedEl, scrollToSelection } =
  useSettingsSearch(() => settingsStore.selectCurrencyDialogVisibility);

const filteredCurrencies = computed(() =>
  settingsStore.currencies.filter((item) => matchesSearch(item?.name, item?.symbol, item?.key))
);

/** Only a visibility update from the dialog requests scrolling to the saved currency. */
function updateVisibility(visible: boolean): void {
  settingsStore.setSelectCurrencyDialogVisibility(visible);
  if (visible) scrollToSelection();
}
</script>

<style lang="scss" scoped>
:deep(.dialog-wrapper.select-currency-dialog .el-radio) {
  margin-right: 0;
}

:deep(.select-currency-scrollbar.el-scrollbar) {
  margin-left: -24px;
  margin-right: -24px;
}

:deep(.select-currency-scrollbar.el-scrollbar > .el-scrollbar__wrap) {
  margin-bottom: 0 !important;
  overflow-x: hidden;
}

:deep(.select-currency-scrollbar.el-scrollbar > .el-scrollbar__wrap),
:deep(.select-currency-scrollbar.el-scrollbar > .el-scrollbar__wrap > .el-scrollbar__view) {
  display: flex;
  flex: 1;
  flex-flow: column nowrap;
}

:deep(.select-currency-scrollbar.el-scrollbar > .el-scrollbar__bar.is-vertical) {
  right: 2px;
}

.select-currency-list {
  flex-direction: column;
  height: 600px;
  max-height: 462px;
}

.select-currency-list__item {
  // Keep both focus indicators inside the scrollport and clear of the overlay scrollbar.
  --tw-ring-inset: inset;
  align-items: center;
  border-radius: var(--s-border-radius-mini);
  flex-shrink: 0;
  min-height: 66px;
  margin-right: 10px;
  padding: 12px 14px 12px 24px;

  &:focus-visible {
    outline-offset: -4px !important;
  }
}

.select-currency-list .select-currency-item {
  flex-direction: column;
}

.select-currency-list .select-currency-item__value {
  color: var(--s-color-base-content-primary);
  font-size: var(--s-font-size-medium);
  font-weight: 600;
  line-height: var(--s-line-height-medium);
}

.select-currency-list .select-currency-item__name {
  color: var(--s-color-base-content-secondary);
  font-size: var(--s-font-size-mini);
  font-weight: 300;
  line-height: var(--s-line-height-medium);
}

.select-currency__search {
  margin-bottom: 16px;
}
</style>
