import { computed, nextTick, ref } from 'vue';
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

import { SortDirection } from '@soramitsu-ui/ui/types';
import { useExploreTable } from '@/composables/useExploreTable';
import { PaginationButton } from '@/consts/pagination';

type TestItem = {
  id: string;
  name: string;
  value: number;
};

const createItems = (): TestItem[] => [
  { id: 'a', name: 'Alpha', value: 10 },
  { id: 'b', name: 'Beta', value: 20 },
  { id: 'c', name: 'Gamma', value: 15 },
];

function mountTable<T>(options: Parameters<typeof useExploreTable<T>>[0]) {
  let table!: ReturnType<typeof useExploreTable<T>>;
  const wrapper = mount({
    setup() {
      table = useExploreTable(options);
      return () => null;
    },
  });
  return { table, wrapper };
}

describe('useExploreTable', () => {
  it('numbers sorted rows across pages with or without a valid slot index', () => {
    const { table, wrapper } = mountTable({
      items: computed(createItems),
      defaultProperty: 'value',
      pageAmount: 2,
    });
    const [first, second] = table.tableItems.value;
    expect(table.rowNumber(first, 0)).toBe(1);
    expect(table.rowNumber({ ...second }, 1)).toBe(2);
    expect(table.rowNumber(second)).toBe(2);
    expect(table.rowNumber(second, Number.NaN)).toBe(2);

    table.handlePaginationClick(PaginationButton.Next);
    expect(table.pagination).toEqual({ currentPage: 2, pageAmount: 2, total: 3, lastPage: 2 });
    expect(table.rowNumber(table.tableItems.value[0])).toBe(3);
    wrapper.unmount();
  });

  it('sorts unavailable quotes after known numeric values in either direction', async () => {
    const { table, wrapper } = mountTable({
      items: computed(() => [{ value: null }, { value: 0 }, { value: 7 }]),
      defaultProperty: 'value',
    });
    expect(table.tableItems.value.map((row) => row.value)).toEqual([7, 0, null]);
    table.changeSort({ order: SortDirection.ASC, property: 'value' });
    await nextTick();
    expect(table.tableItems.value.map((row) => row.value)).toEqual([0, 7, null]);
    wrapper.unmount();
  });

  it('sorts, paginates, and filters explore data', async () => {
    const query = ref('');
    const { table, wrapper } = mountTable({
      items: computed(createItems),
      query,
      filter: (list, search) => list.filter((item) => item.name.toLowerCase().includes(search)),
      defaultOrder: SortDirection.DESC,
      defaultProperty: 'value',
      pageAmount: 2,
    });

    expect(table.tableItems.value.map((item) => item.name)).toEqual(['Beta', 'Gamma']);
    expect(table.startIndex.value).toBe(0);
    expect(table.lastPage.value).toBe(2);

    table.handlePaginationClick(PaginationButton.Next);
    await nextTick();

    expect(table.currentPage.value).toBe(2);
    expect(table.tableItems.value.map((item) => item.name)).toEqual(['Alpha']);
    expect(table.startIndex.value).toBe(2);

    query.value = '  ALPHA  ';
    await nextTick();

    expect(table.currentPage.value).toBe(1);
    expect(table.tableItems.value.map((item) => item.name)).toEqual(['Alpha']);

    query.value = '';
    await nextTick();
    expect(table.tableItems.value.map((item) => item.name)).toEqual(['Beta', 'Gamma']);

    table.changeSort({ order: SortDirection.ASC, property: 'name' });
    await nextTick();
    expect(table.sortState).toEqual({ order: SortDirection.ASC, property: 'name' });
    expect(table.tableItems.value.map((item) => item.name)).toEqual(['Alpha', 'Beta']);

    table.handleResetSort();
    await nextTick();
    expect(table.sortState).toEqual({ order: SortDirection.DESC, property: '' });
    expect(table.property.value).toBe('');
    expect(table.isDefaultSort.value).toBe(true);

    wrapper.unmount();
  });
});
