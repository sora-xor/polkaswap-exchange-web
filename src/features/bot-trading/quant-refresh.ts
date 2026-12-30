/** Refresh both research views after the indexer has had time to publish a completed hour. */
const HOUR = 3_600_000;
const PUBLICATION_DELAY = 4 * 60_000;
const RETRY = 5 * 60_000;

/** The latest completed hour expected to have finalized evidence, including across midnight. */
export function quantCloseAt(now: number): number {
  return Math.floor((now - PUBLICATION_DELAY) / HOUR) * HOUR;
}

/** First instant when evidence for the current study hour no longer applies. */
export function quantNextCloseAt(now: number): number {
  return quantCloseAt(now) + HOUR + PUBLICATION_DELAY;
}

/**
 * Schedule once after each study finishes. A throttled tab catches up immediately on return.
 * Clear the deadline before invoking refresh so a timer and visibility event cannot race.
 */
export function createQuantRefresh(now: () => number, refresh: () => Promise<void>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let due = Infinity;
  let disposed = false;

  /** A failed load retries within five minutes, or sooner if a new hour becomes available. */
  function schedule(success: boolean): void {
    if (disposed) return;
    clearTimeout(timer);
    const at = now();
    due = quantNextCloseAt(at);
    if (!success) due = Math.min(due, at + RETRY);
    timer = setTimeout(run, due - at);
  }

  /** Refresh once when due, allowing the consumer to reschedule after completion. */
  function run(): void {
    if (disposed || due === Infinity) return;
    clearTimeout(timer);
    due = Infinity;
    void refresh();
  }

  /** Browsers may suspend the timer while the page is hidden. */
  function wake(): void {
    if (document.visibilityState === 'visible' && now() >= due) run();
  }

  /** Disarm pending callbacks permanently, including a late load completion. */
  function dispose(): void {
    disposed = true;
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', wake);
    window.removeEventListener('pageshow', wake);
  }
  document.addEventListener('visibilitychange', wake);
  window.addEventListener('pageshow', wake);
  return { schedule, dispose };
}
