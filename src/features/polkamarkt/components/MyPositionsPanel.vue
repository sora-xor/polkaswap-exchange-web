<template>
  <section class="my-markets">
    <h2>{{ t('polkamarkt.my.title') }}</h2>

    <div v-if="positions.length" class="my-markets__section">
      <h3>{{ t('polkamarkt.my.positions') }}</h3>
      <component
        :is="group.folded ? 'details' : 'div'"
        v-for="group in positionGroups"
        :key="String(group.folded)"
        class="my-markets__rows"
      >
        <summary v-if="group.folded">+{{ group.items.length }}</summary>
        <button
          v-for="position in group.items"
          :key="position.id"
          type="button"
          class="my-row"
          @click="$emit('open-position', position)"
        >
          <strong>{{ positionTitle(position) }}</strong>
          <span v-for="side in heldSides(position)" :key="side.outcome" :data-polkamarkt-outcome="side.outcome">
            {{ side.label }}
          </span>
          <span v-if="position.claimablePayoutUsd" class="my-row__claim">{{ formatClaims(position) }}</span>
        </button>
      </component>
    </div>

    <div v-if="createdMarkets.length" class="my-markets__section">
      <h3>{{ t('polkamarkt.my.createdMarkets') }}</h3>
      <button
        v-for="market in createdMarkets"
        :key="market.id"
        type="button"
        class="my-row"
        @click="$emit('select', market)"
      >
        <strong>{{ getMarketQuestion(market.title) }}</strong>
        <span>{{ statusLabel(market, currentBlock) }}</span>
        <span>{{ volumeLabel(market.volume) }}</span>
      </button>
    </div>

    <details v-if="trades.length" class="my-markets__section">
      <summary>{{ t('polkamarkt.my.recentTrades') }}</summary>
      <div v-for="trade in trades.slice(0, 5)" :key="trade.id" class="my-row my-row--static">
        <strong>{{ tradeTitle(trade) }}</strong>
        <span>{{ tradeSide(trade) }}</span>
        <span>{{
          trade.timestamp ? new Date(trade.timestamp).toLocaleString(dateLocale) : t('polkamarkt.notIndexed')
        }}</span>
      </div>
    </details>
  </section>
</template>

<script setup lang="ts">
/** What the connected account holds, created and traded. The page shows it only when there is something in it. */
import { computed } from 'vue';

import { useTranslation } from '@/composables/useTranslation';
import { useMarketLabels } from '../composables/useMarketLabels';
import { marketDateLocale } from '../lib/marketDates';
import { getMarketQuestion } from '../lib/marketQuestion';
import '../outcomes.css';

import type { AccountPosition, AccountTrade, PolkamarktMarket, TicketOutcome } from '../types';

const props = withDefaults(
  defineProps<{
    markets: PolkamarktMarket[];
    positions: AccountPosition[];
    trades: AccountTrade[];
    account?: string;
    currentBlock?: number;
  }>(),
  {
    account: '',
    currentBlock: 0,
  }
);

defineEmits<{
  (event: 'select', market: PolkamarktMarket): void;
  (event: 'open-position', position: AccountPosition): void;
}>();

/** More positions than this fold away, so the markets below stay within reach. */
const VISIBLE_POSITIONS = 3;

const { t } = useTranslation();
const { statusLabel, volumeLabel, language } = useMarketLabels();
const dateLocale = computed(() => marketDateLocale(language.value));

const createdMarkets = computed(() => {
  const account = props.account.toLowerCase();
  if (!account) return [];
  return props.markets.filter((market) => market.creator?.toLowerCase() === account);
});
const positionGroups = computed(() =>
  [
    { folded: false, items: props.positions.slice(0, VISIBLE_POSITIONS) },
    { folded: true, items: props.positions.slice(VISIBLE_POSITIONS) },
  ].filter(({ items }) => items.length)
);

/** Uses the full question from the market list when it is loaded, and the indexed title otherwise. */
function marketTitle(marketId?: number, indexedTitle?: string): string {
  const title = props.markets.find((market) => marketId !== undefined && market.chainId === marketId)?.title;
  return getMarketQuestion(title ?? indexedTitle ?? '') || t('polkamarkt.my.market', { id: marketId ?? '-' });
}
const positionTitle = (position: AccountPosition): string => marketTitle(position.marketId, position.marketTitle);
const tradeTitle = (trade: AccountTrade): string => marketTitle(trade.marketId, trade.marketTitle);

/** Lists only the sides that are held; a position without any keeps a plain zero. */
function heldSides(position: AccountPosition): Array<{ outcome: TicketOutcome; label: string }> {
  const sides = [
    { outcome: 'YES' as const, amount: position.yesShares ?? 0 },
    { outcome: 'NO' as const, amount: position.noShares ?? 0 },
  ];
  const held = sides.filter(({ amount }) => amount > 0);
  return (held.length ? held : sides).map(({ outcome, amount }) => ({
    outcome,
    label: `${t(`polkamarkt.outcomes.${outcome.toLowerCase()}`)} ${amount.toLocaleString('en-US')}`,
  }));
}

function tradeSide(trade: AccountTrade): string {
  if (trade.side === 'buy' || trade.side === 'sell') return t(`polkamarkt.actions.${trade.side}`);
  if (trade.side === 'claim') return t('polkamarkt.modes.claim');
  return t('polkamarkt.notIndexed');
}

function formatClaims(position: AccountPosition): string {
  const payout = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(
    position.claimablePayoutUsd ?? 0
  );
  return `${t('polkamarkt.ticket.claimable')} ${payout}`;
}
</script>

<style lang="scss" scoped>
.my-markets {
  display: grid;
  gap: $inner-spacing-medium;
  min-width: 0;
  border: 1px solid var(--s-color-base-border-secondary);
  border-radius: 20px;
  background: var(--s-color-utility-surface);
  padding: 20px;

  h2 {
    margin: 0;
    font-size: 20px;
    font-weight: 600;
  }

  h3,
  summary {
    margin: 0;
    color: var(--s-color-base-content-secondary);
    font-size: 14px;
    font-weight: 600;
  }

  summary {
    min-height: 40px;
    align-content: center;
    cursor: pointer;
  }

  &__section,
  &__rows {
    display: grid;
    gap: $inner-spacing-mini;
    min-width: 0;
  }

  details.my-markets__section,
  details.my-markets__rows {
    display: block;

    .my-row + .my-row {
      margin-top: $inner-spacing-mini;
    }
  }
}

.my-row {
  display: grid;
  grid-template-columns: #{'minmax(0, 1fr)'} auto auto;
  gap: 4px 16px;
  align-items: center;
  width: 100%;
  min-height: 48px;
  border: 1px solid var(--s-color-base-border-secondary);
  border-radius: 12px;
  background: var(--s-color-utility-body);
  color: var(--s-color-base-content-primary);
  padding: 10px 14px;
  font: inherit;
  text-align: start;
  cursor: pointer;
  transition: border-color 160ms ease;

  &:hover:not(&--static) {
    border-color: var(--s-color-theme-accent);
  }

  @include tablet(true) {
    grid-template-columns: #{'minmax(0, 1fr)'} auto;

    strong {
      grid-column: 1 / -1;
    }
  }

  strong {
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  span {
    font-size: var(--s-font-size-small);
    font-variant-numeric: tabular-nums;

    &:not([data-polkamarkt-outcome]) {
      color: var(--s-color-base-content-secondary);
    }
  }

  &__claim {
    font-weight: 600;
  }

  &--static {
    cursor: default;
  }
}

@media (prefers-reduced-motion: reduce) {
  .my-row {
    transition: none;
  }
}
</style>
