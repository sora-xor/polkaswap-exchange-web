<template>
  <div class="asset-list" v-bind="rootAttrs">
    <recycle-scroller
      ref="wrap"
      :items="assets"
      :item-size="itemHeightValue"
      :buffer="itemHeightValue"
      :style="style"
      key-field="address"
      :class="['asset-list-inner', { 'hidden-scrollbar': !gutterOffset }]"
      @scroll="handleScroll"
      @resize="updateScrollbar"
      @visible="updateScrollbar"
    >
      <template #before>
        <div v-if="isEmptyList" class="asset-list-empty">
          <slot name="list-empty">{{ t('assets.empty') }}</slot>
        </div>
      </template>
      <template #default="slotProps">
        <template v-if="slotProps?.item">
          <asset-list-item
            :key="slotProps.index"
            :asset="slotProps.item"
            :with-clickable-logo="withClickableLogo"
            :selectable="selectable"
            :selected="isSelected(slotProps.item)"
            :pinnable="pinnable"
            :with-fiat="withFiat"
            :with-tabindex="withTabindex"
            v-on="wrapListeners(slotProps.item)"
          >
            <template v-for="name in forwardedSlots" #[name]="forwardedSlotProps">
              <slot :name="name" v-bind="forwardedSlotProps ?? {}"></slot>
            </template>
          </asset-list-item>
          <s-divider
            v-if="divider && slotProps.index !== assets.length - 1"
            :key="`${slotProps.index}-divider`"
          ></s-divider>
        </template>
      </template>
    </recycle-scroller>

    <scrollbar
      :move="barMove"
      :size="barSize"
      :scroll-height="scrollHeight"
      class="asset-list-scrollbar"
      @change="scrollTo"
    ></scrollbar>
  </div>
</template>

<script lang="ts" setup>
import { computed, ref, useAttrs, useSlots, watch } from 'vue';

import { useTranslation } from '@/composables/useTranslation';
import { getCssVariableValue, getScrollbarWidth } from '@/util';

import AssetListItem from './AssetListItem.vue';
import Scrollbar from './ScrollBar.vue';

import type { Asset } from '@/lib/substrate/sdk/assets/types';

defineOptions({
  inheritAttrs: false,
});

type Props = {
  assets?: Asset[];
  size?: number;
  divider?: boolean;
  withClickableLogo?: boolean;
  selected?: Asset[];
  selectable?: boolean;
  pinnable?: boolean;
  pinned?: Asset[];
  withFiat?: boolean;
  withTabindex?: boolean;
};

const props = withDefaults(defineProps<Props>(), {
  assets: () => [],
  size: 5,
  divider: false,
  withClickableLogo: false,
  selected: () => [],
  selectable: false,
  pinnable: false,
  pinned: () => [],
  withFiat: false,
  withTabindex: true,
});

const attrs = useAttrs();
const slots = useSlots();

const { t } = useTranslation();

const wrap = ref<{ $el: HTMLDivElement; ready: boolean } | null>(null);
const barSize = ref(0);
const barMove = ref(0);
const scrollHeight = ref(0);

const forwardedSlots = computed(() => Object.keys(slots).filter((name) => name !== 'list-empty'));
const rootAttrs = computed(() => {
  return Object.fromEntries(Object.entries(attrs).filter(([key]) => !key.startsWith('on')));
});

const invokeListener = (handler: unknown, asset: Asset, args: unknown[]): void => {
  if (Array.isArray(handler)) {
    handler.forEach((fn) => {
      if (typeof fn === 'function') {
        fn(asset, ...args);
      }
    });
  } else if (typeof handler === 'function') {
    handler(asset, ...args);
  }
};

const wrapListeners = (asset: Asset): Record<string, (...args: unknown[]) => void> => {
  const entries = Object.entries(attrs).filter(([key]) => key.startsWith('on'));

  return entries.reduce<Record<string, (...args: unknown[]) => void>>((result, [key, handler]) => {
    const eventName = key.slice(2);
    const normalized = eventName.charAt(0).toLowerCase() + eventName.slice(1);

    if (!handler) {
      return result;
    }

    result[normalized] = (...args: unknown[]) => {
      invokeListener(handler, asset, args);
    };

    return result;
  }, {});
};

const isEmptyList = computed(() => props.assets.length === 0);

const itemHeightCssVar = computed(() => `--s-asset-item-height${props.withFiat ? '--fiat' : ''}`);

const itemHeightValue = computed(() => parseFloat(getCssVariableValue(itemHeightCssVar.value)) + Number(props.divider));

const gutterOffset = computed(() => (props.assets.length > props.size ? -1 * getScrollbarWidth() : 0));

const style = computed(() => {
  const dividersHeight = props.divider ? props.size : 0;

  return {
    height: `calc(var(${itemHeightCssVar.value}) * ${props.size} + ${dividersHeight}px)`,
    marginRight: `${gutterOffset.value}px`,
  };
});

/** Keep a temporarily hidden list from producing an invalid thumb position. */
const handleScroll = () => {
  const el = wrap.value?.$el;
  if (!el) return;

  const { clientHeight, scrollTop } = el;
  barMove.value = clientHeight ? (scrollTop * 100) / clientHeight : 0;
};

/** Measure the virtual list once its items have rendered and when it becomes visible. */
const updateScrollbar = () => {
  if (!wrap.value?.ready) return;

  const { clientHeight, scrollHeight: contentHeight } = wrap.value.$el;
  barSize.value = contentHeight ? (clientHeight * 100) / contentHeight : 0;
  scrollHeight.value = contentHeight;
  handleScroll();
};

const scrollTo = (value: number) => {
  const el = wrap.value?.$el;
  if (!el) return;

  el.scrollTop = value;
};

const isSelected = (asset: Asset) => props.selected.some((selectedAsset) => selectedAsset.address === asset.address);

// RecycleScroller sets its reactive ready flag after mounting. Vue stops this watcher on unmount.
watch([() => wrap.value?.ready, () => props.size, () => props.assets], updateScrollbar, { flush: 'post' });

defineExpose({
  wrap,
  barSize,
  barMove,
  scrollHeight,
  forwardedSlots,
  wrapListeners,
  isEmptyList,
  itemHeightValue,
  gutterOffset,
  style,
  handleScroll,
  scrollTo,
  isSelected,
});
</script>

<style lang="scss">
.asset-list {
  position: relative;
  overflow: hidden;

  &-empty {
    margin-top: $basic-spacing-medium;
    text-align: center;
    @include hint-text;
  }

  &-inner {
    &.hidden-scrollbar {
      scrollbar-width: none;

      &::-webkit-scrollbar {
        width: 0;
        height: 0;
      }
    }
  }

  .el-divider {
    margin: 0;
  }

  .scrollbar {
    opacity: 0;
    transition: opacity 0.12s ease-out;
  }

  &:hover,
  &:focus,
  &:active {
    .scrollbar {
      opacity: 1;
      transition: opacity 0.34s ease-out;
    }
  }

  .s-action {
    margin-right: 1px;
  }
}
</style>
