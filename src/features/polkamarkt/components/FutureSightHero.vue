<template>
  <section class="future-hero" data-testid="polkamarkt-hero">
    <future-sight-art
      :class="['future-hero__art', { 'future-hero__art--open': !market }]"
      :probability="drawnProbability(market)"
      :focus="artFocus"
      :pulse="pulse"
    />

    <div class="future-hero__text">
      <button v-if="detail" type="button" class="future-hero__back" @click="$emit('back')">
        <span class="future-hero__arrow" aria-hidden="true">←</span> {{ t('polkamarkt.markets.all') }}
      </button>

      <p v-if="loading && !market" class="future-hero__state" role="status">{{ t('polkamarkt.loadingMarkets') }}</p>
      <p v-else-if="!market" class="future-hero__state" role="status">
        {{ detail ? t('polkamarkt.noMarkets') : t('polkamarkt.pageSubtitle') }}
      </p>
      <template v-else>
        <p class="future-hero__context">
          <span>{{ market.category }}</span>
          <span>{{ statusLabel(market, currentBlock) }}</span>
          <span v-if="detail">{{ volumeLabel(market.volume) }}</span>
        </p>
        <component :is="detail ? 'h1' : 'h2'" class="future-hero__question">
          <bdi>{{ getMarketQuestion(market.title) }}</bdi>
        </component>
        <p v-if="canPick && closing" class="future-hero__closing">{{ closing }}</p>
        <p class="future-hero__caption">{{ caption }}</p>
        <button v-if="!detail" type="button" class="future-hero__open" @click="$emit('open', market)">
          {{ t('polkamarkt.markets.viewMarket') }} <span class="future-hero__arrow" aria-hidden="true">→</span>
        </button>
      </template>
    </div>

    <div v-if="market" class="future-hero__outcomes" role="group" :aria-label="t('polkamarkt.ticket.title')">
      <component
        :is="canPick ? 'button' : 'div'"
        v-for="outcome in SIDES"
        :key="outcome"
        :type="canPick ? 'button' : undefined"
        :class="[
          'future-hero__outcome',
          `future-hero__outcome--${outcome.toLowerCase()}`,
          { 'future-hero__outcome--chosen': result === outcome || (canPick && detail && side === outcome) },
        ]"
        :aria-pressed="canPick && detail ? side === outcome : undefined"
        :data-testid="`polkamarkt-hero-${outcome.toLowerCase()}`"
        @click="pick(outcome)"
        @pointerenter="hovered = outcome"
        @pointerleave="hovered = undefined"
        @focus="hovered = outcome"
        @blur="hovered = undefined"
      >
        <span class="future-hero__side">{{ t(`polkamarkt.outcomes.${outcome.toLowerCase()}`) }}</span>
        <strong
          ><bdi dir="ltr">{{ outcomeValue(outcome) }}</bdi></strong
        >
        <small v-if="canPick">{{ t('polkamarkt.future.pick', { outcome: outcomeName(outcome) }) }}</small>
      </component>
    </div>
  </section>
</template>

<script setup lang="ts">
/**
 * The top of the Polkamarkt page: one question, the crystal ball that looks into its possible futures, and the two
 * answers those futures lead to. On the board it features the most active market; inside a market it is the heading
 * and chooses the side of the trade ticket. The page keeps it mounted across both, so the art glides between markets.
 */
import { computed, ref } from 'vue';

import { useTranslation } from '@/composables/useTranslation';
import { useMarketLabels } from '../composables/useMarketLabels';
import { yesFutures } from '../lib/futures';
import { drawnProbability, resolvedOutcome } from '../lib/marketOutcome';
import { getMarketQuestion } from '../lib/marketQuestion';
import { formatMarketProbability, isActiveMarket } from '../lib/markets';
import FutureSightArt from './FutureSightArt.vue';

import type { PolkamarktMarket, TicketOutcome } from '../types';

const props = withDefaults(
  defineProps<{
    market?: PolkamarktMarket;
    currentBlock?: number;
    loading?: boolean;
    /** Inside a market: shows the way back and marks the chosen side. */
    detail?: boolean;
    side?: TicketOutcome;
    /** Every change sends one wave of light through the futures. */
    pulse?: number;
  }>(),
  { market: undefined, currentBlock: 0, loading: false, detail: false, side: undefined, pulse: 0 }
);

const emit = defineEmits<{
  (event: 'back'): void;
  (event: 'open', market: PolkamarktMarket): void;
  (event: 'pick', market: PolkamarktMarket, side: TicketOutcome): void;
}>();

const SIDES: TicketOutcome[] = ['YES', 'NO'];
/** The chosen side glows a little; pointing at a side lights it fully. */
const CHOSEN_FOCUS = 0.45;

const { t } = useTranslation();
const { statusLabel, closingLabel, volumeLabel } = useMarketLabels();
const hovered = ref<TicketOutcome>();

const result = computed(() => resolvedOutcome(props.market));
const canPick = computed(() => Boolean(props.market && isActiveMarket(props.market, props.currentBlock)));
const closing = computed(() => closingLabel(props.market, props.currentBlock));
const artFocus = computed(() => {
  if (!canPick.value) return 0;
  if (hovered.value) return hovered.value === 'YES' ? 1 : -1;
  if (!props.detail || !props.side) return 0;
  return props.side === 'YES' ? CHOSEN_FOCUS : -CHOSEN_FOCUS;
});
const caption = computed(() => {
  if (result.value) return `${t('polkamarkt.fields.resolutionOutcome')}: ${outcomeName(result.value)}`;
  const count = yesFutures(props.market?.probability);
  return count === undefined
    ? t('polkamarkt.future.unknown')
    : t('polkamarkt.future.caption', { count, outcome: outcomeName('YES') });
});

const outcomeName = (outcome: TicketOutcome): string => t(`polkamarkt.outcomes.${outcome.toLowerCase()}`);

/** Once the result is known the last odds would only mislead, so the winner gets a tick instead. */
function outcomeValue(outcome: TicketOutcome): string {
  if (result.value) return result.value === outcome ? '✓' : '—';
  return formatMarketProbability(props.market?.probability, outcome === 'NO');
}

function pick(outcome: TicketOutcome): void {
  if (props.market && canPick.value) emit('pick', props.market, outcome);
}
</script>

<style lang="scss" scoped>
// A night scene in both themes: the light needs the dark, and a fixed ground keeps the text contrast fixed too.
.future-hero {
  --hero-text: #fff;
  --hero-muted: #cdbfdf;
  --hero-yes: #7df0b4;
  --hero-no: #ffa39d;

  position: relative;
  display: grid;
  grid-template-columns: #{'minmax(0, 0.95fr)'} #{'minmax(0, 1.15fr)'} 196px;
  grid-template-areas: 'text art outcomes';
  align-items: stretch;
  min-height: 348px;
  overflow: hidden;
  border-radius: 28px;
  background:
    radial-gradient(90% 120% at 55% 40%, rgb(120 40 170 / 38%), transparent 62%),
    radial-gradient(70% 90% at 100% 100%, rgb(248 8 123 / 16%), transparent 70%),
    linear-gradient(120deg, #150a26 0%, #1f0d36 52%, #2a0f38 100%);
  box-shadow: 0 24px 48px -32px rgb(42 15 56 / 80%);
  color: var(--hero-text);
  isolation: isolate;

  &__art {
    grid-area: art;

    // Without a market there are no YES and NO panels for the threads to end in, so they fade out instead.
    &--open {
      mask-image: linear-gradient(to right, #000 55%, transparent);
    }
  }

  &__text {
    grid-area: text;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    justify-content: center;
    gap: 12px;
    min-width: 0;
    padding: 32px;
    padding-inline-end: 0;
  }

  &__context,
  &__closing,
  &__caption,
  &__state {
    margin: 0;
    color: var(--hero-muted);
    font-size: 14px;
    line-height: 1.55;
  }

  &__context {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 10px;

    span + span::before {
      content: '\00b7';
      margin-inline-end: 10px;
    }
  }

  &__question {
    margin: 0;
    color: var(--hero-text);
    font-size: clamp(22px, 2.1vw, 30px);
    font-weight: 700;
    line-height: 1.28;
    letter-spacing: -0.01em;
    overflow-wrap: anywhere;
    text-wrap: balance;
  }

  &__state {
    font-size: 18px;
  }

  &__back,
  &__open {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-height: 40px;
    border: 1px solid rgb(255 255 255 / 24%);
    border-radius: 20px;
    padding: 0 16px;
    background: rgb(255 255 255 / 8%);
    color: var(--hero-text);
    font: inherit;
    font-size: 14px;
    font-weight: 600;
    cursor: pointer;
    transition: background-color 160ms ease;

    &:hover {
      background: rgb(255 255 255 / 18%);
    }
  }

  &__arrow {
    display: inline-block;

    html[dir='rtl'] & {
      transform: scaleX(-1);
    }
  }

  &__outcomes {
    grid-area: outcomes;
    display: grid;
    grid-template-rows: 1fr 1fr;
    gap: 12px;
    min-width: 0;
    padding: 20px;
    padding-inline-start: 0;
  }

  &__outcome {
    display: grid;
    align-content: center;
    gap: 2px;
    min-width: 0;
    padding: 12px 18px;
    border: 1px solid color-mix(in srgb, currentColor 38%, transparent);
    border-radius: 20px;
    background: color-mix(in srgb, currentColor 10%, #190b2b);
    font: inherit;
    text-align: start;
    transition:
      background-color 160ms ease,
      box-shadow 160ms ease,
      border-color 160ms ease;

    strong {
      font-size: 40px;
      font-weight: 700;
      line-height: 1.1;
      font-variant-numeric: tabular-nums;
    }

    small {
      color: var(--hero-text);
      font-size: 13px;
      line-height: 1.4;
    }

    &--yes {
      color: var(--hero-yes);
    }

    &--no {
      color: var(--hero-no);
    }

    &--chosen {
      border-color: currentColor;
      box-shadow: inset 0 0 0 1px currentColor;
      background: color-mix(in srgb, currentColor 20%, #190b2b);
    }
  }

  button.future-hero__outcome {
    cursor: pointer;

    &:hover {
      background: color-mix(in srgb, currentColor 26%, #190b2b);
      box-shadow: 0 0 28px -8px currentColor;
    }
  }

  &__side {
    font-size: 14px;
    font-weight: 700;
    letter-spacing: 0.04em;
  }

  // The app's focus ring uses the theme's accent, which is too dark here.
  button:focus-visible {
    outline: 2px solid #fff !important;
    outline-offset: -4px !important;
  }

  @media (max-width: 1240px) {
    grid-template-columns: #{'minmax(0, 1fr)'} #{'minmax(0, 1fr)'} 164px;
  }

  @media (max-width: 960px) {
    grid-template-columns: #{'minmax(0, 1fr)'} 148px;
    grid-template-areas:
      'text text'
      'art outcomes';
    min-height: 0;

    &__text {
      padding: 22px 20px 0;
    }

    &__art {
      min-height: 240px;
    }

    &__outcomes {
      padding: 16px 16px 16px 0;

      html[dir='rtl'] & {
        padding: 16px 0 16px 16px;
      }
    }

    &__outcome {
      padding: 10px 14px;

      strong {
        font-size: 32px;
      }
    }
  }
}

@media (prefers-reduced-motion: reduce) {
  .future-hero__outcome,
  .future-hero__back,
  .future-hero__open {
    transition: none;
  }
}
</style>
