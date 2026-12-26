<template>
  <section class="polkamarkt-list">
    <header class="polkamarkt-list__header">
      <h2>
        {{ headingLabel }}
        <span v-if="!isFirstLoad">{{ filteredMarkets.length }}</span>
      </h2>
      <div class="polkamarkt-status-toggle" role="group" :aria-label="t('polkamarkt.metrics.status')">
        <button
          v-for="option in statusOptions"
          :key="option.value"
          type="button"
          :class="[
            'polkamarkt-status-toggle__option',
            { 'polkamarkt-status-toggle__option--active': statusValue === option.value },
          ]"
          :aria-pressed="statusValue === option.value"
          @click="statusValue = option.value"
        >
          {{ option.label }}
        </button>
      </div>
    </header>

    <div class="polkamarkt-list__toolbar">
      <label class="polkamarkt-search">
        <s-icon name="basic-search-24" size="20" aria-hidden="true" />
        <input
          v-model="searchValue"
          type="search"
          class="polkamarkt-input"
          :aria-label="t('polkamarkt.markets.search')"
          :placeholder="t('polkamarkt.markets.search')"
        />
      </label>
      <label v-if="account" class="polkamarkt-check">
        <input v-model="mineOnlyValue" type="checkbox" />
        <span>{{ t('polkamarkt.filters.mine') }}</span>
      </label>
      <button v-if="hasFilters" type="button" class="polkamarkt-text-action" @click="clearFilters">
        {{ t('polkamarkt.filters.clear') }}
      </button>
      <button type="button" class="polkamarkt-text-action" :disabled="loading" @click="$emit('refresh')">
        {{ t('connection.action.refresh') }}
      </button>
    </div>

    <div
      v-if="categoryOptions.length > 2"
      class="polkamarkt-categories"
      role="group"
      :aria-label="t('polkamarkt.create.category')"
    >
      <button
        v-for="option in categoryOptions"
        :key="option.value"
        type="button"
        :class="[
          'polkamarkt-categories__option',
          { 'polkamarkt-categories__option--active': category === option.value },
        ]"
        :aria-pressed="category === option.value"
        @click="$emit('update:category', option.value)"
      >
        {{ option.label }}
      </button>
    </div>

    <div v-if="isFirstLoad" class="polkamarkt-list__cards" role="status" :aria-label="t('polkamarkt.loadingMarkets')">
      <span v-for="index in 3" :key="index" class="polkamarkt-placeholder" aria-hidden="true"></span>
    </div>
    <div v-else-if="!displayMarkets.length" class="polkamarkt-empty" role="status">
      <span>{{ filteredMarkets.length ? t('polkamarkt.markets.onlyOpen') : t('polkamarkt.noMarkets') }}</span>
      <s-button
        v-if="status === 'active'"
        class="polkamarkt-empty__action"
        type="secondary"
        size="small"
        @click="browseClosedMarkets"
      >
        {{ closedMarketsLabel }}
      </s-button>
    </div>

    <div v-else class="polkamarkt-list__cards" data-testid="polkamarkt-market-grid">
      <market-card
        v-for="market in displayMarkets"
        :key="market.id"
        :market="market"
        :current-block="currentBlock"
        :selected="market.id === selectedId"
        :show-status="status !== 'active'"
        @select="$emit('select', $event)"
        @pick="(picked, side) => $emit('pick', picked, side)"
      />
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue';

import { useTranslation } from '@/composables/useTranslation';
import { MARKET_CATEGORIES, type MarketCategory, type MarketStatusFilter } from '../consts';
import { filterMarkets, rankHotPolkamarktMarkets } from '../lib/markets';
import MarketCard from './MarketCard.vue';

import type { PolkamarktMarket, TicketOutcome } from '../types';
import type { SelectOption } from '@/lib/soramitsu-ui/components/Select/types';

const props = withDefaults(
  defineProps<{
    markets: PolkamarktMarket[];
    selectedId?: string;
    search?: string;
    category?: MarketCategory | 'all';
    status?: MarketStatusFilter;
    account?: string;
    mineOnly?: boolean;
    currentBlock?: number;
    loading?: boolean;
    /** The market already shown above the list; it is left out until a search or filter is used. */
    featuredId?: string;
  }>(),
  {
    selectedId: '',
    search: '',
    category: 'all',
    status: 'active',
    account: '',
    mineOnly: false,
    currentBlock: 0,
    loading: false,
    featuredId: '',
  }
);

const emit = defineEmits<{
  (event: 'update:search', value: string): void;
  (event: 'update:category', value: MarketCategory | 'all'): void;
  (event: 'update:status', value: MarketStatusFilter): void;
  (event: 'update:mineOnly', value: boolean): void;
  (event: 'select', market: PolkamarktMarket): void;
  (event: 'pick', market: PolkamarktMarket, side: TicketOutcome): void;
  (event: 'refresh'): void;
}>();

const { t } = useTranslation();
const categoryOptions = computed<SelectOption<MarketCategory | 'all'>[]>(() => [
  { label: t('polkamarkt.filters.allCategories'), value: 'all' },
  ...MARKET_CATEGORIES.filter(
    (category) =>
      category === props.category ||
      filterMarkets(props.markets, { status: props.status, currentBlock: props.currentBlock }).some(
        (market) => market.category === category
      )
  ).map((category) => ({ label: category, value: category })),
]);
const statusOptions = computed<SelectOption<MarketStatusFilter>[]>(() => [
  { label: t('polkamarkt.filters.active'), value: 'active' },
  { label: t('polkamarkt.status.closed'), value: 'finalized' },
  { label: t('polkamarkt.filters.allStatuses'), value: 'all' },
]);

const searchValue = computed({
  get: () => props.search,
  set: (value) => emit('update:search', value),
});
const statusValue = computed({
  get: () => props.status,
  set: (value) => emit('update:status', value),
});
const mineOnlyValue = computed({
  get: () => props.mineOnly,
  set: (value) => emit('update:mineOnly', value),
});
const hasFilters = computed(() =>
  Boolean(props.search || props.category !== 'all' || props.status !== 'active' || props.mineOnly)
);
/** A refresh keeps the current cards; placeholders are only for the first read. */
const isFirstLoad = computed(() => props.loading && !props.markets.length);
const filteredMarkets = computed(() =>
  filterMarkets(props.markets, {
    search: props.search,
    category: props.category,
    status: props.status,
    account: props.account,
    mineOnly: props.mineOnly,
    currentBlock: props.currentBlock,
  })
);
const displayMarkets = computed(() => {
  const markets =
    props.status === 'active'
      ? rankHotPolkamarktMarkets(filteredMarkets.value, props.currentBlock)
      : filteredMarkets.value;
  return props.featuredId && !hasFilters.value ? markets.filter(({ id }) => id !== props.featuredId) : markets;
});
const closedMarketsLabel = computed(() => t('polkamarkt.markets.closed'));
const headingLabel = computed(() =>
  props.status === 'finalized' ? closedMarketsLabel.value : t('polkamarkt.markets.title')
);

/** Restores the default browsing view and clears every user-selected filter. */
function clearFilters(): void {
  emit('update:search', '');
  emit('update:category', 'all');
  emit('update:status', 'active');
  emit('update:mineOnly', false);
}

/** Switches the list to closed markets from the compact empty active state. */
function browseClosedMarkets(): void {
  emit('update:status', 'finalized');
}
</script>

<style lang="scss" scoped>
.polkamarkt-list {
  display: grid;
  gap: 16px;
  min-width: 0;

  &__toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 16px;
    min-width: 0;
  }

  &__header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px 16px;
  }

  &__header h2 {
    display: flex;
    gap: 10px;
    align-items: baseline;
    margin: 0;
    font-size: 20px;
    font-weight: 600;

    span {
      color: var(--s-color-base-content-secondary);
      font-size: 14px;
      font-weight: 400;
    }
  }

  &__cards {
    display: grid;
    grid-template-columns: repeat(3, #{'minmax(0, 1fr)'});
    gap: 16px;
    min-width: 0;

    @media (max-width: 1360px) {
      grid-template-columns: repeat(2, #{'minmax(0, 1fr)'});
    }

    @media (max-width: 860px) {
      grid-template-columns: #{'minmax(0, 1fr)'};
    }
  }
}

.polkamarkt-search {
  display: flex;
  flex: 1 1 260px;
  align-items: center;
  gap: 10px;
  min-width: 0;
  min-height: 48px;
  padding: 0 14px;
  background: var(--s-color-utility-surface);
  border: 1px solid var(--s-color-base-border-secondary);
  border-radius: 24px;
  color: var(--s-color-base-content-secondary);
  transition: border-color 160ms ease;

  &:focus-within {
    border-color: var(--s-color-theme-accent);
  }
}

.polkamarkt-input {
  width: 100%;
  min-width: 0;
  min-height: 44px;
  padding: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--s-color-base-content-primary);
  font: inherit;
}

.polkamarkt-status-toggle {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  padding: 4px;
  border: 1px solid var(--s-color-base-border-secondary);
  border-radius: 24px;
  background: var(--s-color-utility-surface);

  &__option {
    flex: 1 0 auto;
    min-height: 36px;
    padding: 0 16px;
    border: 0;
    border-radius: 18px;
    background: transparent;
    color: var(--s-color-base-content-secondary);
    cursor: pointer;
    font: inherit;
    font-size: 14px;
    font-weight: 600;

    &:hover {
      color: var(--s-color-base-content-primary);
    }

    &--active,
    &--active:hover {
      background: var(--s-color-base-content-primary);
      color: var(--s-color-utility-surface);
    }
  }
}

.polkamarkt-check {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 40px;
  color: var(--s-color-base-content-secondary);
  font-size: 14px;
  cursor: pointer;
}

.polkamarkt-categories {
  display: flex;
  gap: 8px;
  overflow-x: auto;
  padding-bottom: 4px;

  &__option {
    flex: 0 0 auto;
    min-height: 40px;
    padding: 0 16px;
    border: 0;
    border-radius: 20px;
    background: transparent;
    color: var(--s-color-base-content-secondary);
    font: inherit;
    font-size: 14px;
    cursor: pointer;
    transition:
      background-color 160ms ease,
      color 160ms ease;

    &:hover,
    &--active {
      background: var(--s-color-utility-surface);
      color: var(--s-color-base-content-primary);
    }

    &--active {
      font-weight: 600;
    }
  }
}

.polkamarkt-text-action {
  padding: 4px 0;
  min-height: 40px;
  border: 0;
  background: transparent;
  color: var(--s-color-base-content-secondary);
  font: inherit;
  font-size: 14px;
  cursor: pointer;

  &:hover {
    color: var(--s-color-theme-accent);
  }

  &:disabled {
    opacity: 0.5;
    cursor: default;
  }
}

.polkamarkt-empty {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 12px 20px;
  padding: 28px 20px;
  border: 1px dashed var(--s-color-base-border-secondary);
  border-radius: 20px;
  color: var(--s-color-base-content-secondary);
  text-align: center;
}

.polkamarkt-placeholder {
  height: 268px;
  border-radius: 20px;
  background: var(--s-color-utility-surface);
  animation: polkamarkt-breathe 1.6s ease-in-out infinite alternate;
}

@keyframes polkamarkt-breathe {
  from {
    opacity: 0.45;
  }

  to {
    opacity: 0.9;
  }
}

// These sit inside rounded or scrolling containers, where an outer ring would be cut off.
button:focus-visible {
  outline: 2px solid var(--s-color-theme-accent);
  outline-offset: -2px;
}

@media (prefers-reduced-motion: reduce) {
  .polkamarkt-categories__option,
  .polkamarkt-search {
    transition: none;
  }

  .polkamarkt-placeholder {
    animation: none;
  }
}
</style>
