import { ref, toRaw } from 'vue';
import { describe, expect, it } from 'vitest';

import type { TableColumnApi } from '@/lib/soramitsu-ui/components/Table/api';
import { useColumnSort } from '@/lib/soramitsu-ui/components/Table/use-column-sort';

const createColumn = (overrides: Record<string, unknown> = {}) =>
  ({
    prop: 'value',
    type: 'default',
    sortable: true,
    sortMethod: null,
    sortBy: '',
    sortOrders: [null, 'ascending', 'descending'],
    ...overrides,
  }) as TableColumnApi;

describe('useColumnSort', () => {
  it('cycles sort orders and restores the original data when order returns to null', () => {
    const data = ref([{ value: 2 }, { value: 1 }, { value: 3 }]);
    const column = createColumn();
    const { sortedData, sortState, handleSortChange } = useColumnSort(data);

    expect(sortedData.value).toBe(data.value);
    handleSortChange(column);
    expect(sortState.column).toBe(column);
    expect(sortState.order).toBe('ascending');
    expect(sortedData.value).toEqual([{ value: 1 }, { value: 2 }, { value: 3 }]);

    handleSortChange(column);
    expect(sortState.order).toBe('descending');
    expect(sortedData.value).toEqual([{ value: 3 }, { value: 2 }, { value: 1 }]);

    handleSortChange(column);
    expect(sortState.order).toBe(null);
    expect(sortedData.value).toBe(data.value);
  });

  it('supports explicit multi-key sortBy definitions', () => {
    const data = ref([
      { id: 'b', meta: { priority: 1 } },
      { id: 'a', meta: { priority: 1 } },
      { id: 'z', meta: { priority: 0 } },
    ]);
    const column = createColumn({
      prop: 'id',
      sortBy: ['meta.priority', (row: { id: string }) => row.id],
    });
    const { sortedData, sortExplicitly } = useColumnSort(data);

    sortExplicitly(column, 'ascending');

    expect(sortedData.value).toEqual([
      { id: 'z', meta: { priority: 0 } },
      { id: 'a', meta: { priority: 1 } },
      { id: 'b', meta: { priority: 1 } },
    ]);
  });

  it('uses a custom sort method when provided', () => {
    const data = ref([{ value: 1 }, { value: 3 }, { value: 2 }]);
    const column = createColumn({
      sortMethod: (a: { value: number }, b: { value: number }) => a.value - b.value,
    });
    const { sortedData, sortExplicitly } = useColumnSort(data);

    sortExplicitly(column, 'descending');

    expect(sortedData.value).toEqual([{ value: 3 }, { value: 2 }, { value: 1 }]);
  });

  it('updates the active order after replacements and in-place edits, preserving equal rows', () => {
    const first = { value: 2 };
    const second = { value: 2 };
    const data = ref([{ value: 1 }, first, second]);
    const column = createColumn();
    const { sortedData, sortState, sortExplicitly, clearSort, getNextOrder } = useColumnSort(data);

    expect(getNextOrder(column, 'ascending')).toBe('descending');
    sortExplicitly(column, 'descending');
    expect(toRaw(sortedData.value[0])).toBe(first);
    expect(toRaw(sortedData.value[1])).toBe(second);
    data.value = [{ value: 3 }, { value: 6 }];
    expect(sortedData.value.map((row) => row.value)).toEqual([6, 3]);
    data.value[0].value = 7;
    expect(sortedData.value.map((row) => row.value)).toEqual([7, 6]);
    clearSort();
    expect(sortState).toEqual({ column: null, order: null });
    expect(sortedData.value).toBe(data.value);
  });

  it('keeps data in source order for custom-sort columns and when clearing sort state', () => {
    const data = ref([{ value: 3 }, { value: 1 }, { value: 2 }]);
    const column = createColumn({ sortable: 'custom' });
    const { sortedData, handleSortChange, clearSort, getNextOrder } = useColumnSort(data);

    handleSortChange(createColumn());
    expect(sortedData.value).not.toBe(data.value);
    expect(getNextOrder(column, null)).toBe('ascending');

    handleSortChange(column);
    expect(sortedData.value).toBe(data.value);

    data.value = [{ value: 9 }, { value: 7 }];
    expect(sortedData.value).toBe(data.value);

    clearSort();
    expect(sortedData.value).toBe(data.value);
  });
});
