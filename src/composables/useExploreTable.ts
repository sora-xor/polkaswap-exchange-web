import { computed, reactive, ref, toValue, watch, type ComputedRef, type MaybeRefOrGetter } from 'vue';

import { SortDirection } from '@soramitsu-ui/ui/types';
import { useScrollableTable } from '@/composables/useScrollableTable';
import { useTablePagination } from '@/composables/useTablePagination';

type FilterFn<T> = (items: readonly T[], search: string) => readonly T[];

type UseExploreTableOptions<T> = {
  items: ComputedRef<readonly T[]>;
  query?: MaybeRefOrGetter<string>;
  filter?: FilterFn<T>;
  defaultOrder?: SortDirection | '';
  defaultProperty?: string;
  pageAmount?: number;
};

/**
 * Filter, sort and paginate a table. Bind sortState to SortButton and pass
 * pagination to HistoryPagination. Tables with split headers also use tableRef.
 */
export function useExploreTable<T>(options: UseExploreTableOptions<T>) {
  const {
    items,
    query,
    filter,
    defaultOrder = SortDirection.DESC,
    defaultProperty = '',
    pageAmount: defaultPageAmount = 10,
  } = options;

  const order = ref<SortDirection | ''>(defaultOrder);
  const property = ref<string>(defaultProperty);
  const sortState = reactive({ order, property });

  const search = computed(() => {
    const value = toValue(query);
    return typeof value === 'string' ? value.toLowerCase().trim() : '';
  });
  const filteredItems = computed(() => (search.value && filter ? filter(items.value, search.value) : items.value));

  const isDefaultSort = computed(() => !(order.value && property.value));

  const preparedItems = computed(() => {
    if (isDefaultSort.value) return filteredItems.value;

    const isAscending = order.value === SortDirection.ASC;
    const prop = property.value as keyof T;

    return [...filteredItems.value].sort((a, b) => {
      const aValue = a[prop];
      const bValue = b[prop];

      if (aValue === bValue) return 0;
      if (aValue == null) return bValue == null ? 0 : 1;
      if (bValue == null) return -1;

      return (isAscending ? aValue > bValue : aValue < bValue) ? 1 : -1;
    });
  });

  const total = computed(() => preparedItems.value.length);
  const { currentPage, pageAmount, lastPage, startIndex, handlePaginationClick } = useTablePagination(
    total,
    defaultPageAmount
  );
  const tableItems = computed(() => preparedItems.value.slice(startIndex.value, startIndex.value + pageAmount.value));
  const { tableRef, initScrollbarSync } = useScrollableTable({ tableItems });
  const pagination = reactive({ currentPage, pageAmount, total, lastPage });

  /** Convert the table slot's page-local index to a one-based rank, even when the slot omits its index. */
  const rowNumber = (row: T, index?: number): number => {
    const offset = typeof index === 'number' && Number.isFinite(index) ? index : tableItems.value.indexOf(row);
    return startIndex.value + offset + 1;
  };

  watch(search, () => {
    currentPage.value = 1;
  });

  const changeSort = ({
    order: newOrder = SortDirection.DESC,
    property: newProperty = '',
  }: { order?: SortDirection | ''; property?: string } = {}) => {
    order.value = newOrder;
    property.value = newProperty;
  };

  const handleResetSort = () => changeSort();

  return {
    sortState,
    pagination,
    rowNumber,
    order,
    property,
    currentPage,
    pageAmount,
    total,
    lastPage,
    startIndex,
    tableItems,
    tableRef,
    isDefaultSort,
    changeSort,
    handleResetSort,
    handlePaginationClick,
    initScrollbarSync,
  };
}
