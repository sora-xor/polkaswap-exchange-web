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
      <s-scrollbar class="app-body-scrollbar" v-loading="pageLoading">
        <div class="app-content">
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
import { computed, provide, ref } from 'vue';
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

// Move the surfaces inside the grid so its saved positions and resize handles stay put.
@media (prefers-reduced-motion: no-preference) {
  .swap-container .base-widget,
  .swap-chart-disclosure,
  .app-main--bridge:not(.app-main--checkout) .bridge-content {
    animation: exchange-arrive 420ms cubic-bezier(0.2, 0.85, 0.25, 1) backwards;
  }

  .swap-container [data-widget-id='swapChart'] .base-widget,
  .swap-chart-disclosure {
    animation-delay: 80ms;
  }
}

@keyframes exchange-arrive {
  from {
    opacity: 0.4;
    translate: 0 12px;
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
