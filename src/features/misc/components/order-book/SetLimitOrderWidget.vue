<template>
  <base-widget extensive>
    <div class="order-book-tabs">
      <s-tabs :value="book.side" type="card" @update:model-value="book.setSide">
        <s-tab
          v-for="bookTab in PriceVariant"
          :key="bookTab"
          :label="t(`orderBook.${bookTab}`)"
          :name="bookTab"
        ></s-tab>
      </s-tabs>
    </div>
    <div>
      <buy-sell></buy-sell>
    </div>
  </base-widget>
</template>

<script setup lang="ts">
import BaseWidget from '@/components/shared/Widget/Base.vue';
import { useTranslation } from '@/composables/useTranslation';
import { PriceVariant } from '@/lib/substrate/liquidity-proxy';

import BuySell from './BuySell.vue';
import { useOrderBookWidget } from './useOrderBookWidget';

const { t } = useTranslation();
const book = useOrderBookWidget('set-limit-order');
</script>

<style lang="scss">
$book-tabs-height: 64px;

.order-book-tabs {
  border-radius: var(--s-border-radius-small);
  padding-top: 0;
  padding-right: 0;
  padding-left: 0;
  .s-tabs {
    background-color: inherit;
    height: calc(#{$book-tabs-height} + #{$inner-spacing-mini} - 1px);
    border-radius: var(--s-border-radius-small) var(--s-border-radius-small) 0 0;
    transition: all;
    &,
    .el-tabs__header,
    .el-tabs__nav-wrap,
    .el-tabs__active-bar {
      border-top-right-radius: inherit;
      border-top-left-radius: inherit;
    }
  }
  .el-tabs__header,
  .el-tabs__nav {
    width: 100%;
  }
  .el-tabs__header {
    margin: 0 0 $inner-spacing-mini;
    .el-tabs {
      &__nav,
      &__nav-wrap,
      &__item {
        height: $book-tabs-height;
        line-height: $book-tabs-height;
      }
      &__nav {
        .el-tabs__item {
          width: 50%;
        }
      }
      &__nav-wrap {
        margin-bottom: -1px;
        box-shadow: var(--s-shadow-element) !important;

        .el-tabs__item {
          &,
          &.is-active {
            border-top-right-radius: 0;
            border-top-left-radius: inherit;

            @include page-header-title(true);
          }
          &:last-child {
            border-top-right-radius: inherit;
            border-top-left-radius: 0;
          }
        }
      }
    }
  }
  .s-tabs + * {
    padding-top: $inner-spacing-big;
    padding-right: $inner-spacing-big;
    padding-left: $inner-spacing-big;
  }
}
</style>
