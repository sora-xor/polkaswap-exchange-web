/** Read Telegram's launch fragment before Vue Router takes ownership of the hash. */
export const TELEGRAM_WEB_APP_SCRIPT_SRC = 'https://telegram.org/js/telegram-web-app.js';

const TELEGRAM_SCRIPT_TIMEOUT_MS = 8_000;
const TELEGRAM_LAUNCH_PARAM = /[?#&]tgWebApp(?:Data|Version|Platform)=/;

let telegramScriptLoadPromise: Promise<void> | null = null;

/** Telegram may already have installed the SDK in the current webview. */
export function hasTelegramWebApp(): boolean {
  return typeof window !== 'undefined' && Boolean(window.Telegram?.WebApp);
}

/** Select the Mini App wallet UI only from the SDK. This does not authenticate a user. */
export function hasTelegramInitData(): boolean {
  if (typeof window === 'undefined') return false;
  const data = window.Telegram?.WebApp?.initData;
  return typeof data === 'string' && data.trim().length > 0;
}

/** Recognize both a bare launch fragment and parameters appended to an app route. */
export function hasTelegramLaunchParams(): boolean {
  return TELEGRAM_LAUNCH_PARAM.test(window.location.hash) || TELEGRAM_LAUNCH_PARAM.test(window.location.search);
}

/** Native Telegram still exposes its bridge on reload, once the fragment contains only the app route. */
export function shouldPrepareTelegramLaunch(): boolean {
  const { TelegramWebviewProxy } = window as Window & { TelegramWebviewProxy?: { postEvent?: unknown } };
  return hasTelegramLaunchParams() || typeof TelegramWebviewProxy?.postEvent === 'function';
}

/** Keep Telegram code off the ordinary browser startup path. */
export function shouldLoadTelegramMiniApp(): boolean {
  return hasTelegramWebApp() || hasTelegramLaunchParams();
}

/** Load the SDK once, with a bounded wait if the third-party host is unavailable. */
export function loadTelegramWebAppScript(): Promise<void> {
  if (hasTelegramWebApp() || !shouldPrepareTelegramLaunch()) return Promise.resolve();
  if (telegramScriptLoadPromise) return telegramScriptLoadPromise;

  const existing = document.querySelector<HTMLScriptElement>(`script[src="${TELEGRAM_WEB_APP_SCRIPT_SRC}"]`);
  if (existing?.dataset.loaded === 'true') return Promise.resolve();

  const script = existing ?? document.createElement('script');
  telegramScriptLoadPromise = new Promise<void>((resolve, reject) => {
    const finish = (success: boolean): void => {
      clearTimeout(timeout);
      script.onload = script.onerror = null;
      if (success) {
        script.dataset.loaded = 'true';
        resolve();
      } else {
        script.remove();
        reject(new Error('[TMA]: Failed to load Telegram WebApp SDK'));
      }
    };
    const timeout = setTimeout(() => finish(false), TELEGRAM_SCRIPT_TIMEOUT_MS);
    script.onload = () => finish(true);
    script.onerror = () => finish(false);

    if (!existing) {
      script.src = TELEGRAM_WEB_APP_SCRIPT_SRC;
      script.async = true;
      script.referrerPolicy = 'no-referrer';
      document.head.appendChild(script);
    }
  }).finally(() => {
    telegramScriptLoadPromise = null;
  });
  return telegramScriptLoadPromise;
}

/** Keep app routes and IPFS paths intact without passing Telegram launch data to the router. */
export async function prepareTelegramLaunch(): Promise<void> {
  try {
    await loadTelegramWebAppScript();
  } catch {
    console.warn('[TMA]: Telegram SDK unavailable, continuing with browser wallets');
  }

  if (!hasTelegramLaunchParams()) return;
  const url = new URL(window.location.href);
  const stripLaunchParams = (query: string): string =>
    query
      .split('&')
      .filter((param) => !param.startsWith('tgWebApp'))
      .join('&');
  const fragment = url.hash.slice(1);
  const separator = fragment.indexOf('?');
  const path = separator >= 0 ? fragment.slice(0, separator) : '';
  const params = stripLaunchParams(fragment.slice(separator + 1));
  url.hash = path && params ? `${path}?${params}` : path || params;
  url.search = stripLaunchParams(url.search.slice(1));
  window.history.replaceState(window.history.state, '', url.href);
}
