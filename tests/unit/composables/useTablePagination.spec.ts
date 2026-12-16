import { nextTick, ref } from 'vue';
import { describe, expect, it } from 'vitest';

import { useTablePagination } from '@/composables/useTablePagination';
import { PaginationButton } from '@/consts/pagination';

describe('useTablePagination', () => {
  it('bounds navigation and reports offsets for a partial last page', () => {
    const { currentPage, lastPage, startIndex, handlePaginationClick } = useTablePagination(ref(11), 5);
    expect(lastPage.value).toBe(3);
    handlePaginationClick(PaginationButton.Prev);
    expect(currentPage.value).toBe(1);
    handlePaginationClick(PaginationButton.Last);
    handlePaginationClick(PaginationButton.Next);
    expect(startIndex.value).toBe(10);
    handlePaginationClick(PaginationButton.Prev);
    expect(startIndex.value).toBe(5);
    handlePaginationClick(PaginationButton.First);
    expect(startIndex.value).toBe(0);
    handlePaginationClick(PaginationButton.Next);
    expect(currentPage.value).toBe(2);
    handlePaginationClick('unknown');
    expect(currentPage.value).toBe(1);
  });

  it('keeps the current page in range as the result set shrinks or empties', async () => {
    const total = ref(21);
    const { currentPage, lastPage, startIndex, handlePaginationClick } = useTablePagination(total, 10);
    handlePaginationClick(PaginationButton.Last);
    expect(currentPage.value).toBe(3);
    total.value = 20;
    await nextTick();
    expect(currentPage.value).toBe(2);
    expect(startIndex.value).toBe(10);
    total.value = 0;
    await nextTick();
    handlePaginationClick(PaginationButton.Next);
    expect(currentPage.value).toBe(1);
    expect(lastPage.value).toBe(1);
    expect(startIndex.value).toBe(0);
  });
});
