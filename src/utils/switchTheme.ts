import { Theme } from '@/consts/theme';
import pinia from '@/plugins/pinia';
import { createCachedImport } from '@/shared/asyncImport';
import { useWalletStore } from '@/stores/wallet';
import { updatePipTheme } from './pipTheme';
import { shouldLoadTelegramMiniApp } from './telegramLaunch';

type TelegramService = typeof import('./telegram').tmaSdkService;

let prefersDarkScheme: MediaQueryList | null = null;
const loadTelegramModule = createCachedImport(() => import('./telegram'));

/** Synchronize the theme only when the Telegram integration is active. */
const withTelegramTheme = (sync: (service: TelegramService) => void): void => {
  if (!shouldLoadTelegramMiniApp()) return;
  void loadTelegramModule()
    .then(({ tmaSdkService }) => sync(tmaSdkService))
    .catch((error) => {
      console.warn('[TMA]: Telegram theme sync skipped', error);
    });
};

const handleThemeChange = (e: MediaQueryListEvent): void => {
  applyTheme(e.matches);
};

export const applyTheme = (isDark: boolean): void => {
  const nextTheme = isDark ? Theme.DARK : Theme.LIGHT;
  const walletStore = useWalletStore(pinia);
  void walletStore.setTheme(nextTheme);
  updatePipTheme();
  withTelegramTheme((service) => service.updateTheme());
};

export const detectSystemTheme = (isTMA: boolean): void => {
  if (!prefersDarkScheme) {
    prefersDarkScheme = window.matchMedia('(prefers-color-scheme: dark)');
    prefersDarkScheme.addEventListener('change', handleThemeChange);
  }

  const systemPrefersDark = prefersDarkScheme.matches;
  applyTheme(systemPrefersDark);

  if (isTMA) {
    applyTheme(window.Telegram.WebApp.colorScheme === 'dark');
    withTelegramTheme((service) => service.listenForThemeChanges(applyTheme));
  }
};

export const removeThemeListeners = (isTMA: boolean): void => {
  if (prefersDarkScheme) {
    prefersDarkScheme.removeEventListener('change', handleThemeChange);
    prefersDarkScheme = null;
  }

  if (isTMA) {
    withTelegramTheme((service) => service.removeThemeListener());
  }
};
