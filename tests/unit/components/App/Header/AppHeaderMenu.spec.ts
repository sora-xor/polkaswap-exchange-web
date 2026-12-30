import { mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick, reactive } from 'vue';

import AppHeaderMenu from '@/components/App/Header/AppHeaderMenu.vue';
import { BreakpointClass } from '@/consts/layout';
import { Theme } from '@/consts/theme';
import SDropdown from '@/lib/soramitsu-ui/components/Select/SDropdown.vue';
import { updatePipTheme } from '@/utils/pipTheme';

const defaults = {
  disclaimerVisibility: true,
  userDisclaimerApprove: false,
  isRotatePhoneHideBalanceFeatureEnabled: false,
  isAccessRotationListener: true,
  isAccessAccelerometrEventDeclined: false,
  isThemePreference: false,
  screenBreakpointClass: BreakpointClass.Desktop,
  isTMA: false,
  language: 'en',
  currency: 'usd',
};

const settings = reactive({
  ...defaults,
  setIsRotatePhoneHideBalanceFeatureEnabled: vi.fn(),
  setRotatePhoneDialogVisibility: vi.fn(),
  setSelectLanguageDialogVisibility: vi.fn(),
  setSelectCurrencyDialogVisibility: vi.fn(),
  setAlertSettingsPopup: vi.fn(),
  toggleDisclaimerDialogVisibility: vi.fn(),
  setIsThemePreference: vi.fn((system: boolean) => {
    settings.isThemePreference = system;
  }),
});
const wallet = reactive({
  shouldBalanceBeHidden: false,
  theme: Theme.LIGHT,
  toggleHideBalance: vi.fn(),
  setTheme: vi.fn((theme: Theme) => {
    wallet.theme = theme;
  }),
});
const telegram = vi.hoisted(() => ({ listenForDeviceRotation: vi.fn(), removeDeviceRotationListener: vi.fn() }));

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({ t: (key: string, params?: { theme: string }) => params?.theme ?? key }),
}));
vi.mock('@/stores/settings', () => ({ useSettingsStore: () => settings }));
vi.mock('@/stores/wallet', () => ({ useWalletStore: () => wallet }));
vi.mock('@/utils/pipTheme', () => ({ updatePipTheme: vi.fn() }));
vi.mock('@/utils/telegramLaunch', () => ({ shouldLoadTelegramMiniApp: () => false }));
vi.mock('@/utils/telegram', () => ({ tmaSdkService: telegram }));

/** Keep the dropdown and its real keyboard handling. Stub only the outer button and popover. */
function mountMenu(overrides: Partial<typeof defaults> = {}) {
  Object.assign(settings, overrides);
  const wrapper = mount(AppHeaderMenu, {
    global: {
      stubs: {
        's-button': { template: '<button><slot name="icon"/></button>' },
        's-switch': false,
      },
    },
  });
  const dropdown = wrapper.getComponent(SDropdown);
  const row = (name: string) => wrapper.get(`[data-test-name="${name}"]`);
  return { wrapper, dropdown, row };
}
const mobile = { isTMA: true, screenBreakpointClass: BreakpointClass.Mobile };

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(settings, defaults);
  wallet.theme = Theme.LIGHT;
  wallet.shouldBalanceBeHidden = false;
});

describe('AppHeaderMenu', () => {
  it('keeps the settings trigger visible and closes only on request', async () => {
    const { wrapper, dropdown } = mountMenu();
    const trigger = wrapper.get('.settings-control');
    expect(dropdown.props('icon')).toBe('grid-block-align-left-24');
    await trigger.trigger('click');
    expect(dropdown.emitted('update:show')).toBeUndefined();
    await wrapper.get('.header-menu__button').trigger('keydown', { key: 'Enter' });
    expect(trigger.classes()).toContain('settings-control--open');
    await wrapper.get('.header-menu__settings-close[icon="x-16"]').trigger('click');
    expect(dropdown.emitted('update:show')).toEqual([[true], [false]]);
    expect(trigger.classes()).not.toContain('settings-control--open');
  });

  it('renders the settings sections, items, dividers and icons in order', () => {
    const { wrapper } = mountMenu();
    expect(wrapper.findAll('.dropdown-section-title').map((title) => title.text())).toEqual([
      'HEADERMENU.TITLEBALANCE',
      'HEADERMENU.TITLETHEME',
      'HEADERMENU.TITLECURRENCY',
      'HEADERMENU.TITLEMISC',
    ]);
    expect(wrapper.findAll('.el-divider.el-divider--horizontal')).toHaveLength(5);
    expect(
      wrapper
        .findAll('.header-menu__item')
        .map((item) => [
          item.attributes('data-test-name'),
          item.element.querySelector('.el-dropdown-menu__icon')?.getAttribute('name'),
        ])
    ).toEqual([
      ['hide-balances', 'basic-filterlist-24'],
      ['theme', 'basic-lightning-24'],
      ['light', 'various-brightness-low-24'],
      ['noir', 'finance-PSWAP-24'],
      ['currency', undefined],
      ['notification', 'notifications-bell-24'],
      ['disclaimer', 'info-16'],
      ['language', undefined],
    ]);
  });

  it('updates balance icons, the toggle and the action when balances are hidden', async () => {
    const { row } = mountMenu();
    wallet.shouldBalanceBeHidden = true;
    await nextTick();
    const item = row('hide-balances');
    expect(item.get('.el-dropdown-menu__icon').attributes('name')).toBe('basic-eye-no-24');
    expect(item.get('[role="switch"]').attributes('aria-checked')).toBe('true');
    expect(item.text()).toContain('headerMenu.showBalances');
    await item.get('[role="switch"]').trigger('keydown', { key: ' ' });
    expect(wallet.toggleHideBalance).toHaveBeenCalledOnce();
  });

  it('updates language names, base codes and currency codes in place', async () => {
    const { row } = mountMenu();
    expect(row('language').get('p').text()).toBe('English (UK)');
    expect(row('language').get('.current-currency').text()).toBe('EN');
    expect(row('currency').get('.current-currency').text()).toBe('USD');
    settings.language = 'zh-CN';
    settings.currency = 'eur';
    await nextTick();
    expect(row('language').get('p').text()).toBe('简体中文');
    expect(row('language').get('.current-currency').text()).toBe('ZH');
    expect(row('currency').get('.current-currency').text()).toBe('EUR');
  });

  it.each([
    'en',
    'en-dv',
    'und-DV',
    'dvx',
    'locale:ar',
    'az-Arab',
    'ar,he',
    'dv;en',
    'ar\nEG',
    '__proto__',
    '\u200fdv',
    'dv\u200f',
    '\u202edv',
  ])('keeps the LTR menu and mobile chevrons for "%s"', (language) => {
    const { dropdown, row } = mountMenu({ ...mobile, language, isAccessRotationListener: false });
    expect(dropdown.props('icon')).toBe('grid-block-align-left-24');
    for (const name of ['currency', 'language', 'notification', 'disclaimer', 'turn-phone-hide']) {
      expect(row(name).get('.icontype').attributes('name')).toBe('arrows-chevron-right-rounded-24');
    }
  });

  it.each(['ar', 'he', 'ur', 'dv', 'DV-MV'])('mirrors the menu and mobile chevrons for "%s"', (language) => {
    const { dropdown, row } = mountMenu({ ...mobile, language, isAccessRotationListener: false });
    expect(dropdown.props('icon')).toBe('grid-block-align-right-24');
    for (const name of ['currency', 'language', 'notification', 'disclaimer', 'turn-phone-hide']) {
      expect(row(name).get('.icontype').attributes('name')).toBe('arrows-chevron-left-rounded-24');
    }
  });

  it('ignores disabled disclaimer clicks and keyboard input', async () => {
    const { row, dropdown } = mountMenu();
    const disclaimer = row('disclaimer');
    expect(disclaimer.classes()).toContain('is-disabled');
    expect(disclaimer.attributes('tabindex')).toBe('-1');
    await disclaimer.trigger('click');
    await disclaimer.trigger('keydown', { key: 'Enter' });
    expect(settings.toggleDisclaimerDialogVisibility).not.toHaveBeenCalled();
    expect(dropdown.emitted('update:show')).toBeUndefined();
  });

  it('tracks system preferences independently of the wallet theme', async () => {
    wallet.theme = Theme.DARK;
    const { row } = mountMenu();
    await row('theme').trigger('click');
    expect(settings.setIsThemePreference).toHaveBeenCalledExactlyOnceWith(true);
    expect(row('theme').get('.check').classes()).toContain('selected');
    expect(row('noir').get('.check').classes()).not.toContain('selected');
    expect(updatePipTheme).not.toHaveBeenCalled();
    expect(wallet.setTheme).not.toHaveBeenCalled();
  });

  it.each([
    ['light', Theme.LIGHT],
    ['noir', Theme.DARK],
  ] as const)('persists %s once and skips the selected theme', async (mode, theme) => {
    wallet.theme = theme === Theme.LIGHT ? Theme.DARK : Theme.LIGHT;
    const { row } = mountMenu({ isThemePreference: true });
    await row(mode).trigger('click');
    expect(row(mode).get('.check').classes()).toContain('selected');
    await row(mode).trigger('click');
    expect(wallet.setTheme).toHaveBeenCalledExactlyOnceWith(theme);
    expect(updatePipTheme).toHaveBeenCalledOnce();
    expect(settings.setIsThemePreference).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('closes for dialogs and keeps the menu open for balance toggles', async () => {
    const { row, dropdown } = mountMenu({ disclaimerVisibility: false });
    for (const name of ['hide-balances', 'currency', 'language', 'notification', 'disclaimer'])
      await row(name).trigger('click');
    expect(wallet.toggleHideBalance).toHaveBeenCalledOnce();
    expect(settings.setSelectCurrencyDialogVisibility).toHaveBeenCalledExactlyOnceWith(true);
    expect(settings.setSelectLanguageDialogVisibility).toHaveBeenCalledExactlyOnceWith(true);
    expect(settings.setAlertSettingsPopup).toHaveBeenCalledExactlyOnceWith(true);
    expect(settings.toggleDisclaimerDialogVisibility).toHaveBeenCalledOnce();
    expect(dropdown.emitted('update:show')).toEqual([[false], [false], [false], [false]]);
  });

  it.each(['Enter', ' '])('dispatches a single language action on "%s" for Akkadian', async (key) => {
    const { row, dropdown } = mountMenu({ language: 'akk', disclaimerVisibility: false });
    const item = row('language');
    expect(item.attributes('tabindex')).toBe('0');
    expect(item.get('.current-currency').text()).toBe('AKK');
    expect(item.get('p').text()).toBe('Akkadian');
    await item.trigger('keydown', { key });
    expect(settings.setSelectLanguageDialogVisibility).toHaveBeenCalledExactlyOnceWith(true);
    expect(settings.setAlertSettingsPopup).not.toHaveBeenCalled();
    expect(dropdown.emitted('update:show')).toEqual([[false]]);
  });

  it('shows rotation only for mobile Telegram users and starts it with permission', async () => {
    const { row, wrapper } = mountMenu({ isTMA: true });
    expect(wrapper.find('[data-test-name="turn-phone-hide"]').exists()).toBe(false);
    settings.screenBreakpointClass = BreakpointClass.Mobile;
    await nextTick();
    const item = row('turn-phone-hide');
    expect(item.get('.el-dropdown-menu__icon').attributes('name')).toBe('gadgets-iPhone-24');
    expect(item.get('[role="switch"]').attributes('aria-checked')).toBe('false');
    await item.trigger('click');
    expect(telegram.listenForDeviceRotation).toHaveBeenCalledOnce();
    expect(settings.setIsRotatePhoneHideBalanceFeatureEnabled).toHaveBeenCalledExactlyOnceWith(true);
    settings.isTMA = false;
    await nextTick();
    expect(wrapper.find('[data-test-name="turn-phone-hide"]').exists()).toBe(false);
  });

  it('disables rotation and removes its listener', async () => {
    const { row } = mountMenu({ ...mobile, isRotatePhoneHideBalanceFeatureEnabled: true });
    await row('turn-phone-hide').trigger('click');
    expect(telegram.removeDeviceRotationListener).toHaveBeenCalledOnce();
    expect(settings.setIsRotatePhoneHideBalanceFeatureEnabled).toHaveBeenCalledExactlyOnceWith(false);
    expect(settings.setRotatePhoneDialogVisibility).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('requests access before starting rotation', async () => {
    const { row, dropdown } = mountMenu({ ...mobile, isAccessRotationListener: false });
    await row('turn-phone-hide').trigger('click');
    expect(settings.setRotatePhoneDialogVisibility).toHaveBeenCalledExactlyOnceWith(true);
    expect(telegram.listenForDeviceRotation).not.toHaveBeenCalled();
    expect(dropdown.emitted('update:show')).toEqual([[false]]);
  });
});
