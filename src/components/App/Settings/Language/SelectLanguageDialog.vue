<template>
  <dialog-base
    v-model:visible="isVisible"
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
      <s-radio-group v-model="selectedLang" class="select-language-list s-flex">
        <s-radio
          v-for="lang in filteredEntries"
          :key="lang.key"
          :label="lang.key"
          :value="lang.key"
          size="lg"
          class="select-language-list__item s-flex"
        >
          <div :ref="(el) => setSelectedEl(el, lang.key === selectedLang)" class="select-language-item s-flex">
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
import { computed, nextTick, ref, watch } from 'vue';

import { useSearchInput } from '@/composables/useSearchInput';
import { useTranslation } from '@/composables/useTranslation';
import { Language, Languages } from '@/consts';
import { useSettingsStore } from '@/stores/settings';
import WalletComponentDialogBase from '@/lib/soraneo-wallet/src/components/DialogBase.vue';
import WalletComponentSearchInput from '@/lib/soraneo-wallet/src/components/Input/SearchInput.vue';

defineOptions({
  name: 'SelectLanguageDialog',
  components: {
    DialogBase: WalletComponentDialogBase,
    SearchInput: WalletComponentSearchInput,
  },
});

const { t } = useTranslation();
const settingsStore = useSettingsStore();

const { search, query, searchQuery, handleClearSearch, focusSearchInput } = useSearchInput();
const selectedEl = ref<HTMLDivElement | null>(null);

const isVisible = computed({
  get: () => settingsStore.selectLanguageDialogVisibility,
  set: (flag: boolean) => {
    settingsStore.setSelectLanguageDialogVisibility(flag);
  },
});

const selectedLang = computed<Language>({
  get: () => settingsStore.language as Language,
  set: (value) => {
    void settingsStore.setLanguage(value);
  },
});

const entries = computed(() =>
  Languages.map((language) => {
    const translationKey = `languages.${language.key}`;
    const translatedName = t(translationKey);

    return {
      key: language.key as Language,
      value: language.value,
      name: translatedName !== translationKey ? translatedName : language.name,
    };
  })
);

const filteredEntries = computed(() => {
  if (!searchQuery.value) return entries.value;

  return entries.value.filter((entry) => {
    const normalizedValue = entry.value.toLowerCase();
    const normalizedName = entry.name.toLowerCase();
    const normalizedKey = entry.key.toLowerCase();

    return (
      normalizedValue.includes(searchQuery.value) ||
      normalizedName.includes(searchQuery.value) ||
      normalizedKey.includes(searchQuery.value)
    );
  });
});

function setSelectedEl(element: HTMLDivElement | null, isSelected: boolean): void {
  if (isSelected) {
    selectedEl.value = element;
  } else if (selectedEl.value === element) {
    selectedEl.value = null;
  }
}

watch(
  isVisible,
  (visible) => {
    if (visible) {
      void focusSearchInput();
      nextTick(() => selectedEl.value?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
    } else {
      handleClearSearch();
    }
  },
  { immediate: false }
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
