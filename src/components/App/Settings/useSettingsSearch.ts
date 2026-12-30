import { computed, nextTick, watch } from 'vue';

import { useSearchInput } from '@/composables/useSearchInput';

/**
 * Share search and selected-row tracking for the language and currency pickers.
 * Pass scroll options to follow store visibility, or call scrollToSelection on a dialog event.
 */
export function useSettingsSearch(getVisible: () => boolean, scrollOnOpen?: ScrollIntoViewOptions) {
  const isVisible = computed(getVisible);
  const { search, query, searchQuery, handleClearSearch, focusSearchInput } = useSearchInput();
  let selectedRow: Element | null = null;

  /** Match the same trimmed query against labels, symbols and codes, including incomplete rows. */
  function matchesSearch(...fields: unknown[]): boolean {
    return (
      !searchQuery.value ||
      fields.some((field) =>
        String(field ?? '')
          .toLowerCase()
          .includes(searchQuery.value)
      )
    );
  }

  /** A filtered-out or deselected row must no longer be the scroll target. */
  function setSelectedEl(element: unknown, selected: boolean): void {
    if (selected) selectedRow = element instanceof Element ? element : null;
    else if (selectedRow === element) selectedRow = null;
  }

  /** Wait for the dialog's visible rows before revealing the current selection. */
  function scrollToSelection(options?: ScrollIntoViewOptions): void {
    void nextTick(() => selectedRow?.scrollIntoView({ behavior: 'smooth', ...options }));
  }

  watch(isVisible, (visible) => {
    if (!visible) return handleClearSearch();
    void focusSearchInput();
    if (scrollOnOpen) scrollToSelection(scrollOnOpen);
  });

  return { isVisible, search, query, handleClearSearch, matchesSearch, setSelectedEl, scrollToSelection };
}
