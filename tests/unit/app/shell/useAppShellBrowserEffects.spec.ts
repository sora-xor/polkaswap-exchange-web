import { ref } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createAppShellBrowserEffects } from '@/app/shell/useAppShellBrowserEffects';
import { LOCAL_STORAGE_LIMIT_PERCENTAGE } from '@/consts/storage';
import { calculateStorageUsagePercentage } from '@/utils/storage';

vi.mock('@/utils/storage', () => ({ calculateStorageUsagePercentage: vi.fn() }));

/** Mount the shell listeners and always detach them, even if a check fails. */
function setupEffects() {
  const settingsStore = {
    setScreenBreakpointClass: vi.fn(),
    showOrientationWarning: vi.fn(),
    hideOrientationWarning: vi.fn(),
  };
  const closeMenu = vi.fn();
  const showErrorLocalStorageExceed = ref(false);
  const effects = createAppShellBrowserEffects({ settingsStore, closeMenu, showErrorLocalStorageExceed });
  effects.start();
  return { effects, settingsStore, closeMenu, showErrorLocalStorageExceed };
}

describe('createAppShellBrowserEffects', () => {
  afterEach(() => {
    vi.mocked(calculateStorageUsagePercentage).mockReset();
    vi.unstubAllGlobals();
  });

  it('starts and stops storage, resize and keyboard handling together', async ({ onTestFinished }) => {
    const { effects, settingsStore, closeMenu, showErrorLocalStorageExceed } = setupEffects();
    onTestFinished(effects.stop);
    const usage = vi.mocked(calculateStorageUsagePercentage);
    usage.mockReturnValue(LOCAL_STORAGE_LIMIT_PERCENTAGE - 1);
    window.dispatchEvent(new Event('localStorageUpdated'));
    await Promise.resolve();
    expect(showErrorLocalStorageExceed.value).toBe(false);
    usage.mockReturnValue(LOCAL_STORAGE_LIMIT_PERCENTAGE);
    window.dispatchEvent(new Event('localStorageUpdated'));
    await Promise.resolve();
    expect(showErrorLocalStorageExceed.value).toBe(true);

    window.dispatchEvent(new Event('resize'));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(closeMenu).toHaveBeenCalledTimes(2);
    expect(settingsStore.setScreenBreakpointClass).toHaveBeenCalledExactlyOnceWith(window.innerWidth);

    effects.stop();
    showErrorLocalStorageExceed.value = false;
    window.dispatchEvent(new Event('localStorageUpdated'));
    window.dispatchEvent(new Event('resize'));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await Promise.resolve();
    expect(showErrorLocalStorageExceed.value).toBe(false);
    expect(closeMenu).toHaveBeenCalledTimes(2);
  });

  it('scans once per burst and resumes checking after dismissal', async ({ onTestFinished }) => {
    const { effects, showErrorLocalStorageExceed } = setupEffects();
    onTestFinished(effects.stop);
    const usage = vi.mocked(calculateStorageUsagePercentage);
    for (let remaining = 2; remaining >= 0; remaining--) {
      usage.mockReturnValue(LOCAL_STORAGE_LIMIT_PERCENTAGE - remaining);
      window.dispatchEvent(new Event('localStorageUpdated'));
    }
    await Promise.resolve();
    expect(usage).toHaveBeenCalledOnce();
    expect(showErrorLocalStorageExceed.value).toBe(true);

    window.dispatchEvent(new Event('localStorageUpdated'));
    await Promise.resolve();
    expect(usage).toHaveBeenCalledOnce();

    showErrorLocalStorageExceed.value = false;
    usage.mockReturnValue(0);
    window.dispatchEvent(new Event('localStorageUpdated'));
    await Promise.resolve();
    expect(usage).toHaveBeenCalledTimes(2);
    expect(showErrorLocalStorageExceed.value).toBe(false);
  });

  it('discards a queued storage check when stopped and restarted in one turn', async ({ onTestFinished }) => {
    const { effects, showErrorLocalStorageExceed } = setupEffects();
    onTestFinished(effects.stop);
    const usage = vi.mocked(calculateStorageUsagePercentage).mockReturnValue(LOCAL_STORAGE_LIMIT_PERCENTAGE);
    window.dispatchEvent(new Event('localStorageUpdated'));
    effects.stop();
    effects.start();
    await Promise.resolve();
    expect(usage).not.toHaveBeenCalled();
    expect(showErrorLocalStorageExceed.value).toBe(false);

    window.dispatchEvent(new Event('localStorageUpdated'));
    await Promise.resolve();
    expect(usage).toHaveBeenCalledOnce();
    expect(showErrorLocalStorageExceed.value).toBe(true);
  });

  it('checks orientation once per resize when entering, rotating and leaving mobile', ({ onTestFinished }) => {
    vi.stubGlobal('matchMedia', undefined);
    vi.stubGlobal('innerWidth', 1024);
    vi.stubGlobal('innerHeight', 320);
    const { settingsStore, effects } = setupEffects();
    onTestFinished(effects.stop);
    expect(settingsStore.hideOrientationWarning).toHaveBeenCalledOnce();

    vi.stubGlobal('innerWidth', 480);
    window.dispatchEvent(new Event('resize'));
    expect(settingsStore.showOrientationWarning).toHaveBeenCalledOnce();
    vi.stubGlobal('innerHeight', 300);
    window.dispatchEvent(new Event('resize'));
    expect(settingsStore.showOrientationWarning).toHaveBeenCalledTimes(2);

    vi.stubGlobal('innerWidth', 1024);
    window.dispatchEvent(new Event('resize'));
    expect(settingsStore.hideOrientationWarning).toHaveBeenCalledTimes(2);
  });

  it('follows the viewport even when the physical display is landscape', ({ onTestFinished }) => {
    const orientation = { type: 'landscape-primary', addEventListener: vi.fn() };
    vi.stubGlobal('screen', { orientation });
    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('innerHeight', 844);
    const matchMedia = vi.fn(() => ({ matches: window.innerWidth > window.innerHeight }));
    vi.stubGlobal('matchMedia', matchMedia);
    const { settingsStore, effects } = setupEffects();
    onTestFinished(effects.stop);
    expect(matchMedia).toHaveBeenCalledExactlyOnceWith('(orientation: landscape)');
    expect(settingsStore.showOrientationWarning).not.toHaveBeenCalled();
    expect(settingsStore.hideOrientationWarning).toHaveBeenCalledOnce();
    expect(orientation.addEventListener).not.toHaveBeenCalled();

    vi.stubGlobal('innerHeight', 320);
    window.dispatchEvent(new Event('resize'));
    expect(settingsStore.showOrientationWarning).toHaveBeenCalledOnce();
    vi.stubGlobal('innerHeight', 844);
    window.dispatchEvent(new Event('resize'));
    expect(settingsStore.hideOrientationWarning).toHaveBeenCalledTimes(2);

    effects.stop();
    window.dispatchEvent(new Event('resize'));
    expect(matchMedia).toHaveBeenCalledTimes(3);
  });
});
