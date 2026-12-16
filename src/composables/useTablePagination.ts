import { computed, ref, watch, type Ref } from 'vue';

import { PaginationButton } from '@/consts/pagination';

/**
 * Tracks one-based table pages and the zero-based offset for slicing rows or requesting a page.
 * Consumers own their data source and decide when a search or navigation should reset the page.
 */
export function useTablePagination(total: Readonly<Ref<number>>, initialPageAmount: number) {
  const currentPage = ref(1);
  const pageAmount = ref(initialPageAmount);
  const lastPage = computed(() =>
    total.value > 0 && pageAmount.value > 0 ? Math.ceil(total.value / pageAmount.value) : 1
  );
  const startIndex = computed(() => (currentPage.value - 1) * pageAmount.value);

  watch(lastPage, (last) => {
    if (currentPage.value > last) currentPage.value = last;
  });

  /** Keep navigation within the available pages, including an empty first page. */
  const handlePaginationClick = (button: string) => {
    switch (button) {
      case PaginationButton.Prev:
        currentPage.value = Math.max(currentPage.value - 1, 1);
        break;
      case PaginationButton.Next:
        currentPage.value = Math.min(currentPage.value + 1, lastPage.value);
        break;
      case PaginationButton.Last:
        currentPage.value = lastPage.value;
        break;
      default:
        currentPage.value = 1;
    }
  };

  return { currentPage, pageAmount, lastPage, startIndex, handlePaginationClick };
}
