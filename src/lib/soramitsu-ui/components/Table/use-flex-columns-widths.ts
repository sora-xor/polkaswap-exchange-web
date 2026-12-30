import type { TableActionColumnApi, TableColumnApi } from './api';
import { computed, type Ref } from 'vue';

const MIN_READABLE_FIT_COLUMN_WIDTH = 72;

/** Fit flexible columns proportionally unless a column would become unreadable. */
export function useFlexColumns(
  columns: (TableColumnApi | TableActionColumnApi)[],
  tableWidth: Ref<number>,
  fit: Ref<boolean>
) {
  const columnsWidths = computed(() => {
    const widths = columns.map((col) => col.width ?? col.minWidth);
    if (!fit.value) return widths;

    const freeSpace = tableWidth.value - widths.reduce((sum, width) => sum + width, 0);
    const flexibleWidth = columns.reduce((sum, col) => sum + (col.width ? 0 : col.minWidth), 0);
    if (!freeSpace || flexibleWidth <= 0) return widths;

    const fitted = columns.map((col) => col.width ?? col.minWidth + (col.minWidth * freeSpace) / flexibleWidth);
    const tooNarrow = columns.some(
      (col, index) => !col.width && fitted[index] < Math.min(col.minWidth, MIN_READABLE_FIT_COLUMN_WIDTH)
    );
    return tooNarrow ? widths : fitted;
  });

  const columnsWidthsSum = computed(() => columnsWidths.value.reduce((sum, width) => sum + width, 0));

  return { columnsWidths, columnsWidthsSum };
}
