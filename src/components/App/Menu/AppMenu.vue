<template>
  <div :class="['app-menu', { visible, collapsed, 'app-menu__loading': pageLoading }]" @click="emit('click', $event)">
    <s-button
      class="collapse-button"
      id="collapse-button"
      type="action"
      size="small"
      :icon="collapseIcon"
      :tooltip="collapseTooltip"
      :aria-label="collapseTooltip"
      :title="collapseTooltip"
      @click="collapseMenu"
    ></s-button>
    <s-scrollbar class="app-sidebar-scrollbar">
      <aside ref="menuElement" class="app-sidebar">
        <slot name="head"></slot>
        <div class="app-sidebar-menu">
          <s-menu
            class="menu"
            role="menubar"
            mode="vertical"
            background-color="transparent"
            box-shadow="none"
            text-color="var(--s-color-base-content-primary)"
            :active-text-color="mainMenuActiveColor"
            active-hover-color="transparent"
            :default-active="currentPath"
            @select="handleSelect"
          >
            <s-menu-item-group v-for="section in sidebarMenuSections" :key="section.id" :data-section="section.id">
              <li v-if="section.titleKey" class="menu-section-title" role="presentation">{{ t(section.titleKey) }}</li>
              <s-menu-item
                v-for="item in section.items"
                v-button
                :key="item.title"
                :index="item.index || item.title"
                :aria-current="currentPath === (item.index || item.title) ? 'page' : undefined"
                :disabled="item.disabled"
                tabindex="0"
                class="menu-item"
              >
                <span
                  v-if="currentPath === (item.index || item.title)"
                  class="sidebar-selection"
                  aria-hidden="true"
                  @animationend="clearSelectionMotion"
                  @animationcancel="clearSelectionMotion"
                />
                <app-sidebar-item-content
                  tag="a"
                  rel="nofollow noopener"
                  tabindex="-1"
                  :href="item.href"
                  :icon="item.icon"
                  :icon-src="item.iconSrc"
                  :title="getMenuTitle(item)"
                  :badge="getMenuBadge(item)"
                  :caption="getMenuCaption(item)"
                  @click.prevent="preventAnchorNavigation"
                ></app-sidebar-item-content>
              </s-menu-item>
              <app-sidebar-item-content
                v-if="section.id === 'explore'"
                v-button
                class="menu-item menu-item--bottom el-menu-item s-flex"
                icon="finance-PSWAP-24"
                href="https://about.polkaswap.io"
                tag="a"
                target="_blank"
                rel="nofollow noopener"
                :title="t('mainMenu.About')"
              ></app-sidebar-item-content>
            </s-menu-item-group>
          </s-menu>

          <s-menu
            class="menu"
            role="menubar"
            mode="vertical"
            background-color="transparent"
            box-shadow="none"
            text-color="var(--s-color-base-content-tertiary)"
            active-text-color="var(--s-color-base-content-tertiary)"
            active-hover-color="transparent"
          >
            <app-info-popper @open-product-dialog="openProductDialog">
              <app-sidebar-item-content
                v-button
                icon="info-16"
                :title="t('footerMenu.info')"
                class="el-menu-item menu-item--small"
                tabindex="0"
              ></app-sidebar-item-content>
            </app-info-popper>
            <app-sidebar-item-content
              v-if="faucetUrl"
              :icon="FaucetLink.icon"
              :title="t(`footerMenu.${FaucetLink.title}`)"
              :href="faucetUrl"
              tag="a"
              target="_blank"
              rel="nofollow noopener"
              class="el-menu-item menu-item--small"
            ></app-sidebar-item-content>
          </s-menu>
        </div>
      </aside>
    </s-scrollbar>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onBeforeUnmount, ref, watch } from 'vue';
import { useRoute } from 'vue-router';

import { appRouterLoading } from '@/app/navigation/loading';
import { useTranslation } from '@/composables/useTranslation';
import {
  PageNames,
  PoolChildPages,
  BridgeChildPages,
  RewardsChildPages,
  ExploreChildPages,
  SidebarMenuGroups,
  SidebarMenuSections,
  SidebarMenuItemLink,
  FaucetLink,
} from '@/consts';
import { useTonswapCampaignStatus } from '@/features/misc/composables/useTonswapCampaignStatus';
import { getLocaleDirection } from '@/lang/direction';
import { DashboardPageNames } from '@/modules/dashboard/consts';
import { isDashboardPage } from '@/modules/dashboard/router';
import { PoolPageNames } from '@/modules/pool/consts';
import { StakingPageNames } from '@/modules/staking/consts';
import { isStakingPage } from '@/modules/staking/router';
import { VaultPageNames } from '@/modules/vault/consts';
import { isVaultPage } from '@/modules/vault/router';
import { useSettingsStore } from '@/stores/settings';
import type { Nullable } from '@/types/common';

import AppInfoPopper from './AppInfoPopper.vue';
import AppSidebarItemContent from './SidebarItemContent.vue';

const props = defineProps<{
  visible: boolean;
  onSelect: (item: any) => void;
}>();

const emit = defineEmits<{
  (e: 'click', event: Event): void;
  (e: 'open-product-dialog', product: string): void;
}>();

const route = useRoute();
const { t } = useTranslation();
const settingsStore = useSettingsStore();

const pageLoading = computed(() => Boolean(appRouterLoading.value));
const collapsed = computed(() => Boolean(settingsStore.menuCollapsed));
const faucetUrl = computed(() => settingsStore.faucetUrl ?? '');
const orderBookEnabled = computed(() => (settingsStore.orderBookEnabled as Nullable<boolean>) ?? true);
const kensetsuEnabled = computed(() => (settingsStore.kensetsuEnabled as Nullable<boolean>) ?? true);
const assetOwnerEnabled = computed(() => Boolean(settingsStore.assetOwnerEnabled));
const isRtl = computed(() => getLocaleDirection(settingsStore.language as string) === 'rtl');
/** Drives the "Live" mark on the Burn item while the TONSWAP burn can still earn TS. */
const { isLive: tonswapBurnLive, rateLabel: tonswapBurnRate } = useTonswapCampaignStatus();

const menuElement = ref<HTMLElement | null>(null);
const resizeObserver = ref<ResizeObserver | null>(null);

const currentPath = computed(() => {
  const currentName = route.name as PageNames;

  if (!currentName) {
    return '';
  }

  if (PoolChildPages.includes(currentName)) {
    return PoolPageNames.Pool;
  }
  if (BridgeChildPages.includes(currentName)) {
    return PageNames.Bridge;
  }
  if (RewardsChildPages.includes(currentName)) {
    return PageNames.Rewards;
  }
  if (isStakingPage(currentName)) {
    return StakingPageNames.Staking;
  }
  if (ExploreChildPages.includes(currentName)) {
    return PageNames.ExploreTokens;
  }
  if (isDashboardPage(currentName)) {
    return DashboardPageNames.AssetOwner;
  }
  if (isVaultPage(currentName)) {
    return VaultPageNames.Vaults;
  }

  return currentName;
});

const sidebarMenuItems = computed(() => {
  let menuItems: SidebarMenuItemLink[] = SidebarMenuGroups.slice();
  if (!orderBookEnabled.value) {
    menuItems = menuItems.filter(({ title }) => title !== PageNames.OrderBook);
  }
  if (!kensetsuEnabled.value) {
    menuItems = menuItems.filter(({ title }) => title !== VaultPageNames.VaultsContainer);
  }
  if (!assetOwnerEnabled.value) {
    menuItems = menuItems.filter(({ title }) => title !== PageNames.AssetOwnerContainer);
  }

  return menuItems;
});

/** Group visible destinations without changing route identifiers or feature gates. */
const sidebarMenuSections = computed(() =>
  SidebarMenuSections.map((section) => ({
    ...section,
    items: section.pages.flatMap((page) => sidebarMenuItems.value.filter((item) => item.title === page)),
  })).filter((section) => section.items.length || section.id === 'explore')
);

const collapseIcon = computed(() => {
  if (isRtl.value) {
    return collapsed.value ? 'arrows-chevron-left-24' : 'arrows-chevron-right-24';
  }

  return collapsed.value ? 'arrows-chevron-right-24' : 'arrows-chevron-left-24';
});
const collapseTooltip = computed(() => t(collapsed.value ? 'ux.navigation.expand' : 'ux.navigation.collapse'));
const mainMenuActiveColor = computed(() => 'var(--s-color-action-text)');

function collapseMenu(): void {
  settingsStore.setMenuCollapsed(!collapsed.value);
}

function preventAnchorNavigation(event: Event): void {
  event.preventDefault();
}

function openProductDialog(product = 'soraMobile'): void {
  emit('open-product-dialog', product);
}

function handleSelect(item: any): void {
  props.onSelect(item);
}

function getMenuTitle(item: SidebarMenuItemLink): string {
  return t(`mainMenu.${item.title}`);
}

/** Only the Burn item carries a live mark, and only while the campaign is verified open. */
function getMenuBadge(item: SidebarMenuItemLink): string {
  return item.title === PageNames.Burn && tonswapBurnLive.value ? t('mainMenu.burnLive') : '';
}

/** The current reward rate, in the same "TS / XOR" form the Burn page uses. */
function getMenuCaption(item: SidebarMenuItemLink): string {
  return getMenuBadge(item) && tonswapBurnRate.value ? `${tonswapBurnRate.value} TS / XOR` : '';
}

function resetSidebarScroll(): void {
  const scrollbar = menuElement.value?.closest<HTMLElement>('.app-sidebar-scrollbar');

  if (!scrollbar) return;

  const scrollTargets = [
    scrollbar,
    ...Array.from(scrollbar.querySelectorAll<HTMLElement>('.el-scrollbar__wrap, .s-scrollbar__wrap')),
  ];

  scrollTargets.forEach((target) => {
    target.scrollTop = 0;
  });
}

/** Forget the old position so switching motion preferences never replays a past navigation. */
function clearSelectionMotion(event: AnimationEvent): void {
  const marker = event.currentTarget as HTMLElement;
  marker.classList.remove('is-moving');
  marker.style.removeProperty('--sidebar-travel');
}

/** Use the moving marker's current position, including when a second navigation interrupts the first. */
async function moveSelection(): Promise<void> {
  const animate = window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches;
  const from = animate
    ? menuElement.value?.querySelector('.sidebar-selection')?.getBoundingClientRect().top
    : undefined;
  await nextTick();
  const marker = menuElement.value?.querySelector<HTMLElement>('.sidebar-selection');
  if (!marker) return;

  // Keep the destination visible without resetting a scrolled menu or moving the page.
  marker.parentElement?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  if (from === undefined) return;
  const distance = from - marker.getBoundingClientRect().top;
  if (distance) {
    marker.style.setProperty('--sidebar-travel', `${distance}px`);
    marker.classList.add('is-moving');
  }
}

onMounted(() => {
  if (!menuElement.value) return;

  const updateSidebarWidth = (): void => {
    const width = menuElement.value?.clientWidth ?? 0;
    if (width) {
      document.documentElement.style.setProperty('--sidebar-width', `${width}px`);
    }
  };

  resizeObserver.value = new ResizeObserver(updateSidebarWidth);
  resizeObserver.value.observe(menuElement.value);
  updateSidebarWidth();
  nextTick(resetSidebarScroll);
});

watch(currentPath, moveSelection);

watch(
  () => props.visible,
  (visible) => {
    if (visible) {
      nextTick(resetSidebarScroll);
    }
  }
);

onBeforeUnmount(() => {
  resizeObserver.value?.disconnect();
  resizeObserver.value = null;
  document.documentElement.style.removeProperty('--sidebar-width');
});
</script>

<style lang="scss">
.app-sidebar-scrollbar {
  @include scrollbar(0, 100%, true);
}

.app-menu {
  background: var(--s-color-utility-body);
  border-color: var(--s-color-base-content-primary);
  border-style: none;
}

.app-menu.collapsed {
  @include tablet {
    background: transparent;

    .sidebar-item-content {
      & > .icon-container + span {
        display: none;
      }
    }

    // The label is hidden here, so the live mark moves from the pill to a dot on the icon.
    .sidebar-item-content__live-dot {
      display: block;
    }

    &:hover {
      background: var(--s-color-utility-body);
      box-shadow: 20px 20px 60px 0px #0000001a;

      .sidebar-item-content {
        & > .icon-container + span {
          display: initial;
        }
      }

      .sidebar-item-content__live-dot {
        display: none;
      }

      .collapse-button {
        pointer-events: all;
      }
    }
  }

  html[dir='rtl'] & {
    @include tablet {
      &:hover {
        box-shadow: -20px 20px 60px 0px #0000001a;
      }
    }
  }
}

.menu-section-title {
  padding: 14px 16px 6px;
  margin-top: 8px;
  border-top: 1px solid var(--s-color-base-border-secondary);
  font-size: 11px;
  line-height: 1.5;
  font-weight: 600;
  color: var(--s-color-base-content-secondary);
  overflow-wrap: anywhere;
  list-style: none;
}

.app-menu.collapsed:not(:hover):not(:focus-within) .menu-section-title {
  font-size: 0;
  padding-block: 6px;
}

.menu.el-menu {
  .el-menu-item-group__title {
    display: none;
  }

  &:not(.el-menu--horizontal) > :not(:last-child) {
    margin-bottom: 0;
  }

  .el-menu-item {
    .icon-container {
      box-shadow: none;

      > i[class*='s-icon-'] {
        font-size: 28px !important;
        line-height: 28px !important;
      }
    }

    &.menu-item--small {
      .icon-container {
        box-shadow: none;
        margin: 0;
        background-color: unset;

        & + span {
          margin-left: 0;
        }
      }
    }

    &.marketing .icon-container > i {
      color: var(--s-color-action-text);
    }

    &.is-disabled {
      opacity: 1;
      color: var(--s-color-base-content-secondary) !important;

      i {
        color: var(--s-color-base-content-tertiary);
      }
    }
    &:not(.is-active):not(.is-disabled) {
      &:hover,
      &:focus {
        i {
          color: var(--s-color-base-content-secondary) !important;
        }
        &.marketing i {
          color: var(--s-color-action-text) !important;
        }
      }
    }
    &:active,
    &.is-disabled,
    &.is-active {
      &:not(.menu-item--small) {
        .icon-container {
          box-shadow: var(--s-shadow-element);
        }
      }
    }
    &.is-active {
      i {
        color: var(--s-color-action-text) !important;
      }
      span {
        font-weight: 400;
      }
    }
    &:focus {
      background-color: unset !important;
    }
  }
}
</style>

<style lang="scss" scoped>
.collapse-button {
  position: absolute;
  top: 50%;
  bottom: auto;
  left: calc(100% - var(--s-size-small) / 2);
  margin: auto;
  transform: translateY(-50%);
  opacity: 0;
  pointer-events: none;
  transition-property: opacity, background-color, border-color, box-shadow, color;
  transition-duration: 0.25s;
  z-index: #{$app-sidebar-layer} + 1;
  background: var(--s-color-utility-body) !important;
  border-color: transparent !important;
  display: block !important;
  font-size: 12px !important;
  line-height: 12px !important;
  box-shadow: var(--s-shadow-element-pressed) !important;
  color: var(--s-color-base-content-tertiary) !important;

  :deep(.s-button__icon) {
    display: flex;
    align-items: center;
    justify-content: center;
    height: 100%;
  }

  :deep(i[class*='s-icon-']) {
    width: 24px !important;
    height: 24px !important;
    font-size: 24px !important;
    line-height: 24px !important;
    color: currentColor !important;
  }

  &:hover,
  &:focus,
  &.focusing {
    background: var(--s-color-theme-accent-hover) !important;
    border-color: var(--s-color-utility-surface) !important;
    box-shadow: var(--s-shadow-element-pressed) !important;
    color: var(--s-color-base-on-accent) !important;
  }

  &:focus-visible {
    opacity: 1;
    pointer-events: all;
  }

  html[dir='rtl'] & {
    right: calc(100% - var(--s-size-small) / 2);
    left: auto;
  }
}

.app-menu.collapsed {
  .collapse-button {
    box-shadow: var(--s-shadow-element) !important;
  }

  .collapse-button:hover,
  .collapse-button:focus,
  .collapse-button.focusing {
    box-shadow: var(--s-shadow-element-pressed) !important;
  }

  &:hover {
    .collapse-button:not(:hover) {
      background: var(--s-color-utility-body) !important;
      border-color: transparent !important;
      box-shadow: var(--s-shadow-element-pressed) !important;
      color: var(--s-color-base-content-tertiary) !important;
    }
  }
}
.app {
  &-sidebar-scrollbar {
    height: 100%;
  }
  &-menu {
    flex-shrink: 0;
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    z-index: $app-sidebar-layer;
    visibility: hidden;

    html[dir='rtl'] & {
      right: 0;
      left: auto;
    }

    .collapse-button {
      opacity: 0;
      pointer-events: none;
    }

    @include tablet {
      &:hover {
        .collapse-button {
          opacity: 1;
          pointer-events: all;
        }
      }
    }

    @include large-mobile(true) {
      position: fixed;
      right: 0;
      z-index: $app-above-loader-layer;
      background-color: rgba(42, 23, 31, 0.1);
      backdrop-filter: blur(4px);

      html[dir='rtl'] & {
        left: 0;
      }

      .collapse-button {
        display: none !important;
      }

      &.visible {
        visibility: visible;

        .app-sidebar {
          transform: translateX(0);
        }
      }

      @media (prefers-reduced-motion: no-preference) {
        transition:
          visibility 0s linear var(--ps-motion-fast),
          opacity var(--ps-motion-fast) ease-out;

        &:not(.visible) {
          pointer-events: none;
          interactivity: inert;
          opacity: 0;
        }

        .app-sidebar {
          transition: transform var(--ps-motion-fast) ease-in;
        }

        &.visible {
          transition-delay: 0s;

          .app-sidebar {
            transition: transform var(--ps-motion-panel) var(--ps-motion-ease);
          }
        }
      }

      .app-sidebar {
        width: 50%;
        min-width: calc(#{$breakpoint_mobile} / 2);
        background-color: var(--s-color-utility-body);
        padding: $inner-spacing-mini $inner-spacing-medium;
        filter: drop-shadow(32px 0px 64px rgba(0, 0, 0, 0.1));
        transform: translateX(-100%);
      }

      html[dir='rtl'] & .app-sidebar {
        margin-left: auto;
        filter: drop-shadow(-32px 0px 64px rgba(0, 0, 0, 0.1));
        transform: translateX(100%);
      }

      html[dir='rtl'] &.visible .app-sidebar {
        transform: translateX(0);
      }
    }

    @include large-mobile {
      visibility: visible;
      position: relative;
    }

    @include desktop {
      position: absolute;

      &:not(.collapsed) {
        position: relative;
      }
    }

    @include large-desktop {
      &:not(.collapsed) {
        position: absolute;
      }
    }

    &__loading {
      z-index: $app-above-loader-layer;
    }
  }

  &-sidebar {
    overflow-x: hidden;
    display: flex;
    flex: 1;
    flex-flow: column nowrap;
    padding: $inner-spacing-mini 0;
    border-right: none;
    border-color: var(--s-color-base-content-primary);

    &-menu {
      display: flex;
      flex: 1;
      flex-flow: column nowrap;
      justify-content: space-between;
      max-width: $sidebar-max-width;
      padding-right: $inner-spacing-mini; // for shadow

      html[dir='rtl'] & {
        padding-right: 0;
        padding-left: $inner-spacing-mini; // for shadow
      }
    }
  }
}

.menu {
  padding: 0;
  border-right: none;
  border-color: var(--s-color-base-content-primary);

  & + .menu {
    margin-top: $inner-spacing-small;
  }

  &.s-menu {
    border-bottom: none;
    border-color: var(--s-color-base-content-primary);

    .el-menu-item {
      margin-right: 0;
      margin-bottom: 0;
      border: none;
      border-radius: 0;
      border-color: inherit;
    }
  }

  .el-menu-item {
    position: relative;

    &,
    span,
    .icon-container,
    .icon-container :deep(i[class*='s-icon-']) {
      border-color: currentColor !important;
    }

    padding-top: $inner-spacing-mini;
    padding-bottom: $inner-spacing-mini;

    height: initial;
    font-size: var(--s-font-size-medium);
    font-weight: 300;
    line-height: var(--s-line-height-medium);

    &:not(.menu-item--small) {
      padding-left: 0 !important;
      padding-right: 0;

      @include large-mobile {
        padding-left: $inner-spacing-mini !important;
        padding-right: $inner-spacing-mini;
      }

      @include tablet {
        padding-left: $inner-spacing-mini * 2 !important;
        padding-right: $inner-spacing-mini * 2;
      }
    }

    &.menu-item--small {
      font-size: var(--s-font-size-extra-mini);
      font-weight: 300;
      padding: 0;
      line-height: var(--s-line-height-medium);
      color: var(--s-color-base-content-secondary);

      @include large-mobile {
        padding: 0 $inner-spacing-mini;
      }
      @include tablet {
        padding: 0 $inner-spacing-small;
      }
    }

    &.marketing {
      color: var(--s-color-action-text);
      &:hover {
        color: var(--s-color-action-text);
      }
    }
  }
}

// Anchoring to the row keeps the marker centered through font, badge, width and direction changes.
.sidebar-selection {
  position: absolute;
  inset-block: 0;
  inset-inline-start: 2px;
  margin-block: auto;
  width: 4px;
  height: 24px;
  border-radius: 4px;
  background-color: var(--s-color-action-text);
  pointer-events: none;

  @include large-mobile(true) {
    inset-inline-start: -10px;
  }

  @media (prefers-reduced-motion: no-preference) {
    &.is-moving {
      animation: sidebar-travel var(--ps-motion-panel) var(--ps-motion-ease);
    }
  }
}

@keyframes sidebar-travel {
  from {
    transform: translateY(var(--sidebar-travel));
  }
}
</style>
