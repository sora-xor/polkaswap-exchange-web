import { computed, shallowReactive, toRaw, type Ref } from 'vue';
import type { TableRow } from './types';

/** Keep one selection per row, whether supplied directly or by a reactive source. */
export function useRowSelect<T extends TableRow>(data: Ref<T[]>, options: { selectOnIndeterminate: boolean }) {
  const selectedRows = shallowReactive(new Set<T>());
  const isAllSelected = computed(() => selectedRows.size === data.value.length);
  const isSomeSelected = computed(() => selectedRows.size > 0);

  /** Apply the header checkbox to the selectable rows in display order. */
  function toggleAllSelection(selectable: ((row: T, index: number) => boolean) | null) {
    const rows = selectable ? data.value.filter((row, index) => selectable(row, index)) : data.value;
    if ((isSomeSelected.value && !options.selectOnIndeterminate) || rows.every((row) => selectedRows.has(row))) {
      selectedRows.clear();
      return;
    }

    for (const row of rows) selectedRows.add(toRaw(row));
  }

  function toggleRowSelection(row: T, value = !selectedRows.has(row)) {
    if (value) selectedRows.add(toRaw(row));
    else selectedRows.delete(toRaw(row));
  }

  return { selectedRows, isAllSelected, isSomeSelected, toggleAllSelection, toggleRowSelection };
}
