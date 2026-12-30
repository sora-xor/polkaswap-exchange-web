import { shallowReactive, toRaw } from 'vue';
import type { TableRow } from './types';

/** Share expansion state between the table, cards and public row controls. */
export function useColumnExpand<T extends TableRow>() {
  const expandedRows = shallowReactive(new Set<T>());

  function toggleRowExpanded(row: T, value = !expandedRows.has(row)) {
    if (value) expandedRows.add(toRaw(row));
    else expandedRows.delete(toRaw(row));
  }

  return { expandedRows, toggleRowExpanded };
}
