import { defineAsyncComponent, type AsyncComponentLoader, type Component } from 'vue';

import {
  isRetryableAsyncComponentError,
  isViteCssPreloadError,
  MAX_RETRY_ATTEMPTS,
  resolveRetryDelay,
} from '@/shared/asyncImport';

export { isRetryableAsyncComponentError, isViteCssPreloadError, loadAsyncImportWithRetry } from '@/shared/asyncImport';

type VitePreloadErrorEvent = Event & {
  payload?: unknown;
};

type VitePreloadErrorTarget = Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;

/**
 * Prevents non-critical dynamic CSS preload errors from aborting Vite dynamic
 * imports. JavaScript chunk failures still propagate normally.
 */
export const installViteCssPreloadErrorHandler = (
  target: VitePreloadErrorTarget | undefined = typeof window === 'undefined' ? undefined : window,
  logger: Pick<Console, 'warn'> = console
): (() => void) => {
  if (!target) return () => undefined;

  const handlePreloadError = (event: Event): void => {
    const preloadEvent = event as VitePreloadErrorEvent;

    if (!isViteCssPreloadError(preloadEvent.payload)) return;

    event.preventDefault();
    logger.warn('[bootstrap] CSS preload failed; continuing app startup', preloadEvent.payload);
  };

  target.addEventListener('vite:preloadError', handlePreloadError);

  return () => {
    target.removeEventListener('vite:preloadError', handlePreloadError);
  };
};

const scheduleRetry = (callback: () => void, attempts: number): void => {
  const delay = resolveRetryDelay(attempts);
  if (!delay && typeof queueMicrotask === 'function') {
    queueMicrotask(callback);
    return;
  }

  setTimeout(callback, delay);
};

type PreloadableAsyncComponent = { __asyncLoader?: () => Promise<unknown> };

export type PreloadAsyncComponentsOptions = {
  /** Upper bound for the wait; loading continues in the background after it. */
  timeoutMs?: number;
};

export const ASYNC_COMPONENT_PRELOAD_TIMEOUT_MS = 10_000;

/**
 * Resolves async component wrappers before they first render.
 *
 * Vue renders an already-resolved wrapper's component in the same pass. An
 * unresolved wrapper renders nothing until its loader settles, which takes at
 * least one task even when the chunk is cached, so its content pops in after
 * the first paint and shifts the layout. Failures are ignored here: a wrapper
 * that is still unresolved loads (and retries) on render exactly as before.
 *
 * Components that are not `defineAsyncComponent` wrappers are skipped.
 */
export const preloadAsyncComponents = async (
  components: Iterable<unknown>,
  { timeoutMs = ASYNC_COMPONENT_PRELOAD_TIMEOUT_MS }: PreloadAsyncComponentsOptions = {}
): Promise<void> => {
  const pending: Promise<unknown>[] = [];

  for (const component of components) {
    const loader = (component as PreloadableAsyncComponent | null | undefined)?.__asyncLoader;
    if (typeof loader === 'function') {
      pending.push(Promise.resolve().then(() => loader()));
    }
  }

  if (!pending.length) return;

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, Math.max(0, timeoutMs));
  });

  try {
    await Promise.race([Promise.allSettled(pending), timeout]);
  } finally {
    clearTimeout(timer);
  }
};

/**
 * Shared async-component helper for new app/feature boundaries.
 */
export const createAsyncComponent = <T extends Component>(loader: AsyncComponentLoader<T>) =>
  defineAsyncComponent({
    loader,
    delay: 0,
    suspensible: false,
    onError: (error, retry, fail, attempts) => {
      if (isRetryableAsyncComponentError(error) && attempts <= MAX_RETRY_ATTEMPTS) {
        scheduleRetry(retry, attempts);
        return;
      }
      fail();
    },
  });
