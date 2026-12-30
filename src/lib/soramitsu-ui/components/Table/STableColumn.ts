import { computed, defineComponent, reactive, toRefs, type PropType } from 'vue';
import { uniqueElementId } from '@soramitsu-ui/ui/util';
import { usePropTypeFilter } from '../../composables/prop-type-filter';
import { useTableApi } from './api';
import { TABLE_COLUMN_ALIGN_VALUES, TABLE_COLUMN_TYPE_VALUES } from './consts';
import type {
  TableColumnCellValueFormatter,
  TableColumnRowSelectableFunc,
  TableColumnSortBy,
  TableColumnSortOrder,
  TableColumnAlign,
  TableColumnType,
} from './types';

const stringProp = { type: String, default: '' };
const actionWidths = { selection: 52, expand: 52, details: 40 };

/** Register one reactive column for the lifetime of its slot. */
export default /* @__PURE__ */ defineComponent({
  name: 'STableColumn',
  props: {
    /** Column type */
    type: {
      type: String as PropType<TableColumnType>,
      default: 'default',
    },
    /** Column label (in header) */
    label: stringProp,
    /** Prop name from a data row */
    prop: stringProp,
    /** Column width */
    width: stringProp,
    /**
     * Column minimum width. Columns with `width` prop has a fixed width, while columns with `min-width`
     * prop has a width that is distributed in proportion
     */
    minWidth: {
      type: String,
      default: '80',
    },
    /**
     * Whether column can be sorted. Remote sorting can be done by setting
     * this attribute to `custom` and listening to the `sort-change` event of the table component
     */
    sortable: {
      type: [Boolean, String] as PropType<boolean | 'custom'>,
      default: false,
    },
    /**
     * Sorting method, works when `sortable` prop is set to `true`.
     * Should return a number, just like `Array.sort` expects
     */
    sortMethod: {
      type: Function as PropType<<T>(a: T, b: T) => number>,
      default: null,
    },
    /**
     * Specify which property to sort by. Works when `sortable` prop is set to `true` and `sort-method` isn't set.
     * If set to an Array, the column will sequentially sort by the next property if the previous one is equal
     */
    sortBy: {
      type: [String, Function, Array] as PropType<TableColumnSortBy>,
      default: '',
    },
    /**
     * The order of the sorting strategies used when sorting the data, works when sortable is true.
     * Accepts an array, as the user clicks on the header, the column is sorted in order of the elements in the array
     */
    sortOrders: {
      type: Array as PropType<TableColumnSortOrder[]>,
      default: () => ['ascending', 'descending', null],
    },
    /** Function that formats cell content */
    formatter: {
      type: Function as PropType<TableColumnCellValueFormatter>,
      default: null,
    },
    /** Whether to hide extra content and show them in a tooltip when hovering on the cell */
    showOverflowTooltip: Boolean,
    /** Content alignment */
    align: {
      type: String as PropType<TableColumnAlign>,
      default: 'left',
    },
    /** Header alignment. Fallbacks to `align` prop value by default. */
    headerAlign: {
      type: String as PropType<TableColumnAlign | null>,
      default: null,
    },
    /** Class name of cells in the column */
    className: stringProp,
    /** Class name of the label of this column */
    labelClassName: stringProp,
    /** Function that determines if a certain row can be selected, works when type is 'selection' */
    selectable: {
      type: Function as PropType<TableColumnRowSelectableFunc>,
      default: null,
    },
    /**
     * Whether to reserve selection after data refreshing, works when type is 'selection'.
     * Note that row-key is required for this to work
     */
    reserveSelection: Boolean,
  },
  setup(props, { slots }) {
    const filter = usePropTypeFilter(props);
    const type = filter('type', TABLE_COLUMN_TYPE_VALUES, 'default');
    const align = filter('align', TABLE_COLUMN_ALIGN_VALUES, 'left');
    const headerAlign = filter('headerAlign', [null, ...TABLE_COLUMN_ALIGN_VALUES], null);
    const fixedWidth = computed(() => (type.value === 'default' ? null : actionWidths[type.value]));

    useTableApi().register(
      reactive({
        ...toRefs(props),
        id: uniqueElementId(),
        type,
        align,
        headerAlign: computed(() => headerAlign.value ?? align.value),
        width: computed(() => fixedWidth.value ?? (parseInt(props.width, 10) || null)),
        minWidth: computed(() => fixedWidth.value ?? (parseInt(props.minWidth, 10) || 80)),
        sortable: computed(() => (props.sortable === 'custom' ? ('custom' as const) : Boolean(props.sortable))),
        cellSlot: slots.default,
        headerSlot: slots.header,
      })
    );

    return () => null;
  },
});
