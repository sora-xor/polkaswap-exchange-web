import { nextTick, onBeforeUnmount, onMounted, shallowRef, toValue, watch, type MaybeRefOrGetter } from 'vue';

type ScrollableTable = {
  $refs?: {
    table?: {
      $refs?: { bodyWrapper?: HTMLElement; headerWrapper?: HTMLElement };
      scrollPosition?: string;
    };
  };
};

/**
 * Bind tableRef to the table component to mirror horizontal scrolling when it
 * exposes separate body and header wrappers. Refresh after rows are rendered.
 */
export function useScrollableTable(options: { tableItems: MaybeRefOrGetter<readonly unknown[]> }) {
  const tableRef = shallowRef<ScrollableTable | null>(null);
  let teardownScrollSync: (() => void) | undefined;

  /** Detach the previous listener before binding the currently rendered wrappers. */
  const initScrollbarSync = () => {
    teardownScrollSync?.();
    teardownScrollSync = undefined;

    const table = tableRef.value?.$refs?.table;
    const bodyWrapper = table?.$refs?.bodyWrapper;
    const headerWrapper = table?.$refs?.headerWrapper;
    if (!table || !bodyWrapper || !headerWrapper) return;

    const syncScroll = () => {
      const scrollLeft = bodyWrapper.scrollLeft;
      headerWrapper.scrollLeft = scrollLeft;
      table.scrollPosition = scrollLeft === 0 ? 'left' : 'right';
    };

    bodyWrapper.addEventListener('scroll', syncScroll, { passive: true });
    syncScroll();
    teardownScrollSync = () => bodyWrapper.removeEventListener('scroll', syncScroll);
  };

  const refreshScrollbarSync = () => nextTick(initScrollbarSync);
  onMounted(refreshScrollbarSync);
  watch(() => toValue(options.tableItems), refreshScrollbarSync);
  onBeforeUnmount(() => {
    // A refresh already queued for the next tick must not bind a detached table.
    tableRef.value = null;
    teardownScrollSync?.();
    teardownScrollSync = undefined;
  });

  return { tableRef, initScrollbarSync };
}

export type ScrollableTableComposable = ReturnType<typeof useScrollableTable>;
