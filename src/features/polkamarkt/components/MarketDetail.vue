<template>
  <section class="market-detail">
    <div v-if="!market" class="market-detail__empty">
      {{ t('polkamarkt.details.empty') }}
    </div>

    <template v-else>
      <details class="market-detail__rules" data-testid="market-rules">
        <summary>{{ t('polkamarkt.details.rules') }}</summary>
        <div class="market-detail__rules-content">
          <p>{{ market.title }}</p>
          <p v-if="market.description && market.description !== market.title">{{ market.description }}</p>
        </div>
      </details>

      <market-outcome-chart :market="market" :points="history" :loading="historyLoading" :closes-at="closesAt">
        <template #actions>
          <market-share-widget compact :market="market" :history="history" :current-block="currentBlock" />
        </template>
      </market-outcome-chart>

      <div v-if="isDpm" class="market-detail__curve" data-testid="market-curve">
        <pricing-curve-position-chart :market="market" />
        <details class="market-detail__steps">
          <summary>{{ t('polkamarkt.curve.howPricesMove') }}</summary>
          <ol>
            <li v-for="step in pricingCurveSteps" :key="step">{{ step }}</li>
          </ol>
        </details>
      </div>

      <dl class="market-detail__metrics">
        <div class="market-detail__metric">
          <dt>{{ t('polkamarkt.metrics.volume') }}</dt>
          <dd>{{ formatUsd(market.volume) }}</dd>
        </div>
        <div class="market-detail__metric">
          <dt>{{ t('polkamarkt.metrics.liquidity') }}</dt>
          <dd>{{ formatUsd(market.liquidity) }}</dd>
        </div>
        <div class="market-detail__metric">
          <dt>{{ t('polkamarkt.metrics.closeBlock') }}</dt>
          <dd>
            {{ market.closeBlock ? Number(market.closeBlock).toLocaleString('en-US') : t('polkamarkt.notIndexed') }}
            <small v-if="closeDate">{{ closeDate }}</small>
          </dd>
        </div>
      </dl>

      <div class="market-detail__sections">
        <details class="market-detail__section">
          <summary>
            <h3>{{ t('polkamarkt.details.oracle') }}</h3>
          </summary>
          <dl class="market-detail__facts">
            <div class="market-detail__fact">
              <dt>{{ t('polkamarkt.fields.oracle') }}</dt>
              <dd>{{ market.oracle || t('polkamarkt.notIndexed') }}</dd>
            </div>
            <div class="market-detail__fact market-detail__fact--wide">
              <dt>{{ t('polkamarkt.fields.resolutionSource') }}</dt>
              <dd>
                <a
                  v-if="isUrl(market.resolutionSource)"
                  :href="market.resolutionSource"
                  target="_blank"
                  rel="noreferrer"
                >
                  {{ t('polkamarkt.details.openResolutionSource') }}
                </a>
                <template v-else>{{ market.resolutionSource || t('polkamarkt.notIndexed') }}</template>
              </dd>
            </div>
            <div class="market-detail__fact">
              <dt>{{ t('polkamarkt.fields.conditionId') }}</dt>
              <dd>{{ formatOptionalNumber(market.conditionId) }}</dd>
            </div>
            <div class="market-detail__fact market-detail__fact--wide market-detail__fact--code">
              <dt>{{ t('polkamarkt.fields.collateralAsset') }}</dt>
              <dd>{{ market.collateralAsset || collateralSymbol }}</dd>
            </div>
          </dl>
        </details>

        <details v-if="market.earlyResolutionOutcome" class="market-detail__section">
          <summary>
            <h3>{{ t('polkamarkt.details.earlyResolutionReport') }}</h3>
          </summary>
          <dl class="market-detail__facts">
            <div class="market-detail__fact">
              <dt>{{ t('polkamarkt.fields.reportedOutcome') }}</dt>
              <dd>{{ market.earlyResolutionOutcome }}</dd>
            </div>
            <div class="market-detail__fact">
              <dt>{{ t('polkamarkt.fields.bond') }}</dt>
              <dd>{{ formatStateAmount(market.earlyResolutionBond, collateralSymbol) }}</dd>
            </div>
            <div class="market-detail__fact market-detail__fact--wide">
              <dt>{{ t('polkamarkt.fields.evidenceUri') }}</dt>
              <dd>
                <a
                  v-if="isUrl(market.earlyResolutionEvidenceUri)"
                  :href="market.earlyResolutionEvidenceUri"
                  target="_blank"
                  rel="noreferrer"
                >
                  {{ market.earlyResolutionEvidenceUri }}
                </a>
                <template v-else>{{ market.earlyResolutionEvidenceUri || t('polkamarkt.notIndexed') }}</template>
              </dd>
            </div>
            <div class="market-detail__fact market-detail__fact--wide market-detail__fact--code">
              <dt>{{ t('polkamarkt.fields.evidenceHash') }}</dt>
              <dd>{{ market.earlyResolutionEvidenceHash || t('polkamarkt.notIndexed') }}</dd>
            </div>
            <div class="market-detail__fact">
              <dt>{{ t('polkamarkt.fields.evidenceBlock') }}</dt>
              <dd>{{ formatOptionalNumber(market.earlyResolutionEvidenceBlock) }}</dd>
            </div>
            <div class="market-detail__fact market-detail__fact--wide market-detail__fact--code">
              <dt>{{ t('polkamarkt.fields.reporter') }}</dt>
              <dd>{{ market.earlyResolutionReporter || t('polkamarkt.notIndexed') }}</dd>
            </div>
          </dl>
        </details>

        <details class="market-detail__section">
          <summary>
            <h3>{{ t('polkamarkt.fields.mechanism') }}</h3>
          </summary>
          <dl class="market-detail__facts">
            <div class="market-detail__fact">
              <dt>{{ t('polkamarkt.fields.mechanism') }}</dt>
              <dd>{{ market.mechanism || 'DynamicPariMutuel' }}</dd>
            </div>
            <div class="market-detail__fact">
              <dt>{{ t('polkamarkt.fields.creatorSeed') }}</dt>
              <dd>{{ formatStateAmount(market.virtualDepth, t('polkamarkt.units.shares')) }}</dd>
            </div>
            <div class="market-detail__fact">
              <dt>{{ t('polkamarkt.fields.poolCollateral') }}</dt>
              <dd>{{ formatStateAmount(market.dpmCollateral, collateralSymbol) }}</dd>
            </div>
            <div class="market-detail__fact">
              <dt>{{ t('polkamarkt.fields.yesReserve') }}</dt>
              <dd>{{ formatStateAmount(market.realYesShares, t('polkamarkt.units.shares')) }}</dd>
            </div>
            <div class="market-detail__fact">
              <dt>{{ t('polkamarkt.fields.noReserve') }}</dt>
              <dd>{{ formatStateAmount(market.realNoShares, t('polkamarkt.units.shares')) }}</dd>
            </div>
            <div class="market-detail__fact market-detail__fact--wide">
              <dt>{{ t('polkamarkt.fields.backing') }}</dt>
              <dd>{{ t('polkamarkt.details.completeSetBacking') }}</dd>
            </div>
          </dl>
        </details>
      </div>
    </template>
  </section>
</template>

<script setup lang="ts">
/**
 * Everything behind a market's question: the complete on-chain rules, how its chance moved, how its price is set, and
 * the raw chain facts. The question itself is the heading of the page's hero.
 */
import { computed } from 'vue';

import { useTranslation } from '@/composables/useTranslation';
import { useMarketLabels } from '../composables/useMarketLabels';
import { POLKAMARKT_COLLATERAL_ASSET } from '../consts';
import { formatMarketTime } from '../lib/marketDates';
import { isActiveMarket } from '../lib/markets';
import { isDpmMarket } from '../lib/pricingCurve';
import MarketOutcomeChart from './MarketOutcomeChart.vue';
import MarketShareWidget from './MarketShareWidget.vue';
import PricingCurvePositionChart from './PricingCurvePositionChart.vue';

import type { MarketHistoryPoint, PolkamarktMarket } from '../types';

const props = defineProps<{
  market?: PolkamarktMarket;
  history?: MarketHistoryPoint[];
  historyLoading?: boolean;
  currentBlock?: number;
}>();

const { t } = useTranslation();
const { closeDate: expectedClose, language } = useMarketLabels();
const collateralSymbol = POLKAMARKT_COLLATERAL_ASSET.symbol;

const isDpm = computed(() => isDpmMarket(props.market));
const approximateClose = computed(() => expectedClose(props.market, props.currentBlock));
const closeDate = computed(() => formatMarketTime(approximateClose.value, language.value));
/** The chart draws the time left only while the result is still open and the chain's current block is known. */
const closesAt = computed(() =>
  props.market && isActiveMarket(props.market, props.currentBlock) ? approximateClose.value?.getTime() : undefined
);
const pricingCurveSteps = computed(() => [
  t('polkamarkt.curve.steps.buy'),
  t('polkamarkt.curve.steps.moveQuote'),
  t('polkamarkt.curve.steps.sellBack'),
  t('polkamarkt.curve.steps.claim'),
]);
const isUrl = (value?: string): boolean => /^https?:\/\//i.test(value ?? '');

const formatUsd = (value: number): string =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(value || 0);

const formatOptionalNumber = (value?: number): string =>
  Number.isFinite(value) ? Number(value).toLocaleString() : t('polkamarkt.notIndexed');

const formatStateAmount = (value?: number, unit = ''): string =>
  Number.isFinite(value)
    ? `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 4 }).format(value ?? 0)} ${unit}`.trim()
    : t('polkamarkt.notIndexed');
</script>

<style lang="scss" scoped>
.market-detail {
  display: grid;
  grid-template-columns: #{'minmax(0, 1fr)'};
  gap: 20px;
  min-width: 0;

  &__empty {
    display: grid;
    min-height: 260px;
    place-items: center;
    border: 1px dashed var(--s-color-base-border-secondary);
    border-radius: var(--s-border-radius-small);
    color: var(--s-color-base-content-secondary);
    text-align: center;
    padding: $inner-spacing-big;
  }

  &__rules,
  &__curve {
    border: 1px solid var(--s-color-base-border-secondary);
    border-radius: 20px;
    background: var(--s-color-utility-surface);
    padding: 20px;
  }

  &__rules {
    padding-block: 8px;
  }

  &__rules,
  &__steps {
    summary {
      min-height: 44px;
      align-content: center;
      color: var(--s-color-theme-accent);
      font-weight: 600;
      cursor: pointer;
      border-radius: var(--s-border-radius-mini);

      &:focus-visible {
        outline: 2px solid var(--s-color-theme-accent);
        outline-offset: 2px;
      }
    }
  }

  &__steps {
    margin-top: $inner-spacing-small;

    ol {
      display: grid;
      gap: $inner-spacing-mini;
      margin: 0;
      padding-inline-start: 20px;
      color: var(--s-color-base-content-secondary);
      font-size: var(--s-font-size-small);
      line-height: 1.6;
    }
  }

  &__rules-content {
    max-width: 78ch;
    padding-bottom: $inner-spacing-small;
    color: var(--s-color-base-content-secondary);
    line-height: 1.7;
    overflow-wrap: anywhere;

    p {
      margin: 0;
      white-space: pre-line;
    }

    p + p {
      margin-top: $inner-spacing-small;
    }
  }

  &__metrics {
    display: flex;
    flex-wrap: wrap;
    gap: $inner-spacing-medium $inner-spacing-big;
    margin: 0;
    padding-inline: 4px;
  }

  &__metric {
    min-width: 0;

    dt,
    small {
      display: block;
      color: var(--s-color-base-content-secondary);
      font-size: var(--s-font-size-mini);
      font-weight: 400;
    }

    dd {
      margin: $inner-spacing-tiny 0 0;
      font-weight: 600;
      line-height: 1.5;
      overflow-wrap: anywhere;
    }
  }

  &__sections {
    display: grid;
    grid-template-columns: repeat(auto-fit, #{'minmax(min(100%, 340px), 1fr)'});
    align-items: start;
    gap: $inner-spacing-medium $inner-spacing-big;

    @include tablet(true) {
      gap: $inner-spacing-medium;
    }
  }

  &__section {
    display: grid;
    align-self: start;
    gap: $inner-spacing-mini;
    min-width: 0;
    border-top: 1px solid var(--s-color-base-border-secondary);
    padding-top: $inner-spacing-medium;

    summary {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: $inner-spacing-small;
      min-width: 0;
      cursor: pointer;
      list-style: none;

      &::-webkit-details-marker {
        display: none;
      }

      &::after {
        content: '+';
        flex: 0 0 auto;
        color: var(--s-color-theme-accent);
        font-size: var(--s-heading5-font-size);
        font-weight: 700;
        line-height: 1;
      }
    }

    &[open] summary::after {
      content: '-';
    }

    h3 {
      margin: 0;
      font-size: var(--s-heading6-font-size);
    }
  }

  &__facts {
    display: grid;
    grid-template-columns: repeat(auto-fit, #{'minmax(min(100%, 150px), 1fr)'});
    gap: $inner-spacing-small $inner-spacing-medium;
    margin: 0;
  }

  &__fact {
    display: flex;
    flex-direction: column;
    gap: $inner-spacing-tiny;
    min-width: 0;

    &--wide {
      grid-column: span 2;

      @include tablet(true) {
        grid-column: span 1;
      }
    }

    dt {
      color: var(--s-color-base-content-secondary);
      font-size: var(--s-font-size-mini);
    }

    dd {
      margin: 0;
      min-width: 0;
      overflow-wrap: anywhere;
      font-weight: 600;
    }

    &--code dd {
      font-family: var(--s-font-family-mono, monospace);
      font-size: var(--s-font-size-mini);
      line-height: 1.45;
    }

    a {
      color: var(--s-color-theme-accent);
    }
  }
}
</style>
