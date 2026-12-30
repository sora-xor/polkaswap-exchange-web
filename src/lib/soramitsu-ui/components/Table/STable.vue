<script setup lang="ts" generic="DataType extends TableRow">
import {
  computed,
  getCurrentInstance,
  onScopeDispose,
  provide,
  ref,
  shallowReactive,
  shallowRef,
  toRaw,
  toRefs,
  watch,
  type CSSProperties,
} from 'vue';
import { useElementSize } from '@vueuse/core';
import { findLast, get } from 'lodash-es';
import { IconArrowTop16 } from '@soramitsu-ui/ui/components/icons';
import { TABLE_DEFAULT_ADAPT_BREAKPOINT, TABLE_CARDS_GRID_DEFAULT_BREAKPOINTS } from './consts';
import { useColumnSort } from './use-column-sort';
import type {
  TableCardGridBreakpoint,
  TableCellConfigCallbackParams,
  TableCellEventData,
  TableColumnSortOrder,
  TableHeaderCellConfigCallbackParams,
  TableHeaderEventData,
  TableRow,
  TableRowConfigCallbackParams,
  TableRowEventData,
  TableSortEventData,
} from './types';
import { useFlexColumns } from './use-flex-columns-widths';
import { useRowSelect } from './use-row-select';
import { useColumnExpand } from './use-column-expand';
import {
  isDefaultColumn,
  isDetailsColumn,
  isExpandColumn,
  isSelectionColumn,
  getDefaultCellValue,
  getCellTooltipContent,
} from './utils';
import type { TableActionColumnApi, TableColumnApi } from './api';
import { TABLE_API_KEY } from './api';
import { useTableHeights } from './use-table-heights';
import STableCellDefault from './STableCellDefault.vue';
import STableCellSelection from './STableCellSelection.vue';
import STableCellExpand from './STableCellExpand.vue';
import STableCellDetails from './STableCellDetails.vue';
import STableCard from './STableCard.vue';

// vue can't infer Object prop type from CSSProperties and logs warnings and this helps
type CSSObject = Partial<CSSProperties>;

const props = withDefaults(
  defineProps<{
    /**
     * Table data
     * */
    data?: DataType[];
    /**
     * Set the default sort column and order.
     * The `prop` is used to set default sort column, the `order` - to set default sort order.
     * If `prop` and `order` aren't set, then order defaults to `ascending`.
     * */
    defaultSort?: { prop: string; order: TableColumnSortOrder } | null;
    /**
     * Table's height. By default, it has an `auto` height.
     * If its value is a number, the height is measured in pixels;
     * if its value is a string, the height is affected by external styles
     * */
    height?: string | number;
    /**
     * Table's max-height. The height of the table starts from auto until it reaches the maxHeight limit.
     * The `maxHeight` is measured in pixels, same as height
     * */
    maxHeight?: string | number;
    /**
     * Whether width of column automatically fits its container
     * */
    fit?: boolean;
    /**
     * Whether table header is visible
     * */
    showHeader?: boolean;
    /**
     * Whether current row is highlighted
     * */
    highlightCurrentRow?: boolean;
    /**
     * Key of current row, a set only prop
     * */
    currentRowKey?: string | number;
    /**
     * Function that returns custom class names for a row, or a string assigning class names for every row
     * */
    rowClassName?: string | ((param: TableRowConfigCallbackParams) => string);
    /**
     * Function that returns custom style for a row, or an object assigning custom style for every row
     * */
    rowStyle?: CSSObject | ((param: TableRowConfigCallbackParams) => CSSObject);
    /**
     * Function that returns custom class names for a cell, or a string assigning class names for every cell
     * */
    cellClassName?: string | ((param: TableCellConfigCallbackParams) => string);
    /**
     * Function that returns custom style for a cell, or an object assigning custom style for every cell
     * */
    cellStyle?: CSSObject | ((param: TableCellConfigCallbackParams) => CSSObject);
    /**
     * Function that returns custom class names for a row in table header, or a string assigning class names for every row in table header
     * */
    headerRowClassName?: string | (() => string);
    /**
     * Function that returns custom style for a row in table header, or an object assigning custom style for every row in table header
     * */
    headerRowStyle?: CSSObject | (() => CSSObject);
    /**
     * Function that returns custom class names for a cell in table header, or a string assigning class names for every cell in table header
     * */
    headerCellClassName?: string | ((param: TableHeaderCellConfigCallbackParams) => string);
    /**
     * Function that returns custom style for a cell in table header, or an object assigning custom style for every cell in table header
     * */
    headerCellStyle?: CSSObject | ((param: TableHeaderCellConfigCallbackParams) => CSSObject);
    /**
     * Data row key extraction to optimize rendering. Required if `reserve-selection` is on.
     * When it is a string, multi-level access is supported, e.g. `user.info.id`,
     * but `user.info[0].id` is not supported, in which case a function should be used.
     * */
    rowKey?: string | ((row: DataType) => unknown) | null;
    /**
     * Displayed text when data is empty. You can customize this area by using `empty` slot.
     * */
    emptyText?: string;
    /**
     * Whether to expand all rows by default.
     * Works when the table has a column with `type="expand"`
     * */
    defaultExpandAll?: boolean;
    /**
     * Which rows to expand. Keys passed into this prop are the ones that
     * are computed by the `row-key` prop.
     * */
    expandRowKeys?: unknown[];

    /** TODO(see docs/backlog.md#table): integrate shared tooltip helper once available */
    // tooltipEffect: 'dark' | 'light'

    /**
     * Controls the behavior of master checkbox in multi-select tables when only some rows are selected
     * */
    selectOnIndeterminate?: boolean;
    /**
     * Width at which rows become cards. A non-positive value keeps the table layout.
     * */
    adaptBreakpoint?: number;
    /**
     * Array of predicates, receiving table width, and values. First true predicate defines selected value
     * */
    cardGridBreakpoints?: TableCardGridBreakpoint[];
  }>(),
  {
    data: () => [],
    defaultSort: null,
    height: '',
    maxHeight: '',
    emptyText: '',
    defaultExpandAll: false,
    rowKey: null,
    fit: true,
    expandRowKeys: () => [],
    showHeader: true,
    rowClassName: '',
    rowStyle: () => ({}),
    cellClassName: '',
    cellStyle: () => ({}),
    headerRowClassName: '',
    headerRowStyle: () => ({}),
    headerCellClassName: '',
    headerCellStyle: () => ({}),
    selectOnIndeterminate: true,
    highlightCurrentRow: false,
    currentRowKey: '',
    adaptBreakpoint: TABLE_DEFAULT_ADAPT_BREAKPOINT,
    cardGridBreakpoints: () => TABLE_CARDS_GRID_DEFAULT_BREAKPOINTS,
  }
);

const emit = defineEmits<{
  'mouse-enter:cell': TableCellEventData<DataType>;
  'cell-mouse-enter': TableCellEventData<DataType>;
  'mouse-leave:cell': TableCellEventData<DataType>;
  'cell-mouse-leave': TableCellEventData<DataType>;
  'click:cell': TableCellEventData<DataType>;
  'cell-click': TableCellEventData<DataType>;
  'dblclick:cell': TableCellEventData<DataType>;
  'cell-dblclick': TableCellEventData<DataType>;
  'click:header': TableHeaderEventData;
  'header-click': TableHeaderEventData;
  'contextmenu:header': TableHeaderEventData;
  'header-contextmenu': TableHeaderEventData;
  'click:row': TableRowEventData<DataType>;
  'row-click': TableRowEventData<DataType>;
  'dblclick:row': TableRowEventData<DataType>;
  'row-dblclick': TableRowEventData<DataType>;
  'contextmenu:row': TableRowEventData<DataType>;
  'row-contextmenu': TableRowEventData<DataType>;
  'change:sort': [TableSortEventData];
  'sort-change': [TableSortEventData];
  'change:selection': [DataType[]];
  'selection-change': [DataType[]];
  'select-all': [DataType[]];
  select: [DataType[], DataType];
  'change:expand': [DataType, DataType[]];
  'expand-change': [DataType, DataType[]];
  'change:current': [DataType | null, DataType | null];
  'current-change': [DataType | null, DataType | null];
  'click:row-details': [DataType];
}>();

const columns: (TableColumnApi | TableActionColumnApi)[] = shallowReactive([]);
const { data, fit, height, maxHeight, expandRowKeys, currentRowKey, rowKey } = toRefs(props);
const activeExpandColumn = computed(() => findLast(columns, isExpandColumn));
const activeSelectionColumn = computed(() => findLast(columns, isSelectionColumn));

const tableWrapper = ref<HTMLElement | null>(null);
const headerWrapper = ref<HTMLElement | null>(null);
const { width, height: tableHeight } = useElementSize(tableWrapper);
const { height: headerHeight } = useElementSize(headerWrapper);
// A disabled breakpoint must not insert a header during the first ResizeObserver delivery.
const isAdapted = computed(() => props.adaptBreakpoint > 0 && width.value <= props.adaptBreakpoint);
const cardsGridColumnNumber = computed(
  () => props.cardGridBreakpoints.find(({ test }) => test(width.value))?.value ?? 1
);
const { columnsWidths, columnsWidthsSum } = useFlexColumns(columns, width, fit);
const { tableHeightStyles, bodyHeightStyles } = useTableHeights({
  propHeight: height,
  propMaxHeight: maxHeight,
  headerHeight,
  tableHeight,
});

const { expandedRows, toggleRowExpanded } = useColumnExpand<DataType>();
const { sortState, sortedData, sortExplicitly, handleSortChange, getNextOrder, clearSort } =
  useColumnSort<DataType>(data);
const { selectedRows, isAllSelected, isSomeSelected, toggleAllSelection, toggleRowSelection } = useRowSelect<DataType>(
  sortedData,
  props
);
const currentRow = shallowRef<DataType | null>(null);

/** Resolve the same row identity for rendering, selection and expansion. */
function getRowKey(row: DataType): unknown {
  const key = rowKey.value;
  return typeof key === 'function' ? key(row) : key ? get(row, key) : undefined;
}

const rowsByKey = computed(() => {
  const rows = new Map<unknown, DataType>();
  const source = data.value;
  if (rowKey.value) {
    for (const row of source) {
      const key = getRowKey(row);
      if (key != null) rows.set(key, row);
    }
  }
  return rows;
});

/** Clear the current row when no row is provided. */
function setCurrentRow(row: DataType | null = null) {
  currentRow.value = toRaw(row);
}

watch([rowsByKey, currentRowKey], ([rows, key]) => setCurrentRow(rows.get(key) ?? null), { immediate: true });

watch(
  [rowsByKey, expandRowKeys],
  ([rows, keys]) => {
    expandedRows.clear();
    for (const key of keys) {
      const row = rows.get(key);
      if (row) toggleRowExpanded(row, true);
    }
  },
  { immediate: true }
);

if (props.defaultExpandAll) {
  for (const row of data.value) toggleRowExpanded(row, true);
}

// Carry selection across a refresh only for rows still present under the same key definition.
watch([rowsByKey, rowKey], ([rows, key], [, previousKey]) => {
  const reserve = key && key === previousKey && activeSelectionColumn.value?.reserveSelection;
  const keys = reserve ? Array.from(selectedRows, getRowKey) : [];
  selectedRows.clear();
  for (const key of keys) {
    const row = rows.get(key);
    if (row) toggleRowSelection(row, true);
  }
});

function manualToggleAllSelection() {
  const column = activeSelectionColumn.value;
  if (column) toggleAllSelection(column.selectable);
}

/** Remove this specific column even when sibling columns have come and gone. */
function register(column: TableColumnApi | TableActionColumnApi) {
  columns.push(column);
  onScopeDispose(() => {
    const index = columns.indexOf(column);
    if (index >= 0) columns.splice(index, 1);
    if (sortState.column === column) clearSort();
  });
}

provide(TABLE_API_KEY, { register });

function getColumnByProp(prop: string) {
  return columns.find((column): column is TableColumnApi => isDefaultColumn(column) && column.prop === prop);
}

if (props.defaultSort) {
  const { prop, order } = props.defaultSort;
  watch(
    () => getColumnByProp(prop),
    (column) => {
      if (column) sortExplicitly(column, order);
    },
    { once: true }
  );
}

/** Apply the requested order if the column is mounted. */
function sort({ prop, order }: { prop: string; order: TableColumnSortOrder }) {
  const column = getColumnByProp(prop);
  if (column) sortExplicitly(column, order);
}

defineExpose({
  clearSelection: () => selectedRows.clear(),
  toggleRowSelection,
  toggleAllSelection: manualToggleAllSelection,
  toggleRowExpansion: toggleRowExpanded,
  sort,
  clearSort,
  setCurrentRow,
});

function getStyleOrClass<T extends object | string>(prop: T | (() => T), args?: undefined): T | undefined;
function getStyleOrClass<T extends object | string, S>(prop: T | ((args: S) => T), args: S): T | undefined;
function getStyleOrClass<T extends object | string, S>(prop: T | ((args: S) => T), args: S): T | undefined {
  if (typeof prop === 'function') {
    return prop(args);
  }

  return prop || undefined;
}

function isRowSelectable(row: DataType, index: number) {
  const column = activeSelectionColumn.value;
  return !!column && (!column.selectable || column.selectable(row, index));
}

function getTemplateRowKey(row: DataType, rowIndex: number): number | string | symbol {
  const key = getRowKey(row) ?? rowIndex;
  return typeof key === 'string' || typeof key === 'number' || typeof key === 'symbol' ? key : JSON.stringify(key);
}

function getSortIconStateClasses(column: TableColumnApi) {
  const order = column === sortState.column ? sortState.order : null;
  const direction = order ?? getNextOrder(column, null);
  return [
    order && 's-table__sort-icon_active',
    direction === 'ascending' ? 's-table__sort-icon_asc' : 's-table__sort-icon_desc',
  ];
}

function handleSortClick(column: TableColumnApi) {
  handleSortChange(column);
  const payload = { column, prop: column.prop, order: sortState.order };
  emit('change:sort', payload);
  emit('sort-change', payload);
}

/** Publish both event names from the same selection snapshot. */
function handleRowSelect(row?: DataType) {
  if (row) toggleRowSelection(row);
  else manualToggleAllSelection();

  const selected = [...selectedRows];
  if (row) emit('select', selected, row);
  else emit('select-all', selected);
  emit('change:selection', selected);
  emit('selection-change', selected);
}

function handleRowExpand(row: DataType) {
  toggleRowExpanded(row);
  const expanded = [...expandedRows];
  emit('change:expand', row, expanded);
  emit('expand-change', row, expanded);
}

function handleRowDetails(row: DataType) {
  emit('click:row-details', row);
}

function handleCellMouseEvent(ctx: {
  row: DataType;
  column: TableColumnApi | TableActionColumnApi;
  event: MouseEvent;
}) {
  const { column, event } = ctx;
  if (!event.target) return;

  const rawRow = toRaw(ctx.row);
  const cellArgs: TableCellEventData<DataType> = [rawRow, column, event.target, event];
  const rowArgs: TableRowEventData<DataType> = [rawRow, column, event];

  switch (event.type) {
    case 'mouseleave': {
      emit('mouse-leave:cell', ...cellArgs);
      emit('cell-mouse-leave', ...cellArgs);
      break;
    }
    case 'mouseenter': {
      emit('mouse-enter:cell', ...cellArgs);
      emit('cell-mouse-enter', ...cellArgs);
      break;
    }
    case 'click': {
      if (!isAdapted.value && isExpandColumn(column)) {
        handleRowExpand(rawRow);
        break;
      }

      if (!isAdapted.value && isDetailsColumn(column)) {
        handleRowDetails(rawRow);
        break;
      }

      const oldCurrentRow = currentRow.value;
      setCurrentRow(rawRow);

      emit('click:cell', ...cellArgs);
      emit('cell-click', ...cellArgs);
      emit('click:row', ...rowArgs);
      emit('row-click', ...rowArgs);
      emit('change:current', rawRow, oldCurrentRow);
      emit('current-change', rawRow, oldCurrentRow);
      break;
    }
    case 'dblclick': {
      emit('dblclick:cell', ...cellArgs);
      emit('cell-dblclick', ...cellArgs);
      emit('dblclick:row', ...rowArgs);
      emit('row-dblclick', ...rowArgs);
      break;
    }
    case 'contextmenu': {
      emit('contextmenu:row', ...rowArgs);
      emit('row-contextmenu', ...rowArgs);
      break;
    }
  }
}

function handleHeaderMouseEvent(ctx: { column: TableColumnApi | TableActionColumnApi; event: MouseEvent }) {
  const { column, event } = ctx;
  if (!event.target) return;

  switch (event.type) {
    case 'click': {
      if (!isAdapted.value && isDefaultColumn(column) && column.sortable) {
        handleSortClick(column);
      }

      emit('click:header', column, event);
      emit('header-click', column, event);
      break;
    }
    case 'contextmenu': {
      emit('contextmenu:header', column, event);
      emit('header-contextmenu', column, event);
      break;
    }
  }
}

const instance = getCurrentInstance();
const hasClickRowHandler = computed(
  () => !!instance?.vnode?.props?.['onClick:row'] || !!instance?.vnode?.props?.onRowClick
);
</script>

<template>
  <div ref="tableWrapper" class="s-table" data-testid="table" :style="tableHeightStyles">
    <div v-if="!isAdapted && showHeader" ref="headerWrapper" class="s-table__header-wrapper">
      <table class="s-table__header w-full" :style="`width: ${columnsWidthsSum}px`">
        <thead>
          <tr
            class="s-table__tr"
            data-testid="table-header-row"
            :class="getStyleOrClass(headerRowClassName)"
            :style="getStyleOrClass(headerRowStyle)"
          >
            <th
              v-for="(column, columnIndex) in columns"
              :key="column.id"
              class="s-table__th px-0 sora-tpg-ch3"
              :class="[
                `s-table__th_align_${column.headerAlign}`,
                column.className,
                column.labelClassName,
                column.id,
                {
                  's-table__th_sortable': column.sortable,
                  'cursor-pointer': column.sortable,
                },
                getStyleOrClass(headerCellClassName, { column, columnIndex }),
              ]"
              :style="{
                width: `${columnsWidths[columnIndex]}px`,
                ...getStyleOrClass(headerCellStyle, { column, columnIndex }),
              }"
              data-testid="table-header-cell"
              @click="handleHeaderMouseEvent({ column, event: $event })"
              @contextmenu="handleHeaderMouseEvent({ column, event: $event })"
            >
              <component
                :is="column.sortable ? 'button' : 'div'"
                v-if="isDefaultColumn(column)"
                class="s-table__header-cell inline-flex items-center sora-tpg-ch3 px-16px"
              >
                <component :is="column.headerSlot" v-if="column.headerSlot" v-bind="{ column, columnIndex }" />
                <template v-else>
                  {{ column.label }}
                </template>
                <IconArrowTop16
                  v-if="column.sortable"
                  class="s-table__sort-icon flex-shrink-0 inline ml-10px"
                  :class="getSortIconStateClasses(column)"
                />
              </component>

              <STableCellSelection
                v-if="isSelectionColumn(column)"
                data-testid="table-header-selection-checkbox"
                :disabled="!data.length"
                :checked="isSomeSelected ? (isAllSelected ? true : 'mixed') : false"
                @select="handleRowSelect()"
              />
            </th>
          </tr>
        </thead>
      </table>
    </div>
    <div class="s-table__body-wrapper" :style="bodyHeightStyles">
      <div v-if="isAdapted" class="s-table__cards-grid">
        <STableCard
          v-for="(row, rowIndex) in sortedData"
          :key="getTemplateRowKey(row, rowIndex)"
          data-testid="table-row"
          class="s-table__card"
          :class="{
            's-table__card_first-row': rowIndex < cardsGridColumnNumber,
            's-table__card_last-column': !((rowIndex + 1) % cardsGridColumnNumber),
          }"
          :row="{ data: row, index: rowIndex }"
          :columns="columns"
          :active-expand-column="activeExpandColumn"
          :expanded="expandedRows.has(row)"
          :selectable="isRowSelectable(row, rowIndex)"
          :selected="selectedRows.has(row)"
          @mouse-event:label="handleHeaderMouseEvent"
          @mouse-event:value="handleCellMouseEvent"
          @select="handleRowSelect(row)"
          @expand="handleRowExpand(row)"
          @click:details="handleRowDetails(row)"
        />
      </div>

      <table v-else class="s-table__body w-full" :style="{ width: `${columnsWidthsSum}px` }" data-testid="table-body">
        <tbody>
          <template v-for="(row, rowIndex) in sortedData" :key="getTemplateRowKey(row, rowIndex)">
            <tr
              class="s-table__tr"
              :class="[
                getStyleOrClass(rowClassName, { row, rowIndex }),
                { 's-table__tr_current': highlightCurrentRow && currentRow === toRaw(row) },
              ]"
              :style="getStyleOrClass(rowStyle, { row, rowIndex })"
              data-testid="table-row"
            >
              <!-- legacy event proxy + every key event handled by button behaviour -->
              <!-- eslint-disable-next-line vuejs-accessibility/mouse-events-have-key-events vuejs-accessibility/click-events-have-key-events -->
              <td
                v-for="(column, columnIndex) in columns"
                :key="column.id"
                class="s-table__td p-0 sora-tpg-p3"
                :class="[
                  `s-table__td_align_${column.align}`,
                  column.id,
                  column.className,
                  getStyleOrClass(cellClassName, { row, rowIndex, column, columnIndex }),
                ]"
                :style="{
                  width: rowIndex === 0 ? `${columnsWidths[columnIndex]}px` : '',
                  ...getStyleOrClass(cellStyle, { row, rowIndex, column, columnIndex }),
                  cursor: hasClickRowHandler ? 'pointer' : 'default',
                }"
                data-testid="table-cell"
                @mouseenter="handleCellMouseEvent({ row, column, event: $event })"
                @mouseleave="handleCellMouseEvent({ row, column, event: $event })"
                @click="handleCellMouseEvent({ row, column, event: $event })"
                @dblclick="handleCellMouseEvent({ row, column, event: $event })"
                @contextmenu="handleCellMouseEvent({ row, column, event: $event })"
              >
                <STableCellDefault v-if="isDefaultColumn(column)" :tooltip="getCellTooltipContent(row, column)">
                  <component :is="column.cellSlot" v-if="column.cellSlot" v-bind="{ row, column, rowIndex }" />
                  <template v-else>
                    {{ getDefaultCellValue(row, column, rowIndex) }}
                  </template>
                </STableCellDefault>

                <STableCellSelection
                  v-else-if="isSelectionColumn(column)"
                  :disabled="!isRowSelectable(row, rowIndex)"
                  :checked="selectedRows.has(row)"
                  @select="handleRowSelect(row)"
                />

                <STableCellExpand v-else-if="isExpandColumn(column)" :active="expandedRows.has(row)" />

                <STableCellDetails v-else-if="isDetailsColumn(column)" />
              </td>
            </tr>

            <tr
              v-if="activeExpandColumn && expandedRows.has(row)"
              class="s-table__expanded-block"
              data-testid="table-expanded-block"
            >
              <td class="s-table__expanded-cell py-16px px-32px" :colspan="columns.length">
                <component
                  :is="activeExpandColumn.cellSlot"
                  v-if="activeExpandColumn.cellSlot"
                  v-bind="{ row, column: activeExpandColumn, rowIndex }"
                />
              </td>
            </tr>
          </template>
        </tbody>
      </table>
      <div v-if="!data.length" data-testid="table-empty-block" class="s-table__empty-block">
        <slot name="empty">
          <div class="s-table__empty-text flex justify-center items-center min-h-60px sora-tpg-p3">
            <slot name="empty-text">
              {{ emptyText || 'No data' }}
            </slot>
          </div>
        </slot>
      </div>
      <div v-if="$slots.append" class="s-table__append-wrapper">
        <slot name="append" />
      </div>
    </div>
    <slot />
  </div>
</template>

<style lang="scss">
@use '@soramitsu-ui/theme';

$col-number: v-bind(cardsGridColumnNumber);

.s-table {
  overflow-x: auto;
  overflow-y: auto;

  &__cards-grid {
    display: grid;
    grid-template-columns: repeat($col-number, 1fr);
  }

  &__card {
    border-right: 1px solid theme.token-as-var('sys.color.border-secondary');
    border-top: 1px solid theme.token-as-var('sys.color.border-secondary');

    &_last-column {
      border-right: none;
    }

    &_first-row {
      border-top: none;
    }
  }

  &__body,
  &__header {
    table-layout: fixed;
    border-collapse: separate;
    border-spacing: 0;
    border: none;
  }

  &__header-cell {
    box-sizing: border-box;
    overflow: hidden;
    word-break: break-all;
  }

  &__tr:hover > &__td,
  &__tr_current > &__td {
    background-color: theme.token-as-var('sys.color.background');
  }

  &__td,
  &__th {
    height: 48px;
    border-bottom: 1px solid theme.token-as-var('sys.color.border-secondary');
    transition: background-color 0.25s ease;
    min-width: 0;
    box-sizing: border-box;
    text-overflow: ellipsis;
    vertical-align: middle;
    position: relative;

    &_align_center {
      text-align: center;
    }

    &_align_left {
      text-align: left;
    }

    &_align_right {
      text-align: right;
    }
  }

  &__tr:last-child &__td,
  &__expanded-block:last-child &__expanded-cell {
    border-bottom: none;
  }

  &__th {
    color: theme.token-as-var('sys.color.content-tertiary');
  }

  &__expanded-cell {
    background-color: theme.token-as-var('sys.color.background');
    border-bottom: 1px solid theme.token-as-var('sys.color.border-secondary');
    min-height: 40px;
  }

  &__sort-icon {
    visibility: hidden;
    fill: currentColor;

    &_active {
      visibility: visible;
      fill: theme.token-as-var('sys.color.primary');
    }

    &_asc {
      transform: rotateZ(180deg);
    }
  }

  &__th_sortable:hover &__sort-icon,
  &__header-cell:focus &__sort-icon {
    visibility: visible;
  }

  &__empty-text {
    color: theme.token-as-var('sys.color.content-tertiary');
  }

  &__append-wrapper {
    overflow: hidden;
  }
}
</style>
