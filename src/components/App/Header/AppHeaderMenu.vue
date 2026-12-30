<template>
  <div class="app-header-menu">
    <SButton
      type="action"
      :class="['settings-control', 's-pressed', { 'settings-control--open': isDropdownVisible }]"
      :tooltip="isDropdownVisible ? '' : t('headerMenu.settings')"
      :aria-label="t('headerMenu.settings')"
    >
      <template #icon>
        <SDropdown
          ref="headerMenu"
          popper-class="header-menu el-dropdown-menu--medium ellipsis s-border-radius-small custom-z-index"
          class="header-menu__button"
          :icon="headerMenuIcon"
          type="ellipsis"
          placement="bottom-start"
          :hide-on-click="false"
          @update:show="isDropdownVisible = $event"
        >
          <template #menu>
            <div class="header-menu__settings">
              <p>{{ t('settingsText') }}</p>
              <SButton
                class="header-menu__settings-close s-pressed"
                type="action"
                icon="x-16"
                :aria-label="t('closeText')"
                @click="closeMenu"
              ></SButton>
            </div>
            <div class="el-divider el-divider--horizontal s-divider-secondary"></div>
            <div v-for="section in dropdownHeaderMenuItems" :key="section.title">
              <p class="dropdown-section-title">{{ section.title.toUpperCase() }}</p>
              <div v-for="(item, index) in section.items" :key="item.value">
                <SDropdownItem
                  class="header-menu__item"
                  :data-test-name="item.value"
                  :icon="item.icon"
                  :value="item.value"
                  :disabled="item.disabled"
                  role="button"
                  @click.stop="!item.selected && item.action()"
                >
                  <span v-if="item.code !== undefined" class="current-currency">{{ item.code }}</span>
                  <p>{{ item.text }}</p>
                  <div v-if="item.selected !== undefined" class="check" :class="{ selected: item.selected }">
                    <SIcon name="basic-check-mark-24" size="12px" />
                  </div>
                  <SSwitch v-else-if="item.checked !== undefined" class="icontype" :model-value="item.checked" />
                  <SIcon v-else :name="drillInIcon" size="14px" class="icontype" />
                </SDropdownItem>
                <div
                  v-if="index < section.items.length - 1"
                  class="el-divider el-divider--horizontal divider-between-items s-divider-secondary"
                ></div>
              </div>
            </div>
          </template>
        </SDropdown>
      </template>
    </SButton>
  </div>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';

import { useTranslation } from '@/composables/useTranslation';
import { Languages } from '@/consts';
import { BreakpointClass } from '@/consts/layout';
import { Theme } from '@/consts/theme';
import { getLocaleDirection } from '@/lang/direction';
import SButton from '@/lib/soramitsu-ui/components/Button/SButton.vue';
import SIcon from '@/lib/soramitsu-ui/components/Icon/SIcon.vue';
import SDropdown from '@/lib/soramitsu-ui/components/Select/SDropdown.vue';
import SDropdownItem from '@/lib/soramitsu-ui/components/Select/SDropdownItem.vue';
import SSwitch from '@/lib/soramitsu-ui/components/Switch/SSwitch.vue';
import { useSettingsStore } from '@/stores/settings';
import { useWalletStore } from '@/stores/wallet';
import { applyTheme } from '@/utils/switchTheme';
import { tmaSdkService } from '@/utils/telegram';

type MenuItem = {
  value: string;
  text: string;
  action: () => void;
  icon?: string;
  code?: string;
  disabled?: boolean;
  selected?: boolean;
  checked?: boolean;
};

const { t } = useTranslation();
const settings = useSettingsStore();
const wallet = useWalletStore();
const headerMenu = ref<InstanceType<typeof SDropdown>>();
const isDropdownVisible = ref(false);
const isRtl = computed(() => getLocaleDirection(settings.language) === 'rtl');
const headerMenuIcon = computed(() => (isRtl.value ? 'grid-block-align-right-24' : 'grid-block-align-left-24'));
const drillInIcon = computed(() =>
  isRtl.value ? 'arrows-chevron-left-rounded-24' : 'arrows-chevron-right-rounded-24'
);

/** SDropdown emits the visibility change for both explicit and automatic closes. */
function closeMenu() {
  headerMenu.value?.hide();
}

/** Hand focus to the requested dialog after selecting an entry. */
function openDialog(setVisible: (visible: boolean) => void) {
  setVisible(true);
  closeMenu();
}

const activeTheme = computed(() =>
  settings.isThemePreference ? 'theme' : wallet.theme === Theme.DARK ? 'noir' : 'light'
);

/** Keep the selected mode in sync with the wallet and system preference. */
function themeItem(value: 'theme' | 'light' | 'noir', icon: string): MenuItem {
  const system = value === 'theme';

  return {
    value,
    icon,
    text: system ? t('headerMenu.systemPreferencesTheme') : t('headerMenu.switchTheme', { theme: t(value) }),
    selected: activeTheme.value === value,
    action() {
      // applyTheme also persists the wallet theme.
      if (!system) applyTheme(value === 'noir');
      settings.setIsThemePreference(system);
    },
  };
}

/** The phone switch is available only after Telegram grants rotation access. */
function toggleRotation() {
  if (settings.isRotatePhoneHideBalanceFeatureEnabled) {
    settings.setIsRotatePhoneHideBalanceFeatureEnabled(false);
    tmaSdkService.removeDeviceRotationListener();
    settings.setRotatePhoneDialogVisibility(false);
  } else if (settings.isAccessRotationListener) {
    tmaSdkService.listenForDeviceRotation();
    settings.setIsRotatePhoneHideBalanceFeatureEnabled(true);
  } else {
    openDialog(settings.setRotatePhoneDialogVisibility);
  }
}

const dropdownHeaderMenuItems = computed<{ title: string; items: MenuItem[] }[]>(() => {
  const { language, currency, disclaimerVisibility } = settings;
  const locale = Languages.find(({ key }) => key === language);
  const hidden = wallet.shouldBalanceBeHidden;
  const balances: MenuItem[] = [
    {
      value: 'hide-balances',
      icon: hidden ? 'basic-eye-no-24' : 'basic-filterlist-24',
      text: t(hidden ? 'headerMenu.showBalances' : 'headerMenu.hideBalances'),
      checked: hidden,
      action: wallet.toggleHideBalance,
    },
  ];

  if (settings.isTMA && settings.screenBreakpointClass === BreakpointClass.Mobile) {
    balances.push({
      value: 'turn-phone-hide',
      icon: 'gadgets-iPhone-24',
      text: t('headerMenu.turnPhoneHideBalances'),
      checked:
        settings.isAccessRotationListener && !settings.isAccessAccelerometrEventDeclined
          ? settings.isRotatePhoneHideBalanceFeatureEnabled
          : undefined,
      action: toggleRotation,
    });
  }

  return [
    { title: t('headerMenu.titleBalance'), items: balances },
    {
      title: t('headerMenu.titleTheme'),
      items: [
        themeItem('theme', 'basic-lightning-24'),
        themeItem('light', 'various-brightness-low-24'),
        themeItem('noir', 'finance-PSWAP-24'),
      ],
    },
    {
      title: t('headerMenu.titleCurrency'),
      items: [
        {
          value: 'currency',
          code: currency?.toUpperCase() ?? '',
          text: t('headerMenu.selectCurrency'),
          action: () => openDialog(settings.setSelectCurrencyDialogVisibility),
        },
      ],
    },
    {
      title: t('headerMenu.titleMisc'),
      items: [
        {
          value: 'notification',
          icon: 'notifications-bell-24',
          text: t('browserNotificationDialog.title'),
          action: () => openDialog(settings.setAlertSettingsPopup),
        },
        {
          value: 'disclaimer',
          icon: 'info-16',
          text: t(disclaimerVisibility ? 'headerMenu.hideDisclaimer' : 'headerMenu.showDisclaimer'),
          disabled: disclaimerVisibility && !settings.userDisclaimerApprove,
          action() {
            settings.toggleDisclaimerDialogVisibility();
            closeMenu();
          },
        },
        {
          value: 'language',
          code: language.split('-')[0].toUpperCase(),
          text: locale?.name ?? locale?.value ?? language,
          action: () => openDialog(settings.setSelectLanguageDialogVisibility),
        },
      ],
    },
  ];
});
</script>

<style lang="scss">
$icon-size: 28px;
$item-padding: 17px;

.app-header-menu {
  display: flex;
}

.header-menu {
  $dropdown-background: var(--s-color-utility-surface);
  $dropdown-item-line-height: 42px;
  transition:
    right 0.2s cubic-bezier(0.22, 0.77, 0.81, 0.61),
    left 0.2s cubic-bezier(0.22, 0.77, 0.81, 0.61);

  &.custom-z-index {
    z-index: 1999 !important;
  }

  &.slide-in,
  &.is-open {
    right: 4px !important;
  }

  &.el-dropdown-menu.el-popper {
    background-color: $dropdown-background;
    box-shadow: var(--s-shadow-element-pressed);
    color: #000;
    position: fixed !important;
    top: -4px !important;
    right: 4px !important;
    left: auto !important;
    padding: 6px 0 !important;
    width: min(284px, calc(100vw - 8px));
    max-width: min(284px, calc(100vw - 8px)) !important;
    height: calc(100% - 28px) !important;
    border: unset;
    border-radius: unset;

    .popper__arrow {
      display: none;
    }
  }

  .s-dropdown-menu {
    margin: 0;
    padding: 0;
  }

  @include large-mobile(true) {
    transition: transform 0.2s cubic-bezier(0.22, 0.77, 0.81, 0.61);

    &.slide-in,
    &.is-open {
      right: -272px !important;
      transform: translateX(-264px) !important;
    }

    &.el-dropdown-menu.el-popper {
      top: -16px !important;
      right: -272px !important;
      left: auto !important;
      margin-top: 12px !important;
      width: 264px;
      max-width: 264px !important;
      transform: translateX(-264px) !important;
    }
  }

  html[dir='rtl'] & {
    &.slide-in,
    &.is-open,
    &.el-dropdown-menu.el-popper {
      right: auto !important;
      left: 4px !important;
    }

    @include large-mobile(true) {
      &.slide-in,
      &.is-open,
      &.el-dropdown-menu.el-popper {
        right: auto !important;
        left: -272px !important;
        transform: translateX(264px) !important;
      }
    }
  }

  &__button i {
    font-size: $icon-size !important;
  }

  &__settings {
    min-width: 264px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 8px 17px;
    width: 100%;

    i {
      font-size: 24px !important;
    }

    p {
      font-weight: 500;
      font-size: 15px;
      color: var(--s-color-base-content-primary);
    }
  }

  &__settings-close.el-button.s-action {
    display: block;
    width: 42px;
    min-width: auto;
    height: 42px;
    min-height: 42px;
    padding: 0;
    color: var(--s-color-base-content-tertiary) !important;
    font-weight: 500;
    line-height: 14px;
  }

  &__settings-close .s-button__icon {
    display: inline;
    width: auto;
    height: auto;
  }

  &__settings-close .s-button__icon > i {
    display: inline-block;
    color: var(--s-color-base-content-tertiary) !important;
    font-size: 24px !important;
    line-height: 24px !important;
  }

  & &__item.el-dropdown-menu__item {
    line-height: $dropdown-item-line-height;
    font-weight: 500;
    font-size: var(--s-font-size-small);
    font-feature-settings: 'case' on;
    color: var(--s-color-base-content-primary);
    display: flex;
    align-items: center;
    padding: 0 $item-padding;

    &.s-dropdown-menu__item {
      gap: 0;
    }

    p {
      margin-left: $inner-spacing-small;
      margin-right: 4px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    i {
      color: var(--s-color-base-content-tertiary);
      font-size: $icon-size;
    }

    .el-dropdown-menu__icon {
      width: auto !important;
      height: auto !important;
      margin-right: 5px;
      font-size: $icon-size !important;
      line-height: $icon-size !important;
    }

    .icontype {
      margin-left: auto;
    }

    html[dir='rtl'] & {
      p {
        margin-right: $inner-spacing-small;
        margin-left: 4px;
      }

      .el-dropdown-menu__icon {
        margin-right: 0;
        margin-left: 5px;
      }

      .icontype {
        margin-right: auto;
        margin-left: 0;
      }
    }

    &:focus {
      background-color: transparent;
      color: var(--s-color-base-content-primary);
    }

    &:hover,
    &:focus:hover {
      background-color: transparent;
      color: var(--s-color-base-content-secondary);
    }

    @include tablet(true) {
      &:hover {
        color: var(--s-color-base-content-primary) !important;
      }
    }

    .current-currency {
      min-width: 31px;
      text-align: center;
      color: var(--s-color-base-content-secondary);
    }
  }

  &__item .check {
    display: flex;
    justify-content: center;
    align-items: center;
    width: 24px;
    height: 24px;
    border: 1px solid var(--s-color-base-content-secondary);
    border-radius: 50%;
    transition:
      opacity 150ms,
      border-color 150ms,
      background-color 150ms;
    margin-left: auto;

    html[dir='rtl'] & {
      margin-right: auto;
      margin-left: 0;
    }

    i {
      margin: unset;
    }
  }

  .check i {
    opacity: 0;
  }

  .selected {
    background: var(--s-color-theme-accent);
    border: 1px solid transparent;

    i {
      opacity: 1;

      &::before {
        color: #fff;
      }
    }
  }

  .el-divider--horizontal {
    margin: unset;
    height: 1px;
    background-color: var(--s-color-base-border-secondary);
  }

  .divider-between-items {
    margin-left: 64px;

    html[dir='rtl'] & {
      margin-right: 64px;
      margin-left: 0;
    }
  }
}

.dropdown-section-title {
  margin-top: 16px;
  margin-bottom: 19px;
  padding: 0 $item-padding;
  font-size: 13px;
  font-weight: 700;
  color: var(--s-color-base-content-secondary);
}

.el-dropdown-menu__item.header-menu__item.is-disabled {
  pointer-events: initial;
  cursor: not-allowed;
}
</style>
