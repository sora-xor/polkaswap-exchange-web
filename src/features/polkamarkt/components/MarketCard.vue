<template>
  <article
    :class="['market-card', 'futures-fan-host', { 'market-card--selected': selected }]"
    @click="$emit('select', market)"
  >
    <p class="market-card__context">
      <span v-if="showStatus" class="market-card__status">{{ statusLabel(market, currentBlock) }}</span>
      <span>{{ market.category }}</span>
      <span>{{ volumeLabel(market.volume) }}</span>
    </p>
    <h3 class="market-card__title">
      <!-- The click bubbles to the card, so pointer and keyboard open the market the same way. -->
      <button type="button" class="market-card__question">
        <bdi>{{ getMarketQuestion(market.title) }}</bdi>
      </button>
    </h3>
    <div class="market-card__future">
      <market-futures-fan class="market-card__fan" :probability="drawnProbability(market)" />
      <div class="market-card__outcomes">
        <component
          :is="canPick ? 'button' : 'span'"
          v-for="side in SIDES"
          :key="side"
          :type="canPick ? 'button' : undefined"
          class="market-card__outcome"
          :data-polkamarkt-outcome="side"
          @click="pick($event, side)"
        >
          <span>{{ t(`polkamarkt.outcomes.${side.toLowerCase()}`) }}</span>
          <!-- Without its own direction, "<1%" would read ">1%" in Arabic and Hebrew. -->
          <strong
            ><bdi dir="ltr">{{ formatMarketProbability(market.probability, side === 'NO') }}</bdi></strong
          >
        </component>
      </div>
    </div>
    <p v-if="closing" class="market-card__closing">{{ closing }}</p>
  </article>
</template>

<script setup lang="ts">
/** One question on the board. The card opens the market; its YES and NO buttons open it with that side chosen. */
import { computed } from 'vue';

import { useTranslation } from '@/composables/useTranslation';
import { useMarketLabels } from '../composables/useMarketLabels';
import { drawnProbability } from '../lib/marketOutcome';
import { getMarketQuestion } from '../lib/marketQuestion';
import { formatMarketProbability, isActiveMarket } from '../lib/markets';
import MarketFuturesFan from './MarketFuturesFan.vue';
import '../outcomes.css';

import type { PolkamarktMarket, TicketOutcome } from '../types';

const props = withDefaults(
  defineProps<{ market: PolkamarktMarket; currentBlock?: number; selected?: boolean; showStatus?: boolean }>(),
  { currentBlock: 0, selected: false, showStatus: false }
);

const emit = defineEmits<{
  (event: 'select', market: PolkamarktMarket): void;
  (event: 'pick', market: PolkamarktMarket, side: TicketOutcome): void;
}>();

const SIDES: TicketOutcome[] = ['YES', 'NO'];
const { t } = useTranslation();
const { statusLabel, closingLabel, volumeLabel } = useMarketLabels();
const canPick = computed(() => isActiveMarket(props.market, props.currentBlock));
const closing = computed(() => (canPick.value ? closingLabel(props.market, props.currentBlock) : ''));

/** A closed market has nothing to pick, so its percentages behave like the rest of the card. */
function pick(event: MouseEvent, side: TicketOutcome): void {
  if (!canPick.value) return;
  event.stopPropagation();
  emit('pick', props.market, side);
}
</script>

<style lang="scss" scoped>
.market-card {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
  padding: 20px;
  border: 1px solid var(--s-color-base-border-secondary);
  border-radius: 20px;
  background: var(--s-color-utility-surface);
  color: var(--s-color-base-content-primary);
  cursor: pointer;
  transition:
    border-color 160ms ease,
    transform 160ms ease,
    box-shadow 160ms ease;

  &:hover,
  &--selected {
    border-color: var(--s-color-theme-accent);
  }

  &:hover {
    transform: translateY(-2px);
    box-shadow: 0 14px 30px -18px color-mix(in srgb, var(--s-color-theme-accent) 60%, transparent);
  }

  &__context,
  &__closing {
    margin: 0;
    color: var(--s-color-base-content-secondary);
    font-size: 12px;
    line-height: 1.5;
  }

  &__context {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 8px;

    span + span::before {
      content: '\00b7';
      margin-inline-end: 8px;
    }
  }

  &__title {
    min-height: 72px;
    margin: 0;
    font: inherit;
  }

  &__question {
    display: -webkit-box;
    width: 100%;
    padding: 0;
    overflow: hidden;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: 18px;
    font-weight: 600;
    line-height: 24px;
    text-align: start;
    overflow-wrap: anywhere;
    cursor: pointer;
    -webkit-line-clamp: 3;
    -webkit-box-orient: vertical;
  }

  // The fan ends where the two outcomes begin, so each thread visibly lands on its answer.
  &__future {
    display: grid;
    grid-template-columns: #{'minmax(0, 1fr)'} 132px;
    align-items: stretch;
    margin-top: auto;
  }

  &__fan {
    min-height: 104px;
  }

  &__outcomes {
    display: grid;
    grid-template-rows: 1fr 1fr;
    gap: 8px;
  }

  &__outcome {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    min-height: 48px;
    padding: 0 12px;
    border: 1px solid color-mix(in srgb, currentColor 22%, transparent);
    border-radius: 12px;
    background: color-mix(in srgb, currentColor 8%, var(--s-color-utility-surface));
    font: inherit;
    font-size: 13px;
    font-weight: 600;
    text-align: start;
    transition: background-color 160ms ease;

    strong {
      font-size: 20px;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
    }
  }

  button.market-card__outcome {
    cursor: pointer;

    &:hover {
      background: color-mix(in srgb, currentColor 18%, var(--s-color-utility-surface));
    }
  }
}

button:focus-visible {
  outline: 2px solid var(--s-color-theme-accent);
  outline-offset: 2px;
}

@media (prefers-reduced-motion: reduce) {
  .market-card,
  .market-card:hover,
  .market-card__outcome {
    transition: none;
    transform: none;
  }
}
</style>
