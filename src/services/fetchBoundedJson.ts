/** Limits for public JSON feeds. Callers choose the destination and validate the result. */
interface JsonRequestOptions {
  source: string;
  maxBytes: number;
  timeoutMs: number;
  signal?: AbortSignal;
  cache?: RequestCache;
}

/** Use Error consistently across browser realms, where DOMException can fail an instanceof Error check. */
function requestError(name: string, message: string): Error {
  const error = new Error(message);
  error.name = name;
  return error;
}

/** Preserve caller cancellation reasons without including request URLs in fallback errors. */
function abortError(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : requestError('AbortError', 'Request aborted.');
}

/** Count decoded bytes even when Content-Length is absent or describes compressed data. */
async function readJson(response: Response, source: string, maxBytes: number, signal: AbortSignal): Promise<unknown> {
  if (!response.ok) {
    void response.body?.cancel().catch(() => undefined);
    throw new Error(`${source} request failed with HTTP ${response.status}.`);
  }
  if (!response.body) throw new Error(`Missing ${source} response body.`);

  const reader = response.body.getReader();
  const cancel = () => void reader.cancel().catch(() => undefined);
  signal.addEventListener('abort', cancel, { once: true });
  try {
    if (signal.aborted) throw abortError(signal);
    const length = response.headers.get('content-length');
    if (length !== null && (!/^\d+$/.test(length) || Number(length) > maxBytes)) {
      throw new Error(`Invalid ${source} response length.`);
    }

    const decoder = new TextDecoder('utf-8', { fatal: true });
    let bytes = 0;
    let text = '';
    while (true) {
      const chunk = await reader.read();
      if (signal.aborted) throw abortError(signal);
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > maxBytes) throw new Error(`${source} response exceeds size limit.`);
      text += decoder.decode(chunk.value, { stream: true });
    }
    text += decoder.decode();
    try {
      return JSON.parse(text);
    } catch {
      // Native parse errors may include response excerpts.
      throw new Error(`Malformed ${source} JSON.`);
    }
  } catch (error) {
    cancel();
    throw error;
  } finally {
    signal.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
}

/** Apply one deadline through the final chunk, including for transports that ignore abort. */
export async function fetchBoundedJson(url: string, options: JsonRequestOptions): Promise<unknown> {
  const { source, maxBytes, timeoutMs, signal, cache } = options;
  if (signal?.aborted) throw abortError(signal);
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0 || !Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
    throw new RangeError('Invalid JSON request limits.');
  }

  const controller = new AbortController();
  let rejectCancellation!: (reason: Error) => void;
  const cancellation = new Promise<never>((_resolve, reject) => {
    rejectCancellation = reject;
  });
  const cancel = (error: Error) => {
    rejectCancellation(error);
    controller.abort(error);
  };
  const onCallerAbort = () => {
    if (signal) cancel(abortError(signal));
  };
  const timeout = setTimeout(() => {
    cancel(requestError('TimeoutError', `${source} request timed out after ${timeoutMs} ms.`));
  }, timeoutMs);
  signal?.addEventListener('abort', onCallerAbort, { once: true });

  try {
    const request = fetch(url, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      ...(cache && { cache }),
    }).then((response) => readJson(response, source, maxBytes, controller.signal));

    return await Promise.race([request, cancellation]);
  } catch (error) {
    controller.abort();
    throw error;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', onCallerAbort);
  }
}
