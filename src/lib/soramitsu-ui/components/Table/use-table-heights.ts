import { computed, type Ref } from 'vue';

interface TableHeightsComposableParams {
  propHeight: Ref<number | string>;
  propMaxHeight: Ref<number | string>;
  headerHeight: Ref<number>;
  tableHeight: Ref<number>;
}

/** Keep body constraints in sync with the table props and measured header. */
export function useTableHeights({
  propHeight,
  propMaxHeight,
  headerHeight,
  tableHeight,
}: TableHeightsComposableParams) {
  function parseHeight(height: string | number) {
    if (typeof height === 'number') {
      return height;
    }

    if (/^\d+(?:px)?$/.test(height)) {
      return parseInt(height, 10);
    }

    return height;
  }

  const tableHeightStyles = computed(() => {
    const parsedHeight = parseHeight(propHeight.value);
    const parsedMaxHeight = parseHeight(propMaxHeight.value);

    return {
      height: typeof parsedHeight === 'number' ? parsedHeight + 'px' : parsedHeight,
      'max-height': typeof parsedMaxHeight === 'number' ? parsedMaxHeight + 'px' : parsedMaxHeight,
    };
  });

  const bodyHeightStyles = computed(() => {
    if (propHeight.value) {
      const height = tableHeight.value - headerHeight.value;
      return { height: height ? height + 'px' : '' };
    }

    const maxHeight = parseHeight(propMaxHeight.value);
    if (propMaxHeight.value && typeof maxHeight === 'number') {
      return { 'max-height': Math.max(maxHeight - headerHeight.value, 0) + 'px' };
    }
    return {};
  });

  return { tableHeightStyles, bodyHeightStyles };
}
