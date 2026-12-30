/** Shared import retries for the SDK, browser plugins and UI. No Vue runtime is required. */
const ASYNC_COMPONENT_DEFAULT_INIT_MESSAGE = "Cannot access 'default' before initialization";
const VITE_CSS_PRELOAD_FAILURE_PATTERN = 'Unable to preload CSS for';
const RETRYABLE_IMPORT_FAILURE_PATTERNS = [
  ASYNC_COMPONENT_DEFAULT_INIT_MESSAGE,
  'Failed to fetch dynamically imported module',
  'Importing a module script failed',
  VITE_CSS_PRELOAD_FAILURE_PATTERN,
  'status of 429',
  'ERR_ABORTED',
  'Loading chunk',
  'ChunkLoadError',
];
export const MAX_RETRY_ATTEMPTS = 8;
const RETRY_DELAY_MS = 400;
const MAX_RETRY_DELAY_MS = 4_000;

/**
 * Defer a module import until its first use and share the same promise thereafter.
 * Put any retries inside the loader. Resolve stores and other per-app state after awaiting it.
 */
export function createCachedImport<T>(load: () => Promise<T>): () => Promise<T> {
  let promise: Promise<T> | undefined;
  return () => (promise ??= load());
}

const getErrorMessage = (error: unknown): string => {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return '';
};

const wait = (delay: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, Math.max(0, delay));
  });

/** Apply the same capped backoff to module and component retries. */
export const resolveRetryDelay = (attempts: number): number => {
  const exponent = Math.max(0, attempts - 1);
  const backoff = (2 ** exponent - 1) * RETRY_DELAY_MS;
  return Math.min(MAX_RETRY_DELAY_MS, Math.max(0, backoff));
};

/** Limit retries to known loader errors from browsers, bundlers and gateways. */
export const isRetryableAsyncComponentError = (error: unknown): boolean => {
  const message = getErrorMessage(error);
  return RETRYABLE_IMPORT_FAILURE_PATTERNS.some((pattern) => message.includes(pattern));
};

/**
 * Detects Vite CSS preload failures that should not block app bootstrap.
 */
export const isViteCssPreloadError = (error: unknown): boolean =>
  getErrorMessage(error).includes(VITE_CSS_PRELOAD_FAILURE_PATTERN);

type AsyncImportRetryOptions = {
  maxAttempts?: number;
  retryDelayMs?: number;
};

/**
 * Retries transient chunk failures. Keep initialization and other side effects
 * outside the loader so a retry cannot repeat those operations.
 */
export const loadAsyncImportWithRetry = async <T>(
  loader: () => Promise<T>,
  options: AsyncImportRetryOptions = {}
): Promise<T> => {
  const maxAttempts = Math.max(1, options.maxAttempts ?? MAX_RETRY_ATTEMPTS);
  const retryDelayMs = Math.max(0, options.retryDelayMs ?? RETRY_DELAY_MS);
  let attempts = 1;

  while (true) {
    try {
      return await loader();
    } catch (error) {
      if (!isRetryableAsyncComponentError(error) || attempts >= maxAttempts) {
        throw error;
      }

      const delay = retryDelayMs === RETRY_DELAY_MS ? resolveRetryDelay(attempts) : (attempts - 1) * retryDelayMs;

      if (!delay && typeof queueMicrotask === 'function') {
        await new Promise<void>((resolve) => queueMicrotask(resolve));
      } else {
        await wait(delay);
      }

      attempts += 1;
    }
  }
};
