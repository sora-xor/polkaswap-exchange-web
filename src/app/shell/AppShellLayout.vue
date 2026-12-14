<template>
  <app-header :loading="loading" :checkout="checkout" @toggle-menu="toggleMenu"></app-header>
  <div :class="[appClasses, { 'app-main--checkout': checkout }]">
    <app-menu
      v-if="!checkout"
      :visible="menuVisibility"
      :on-select="goTo"
      @open-product-dialog="openProductDialog"
      @click="handleAppMenuClick"
    >
      <template #head>
        <app-logo-button class="app-logo--menu" :theme="libraryTheme" @click="goToSwap"></app-logo-button>
      </template>
    </app-menu>
    <div class="app-body">
      <exchange-backdrop v-if="showExchange" />
      <s-scrollbar ref="scrollbar" class="app-body-scrollbar" v-loading="pageLoading">
        <div ref="content" class="app-content">
          <app-disclaimer v-if="effectiveDisclaimerVisibility"></app-disclaimer>
          <tonswap-journey-notice />
          <router-view :parent-loading="routeParentLoading"></router-view>
        </div>
      </s-scrollbar>
    </div>
  </div>
  <app-footer v-if="!checkout"></app-footer>
</template>

<script setup lang="ts">
import { useMediaQuery } from '@vueuse/core';
import { computed, provide, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { blockInspectionKey, blockTimeline, blockTimelineKey } from '@/components/shared/blockTimeline';
import { useBlockArrivals } from '@/composables/useBlockArrivals';
import { PageNames } from '@/consts/navigation';
import { isGetTsCheckoutRoute } from '@/features/misc/lib/getTsFlow';
import { useSettingsStore } from '@/stores/settings';

import ExchangeBackdrop from './ExchangeBackdrop.vue';
import { AppDisclaimer, AppFooter, AppHeader, AppLogoButton, AppMenu, TonswapJourneyNotice } from './chrome';
import { useAppShellContext } from './context';

const route = useRoute();
const checkout = computed(() => isGetTsCheckoutRoute(route.path, route.query));
const showExchange = computed(
  () => !checkout.value && (route.name === PageNames.Swap || route.name === PageNames.Bridge)
);

const content = ref<HTMLElement | null>(null);
const scrollbar = ref<{ setScrollTop: (top: number) => void } | null>(null);
const allowMotion = useMediaQuery('(prefers-reduced-motion: no-preference)');
// Bots uses a path per workspace. Token pairs, filters and drafts otherwise share the same page.
const page = computed(() => (route.name === PageNames.Bots ? route.path : route.name));

/** Animate only the incoming surface, without re-keying live forms or keeping outgoing views interactive. */
watch(
  [page, allowMotion, checkout, () => route.matched?.[0]],
  ([next, animate, isCheckout, parent], [previous, , , previousParent], onCleanup) => {
    if (!next || next === previous) return;
    if (!route.hash) scrollbar.value?.setScrollTop?.(0);
    if (!animate || isCheckout || showExchange.value || !content.value) return;

    const panel = parent === previousParent ? content.value.querySelector<HTMLElement>('[data-route-panel]') : null;
    // A translated ancestor would temporarily anchor the Bots workspace's fixed overlays.
    const lift = route.name === PageNames.Bots ? {} : { translate: panel ? '0 5px' : '0 9px' };
    const animation = (panel ?? content.value).animate?.([{ opacity: 0.32, ...lift }, { opacity: 1 }], {
      duration: panel ? 200 : 280,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    });
    onCleanup(() => {
      if (animation?.playState === 'running') animation.cancel();
    });
  },
  { flush: 'post' }
);

const {
  appClasses,
  effectiveDisclaimerVisibility,
  goTo,
  goToSwap,
  handleAppMenuClick,
  libraryTheme,
  loading,
  menuVisibility,
  openProductDialog,
  pageLoading,
  routeParentLoading,
  t,
  toggleMenu,
} = useAppShellContext();

const settings = useSettingsStore();
const arrivals = useBlockArrivals(
  () => {
    if (!showExchange.value || !settings.isInternetConnectionEnabled || !settings.soraNetwork) return null;
    const { connected, node } = settings.appConnection.status;
    return connected && node?.address ? `${settings.soraNetwork}:${node.address}` : null;
  },
  () => (showExchange.value ? settings.blockNumber : 0)
);
provide(blockInspectionKey, ref<number | null>(null));
provide(
  blockTimelineKey,
  computed(() =>
    arrivals.value.length
      ? blockTimeline(arrivals.value, settings.language, t('blockArrivals.label'), t('blockArrivals.description'))
      : null
  )
);
</script>

<style lang="scss">
@include large-mobile {
  .app-logo--menu.app-logo.el-button {
    display: none !important;
  }
}

@media (prefers-reduced-motion: no-preference) {
  // Block input immediately, but don't flash an opaque mask for a fast route import.
  .app-body-scrollbar > .app-loading-overlay {
    animation: route-loading var(--ps-motion-fast) ease-out 120ms backwards;
  }

  // Move the surfaces inside the grid so its saved positions and resize handles stay put.
  .swap-container .base-widget,
  .swap-chart-disclosure,
  .app-main--bridge:not(.app-main--checkout) .bridge-content {
    animation: exchange-arrive 320ms var(--ps-motion-ease) backwards;
  }

  .swap-container [data-widget-id='swapChart'] .base-widget,
  .swap-chart-disclosure {
    animation-delay: 50ms;
  }
}

@keyframes route-loading {
  from {
    opacity: 0;
  }
}

@keyframes exchange-arrive {
  from {
    opacity: 0.4;
    translate: 0 9px;
  }
}
</style>

<style lang="scss" scoped>
.app {
  &-main {
    display: flex;
    align-items: stretch;
    height: calc(100vh - #{$header-height} - #{$footer-height});
    height: calc(100dvh - #{$header-height} - #{$footer-height});
    position: relative;
  }

  &-body {
    position: relative;
    display: flex;
    flex: 1;
    flex-flow: column nowrap;
    max-width: 100%;
    min-width: 0;
  }

  &-content {
    flex: 1;
    padding: $inner-spacing-medium;
    min-width: 0;
    border-color: var(--s-color-base-content-primary);
    border-style: none;
  }

  &-footer {
    display: flex;
    flex-direction: column-reverse;
    justify-content: flex-end;
    padding: $basic-spacing-medium;
  }
}

.app-logo--menu {
  margin-bottom: $inner-spacing-big;

  @include large-mobile {
    display: none;
  }
}

.app-main.app-main--checkout {
  height: calc(100vh - #{$header-height});
  height: calc(100dvh - #{$header-height});

  .app-content {
    padding: 0;
  }
}
</style>
