<template>
  <div :class="['amount-table', source ? `amount-table--${source}` : '']">
    <div class="amount-table-title">{{ title }}</div>
    <div v-if="showTable" class="amount-table-items">
      <div v-for="(row, index) in rows" :key="index" class="amount-table-item">
        <s-divider v-if="index !== 0" :class="['amount-table-divider', theme]"></s-divider>
        <div v-if="row.title" class="amount-table-item__subtitle">{{ row.title }}</div>
        <label
          :class="['amount-table-item-group', 'rw-check', { 'is-checked': row.checked, 'is-disabled': row.disabled }]"
        >
          <input
            class="rw-check__input"
            type="checkbox"
            :checked="row.checked"
            :disabled="row.disabled"
            @change="handleToggle(row.tag, $event)"
          />
          <span class="rw-check__box" aria-hidden="true">
            <svg viewBox="0 0 16 16" focusable="false"><path d="M3.5 8.5l3 3 6-7" /></svg>
          </span>
          <div class="amount-table-item-content">
            <div class="amount-table-item-content__header">
              <div v-for="(limitItem, index) in row.limit" class="amount-table-item__amount" :key="index">
                <formatted-amount-with-fiat-value
                  value-class="amount-table-value"
                  with-left-shift
                  value-can-be-hidden
                  :value="
                    isCodecString
                      ? getFPNumberFromCodec(limitItem.amount, limitItem.asset.decimals).toLocaleString()
                      : limitItem.amount
                  "
                  :font-size-rate="FontSizeRate.MEDIUM"
                  :asset-symbol="limitItem.asset.symbol"
                  :fiat-value="
                    isCodecString
                      ? getFiatAmountByCodecString(limitItem.amount, limitItem.asset)
                      : getFiatAmountByString(limitItem.amount, limitItem.asset)
                  "
                  :fiat-font-size-rate="FontSizeRate.MEDIUM"
                >
                  <span v-if="limitItem.total" class="amount-table-info" @click.prevent>
                    <rewards-item-tooltip
                      :value="limitItem.total.amount"
                      :asset="limitItem.total.asset"
                    ></rewards-item-tooltip>
                  </span>
                </formatted-amount-with-fiat-value>
              </div>
            </div>
            <div v-if="row.rewards?.length" class="amount-table-item-content__body">
              <div v-for="(rewardItem, index) in row.rewards" :key="index" class="amount-table-subitem">
                <s-divider v-if="!simpleGroup || index === 0" :class="['amount-table-divider', theme]"></s-divider>
                <div class="amount-table-subitem__title">
                  <template v-if="simpleGroup">—</template>
                  <template v-else-if="row.total"> {{ t('rewards.totalVested') }} {{ t('rewards.forText') }} </template>
                  {{ rewardItem.title }}
                </div>
                <div v-if="!simpleGroup" class="amount-table-subitem__row">
                  <formatted-amount-with-fiat-value
                    value-class="amount-table-value"
                    with-left-shift
                    value-can-be-hidden
                    :value="formatCodecNumber(rewardItem.amount)"
                    :font-size-rate="FontSizeRate.MEDIUM"
                    :asset-symbol="rewardItem.asset.symbol"
                    :fiat-value="getFiatAmountByCodecString(rewardItem.amount, rewardItem.asset)"
                    :fiat-font-size-rate="FontSizeRate.MEDIUM"
                  >
                    <span v-if="rewardItem.total" class="amount-table-info" @click.prevent>
                      <rewards-item-tooltip :value="rewardItem.total" :asset="rewardItem.asset" />
                    </span>
                  </formatted-amount-with-fiat-value>
                </div>
              </div>
            </div>
          </div>
        </label>
      </div>
    </div>
    <slot></slot>
  </div>
</template>

<script lang="ts" setup>
import { computed } from 'vue';

import { useFormattedAmount } from '@/composables/useFormattedAmount';
import { useTranslation } from '@/composables/useTranslation';
import { Theme } from '@/consts/theme';
import type { RewardSourceId } from '@/features/rewards/utils/analytics';
import { FontSizeRate } from '@/lib/soraneo-wallet/src/consts';
import type { RewardInfoGroup, RewardsAmountHeaderItem } from '@/types/rewards';
import { asZeroValue } from '@/utils';

import RewardsItemTooltip from './ItemTooltip.vue';

import type { RewardInfo } from '@/lib/substrate/sdk/rewards/types';
import FormattedAmountWithFiatValue from '@/lib/soraneo-wallet/src/components/FormattedAmountWithFiatValue.vue';

defineOptions({ name: 'RewardsAmountTable' });

const props = withDefaults(
  defineProps<{
    items?: Array<RewardInfoGroup | RewardInfo>;
    title?: string;
    showTable?: boolean;
    simpleGroup?: boolean;
    modelValue?: boolean | string[];
    isCodecString?: boolean;
    theme?: Theme;
    /** Reward source of this group; it gets the accent color its bar and legend use in the analytics cards. */
    source?: RewardSourceId;
  }>(),
  {
    items: () => [],
    title: '',
    showTable: true,
    simpleGroup: false,
    modelValue: undefined,
    isCodecString: false,
    theme: Theme.LIGHT,
    source: undefined,
  }
);

const emit = defineEmits<{
  (event: 'update:modelValue', value: boolean | string[]): void;
}>();

const { t, te } = useTranslation();
const { formatCodecNumber, getFPNumberFromCodec, getFiatAmountByCodecString, getFiatAmountByString } =
  useFormattedAmount();

type Limit = RewardsAmountHeaderItem & { total?: RewardsAmountHeaderItem };

/** One checkbox represents either a single source or a tagged group with one or more tokens. */
const rows = computed(() =>
  props.items.map((item) => {
    const group: RewardInfoGroup =
      'asset' in item ? { type: item.type, limit: [{ asset: item.asset, amount: item.amount }] } : item;
    const tag = group.type[1];
    const disabled = asZeroValue(group.limit?.[0]?.amount ?? 0);
    const selected = Array.isArray(props.modelValue) ? props.modelValue.includes(tag) : props.modelValue;

    return {
      tag,
      disabled,
      checked: !disabled && !!selected,
      title: group.title,
      total: group.total,
      // Strategic rewards have a shared total. Crowdloans have a separate total for each token.
      limit: group.limit?.map((entry: Limit, index) => ({
        ...entry,
        total: index === 0 && group.total ? group.total : entry.total,
      })),
      rewards: group.rewards?.map((reward) => {
        const key = `rewards.events.${reward.type[1]}`;
        return { ...reward, title: te(key) ? t(key) : '' };
      }),
    };
  })
);

/** Emit the checked flag for a source or replace the selected crowdloan tags. */
function handleToggle(tag: string, event: Event): void {
  const checked = (event.target as HTMLInputElement).checked;
  const model = props.modelValue;
  if (!Array.isArray(model)) {
    emit('update:modelValue', checked);
    return;
  }
  const tags = new Set(model);
  if (checked) tags.add(tag);
  else tags.delete(tag);
  emit('update:modelValue', [...tags]);
}
</script>

<style lang="scss">
.amount-table {
  // A native checkbox, drawn as a rounded box in the source's color. The input stays in the DOM for keyboard and
  // screen reader use; the box only paints its state.
  .rw-check {
    position: relative;
    display: flex;
    align-items: flex-start;
    gap: $inner-spacing-small;
    width: 100%;
    cursor: pointer;
  }

  .rw-check.is-disabled {
    cursor: default;
    opacity: 0.55;
  }

  .rw-check__input {
    position: absolute;
    width: 22px;
    height: 22px;
    margin: 0;
    opacity: 0;
    cursor: inherit;
  }

  .rw-check__box {
    flex: 0 0 auto;
    display: grid;
    place-items: center;
    width: 22px;
    height: 22px;
    margin-top: 1px;
    border: 2px solid color-mix(in srgb, var(--rw-ink, currentColor) 38%, transparent);
    border-radius: 7px;
    color: #fff;
    transition:
      background-color 0.2s ease,
      border-color 0.2s ease,
      transform 0.2s ease;

    svg {
      width: 14px;
      height: 14px;
      fill: none;
      stroke: currentColor;
      stroke-width: 2.2;
      stroke-linecap: round;
      stroke-linejoin: round;
    }

    path {
      stroke-dasharray: 20;
      stroke-dashoffset: 20;
      transition: stroke-dashoffset 0.28s ease 0.05s;
    }
  }

  .rw-check:not(.is-disabled):hover .rw-check__box {
    border-color: var(--rw-source-color, currentColor);
  }

  .rw-check__input:focus-visible + .rw-check__box {
    outline: 2px solid var(--s-color-focus-ring, #ab0555);
    outline-offset: 2px;
  }

  .rw-check.is-checked .rw-check__box {
    border-color: var(--rw-source-color, var(--s-color-theme-accent));
    background: var(--rw-source-color, var(--s-color-theme-accent));
  }

  .rw-check.is-checked .rw-check__box path {
    stroke-dashoffset: 0;
  }

  .rw-check:not(.is-disabled):active .rw-check__box {
    transform: scale(0.92);
  }

  .amount-table-info {
    display: inline-flex;
    cursor: default;
  }

  .formatted-amount__container {
    width: 100%;
    text-align: left;
  }

  &-value {
    font-size: var(--s-font-size-medium);
    font-weight: 600;
    margin-inline-end: auto;
  }

  &-item {
    &__amount .formatted-amount--fiat-value {
      text-align: right;
    }
  }

  &-divider.s-divider-secondary.dark {
    background-color: var(--s-color-base-content-secondary);
  }

  // The list sits on a theme surface, not on the old gradient, so fiat values wear the muted text color.
  .formatted-amount--fiat-value {
    color: var(--rw-muted, var(--s-color-base-content-secondary));
  }
}
</style>

<style lang="scss" scoped>
.amount-table {
  --rw-source-color: transparent;

  position: relative;
  min-width: 0;
  padding: 16px 18px 16px 24px;
  border: 1px solid var(--rw-line, var(--s-color-base-border-secondary));
  border-radius: 20px;
  background: color-mix(in srgb, var(--rw-ink, var(--s-color-base-content-primary)) 4%, transparent);
  color: var(--rw-ink, var(--s-color-base-content-primary));
  transition: border-color 0.25s ease;

  // A short bar in the source's chart color, the same color as its swatch in the analytics cards.
  &::before {
    content: '';
    position: absolute;
    inset-block: 16px;
    inset-inline-start: 0;
    width: 4px;
    border-radius: 0 4px 4px 0;
    background: var(--rw-source-color);

    [dir='rtl'] & {
      border-radius: 4px 0 0 4px;
    }
  }

  &--liquidity {
    --rw-source-color: var(--rw-src-liquidity, #d8267a);
  }

  &--strategic {
    --rw-source-color: var(--rw-src-strategic, #5b6ee1);
  }

  &--crowdloan {
    --rw-source-color: var(--rw-src-crowdloan, #d9741a);
  }

  &--external {
    --rw-source-color: var(--rw-src-external, #0e9680);
  }

  &:hover {
    border-color: color-mix(in srgb, var(--rw-source-color) 45%, var(--rw-line, var(--s-color-base-border-secondary)));
  }

  &.rewards-table {
    .formatted-amount {
      flex-wrap: wrap;
    }
    .formatted-amount--fiat-value {
      font-weight: 400;
    }
  }

  &-title {
    margin-bottom: $inner-spacing-mini;
    color: var(--rw-muted, var(--s-color-base-content-secondary));
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.12em;
    line-height: 1.4;
    text-transform: uppercase;
  }

  &-item {
    display: flex;
    flex-flow: column nowrap;
    gap: $inner-spacing-mini;

    & + & {
      margin-top: $inner-spacing-mini;
    }

    &-group {
      display: flex;
      flex-flow: nowrap;
    }

    &-content {
      display: flex;
      flex-flow: column nowrap;
      flex: 1;
      min-width: 0;

      &__header {
        display: flex;
        flex: 1;
        flex-flow: column nowrap;
      }
    }

    &__subtitle {
      font-size: var(--s-font-size-mini);
      line-height: var(--s-line-height-reset);
      font-weight: 300;
      text-transform: uppercase;
    }

    &__amount {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      flex-wrap: wrap;
      line-height: 20px;
    }
  }

  &-subitem {
    font-weight: 300;
    text-transform: uppercase;

    &.complex {
      display: flex;
      flex-flow: row nowrap;
    }

    &__title {
      line-height: var(--s-line-height-reset);
      margin-top: $inner-spacing-mini;
    }

    &__row {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      justify-content: space-between;
    }
  }

  &-divider {
    opacity: 0.5;
    margin-top: 0;
    margin-bottom: 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .amount-table {
    transition: none;
  }

  .amount-table .rw-check__box,
  .amount-table .rw-check__box path {
    transition: none;
  }
}
</style>
