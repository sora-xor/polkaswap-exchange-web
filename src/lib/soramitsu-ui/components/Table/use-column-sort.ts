import { get } from 'lodash-es';
import { computed, shallowReactive, type Ref } from 'vue';
import type { TableColumnApi } from './api';
import type { TableColumnSortOrder, TableRow } from './types';

/** Derive the displayed order without mutating input rows or sorting remote results. */
export function useColumnSort<T extends TableRow>(data: Ref<T[]>) {
  const sortState = shallowReactive<{ column: TableColumnApi | null; order: TableColumnSortOrder }>({
    column: null,
    order: null,
  });

  const sortedData = computed(() => {
    const { column, order } = sortState;
    if (!column || !order || column.sortable === 'custom') return data.value;

    const direction = order === 'ascending' ? 1 : -1;
    const { sortMethod, sortBy, prop } = column;
    if (sortMethod) return [...data.value].sort((a, b) => direction * sortMethod(a, b));

    // Evaluate each key once, using its original row index.
    const keys = Array.isArray(sortBy) ? sortBy : [sortBy || prop];
    return data.value
      .map((row, index) => ({
        row,
        values: keys.map((key) => (typeof key === 'function' ? key(row, index) : get(row, key))),
      }))
      .sort((a, b) => {
        for (let i = 0; i < keys.length; i++) {
          if (a.values[i] < b.values[i]) return -direction;
          if (a.values[i] > b.values[i]) return direction;
        }
        return 0;
      })
      .map(({ row }) => row);
  });

  /** Cycle through the column's configured ordering choices. */
  function getNextOrder(column: TableColumnApi, order: TableColumnSortOrder) {
    const { sortOrders } = column;
    return sortOrders[(sortOrders.indexOf(order) + 1) % sortOrders.length];
  }

  /** Select a column and direction, or reset both to restore source order. */
  function sortExplicitly(column: TableColumnApi | null, order: TableColumnSortOrder) {
    sortState.column = column;
    sortState.order = order;
  }

  function handleSortChange(column: TableColumnApi) {
    if (!column.sortable) return;
    const order = sortState.column === column ? sortState.order : null;
    sortExplicitly(column, getNextOrder(column, order));
  }

  return {
    sortedData,
    sortState,
    sortExplicitly,
    handleSortChange,
    clearSort: () => sortExplicitly(null, null),
    getNextOrder,
  };
}
