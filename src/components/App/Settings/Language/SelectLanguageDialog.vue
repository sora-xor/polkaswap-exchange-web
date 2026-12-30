<template>
  <dialog-base
    :visible="isVisible"
    @update:visible="settingsStore.setSelectLanguageDialogVisibility"
    :title="t('selectLanguageDialog.title')"
    :blur-overlay="false"
    custom-class="select-language-dialog"
  >
    <search-input
      ref="search"
      v-model="query"
      class="select-language__search"
      :placeholder="t('searchText')"
      @clear="handleClearSearch"
    ></search-input>
    <s-scrollbar class="select-language-scrollbar">
      <s-radio-group
        :model-value="settingsStore.language"
        class="select-language-list s-flex"
        @update:model-value="settingsStore.setLanguage"
      >
        <s-radio
          v-for="lang in filteredEntries"
          :key="lang.key"
          :label="lang.key"
          :value="lang.key"
          size="lg"
          class="select-language-list__item s-flex"
        >
          <div
            :ref="(el) => setSelectedEl(el, lang.key === settingsStore.language)"
            class="select-language-item s-flex"
          >
            <div class="select-language-item__value">
              {{ lang.value }}
            </div>
            <div class="select-language-item__name">
              {{ lang.name }}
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
import { Languages } from '@/consts';
import DialogBase from '@/lib/soraneo-wallet/src/components/DialogBase.vue';
import SearchInput from '@/lib/soraneo-wallet/src/components/Input/SearchInput.vue';
import { useSettingsStore } from '@/stores/settings';

const { t } = useTranslation();
const settingsStore = useSettingsStore();

const { isVisible, search, query, handleClearSearch, matchesSearch, setSelectedEl } = useSettingsSearch(
  () => settingsStore.selectLanguageDialogVisibility,
  { block: 'nearest' }
);

const entries = computed(() =>
  Languages.map((language) => {
    const key = `languages.${language.key}`;
    const name = t(key);
    return { ...language, name: name === key ? language.name : name };
  })
);

const filteredEntries = computed(() =>
  entries.value.filter((entry) => matchesSearch(entry.value, entry.name, entry.key))
);
</script>

<style lang="scss" scoped>
// Keep the search field stationary when the dialog is shorter than the list.
:global(.select-language-dialog .dialog-card__content) {
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.select-language-scrollbar.el-scrollbar {
  // Shrink the viewport on short screens while the list retains its full height.
  flex: 0 1 462px;
}

.select-language-scrollbar :deep(.el-scrollbar__wrap) {
  overflow-x: hidden;
  overscroll-behavior-y: none;
}

.select-language__search {
  margin-bottom: 16px;
}

.select-language-list {
  flex-direction: column;
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  // Leave room for the overlay scrollbar on the right.
  padding: 6px 12px 6px 6px;
}

.select-language-list__item {
  --tw-ring-inset: inset;
  align-items: center;
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  border-radius: var(--s-border-radius-mini);
  min-height: 56px;
  padding: 6px 18px 6px 24px;

  &:focus-visible {
    outline-offset: -4px !important;
  }
}

.select-language-list__item > :deep(.flex) {
  width: 100%;
  min-width: 0;
  align-items: center;
}

.select-language-list__item :deep(.s-radio-atom) {
  flex: none;
}

.select-language-list__item[aria-checked='false']:not(:hover) :deep(.s-radio-atom) {
  border-color: var(--s-color-base-content-tertiary);
}

.select-language-item {
  flex: 1;
  min-width: 0;
  flex-direction: column;
  align-items: flex-start;
  overflow-wrap: anywhere;
}

.select-language-item__value {
  color: var(--s-color-base-content-primary);
  font-size: var(--s-font-size-medium);
  font-weight: 600;
  line-height: var(--s-line-height-medium);
}

.select-language-item__name {
  color: var(--s-color-base-content-secondary);
  font-size: var(--s-font-size-mini);
  font-weight: 300;
  line-height: var(--s-line-height-medium);
}
</style>
