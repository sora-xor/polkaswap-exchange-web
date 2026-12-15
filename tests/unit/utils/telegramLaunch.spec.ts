import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  hasTelegramLaunchParams,
  hasTelegramInitData,
  hasTelegramWebApp,
  loadTelegramWebAppScript,
  prepareTelegramLaunch,
  shouldLoadTelegramMiniApp,
  TELEGRAM_WEB_APP_SCRIPT_SRC,
} from '@/utils/telegramLaunch';

describe('utils/telegramLaunch', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    delete (window as any).Telegram;
    document.head.querySelectorAll(`script[src="${TELEGRAM_WEB_APP_SCRIPT_SRC}"]`).forEach((script) => {
      script.remove();
    });
    window.history.replaceState({}, '', '/');
  });

  it('does not request the Telegram SDK for normal web URLs', async () => {
    window.history.replaceState({}, '', '/#/swap');

    await loadTelegramWebAppScript();

    expect(hasTelegramLaunchParams()).toBe(false);
    expect(hasTelegramWebApp()).toBe(false);
    expect(shouldLoadTelegramMiniApp()).toBe(false);
    expect(document.head.querySelector(`script[src="${TELEGRAM_WEB_APP_SCRIPT_SRC}"]`)).toBeNull();
  });

  it('ignores launch parameter names embedded in unrelated URLs and values', () => {
    window.history.replaceState({}, '', '/ipfs/test-tgWebAppVersion=1/#/wallet?note=tgWebAppData=example');
    expect(shouldLoadTelegramMiniApp()).toBe(false);
  });

  it('allows the SDK to restore a native Mini App reload without treating the bridge as a wallet', async () => {
    window.history.replaceState({}, '', '/ipfs/test/#/wallet');
    vi.stubGlobal('TelegramWebviewProxy', { postEvent: vi.fn() });
    const pending = prepareTelegramLaunch();
    expect(hasTelegramInitData()).toBe(false);
    const script = document.querySelector(`script[src="${TELEGRAM_WEB_APP_SCRIPT_SRC}"]`);
    expect(script).toBeTruthy();
    vi.stubGlobal('Telegram', { WebApp: { initData: 'synthetic' } });
    script?.dispatchEvent(new Event('load'));
    await pending;
    expect(hasTelegramInitData()).toBe(true);
    expect(window.location.hash).toBe('#/wallet');
  });

  it('preserves query encoding, history state and a deep link when the SDK is already present', async () => {
    window.history.replaceState(
      { test: 1 },
      '',
      '/ipfs/test/?tgWebAppPlatform=ios&x=%20#/wallet?tgWebAppData=test&ref=a+b'
    );
    vi.stubGlobal('Telegram', { WebApp: { initData: 'synthetic' } });
    await prepareTelegramLaunch();
    expect(window.location.search + window.location.hash).toBe('?x=%20#/wallet?ref=a+b');
    expect(window.history.state).toEqual({ test: 1 });
    expect(document.querySelector(`script[src="${TELEGRAM_WEB_APP_SCRIPT_SRC}"]`)).toBeNull();
  });

  it('bounds a stalled SDK request and removes the failed script so a retry can load', async () => {
    vi.useFakeTimers();
    window.history.replaceState({}, '', '/#tgWebAppData=test');
    const pending = loadTelegramWebAppScript();
    expect(loadTelegramWebAppScript()).toBe(pending);
    const failed = document.querySelector(`script[src="${TELEGRAM_WEB_APP_SCRIPT_SRC}"]`);
    const rejected = expect(pending).rejects.toThrow(/Telegram/);
    await vi.advanceTimersByTimeAsync(10_000);
    await rejected;
    expect(failed?.isConnected).toBe(false);

    const retry = loadTelegramWebAppScript();
    const replacement = document.querySelector(`script[src="${TELEGRAM_WEB_APP_SCRIPT_SRC}"]`);
    expect(replacement).not.toBe(failed);
    replacement?.dispatchEvent(new Event('load'));
    await retry;
    expect(vi.getTimerCount()).toBe(0);
  });

  it('loads the Telegram SDK asynchronously for Telegram launch URLs', async () => {
    window.history.replaceState({}, '', '/?tgWebAppData=telegram-init');

    const pending = loadTelegramWebAppScript();
    const script = document.head.querySelector<HTMLScriptElement>(`script[src="${TELEGRAM_WEB_APP_SCRIPT_SRC}"]`);

    expect(hasTelegramLaunchParams()).toBe(true);
    expect(shouldLoadTelegramMiniApp()).toBe(true);
    expect(script).toBeTruthy();
    expect(script?.async).toBe(true);

    (window as any).Telegram = { WebApp: {} };
    script?.dispatchEvent(new Event('load'));
    await pending;

    expect(hasTelegramWebApp()).toBe(true);
  });
});
