import { Breakpoint } from '@/consts/layout';
import { LOCAL_STORAGE_LIMIT_PERCENTAGE } from '@/consts/storage';
import { calculateStorageUsagePercentage } from '@/utils/storage';

import type { FnWithoutArgs } from '@/types/common';
import type { Ref } from 'vue';

type ShellSettingsStore = {
  setScreenBreakpointClass: (width: number) => void;
  showOrientationWarning: () => void;
  hideOrientationWarning: () => void;
};

type BrowserEffectsOptions = {
  settingsStore: ShellSettingsStore;
  showErrorLocalStorageExceed: Ref<boolean>;
  closeMenu: FnWithoutArgs;
};

/**
 * Owns browser-global listeners used by the shell so route/layout state remains
 * separate from low-level DOM subscription bookkeeping.
 */
export function createAppShellBrowserEffects({
  settingsStore,
  showErrorLocalStorageExceed,
  closeMenu,
}: BrowserEffectsOptions) {
  let pendingStorageCheck: FnWithoutArgs | undefined;

  /** Check the final usage once per burst of SDK writes, before the next paint. */
  const handleLocalStorageChange = (): void => {
    if (pendingStorageCheck || showErrorLocalStorageExceed.value) return;

    const check = (): void => {
      if (pendingStorageCheck !== check) return;
      pendingStorageCheck = undefined;
      if (calculateStorageUsagePercentage() >= LOCAL_STORAGE_LIMIT_PERCENTAGE) {
        showErrorLocalStorageExceed.value = true;
      }
    };
    pendingStorageCheck = check;
    queueMicrotask(check);
  };

  const setResponsiveClass = (): void => {
    closeMenu();
    settingsStore.setScreenBreakpointClass(window.innerWidth);
    updateOrientation();
  };

  /** Layout orientation follows the viewport, which can differ from the physical display. */
  const updateOrientation = (): void => {
    if (window.innerWidth > Breakpoint.LargeMobile) {
      settingsStore.hideOrientationWarning();
      return;
    }

    const isLandscape =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(orientation: landscape)').matches
        : window.innerHeight < window.innerWidth;
    if (isLandscape) {
      settingsStore.showOrientationWarning();
    } else {
      settingsStore.hideOrientationWarning();
    }
  };

  const handleGlobalKeydown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      closeMenu();
    }
  };

  /** Keep orientation and breakpoint updates on the same resize listener. */
  const start = (): void => {
    window.addEventListener('localStorageUpdated', handleLocalStorageChange);
    window.addEventListener('resize', setResponsiveClass);
    window.addEventListener('keydown', handleGlobalKeydown);
    updateOrientation();
  };

  /** Detach the listeners and invalidate the queued check even if the shell restarts immediately. */
  const stop = (): void => {
    pendingStorageCheck = undefined;
    window.removeEventListener('localStorageUpdated', handleLocalStorageChange);
    window.removeEventListener('resize', setResponsiveClass);
    window.removeEventListener('keydown', handleGlobalKeydown);
  };

  return { setResponsiveClass, start, stop };
}
